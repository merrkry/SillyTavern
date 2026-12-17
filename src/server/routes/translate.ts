import { translate as bingTranslate } from 'bing-translate-api';
import express from 'express';
import { Translator } from 'google-translate-api-x';
import { asyncHandler, getConfigValue, joinUrl, uuidv4 } from '../core/util.js';
import { readSecret, SECRET_KEYS } from './secrets.js';

const DEEPLX_URL_DEFAULT = 'http://127.0.0.1:1188/translate';
const ONERING_URL_DEFAULT = 'http://127.0.0.1:4990/translate';
const LINGVA_DEFAULT = 'https://lingva.ml/api/v1';

export const router = express.Router();

function getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

router.post(
    '/libre',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.LIBRE);
            const url = readSecret(request.user.directories, SECRET_KEYS.LIBRE_URL);

            if (!url) {
                console.warn('LibreTranslate URL is not configured.');
                return response.sendStatus(400);
            }

            let lang = String(request.body.lang ?? '');
            if (lang === 'zh-CN') {
                lang = 'zh';
            } else if (lang === 'zh-TW') {
                lang = 'zt';
            } else if (lang === 'pt-BR' || lang === 'pt-PT') {
                lang = 'pt';
            }

            const text = String(request.body.text ?? '');

            if (!text || !lang) {
                return response.sendStatus(400);
            }

            console.debug(`Input text: ${text}`);

            const result = await fetch(url, {
                method: 'POST',
                body: JSON.stringify({
                    q: text,
                    source: 'auto',
                    target: lang,
                    format: 'text',
                    api_key: key,
                }),
                headers: { 'Content-Type': 'application/json' },
            });

            if (!result.ok) {
                const error = await result.text();
                console.warn('LibreTranslate error: ', result.statusText, error);
                return response.sendStatus(500);
            }

            const json = (await result.json()) as { translatedText?: string };
            console.debug(`Translated text: ${json.translatedText}`);

            return response.send(json.translatedText);
        } catch (error) {
            console.error(`Translation error: ${getErrorMessage(error)}`);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/google',
    asyncHandler(async (request, response) => {
        try {
            let lang = String(request.body.lang ?? '');
            if (lang === 'pt-BR') {
                lang = 'pt';
            }

            const text = String(request.body.text ?? '');

            if (!text || !lang) {
                return response.sendStatus(400);
            }

            console.debug(`Input text: ${text}`);

            const translator = new Translator({ to: lang, requestFunction: fetch });
            const translatedText = await translator.translate(text).then((result) => result.text);

            response.setHeader('Content-Type', 'text/plain; charset=utf-8');
            console.debug(`Translated text: ${translatedText}`);
            return response.send(translatedText);
        } catch (error) {
            console.error('Translation error', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/yandex',
    asyncHandler(async (request, response) => {
        try {
            let lang = String(request.body.lang ?? '');
            if (lang === 'pt-PT') {
                lang = 'pt';
            } else if (lang === 'zh-CN' || lang === 'zh-TW') {
                lang = 'zh';
            }

            const chunks = request.body.chunks;

            if (!Array.isArray(chunks) || !lang) {
                return response.sendStatus(400);
            }

            // Reconstruct original text to log
            let inputText = '';

            const params = new URLSearchParams();
            for (const chunk of chunks) {
                const chunkStr = String(chunk);
                params.append('text', chunkStr);
                inputText += chunkStr;
            }
            params.append('lang', lang);
            const ucid = uuidv4().replaceAll('-', '');

            console.debug(`Input text: ${inputText}`);

            const result = await fetch(
                `https://translate.yandex.net/api/v1/tr.json/translate?ucid=${ucid}&srv=android&format=text`,
                {
                    method: 'POST',
                    body: params,
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                    },
                },
            );

            if (!result.ok) {
                const error = await result.text();
                console.warn('Yandex error: ', result.statusText, error);
                return response.sendStatus(500);
            }

            const json = (await result.json()) as { text?: string[] };
            const translated = (json.text ?? []).join();
            console.debug(`Translated text: ${translated}`);

            return response.send(translated);
        } catch (error) {
            console.error(`Translation error: ${getErrorMessage(error)}`);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/lingva',
    asyncHandler(async (request, response) => {
        try {
            const secretUrl = readSecret(request.user.directories, SECRET_KEYS.LINGVA_URL);
            const baseUrl = secretUrl || LINGVA_DEFAULT;

            if (!secretUrl && baseUrl === LINGVA_DEFAULT) {
                console.warn('Lingva URL is using default value.', LINGVA_DEFAULT);
            }

            let lang = String(request.body.lang ?? '');
            if (lang === 'zh-CN' || lang === 'zh-TW') {
                lang = 'zh';
            } else if (lang === 'pt-BR' || lang === 'pt-PT') {
                lang = 'pt';
            }

            const text = String(request.body.text ?? '');

            if (!text || !lang) {
                return response.sendStatus(400);
            }

            console.debug(`Input text: ${text}`);

            const url = joinUrl(baseUrl, 'auto', lang, encodeURIComponent(text));
            const result = await fetch(url);

            if (!result.ok) {
                const error = await result.text();
                console.warn('Lingva error: ', result.statusText, error);
                return response.sendStatus(500);
            }

            const data = (await result.json()) as { translation?: string };
            console.debug(`Translated text: ${data.translation}`);
            return response.send(data.translation);
        } catch (error) {
            console.error('Translation error', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/deepl',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.DEEPL);

            if (!key) {
                console.warn('DeepL key is not configured.');
                return response.sendStatus(400);
            }

            let lang = String(request.body.lang ?? '');
            if (lang === 'zh-CN' || lang === 'zh-TW') {
                lang = 'ZH';
            }

            const text = String(request.body.text ?? '');
            const formality = String(getConfigValue('deepl.formality', 'default'));

            if (!text || !lang) {
                return response.sendStatus(400);
            }

            console.debug(`Input text: ${text}`);

            const params = new URLSearchParams();
            params.append('text', text);
            params.append('target_lang', lang);

            if (['de', 'fr', 'it', 'es', 'nl', 'ja', 'ru', 'pt-BR', 'pt-PT'].includes(lang)) {
                params.append('formality', formality);
            }

            const endpoint =
                request.body.endpoint === 'pro'
                    ? 'https://api.deepl.com/v2/translate'
                    : 'https://api-free.deepl.com/v2/translate';

            const result = await fetch(endpoint, {
                method: 'POST',
                body: params,
                headers: {
                    Accept: 'application/json',
                    Authorization: `DeepL-Auth-Key ${key}`,
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
            });

            if (!result.ok) {
                const error = await result.text();
                console.warn('DeepL error: ', result.statusText, error);
                return response.sendStatus(500);
            }

            const json = (await result.json()) as { translations?: Array<{ text?: string }> };
            const translatedText = json.translations?.[0]?.text ?? '';
            console.debug(`Translated text: ${translatedText}`);

            return response.send(translatedText);
        } catch (error) {
            console.error(`Translation error: ${getErrorMessage(error)}`);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/onering',
    asyncHandler(async (request, response) => {
        try {
            const secretUrl = readSecret(request.user.directories, SECRET_KEYS.ONERING_URL);
            const url = secretUrl || ONERING_URL_DEFAULT;

            if (!url) {
                console.warn('OneRing URL is not configured.');
                return response.sendStatus(400);
            }

            if (!secretUrl && url === ONERING_URL_DEFAULT) {
                console.info('OneRing URL is using default value.', ONERING_URL_DEFAULT);
            }

            const text = String(request.body.text ?? '');
            const fromLang = String(request.body.from_lang ?? '');
            const toLang = String(request.body.to_lang ?? '');

            if (!text || !fromLang || !toLang) {
                return response.sendStatus(400);
            }

            const params = new URLSearchParams();
            params.append('text', text);
            params.append('from_lang', fromLang);
            params.append('to_lang', toLang);

            console.debug(`Input text: ${text}`);

            const fetchUrl = new URL(url);
            fetchUrl.search = params.toString();

            const result = await fetch(fetchUrl, {
                method: 'GET',
            });

            if (!result.ok) {
                const error = await result.text();
                console.warn('OneRing error: ', result.statusText, error);
                return response.sendStatus(500);
            }

            const data = (await result.json()) as { result?: string };
            console.debug(`Translated text: ${data.result}`);

            return response.send(data.result);
        } catch (error) {
            console.error(`Translation error: ${getErrorMessage(error)}`);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/deeplx',
    asyncHandler(async (request, response) => {
        try {
            const secretUrl = readSecret(request.user.directories, SECRET_KEYS.DEEPLX_URL);
            const url = secretUrl || DEEPLX_URL_DEFAULT;

            if (!url) {
                console.warn('DeepLX URL is not configured.');
                return response.sendStatus(400);
            }

            if (!secretUrl && url === DEEPLX_URL_DEFAULT) {
                console.info('DeepLX URL is using default value.', DEEPLX_URL_DEFAULT);
            }

            const text = String(request.body.text ?? '');
            let lang = String(request.body.lang ?? '');
            if (lang === 'zh-CN' || lang === 'zh-TW') {
                lang = 'ZH';
            }

            if (!text || !lang) {
                return response.sendStatus(400);
            }

            console.debug(`Input text: ${text}`);

            const result = await fetch(url, {
                method: 'POST',
                body: JSON.stringify({
                    text,
                    source_lang: 'auto',
                    target_lang: lang,
                }),
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                },
            });

            if (!result.ok) {
                const error = await result.text();
                console.warn('DeepLX error: ', result.statusText, error);
                return response.sendStatus(500);
            }

            const json = (await result.json()) as { data?: string };
            console.debug(`Translated text: ${json.data}`);

            return response.send(json.data);
        } catch (error) {
            console.error(`DeepLX translation error: ${getErrorMessage(error)}`);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/bing',
    asyncHandler(async (request, response) => {
        try {
            const text = String(request.body.text ?? '');
            let lang = String(request.body.lang ?? '');

            if (lang === 'zh-CN') {
                lang = 'zh-Hans';
            } else if (lang === 'zh-TW') {
                lang = 'zh-Hant';
            } else if (lang === 'pt-BR') {
                lang = 'pt';
            }

            if (!text || !lang) {
                return response.sendStatus(400);
            }

            console.debug(`Input text: ${text}`);

            const result = await bingTranslate(text, null, lang);
            const translatedText = result?.translation;
            console.debug(`Translated text: ${translatedText}`);
            return response.send(translatedText);
        } catch (error) {
            console.error('Translation error', error);
            return response.sendStatus(500);
        }
    }),
);
