import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import express, { type Request, type RequestHandler } from 'express';
import {
    AIMLAPI_HEADERS,
    OPENROUTER_HEADERS,
    POLLINATIONS_ENDPOINT,
    SILICONFLOW_ENDPOINT,
    ZAI_ENDPOINT,
} from '../core/constants.js';
import {
    asyncHandler,
    attachAbortOnClose,
    delay,
    excludeKeysByYaml,
    getConfigValue,
    mergeObjectWithYaml,
} from '../core/util.js';
import { readSecret, SECRET_KEYS } from './secrets.js';

export const router = express.Router();

interface CaptionContentPart {
    type: string;
    text?: string;
    image_url?: { url: string };
    video_url?: { url: string };
}

interface CaptionMessage {
    role: string;
    content: string | CaptionContentPart[];
}

router.post(
    '/caption-image',
    asyncHandler(async (request, response) => {
        try {
            let key = '';
            const headers: Record<string, string> = {};
            const bodyParams: Record<string, unknown> = {};

            if (request.body.api === 'openai' && !request.body.reverse_proxy) {
                key = readSecret(request.user.directories, SECRET_KEYS.OPENAI);
            }

            if (request.body.api === 'xai' && !request.body.reverse_proxy) {
                key = readSecret(request.user.directories, SECRET_KEYS.XAI);
            }

            if (request.body.api === 'mistral' && !request.body.reverse_proxy) {
                key = readSecret(request.user.directories, SECRET_KEYS.MISTRALAI);
            }

            if (request.body.reverse_proxy && request.body.proxy_password) {
                key = String(request.body.proxy_password);
            }

            if (request.body.api === 'custom') {
                key = readSecret(request.user.directories, SECRET_KEYS.CUSTOM);
                mergeObjectWithYaml(bodyParams, request.body.custom_include_body);
                mergeObjectWithYaml(headers, request.body.custom_include_headers);
            }

            if (request.body.api === 'openrouter') {
                key = readSecret(request.user.directories, SECRET_KEYS.OPENROUTER);
            }

            if (request.body.api === 'aimlapi') {
                key = readSecret(request.user.directories, SECRET_KEYS.AIMLAPI);
            }

            if (request.body.api === 'groq') {
                key = readSecret(request.user.directories, SECRET_KEYS.GROQ);
            }

            if (request.body.api === 'cohere') {
                key = readSecret(request.user.directories, SECRET_KEYS.COHERE);
            }

            if (request.body.api === 'moonshot' && !request.body.reverse_proxy) {
                key = readSecret(request.user.directories, SECRET_KEYS.MOONSHOT);
            }

            if (request.body.api === 'nanogpt') {
                key = readSecret(request.user.directories, SECRET_KEYS.NANOGPT);
            }

            if (request.body.api === 'chutes') {
                key = readSecret(request.user.directories, SECRET_KEYS.CHUTES);
            }

            if (request.body.api === 'electronhub') {
                key = readSecret(request.user.directories, SECRET_KEYS.ELECTRONHUB);
            }

            if (request.body.api === 'zai' && !request.body.reverse_proxy) {
                key = readSecret(request.user.directories, SECRET_KEYS.ZAI);
            }

            if (request.body.api === 'zai') {
                bodyParams.max_tokens = 4096; // default is 1024
            }

            if (request.body.api === 'pollinations') {
                const isAnonymous = request.body.pollinations_endpoint === POLLINATIONS_ENDPOINT.ANONYMOUS;
                key = isAnonymous ? 'anonymous' : readSecret(request.user.directories, SECRET_KEYS.POLLINATIONS);
                bodyParams.seed = Math.floor(Math.random() * 2 ** 32);
            }

            if (request.body.api === 'workers_ai') {
                key = readSecret(request.user.directories, SECRET_KEYS.WORKERS_AI);
            }

            const noKeyTypes = ['custom'];
            if (!key && !request.body.reverse_proxy && !noKeyTypes.includes(String(request.body.api))) {
                console.warn('No key found for API', request.body.api);
                return response.sendStatus(400);
            }

            const messages: CaptionMessage[] = [
                {
                    role: 'user',
                    content: [
                        { type: 'text', text: request.body.prompt },
                        { type: 'image_url', image_url: { url: request.body.image } },
                    ],
                },
            ];

            const captionSystemPrompt = getConfigValue('openai.captionSystemPrompt');
            if (captionSystemPrompt) {
                messages.unshift({
                    role: 'system',
                    content: String(captionSystemPrompt),
                });
            }

            const body: Record<string, unknown> = {
                model: request.body.model,
                messages,
                ...bodyParams,
            };

            if (request.body.api === 'custom') {
                excludeKeysByYaml(body, request.body.custom_exclude_body);
            }

            let apiUrl = '';

            if (request.body.api === 'openrouter') {
                apiUrl = 'https://openrouter.ai/api/v1/chat/completions';
                Object.assign(headers, OPENROUTER_HEADERS);
            }

            if (request.body.api === 'openai') {
                apiUrl = 'https://api.openai.com/v1/chat/completions';
            }

            if (request.body.reverse_proxy) {
                apiUrl = `${request.body.reverse_proxy}/chat/completions`;
            }

            if (request.body.api === 'custom') {
                apiUrl = `${request.body.server_url}/chat/completions`;
            }

            if (request.body.api === 'aimlapi') {
                apiUrl = 'https://api.aimlapi.com/v1/chat/completions';
                Object.assign(headers, AIMLAPI_HEADERS);
            }

            if (request.body.api === 'groq') {
                apiUrl = 'https://api.groq.com/openai/v1/chat/completions';
                if (messages[0]?.role === 'system') {
                    messages[0].role = 'user';
                }
            }

            if (request.body.api === 'mistral') {
                apiUrl = 'https://api.mistral.ai/v1/chat/completions';
            }

            if (request.body.api === 'cohere') {
                apiUrl = 'https://api.cohere.ai/v2/chat';
            }

            if (request.body.api === 'xai') {
                apiUrl = 'https://api.x.ai/v1/chat/completions';
            }

            if (request.body.api === 'pollinations') {
                const isAnonymous = request.body.pollinations_endpoint === POLLINATIONS_ENDPOINT.ANONYMOUS;
                apiUrl = isAnonymous
                    ? 'https://text.pollinations.ai/v1/chat/completions'
                    : 'https://gen.pollinations.ai/v1/chat/completions';
            }

            if (request.body.api === 'moonshot' && !request.body.reverse_proxy) {
                apiUrl = 'https://api.moonshot.ai/v1/chat/completions';
            }

            if (request.body.api === 'nanogpt') {
                apiUrl = 'https://nano-gpt.com/api/v1/chat/completions';
            }

            if (request.body.api === 'chutes') {
                apiUrl = 'https://llm.chutes.ai/v1/chat/completions';
            }

            if (request.body.api === 'electronhub') {
                apiUrl = 'https://api.electronhub.ai/v1/chat/completions';
            }

            if (request.body.api === 'zai' && !request.body.reverse_proxy) {
                apiUrl =
                    request.body.zai_endpoint === ZAI_ENDPOINT.CODING
                        ? 'https://api.z.ai/api/coding/paas/v4/chat/completions'
                        : 'https://api.z.ai/api/paas/v4/chat/completions';
            }

            // Handle video inlining for Z.AI
            if (request.body.api === 'zai' && /data:video\/\w+;base64,/.test(String(request.body.image ?? ''))) {
                const message = messages.find((msg) => Array.isArray(msg.content));
                if (message && Array.isArray(message.content)) {
                    const imgContent = message.content.find((c) => c.type === 'image_url');
                    if (imgContent) {
                        imgContent.type = 'video_url';
                        imgContent.video_url = imgContent.image_url;
                        delete imgContent.image_url;
                    }
                }
            }

            if (request.body.api === 'workers_ai') {
                const accountId = String(request.body.workers_ai_account_id || '').trim();
                if (!accountId) {
                    return response.status(400).send({ error: 'Cloudflare Workers AI Account ID is required' });
                }
                apiUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1/chat/completions`;
            }

            if (!apiUrl) {
                console.warn('Unsupported multimodal captioning API', request.body.api);
                return response.sendStatus(400);
            }

            console.debug('Multimodal captioning request', body);

            const result = await fetch(apiUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                    ...headers,
                },
                body: JSON.stringify(body),
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('Multimodal captioning request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const data = (await result.json()) as {
                choices?: Array<{ message?: { content?: string } }>;
                message?: { content?: Array<{ text?: string }> };
            };
            console.info('Multimodal captioning response', data);
            const caption = data?.choices?.[0]?.message?.content ?? data?.message?.content?.[0]?.text;

            if (!caption) {
                return response.status(500).send('No caption found');
            }

            return response.json({ caption });
        } catch (error) {
            console.error(error);
            return response.status(500).send('Internal server error');
        }
    }),
);

router.post(
    '/generate-voice',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.OPENAI);

            if (!key) {
                console.warn('No OpenAI key found');
                return response.sendStatus(400);
            }

            const requestBody: Record<string, unknown> = {
                input: request.body.text,
                response_format: 'mp3',
                voice: request.body.voice ?? 'alloy',
                speed: request.body.speed ?? 1,
                model: request.body.model ?? 'tts-1',
            };

            if (request.body.instructions) {
                requestBody.instructions = request.body.instructions;
            }

            console.debug('OpenAI TTS request', requestBody);

            const result = await fetch('https://api.openai.com/v1/audio/speech', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                },
                body: JSON.stringify(requestBody),
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('OpenAI request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const buffer = await result.arrayBuffer();
            response.setHeader('Content-Type', 'audio/mpeg');
            return response.send(Buffer.from(buffer));
        } catch (error) {
            console.error('OpenAI TTS generation failed', error);
            return response.status(500).send('Internal server error');
        }
    }),
);

// ElectronHub TTS proxy
router.post(
    '/electronhub/generate-voice',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.ELECTRONHUB);

            if (!key) {
                console.warn('No ElectronHub key found');
                return response.sendStatus(400);
            }

            const requestBody: Record<string, unknown> = {
                input: request.body.input,
                voice: request.body.voice,
                speed: request.body.speed ?? 1,
                temperature: request.body.temperature ?? undefined,
                model: request.body.model || 'tts-1',
                response_format: 'mp3',
            };

            if (request.body.instructions) requestBody.instructions = request.body.instructions;
            if (request.body.speaker_transcript) requestBody.speaker_transcript = request.body.speaker_transcript;
            if (Number.isFinite(request.body.cfg_scale)) requestBody.cfg_scale = Number(request.body.cfg_scale);
            if (Number.isFinite(request.body.cfg_filter_top_k)) {
                requestBody.cfg_filter_top_k = Number(request.body.cfg_filter_top_k);
            }
            if (Number.isFinite(request.body.speech_rate)) requestBody.speech_rate = Number(request.body.speech_rate);
            if (Number.isFinite(request.body.pitch_adjustment)) {
                requestBody.pitch_adjustment = Number(request.body.pitch_adjustment);
            }
            if (request.body.emotional_style) requestBody.emotional_style = request.body.emotional_style;

            const knownParams = new Set(Object.keys(requestBody));
            for (const paramKey of Object.keys(request.body)) {
                if (!knownParams.has(paramKey) && request.body[paramKey] !== undefined) {
                    requestBody[paramKey] = request.body[paramKey];
                }
            }

            for (const k of Object.keys(requestBody)) {
                if (requestBody[k] === undefined) {
                    delete requestBody[k];
                }
            }

            console.debug('ElectronHub TTS request', requestBody);

            const result = await fetch('https://api.electronhub.ai/v1/audio/speech', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                },
                body: JSON.stringify(requestBody),
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('ElectronHub TTS request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const contentType = result.headers.get('content-type') || 'audio/mpeg';
            const buffer = await result.arrayBuffer();
            response.setHeader('Content-Type', contentType);
            return response.send(Buffer.from(buffer));
        } catch (error) {
            console.error('ElectronHub TTS generation failed', error);
            return response.status(500).send('Internal server error');
        }
    }),
);

// ElectronHub model list
router.post(
    '/electronhub/models',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.ELECTRONHUB);

            if (!key) {
                console.warn('No ElectronHub key found');
                return response.sendStatus(400);
            }

            const result = await fetch('https://api.electronhub.ai/v1/models', {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('ElectronHub models request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const data = (await result.json()) as { data?: unknown[] };
            const models = data && Array.isArray(data.data) ? data.data : [];
            return response.json(models);
        } catch (error) {
            console.error('ElectronHub models fetch failed', error);
            return response.status(500).send('Internal server error');
        }
    }),
);

// Chutes TTS
router.post(
    '/chutes/generate-voice',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.CHUTES);

            if (!key) {
                console.warn('No Chutes key found');
                return response.sendStatus(400);
            }

            const requestBody = {
                text: request.body.input,
                voice: request.body.voice || 'af_heart',
                speed: request.body.speed || 1,
            };

            console.debug('Chutes TTS request', requestBody);

            const result = await fetch('https://chutes-kokoro.chutes.ai/speak', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                },
                body: JSON.stringify(requestBody),
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('Chutes TTS request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const contentType = result.headers.get('content-type') || 'audio/mpeg';
            const buffer = await result.arrayBuffer();
            response.setHeader('Content-Type', contentType);
            return response.send(Buffer.from(buffer));
        } catch (error) {
            console.error('Chutes TTS generation failed', error);
            return response.status(500).send('Internal server error');
        }
    }),
);

router.post(
    '/chutes/models/embedding',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.CHUTES);

            if (!key) {
                console.warn('No Chutes key found');
                return response.sendStatus(400);
            }

            const result = await fetch(
                'https://api.chutes.ai/chutes/?template=embedding&include_public=true&limit=999',
                {
                    method: 'GET',
                    headers: {
                        Authorization: `Bearer ${key}`,
                    },
                },
            );

            if (!result.ok) {
                const text = await result.text();
                console.warn('Chutes embedding models request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const data = (await result.json()) as { items?: unknown[] };

            if (!Array.isArray(data?.items)) {
                console.warn('Chutes embedding models response invalid', data);
                return response.sendStatus(500);
            }
            return response.json(data.items);
        } catch (error) {
            console.error('Chutes embedding models fetch failed', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/nanogpt/models/embedding',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.NANOGPT);

            if (!key) {
                console.warn('No NanoGPT key found');
                return response.sendStatus(400);
            }

            const result = await fetch('https://nano-gpt.com/api/v1/embedding-models', {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${key}`,
                    'Accept-Encoding': 'identity',
                },
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('NanoGPT embedding models request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const data = (await result.json()) as { data?: unknown[] };

            if (!Array.isArray(data?.data)) {
                console.warn('NanoGPT embedding models response invalid', data);
                return response.sendStatus(500);
            }
            return response.json(data.data);
        } catch (error) {
            console.error('NanoGPT embedding models fetch failed', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/siliconflow/models/embedding',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.SILICONFLOW);

            if (!key) {
                console.warn('No SiliconFlow key found');
                return response.sendStatus(400);
            }

            const apiUrl =
                request.body.siliconflow_endpoint === SILICONFLOW_ENDPOINT.CN
                    ? 'https://api.siliconflow.cn/v1/models?type=text&sub_type=embedding'
                    : 'https://api.siliconflow.com/v1/models?type=text&sub_type=embedding';

            const result = await fetch(apiUrl, {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('SiliconFlow embedding models request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const data = (await result.json()) as { data?: unknown[] };

            if (!Array.isArray(data?.data)) {
                console.warn('SiliconFlow embedding models response invalid', data);
                return response.sendStatus(500);
            }

            return response.json(data.data);
        } catch (error) {
            console.error('SiliconFlow embedding models fetch failed', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/workers-ai/models/embedding',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.WORKERS_AI);

            if (!key) {
                console.warn('No Workers AI key found');
                return response.sendStatus(400);
            }

            const accountId = String(request.body.workers_ai_account_id || '').trim();
            if (!accountId) {
                console.warn('No Workers AI account ID found');
                return response.sendStatus(400);
            }

            const apiUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/models/search?task=Text+Embeddings&per_page=100`;
            const result = await fetch(apiUrl, {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('Workers AI embedding models request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const data = (await result.json()) as { result?: Array<{ name: string; [key: string]: unknown }> };

            if (!Array.isArray(data?.result)) {
                console.warn('Workers AI embedding models response invalid', data);
                return response.sendStatus(500);
            }

            return response.json(data.result.map((m) => ({ ...m, id: m.name })));
        } catch (error) {
            console.error('Workers AI embedding models fetch failed', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/generate-image',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.OPENAI);

            if (!key) {
                console.warn('No OpenAI key found');
                return response.sendStatus(400);
            }

            console.debug('OpenAI request', request.body);

            const result = await fetch('https://api.openai.com/v1/images/generations', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                },
                body: JSON.stringify(request.body),
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('OpenAI request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const data = await result.json();
            return response.json(data);
        } catch (error) {
            console.error(error);
            return response.status(500).send('Internal server error');
        }
    }),
);

router.post(
    '/generate-video',
    asyncHandler(async (request, response) => {
        const controller = new AbortController();
        const detachAbort = attachAbortOnClose(request, response, () => controller.abort());

        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.OPENAI);

            if (!key) {
                console.warn('No OpenAI key found');
                return response.sendStatus(400);
            }

            console.debug('OpenAI video generation request', request.body);

            const videoJobResponse = await fetch('https://api.openai.com/v1/videos', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                },
                body: JSON.stringify({
                    prompt: request.body.prompt,
                    model: request.body.model || 'sora-2',
                    size: request.body.size || '720x1280',
                    seconds: request.body.seconds || '8',
                }),
                signal: controller.signal,
            });

            if (!videoJobResponse.ok) {
                const text = await videoJobResponse.text();
                console.warn('OpenAI video generation request failed', videoJobResponse.statusText, text);
                return response.status(500).send(text);
            }

            const videoJob = (await videoJobResponse.json()) as { id?: string };

            if (!videoJob?.id) {
                console.warn('OpenAI video generation returned no job ID', videoJob);
                return response.status(500).send('No video job ID returned');
            }

            // Poll for video generation completion
            for (let attempt = 0; attempt < 30; attempt++) {
                if (controller.signal.aborted) {
                    console.info('OpenAI video generation aborted by client');
                    return response.status(500).send('Video generation aborted by client');
                }

                await delay(5000 + attempt * 1000);

                if (controller.signal.aborted) {
                    console.info('OpenAI video generation aborted by client');
                    return response.status(500).send('Video generation aborted by client');
                }

                console.debug(`Polling OpenAI video job ${videoJob.id}, attempt ${attempt + 1}`);

                const pollResponse = await fetch(`https://api.openai.com/v1/videos/${videoJob.id}`, {
                    method: 'GET',
                    headers: {
                        Authorization: `Bearer ${key}`,
                    },
                    signal: controller.signal,
                });

                if (!pollResponse.ok) {
                    const text = await pollResponse.text();
                    console.warn('OpenAI video job polling failed', pollResponse.statusText, text);
                    return response.status(500).send(text);
                }

                const pollResult = (await pollResponse.json()) as { status?: string; progress?: number };
                console.debug(`OpenAI video job status: ${pollResult.status}, progress: ${pollResult.progress}`);

                if (pollResult.status === 'failed') {
                    console.warn('OpenAI video generation failed', pollResult);
                    return response.status(500).send('Video generation failed');
                }

                if (pollResult.status === 'completed') {
                    const contentResponse = await fetch(`https://api.openai.com/v1/videos/${videoJob.id}/content`, {
                        method: 'GET',
                        headers: {
                            Authorization: `Bearer ${key}`,
                        },
                        signal: controller.signal,
                    });

                    if (!contentResponse.ok) {
                        const text = await contentResponse.text();
                        console.warn('OpenAI video content fetch failed', contentResponse.statusText, text);
                        return response.status(500).send(text);
                    }

                    const contentBuffer = await contentResponse.arrayBuffer();
                    return response.send({ format: 'mp4', data: Buffer.from(contentBuffer).toString('base64') });
                }
            }

            console.warn(`OpenAI video generation job ${videoJob.id} timed out after 30 polling attempts`);
            return response.status(504).json({ error: 'Video generation timed out' });
        } catch (error) {
            console.error('OpenAI video generation failed', error);
            if (!response.headersSent) {
                return response.status(500).send('Internal server error');
            }
            return response.end();
        } finally {
            detachAbort();
        }
    }),
);

const custom = express.Router();

custom.post(
    '/generate-voice',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.CUSTOM_OPENAI_TTS);
            const { input, provider_endpoint, response_format, voice, speed, model } = request.body;

            if (!provider_endpoint) {
                console.warn('No OpenAI-compatible TTS provider endpoint provided');
                return response.sendStatus(400);
            }

            const result = await fetch(String(provider_endpoint), {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key ?? ''}`,
                },
                body: JSON.stringify({
                    input: input ?? '',
                    response_format: response_format ?? 'mp3',
                    voice: voice ?? 'alloy',
                    speed: speed ?? 1,
                    model: model ?? 'tts-1',
                }),
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('OpenAI request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const buffer = await result.arrayBuffer();
            response.setHeader('Content-Type', 'audio/mpeg');
            return response.send(Buffer.from(buffer));
        } catch (error) {
            console.error('OpenAI TTS generation failed', error);
            return response.status(500).send('Internal server error');
        }
    }),
);

router.use('/custom', custom);

interface TranscribeConfig {
    secretKey: string;
    apiUrl: string;
    providerName: string;
}

function getUploadedFilePath(request: Request): string | undefined {
    const reqWithFile = request as Request & { file?: { path?: string } };
    return reqWithFile.file?.path;
}

function createTranscribeHandler({ secretKey, apiUrl, providerName }: TranscribeConfig): RequestHandler {
    return asyncHandler(async (request, response) => {
        const uploadedFilePath = getUploadedFilePath(request);
        try {
            const key = readSecret(request.user.directories, secretKey);

            if (!key) {
                console.warn(`No ${providerName} key found`);
                return response.sendStatus(400);
            }

            if (!uploadedFilePath) {
                console.warn('No audio file found');
                return response.sendStatus(400);
            }

            console.info(`Processing audio file with ${providerName}`, uploadedFilePath);
            const fileBuffer = await fs.promises.readFile(uploadedFilePath);
            const formData = new FormData();
            formData.append('file', new Blob([fileBuffer], { type: 'audio/wav' }), 'audio.wav');
            formData.append('model', String(request.body.model ?? ''));

            if (request.body.language) {
                formData.append('language', String(request.body.language));
            }

            const result = await fetch(apiUrl, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${key}`,
                },
                body: formData,
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn(`${providerName} request failed`, result.statusText, text);
                return response.status(500).send(text);
            }

            const data = await result.json();
            console.debug(`${providerName} transcription response`, data);
            return response.json(data);
        } catch (error) {
            console.error(`${providerName} transcription failed`, error);
            return response.status(500).send('Internal server error');
        } finally {
            if (uploadedFilePath) {
                await fs.promises.unlink(uploadedFilePath).catch(() => {});
            }
        }
    });
}

