import { Buffer } from 'node:buffer';
import express from 'express';
import { decode } from 'html-entities';
import ipRegex from 'ip-regex';
import { getUntrustedDispatcher } from '../core/private-request-filter.js';
import { asyncHandler } from '../core/util.js';
import { readSecret, SECRET_KEYS } from './secrets.js';

export const router = express.Router();

// Cosplay as Chrome
const visitHeaders: Record<string, string> = {
    Accept: 'text/html',
    'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
    'Accept-Language': 'en-US,en;q=0.5',
    'Accept-Encoding': 'gzip, deflate, br',
    Connection: 'keep-alive',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
    TE: 'trailers',
    DNT: '1',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
};

interface CaptionTrack {
    languageCode: string;
    baseUrl: string;
}

interface CaptionsRenderer {
    captionTracks?: CaptionTrack[];
}

/**
 * Extract the transcript of a YouTube video.
 */
async function extractTranscript(videoPageBody: string, lang?: string): Promise<string> {
    const RE_XML_TRANSCRIPT = /<text start="([^"]*)" dur="([^"]*)">([^<]*)<\/text>/g;
    const splittedHTML = videoPageBody.split('"captions":');

    if (splittedHTML.length <= 1) {
        if (videoPageBody.includes('class="g-recaptcha"')) {
            throw new Error('Too many requests');
        }
        if (!videoPageBody.includes('"playabilityStatus":')) {
            throw new Error('Video is not available');
        }
        throw new Error('Transcript not available');
    }

    const captions = ((): CaptionsRenderer | undefined => {
        try {
            const parsed = JSON.parse(splittedHTML[1].split(',"videoDetails')[0].replace('\n', '')) as {
                playerCaptionsTracklistRenderer?: CaptionsRenderer;
            };
            return parsed?.playerCaptionsTracklistRenderer;
        } catch {
            return undefined;
        }
    })();

    if (!captions) {
        throw new Error('Transcript disabled');
    }

    if (!Array.isArray(captions.captionTracks) || captions.captionTracks.length === 0) {
        throw new Error('Transcript not available');
    }

    const selectedTrack = lang
        ? captions.captionTracks.find((track) => track.languageCode === lang)
        : captions.captionTracks[0];

    if (!selectedTrack) {
        throw new Error('Transcript not available in this language');
    }

    const transcriptResponse = await fetch(selectedTrack.baseUrl, {
        headers: {
            ...(lang ? { 'Accept-Language': lang } : {}),
            'User-Agent': visitHeaders['User-Agent'],
        },
    });

    if (!transcriptResponse.ok) {
        throw new Error('Transcript request failed');
    }

    const transcriptBody = await transcriptResponse.text();
    const results = [...transcriptBody.matchAll(RE_XML_TRANSCRIPT)];
    const transcript = results.map((result) => ({
        text: result[3],
        duration: Number.parseFloat(result[2]),
        offset: Number.parseFloat(result[1]),
        lang: lang ?? captions.captionTracks![0].languageCode,
    }));
    // The text is double-encoded
    return transcript.map((line) => decode(decode(line.text))).join(' ');
}

router.post(
    '/serpapi',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.SERPAPI);

            if (!key) {
                console.error('No SerpApi key found');
                return response.sendStatus(400);
            }

            const { query } = request.body;
            const searchUrl = new URL('https://serpapi.com/search.json');
            searchUrl.searchParams.set('q', String(query ?? ''));
            searchUrl.searchParams.set('api_key', key);

            const result = await fetch(searchUrl);

            console.debug('SerpApi query', query);

            if (!result.ok) {
                const text = await result.text();
                console.error('SerpApi request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const data = await result.json();
            console.debug('SerpApi response', data);
            return response.json(data);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

/**
 * Get the transcript of a YouTube video.
 * @copyright https://github.com/Kakulukian/youtube-transcript (MIT License)
 */
router.post(
    '/transcript',
    asyncHandler(async (request, response) => {
        try {
            const id = request.body.id ? String(request.body.id) : '';
            const lang = request.body.lang ? String(request.body.lang) : undefined;
            const json = Boolean(request.body.json);

            if (!id) {
                console.error('Id is required for /transcript');
                return response.sendStatus(400);
            }

            const videoPageResponse = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`, {
                headers: {
                    ...(lang ? { 'Accept-Language': lang } : {}),
                    'User-Agent': visitHeaders['User-Agent'],
                },
            });

            const videoPageBody = await videoPageResponse.text();

            try {
                const transcriptText = await extractTranscript(videoPageBody, lang);
                return json
                    ? response.json({ transcript: transcriptText, html: videoPageBody })
                    : response.send(transcriptText);
            } catch (error) {
                if (json) {
                    return response.json({ html: videoPageBody, transcript: '' });
                }
                throw error;
            }
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/searxng',
    asyncHandler(async (request, response) => {
        try {
            const { baseUrl, query, preferences, categories } = request.body;

            if (!baseUrl || !query) {
                console.error('Missing required parameters for /searxng');
                return response.sendStatus(400);
            }

            console.debug('SearXNG query', baseUrl, query);

            const mainPageUrl = new URL(String(baseUrl));
            const mainPageRequest = await fetch(mainPageUrl, { headers: visitHeaders });

            if (!mainPageRequest.ok) {
                console.error('SearXNG request failed', mainPageRequest.statusText);
                return response.sendStatus(500);
            }

            const mainPageText = await mainPageRequest.text();
            const clientHref = mainPageText.match(/href="(\/client.+\.css)"/)?.[1];

            if (clientHref) {
                const clientUrl = new URL(clientHref, String(baseUrl));
                await fetch(clientUrl, { headers: visitHeaders });
            }

            const searchUrl = new URL('/search', String(baseUrl));
            const searchParams = new URLSearchParams();
            searchParams.append('q', String(query));
            if (preferences) {
                searchParams.append('preferences', String(preferences));
            }
            if (categories) {
                searchParams.append('categories', String(categories));
            }
            searchUrl.search = searchParams.toString();

            const searchResult = await fetch(searchUrl, { headers: visitHeaders });

            if (!searchResult.ok) {
                const text = await searchResult.text();
                console.error('SearXNG request failed', searchResult.statusText, text);
                return response.sendStatus(500);
            }

            const data = await searchResult.text();
            return response.send(data);
        } catch (error) {
            console.error('SearXNG request failed', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/tavily',
    asyncHandler(async (request, response) => {
        try {
            const apiKey = readSecret(request.user.directories, SECRET_KEYS.TAVILY);

            if (!apiKey) {
                console.error('No Tavily key found');
                return response.sendStatus(400);
            }

            const { query, include_images } = request.body;

            const body = {
                query,
                api_key: apiKey,
                search_depth: 'basic',
                topic: 'general',
                include_answer: true,
                include_raw_content: false,
                include_images: !!include_images,
                include_image_descriptions: false,
                include_domains: [],
                max_results: 10,
            };

            const result = await fetch('https://api.tavily.com/search', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(body),
            });

            console.debug('Tavily query', query);

            if (!result.ok) {
                const text = await result.text();
                console.error('Tavily request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const data = await result.json();
            console.debug('Tavily response', data);
            return response.json(data);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/serper',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.SERPER);

            if (!key) {
                console.error('No Serper key found');
                return response.sendStatus(400);
            }

            const { query, images } = request.body;

            const url = images ? 'https://google.serper.dev/images' : 'https://google.serper.dev/search';

            const result = await fetch(url, {
                method: 'POST',
                headers: {
                    'X-API-KEY': key,
                    'Content-Type': 'application/json',
                },
                redirect: 'follow',
                body: JSON.stringify({ q: query }),
            });

            console.debug('Serper query', query);

            if (!result.ok) {
                const text = await result.text();
                console.warn('Serper request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const data = await result.json();
            console.debug('Serper response', data);
            return response.json(data);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/zai',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.ZAI);

            if (!key) {
                console.error('No Z.AI key found');
                return response.sendStatus(400);
            }

            const { query } = request.body;

            if (!query) {
                console.error('No query provided for /zai');
                return response.sendStatus(400);
            }

            console.debug('Z.AI web search query', query);

            const result = await fetch('https://api.z.ai/api/paas/v4/web_search', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                },
                body: JSON.stringify({
                    // TODO: There's only one engine option for now
                    search_engine: 'search-prime',
                    search_query: query,
                }),
            });

            if (!result.ok) {
                const text = await result.text();
                console.error('Z.AI request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const data = await result.json();
            console.debug('Z.AI web search response', data);
            return response.json(data);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/visit',
    asyncHandler(async (request, response) => {
        try {
            const url = request.body.url ? String(request.body.url) : '';
            const html = Boolean(request.body.html ?? true);

            if (!url) {
                console.error('No url provided for /visit');
                return response.sendStatus(400);
            }

            try {
                const urlObj = new URL(url);

                // Reject relative URLs
                if (!urlObj.protocol || !urlObj.host) {
                    throw new Error('Invalid URL format');
                }

                // Reject non-HTTP URLs
                if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
                    throw new Error('Invalid protocol');
                }

                // Reject URLs with a non-standard port
                if (urlObj.port !== '') {
                    throw new Error('Invalid port');
                }

                // Reject IP addresses. A bracketed IPv6 literal keeps its brackets in URL.hostname.
                const bareHostname = urlObj.hostname.replace(/^\[|\]$/g, '');
                if (ipRegex.v4({ exact: true }).test(bareHostname) || ipRegex.v6({ exact: true }).test(bareHostname)) {
                    throw new Error('Invalid hostname');
                }

                // Reject localhost and .localhost domains to prevent SSRF bypass
                if (urlObj.hostname === 'localhost' || urlObj.hostname.endsWith('.localhost')) {
                    throw new Error('Invalid hostname');
                }
            } catch {
                console.error('Invalid url provided for /visit', url);
                return response.sendStatus(400);
            }

            console.info('Visiting web URL', url);

            // The URL checks above only guard the literal input. The dispatcher enforces the actual network
            // boundary: it blocks connections to private addresses after DNS resolution, on every redirect
            // hop, and pins the connection to the validated IP to prevent DNS rebinding.
            const dispatcher = getUntrustedDispatcher();
            const result = await fetch(url, {
                headers: visitHeaders,
                ...(dispatcher ? { dispatcher } : {}),
            } as RequestInit);

            if (!result.ok) {
                console.error(`Visit failed ${result.status} ${result.statusText}`);
                return response.sendStatus(500);
            }

            const contentType = String(result.headers.get('content-type') ?? '');

            if (html) {
                if (!contentType.includes('text/html')) {
                    console.error(`Visit failed, content-type is ${contentType}, expected text/html`);
                    return response.sendStatus(500);
                }

                const text = await result.text();
                return response.send(text);
            }

            response.setHeader('Content-Type', contentType);
            const buffer = await result.arrayBuffer();
            return response.send(Buffer.from(buffer));
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);