router.post(
    '/transcribe-audio',
    createTranscribeHandler({
        secretKey: SECRET_KEYS.OPENAI,
        apiUrl: 'https://api.openai.com/v1/audio/transcriptions',
        providerName: 'OpenAI',
    }),
);

router.post(
    '/groq/transcribe-audio',
    createTranscribeHandler({
        secretKey: SECRET_KEYS.GROQ,
        apiUrl: 'https://api.groq.com/openai/v1/audio/transcriptions',
        providerName: 'Groq',
    }),
);

router.post(
    '/mistral/transcribe-audio',
    createTranscribeHandler({
        secretKey: SECRET_KEYS.MISTRALAI,
        apiUrl: 'https://api.mistral.ai/v1/audio/transcriptions',
        providerName: 'MistralAI',
    }),
);

router.post(
    '/zai/transcribe-audio',
    createTranscribeHandler({
        secretKey: SECRET_KEYS.ZAI,
        apiUrl: 'https://api.z.ai/api/paas/v4/audio/transcriptions',
        providerName: 'Z.AI',
    }),
);

router.post(
    '/chutes/transcribe-audio',
    asyncHandler(async (request, response) => {
        const uploadedFilePath = getUploadedFilePath(request);
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.CHUTES);

            if (!key) {
                console.warn('No Chutes key found');
                return response.sendStatus(400);
            }

            if (!uploadedFilePath) {
                console.warn('No audio file found');
                return response.sendStatus(400);
            }

            console.info('Processing audio file with Chutes', uploadedFilePath);
            const audioBuffer = await fs.promises.readFile(uploadedFilePath);
            const audioBase64 = audioBuffer.toString('base64');

            const result = await fetch(`https://${request.body.model}.chutes.ai/transcribe`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${key}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    audio_b64: audioBase64,
                }),
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('Chutes request failed', result.statusText, text);
                return response.status(500).send(text);
            }

            const data = (await result.json()) as Array<{ text?: string }>;
            console.debug('Chutes transcription response', data);

            if (!Array.isArray(data)) {
                console.warn('Chutes transcription response invalid', data);
                return response.sendStatus(500);
            }

            const fullText = data
                .map((chunk) => chunk.text || '')
                .join('')
                .trim();
            return response.json({ text: fullText });
        } catch (error) {
            console.error('Chutes transcription failed', error);
            return response.status(500).send('Internal server error');
        } finally {
            if (uploadedFilePath) {
                await fs.promises.unlink(uploadedFilePath).catch(() => {});
            }
        }
    }),
);
