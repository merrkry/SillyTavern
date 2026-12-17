import { Buffer } from 'node:buffer';
import express from 'express';
import mime from 'mime-types';
import { AIMLAPI_HEADERS } from '../../core/constants.js';
import { asyncHandler } from '../../core/util.js';
import { readSecret, SECRET_KEYS } from '../secrets.js';

export const togetherRouter = express.Router();

togetherRouter.post(
    '/models',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.TOGETHERAI);

            if (!key) {
                console.warn('TogetherAI key not found.');
                return response.sendStatus(400);
            }

            const modelsResponse = await fetch('https://api.together.xyz/api/models', {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!modelsResponse.ok) {
                console.warn('TogetherAI returned an error.');
                return response.sendStatus(500);
            }

            const data = await modelsResponse.json();

            if (!Array.isArray(data)) {
                console.warn('TogetherAI returned invalid data.');
                return response.sendStatus(500);
            }

            const models = data
                .filter((x: { type?: string }) => x.type === 'image')
                .map((x: { id: string; display_name: string }) => ({ value: x.id, text: x.display_name }));

            return response.send(models);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

togetherRouter.post(
    '/generate',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.TOGETHERAI);

            if (!key) {
                console.warn('TogetherAI key not found.');
                return response.sendStatus(400);
            }

            console.debug('TogetherAI request:', request.body);

            const result = await fetch('https://api.together.xyz/v1/images/generations', {
                method: 'POST',
                body: JSON.stringify({
                    prompt: request.body.prompt,
                    negative_prompt: request.body.negative_prompt,
                    height: request.body.height,
                    width: request.body.width,
                    model: request.body.model,
                    steps: request.body.steps,
                    n: 1,
                    // Limited to 10000 on playground, works fine with more.
                    seed: request.body.seed >= 0 ? request.body.seed : Math.floor(Math.random() * 10_000_000),
                }),
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!result.ok) {
                console.warn('TogetherAI returned an error.', { body: await result.text() });
                return response.sendStatus(500);
            }

            const data = (await result.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
            console.debug('TogetherAI response:', data);

            const choice = data?.data?.[0];
            if (!choice) {
                console.warn('TogetherAI returned no image data.');
                return response.sendStatus(500);
            }

            let b64_json = choice.b64_json;

            if (!b64_json) {
                if (!choice.url) {
                    console.warn('TogetherAI returned neither base64 data nor URL.');
                    return response.sendStatus(500);
                }
                const imageResponse = await fetch(choice.url);
                if (!imageResponse.ok) {
                    console.warn('TogetherAI image URL fetch failed.', imageResponse.status, imageResponse.statusText);
                    return response.sendStatus(500);
                }
                const buffer = await imageResponse.arrayBuffer();
                b64_json = Buffer.from(buffer).toString('base64');
            }

            return response.send({ format: 'jpg', data: b64_json });
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

export const pollinationsRouter = express.Router();

pollinationsRouter.post(
    '/models',
    asyncHandler(async (_request, response) => {
        try {
            const modelsUrl = new URL('https://gen.pollinations.ai/image/models');
            const result = await fetch(modelsUrl);

            if (!result.ok) {
                console.warn('Pollinations returned an error.', result.status, result.statusText);
                throw new Error('Pollinations request failed.');
            }

            const data = await result.json();

            if (!Array.isArray(data)) {
                console.warn('Pollinations returned invalid data.');
                throw new Error('Pollinations request failed.');
            }

            const models = data.map((x: { name: string }) => ({ value: x.name, text: x.name }));
            return response.send(models);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

pollinationsRouter.post(
    '/generate',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.POLLINATIONS);
            if (!key) {
                console.warn('Pollinations API key not found.');
                return response.sendStatus(400);
            }

            const promptUrl = new URL(
                `https://gen.pollinations.ai/image/${encodeURIComponent(String(request.body.prompt ?? ''))}`,
            );
            const params = new URLSearchParams({
                model: String(request.body.model),
                negative_prompt: String(request.body.negative_prompt),
                seed: String(request.body.seed >= 0 ? request.body.seed : Math.floor(Math.random() * 10_000_000)),
                width: String(request.body.width ?? 1024),
                height: String(request.body.height ?? 1024),
            });
            if (request.body.enhance) {
                params.set('enhance', String(true));
            }
            promptUrl.search = params.toString();

            console.info('Pollinations request URL:', promptUrl.toString());

            const result = await fetch(promptUrl, {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('Pollinations returned an error.', text);
                throw new Error('Pollinations request failed.');
            }

            const format = result.headers.get('Content-Type')?.toString() || 'image/jpeg';
            const buffer = await result.arrayBuffer();
            return response.send({
                image: Buffer.from(buffer).toString('base64'),
                format: mime.extension(format) || 'jpg',
            });
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

export const stabilityRouter = express.Router();

stabilityRouter.post(
    '/generate',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.STABILITY);

            if (!key) {
                console.warn('Stability AI key not found.');
                return response.sendStatus(400);
            }

            const { payload, model } = request.body as { payload?: Record<string, unknown>; model?: string };

            console.debug('Stability AI request:', model, payload);

            const formData = new FormData();
            for (const [entryKey, value] of Object.entries(payload ?? {})) {
                if (value !== undefined) {
                    formData.append(entryKey, String(value));
                }
            }

            let apiUrl: string;
            switch (model) {
                case 'stable-image-ultra':
                    apiUrl = 'https://api.stability.ai/v2beta/stable-image/generate/ultra';
                    break;
                case 'stable-image-core':
                    apiUrl = 'https://api.stability.ai/v2beta/stable-image/generate/core';
                    break;
                case 'stable-diffusion-3':
                    apiUrl = 'https://api.stability.ai/v2beta/stable-image/generate/sd3';
                    break;
                default:
                    throw new Error('Invalid Stability AI model selected');
            }

            const result = await fetch(apiUrl, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${key}`,
                    Accept: 'image/*',
                },
                body: formData,
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('Stability AI returned an error.', result.status, result.statusText, text);
                return response.sendStatus(500);
            }

            const buffer = await result.arrayBuffer();
            return response.send(Buffer.from(buffer).toString('base64'));
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

export const huggingfaceRouter = express.Router();

huggingfaceRouter.post(
    '/generate',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.HUGGINGFACE);

            if (!key) {
                console.warn('Hugging Face key not found.');
                return response.sendStatus(400);
            }

            console.debug('Hugging Face request:', request.body);

            const result = await fetch(`https://api-inference.huggingface.co/models/${request.body.model}`, {
                method: 'POST',
                body: JSON.stringify({
                    inputs: request.body.prompt,
                }),
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!result.ok) {
                console.warn('Hugging Face returned an error.');
                return response.sendStatus(500);
            }

            const buffer = await result.arrayBuffer();
            return response.send({
                image: Buffer.from(buffer).toString('base64'),
            });
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

export const electronhubRouter = express.Router();

electronhubRouter.post(
    '/models',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.ELECTRONHUB);

            if (!key) {
                console.warn('Electron Hub key not found.');
                return response.sendStatus(400);
            }

            const modelsResponse = await fetch('https://api.electronhub.ai/v1/models', {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${key}`,
                    'Content-Type': 'application/json',
                },
            });

            if (!modelsResponse.ok) {
                console.warn('Electron Hub returned an error.');
                return response.sendStatus(500);
            }

            const data = (await modelsResponse.json()) as {
                data?: Array<{ id: string; name: string; endpoints?: string[]; [key: string]: unknown }>;
            };

            if (!Array.isArray(data?.data)) {
                console.warn('Electron Hub returned invalid data.');
                return response.sendStatus(500);
            }

            const models = data.data
                .filter((x) => x && Array.isArray(x.endpoints) && x.endpoints.includes('/v1/images/generations'))
                .map((x) => ({ ...x, value: x.id, text: x.name }));
            return response.send(models);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

electronhubRouter.post(
    '/generate',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.ELECTRONHUB);

            if (!key) {
                console.warn('Electron Hub key not found.');
                return response.sendStatus(400);
            }

            const bodyParams: Record<string, unknown> = {
                model: request.body.model,
                prompt: request.body.prompt,
                response_format: 'b64_json',
            };

            if (request.body.size) {
                bodyParams.size = request.body.size;
            }

            if (request.body.quality) {
                bodyParams.quality = request.body.quality;
            }

            console.debug('Electron Hub request:', bodyParams);

            const result = await fetch('https://api.electronhub.ai/v1/images/generations', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${key}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(bodyParams),
            });

            if (!result.ok) {
                const errorText = await result.text();
                console.warn('Electron Hub returned an error.', result.status, result.statusText, errorText);
                return response.sendStatus(500);
            }

            const data = (await result.json()) as { data?: Array<{ b64_json?: string }> };
            const image = data?.data?.[0]?.b64_json;

            if (!image) {
                console.warn('Electron Hub returned invalid data.');
                return response.sendStatus(500);
            }

            return response.send({ image });
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

electronhubRouter.post(
    '/sizes',
    asyncHandler(async (request, response) => {
        try {
            const result = await fetch(`https://api.electronhub.ai/v1/models/${request.body.model}`, {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json',
                },
            });

            if (!result.ok) {
                console.warn('Electron Hub returned an error.');
                return response.sendStatus(500);
            }

            const data = (await result.json()) as { sizes?: unknown };
            const sizes = data.sizes;

            if (!sizes) {
                console.warn('Electron Hub returned invalid data.');
                return response.sendStatus(500);
            }

            return response.send({ sizes });
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

export const chutesRouter = express.Router();

chutesRouter.post(
    '/models',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.CHUTES);

            if (!key) {
                console.warn('Chutes key not found.');
                return response.sendStatus(400);
            }

            const modelsResponse = await fetch(
                'https://api.chutes.ai/chutes/?template=diffusion&include_public=true&limit=999',
                {
                    method: 'GET',
                    headers: {
                        Authorization: `Bearer ${key}`,
                        'Content-Type': 'application/json',
                    },
                },
            );

            if (!modelsResponse.ok) {
                console.warn('Chutes returned an error.');
                return response.sendStatus(500);
            }

            const chutesData = (await modelsResponse.json()) as { items: Array<{ name: string }> };
            const models = chutesData.items
                .map((x) => ({ value: x.name, text: x.name }))
                .toSorted((a, b) => a.text.localeCompare(b.text));
            return response.send(models);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

chutesRouter.post(
    '/generate',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.CHUTES);

            if (!key) {
                console.warn('Chutes key not found.');
                return response.sendStatus(400);
            }

            const bodyParams = {
                model: request.body.model,
                prompt: request.body.prompt,
                negative_prompt: request.body.negative_prompt,
                guidance_scale: request.body.guidance_scale || 7.0,
                width: request.body.width || 1024,
                height: request.body.height || 1024,
                num_inference_steps: request.body.steps || 10,
            };

            console.debug('Chutes request:', bodyParams);

            const result = await fetch('https://image.chutes.ai/generate', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${key}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(bodyParams),
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('Chutes returned an error:', text);
                return response.sendStatus(500);
            }

            const buffer = await result.arrayBuffer();
            const base64 = Buffer.from(buffer).toString('base64');

            return response.send({ image: base64 });
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

export const nanogptRouter = express.Router();

nanogptRouter.post(
    '/models',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.NANOGPT);

            if (!key) {
                console.warn('NanoGPT key not found.');
                return response.sendStatus(400);
            }

            const modelsResponse = await fetch('https://nano-gpt.com/api/models', {
                method: 'GET',
                headers: {
                    'x-api-key': key,
                    'Content-Type': 'application/json',
                },
            });

            if (!modelsResponse.ok) {
                console.warn('NanoGPT returned an error.');
                return response.sendStatus(500);
            }

            const data = (await modelsResponse.json()) as {
                models?: { image?: Record<string, { model: string; name: string }> };
            };
            const imageModels = data?.models?.image;

            if (!imageModels || typeof imageModels !== 'object') {
                console.warn('NanoGPT returned invalid data.');
                return response.sendStatus(500);
            }

            const models = Object.values(imageModels).map((x) => ({ value: x.model, text: x.name }));
            return response.send(models);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

nanogptRouter.post(
    '/generate',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.NANOGPT);

            if (!key) {
                console.warn('NanoGPT key not found.');
                return response.sendStatus(400);
            }

            console.debug('NanoGPT request:', request.body);

            const result = await fetch('https://nano-gpt.com/api/generate-image', {
                method: 'POST',
                body: JSON.stringify(request.body),
                headers: {
                    'x-api-key': key,
                    'Content-Type': 'application/json',
                },
            });

            if (!result.ok) {
                console.warn('NanoGPT returned an error.');
                return response.sendStatus(500);
            }

            const data = (await result.json()) as { data?: Array<{ b64_json?: string }> };

            const image = data?.data?.[0]?.b64_json;
            if (!image) {
                console.warn('NanoGPT returned invalid data.');
                return response.sendStatus(500);
            }

            return response.send({ image });
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

export const xaiRouter = express.Router();

xaiRouter.post(
    '/generate',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.XAI);

            if (!key) {
                console.warn('xAI key not found.');
                return response.sendStatus(400);
            }

            const requestBody = {
                prompt: request.body.prompt,
                model: request.body.model,
                aspect_ratio: request.body.aspect_ratio,
                resolution: request.body.resolution,
                response_format: 'b64_json',
            };

            console.debug('xAI request:', requestBody);

            const result = await fetch('https://api.x.ai/v1/images/generations', {
                method: 'POST',
                body: JSON.stringify(requestBody),
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!result.ok) {
                const text = await result.text();
                console.warn('xAI returned an error.', text);
                return response.sendStatus(500);
            }

            const data = (await result.json()) as { data?: Array<{ b64_json?: string }> };

            // Can either be a base64 buffer (always JPEG) or a data URL (with MIME type)
            const encodedImage = String(data?.data?.[0]?.b64_json || '');
            if (!encodedImage) {
                console.warn('xAI returned invalid data.');
                return response.sendStatus(500);
            }

            const dataUrlMatch = encodedImage.match(/^data:(.+);base64,(.+)$/);
            const mimeType = dataUrlMatch?.[1] || 'image/jpeg';
            const format = mime.extension(mimeType) || 'jpg';
            const image = dataUrlMatch?.[2] || encodedImage;

            return response.send({ image, format });
        } catch (error) {
            console.error('Error communicating with xAI', error);
            return response.sendStatus(500);
        }
    }),
);

export const aimlapiRouter = express.Router();

aimlapiRouter.post(
    '/models',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.AIMLAPI);

            if (!key) {
                console.warn('AI/ML API key not found.');
                return response.sendStatus(400);
            }

            const modelsResponse = await fetch('https://api.aimlapi.com/v1/models', {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!modelsResponse.ok) {
                console.warn('AI/ML API returned an error.');
                return response.sendStatus(500);
            }

            const data = (await modelsResponse.json()) as {
                data?: Array<{ id: string; type?: string; info?: { name?: string } }>;
            };
            const models = (data.data || [])
                .filter(
                    (model) =>
                        model.type === 'image' && model.id !== 'triposr' && model.id !== 'flux/dev/image-to-image',
                )
                .map((model) => ({
                    value: model.id,
                    text: model.info?.name || model.id,
                }));

            return response.send({ data: models });
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

aimlapiRouter.post(
    '/generate-image',
    asyncHandler(async (req, res) => {
        try {
            const key = readSecret(req.user.directories, SECRET_KEYS.AIMLAPI);
            if (!key) return res.sendStatus(400);

            console.debug('AI/ML API image request:', req.body);

            const apiRes = await fetch('https://api.aimlapi.com/v1/images/generations', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                    ...AIMLAPI_HEADERS,
                },
                body: JSON.stringify(req.body),
            });
            if (!apiRes.ok) {
                const err = await apiRes.text();
                return res.status(500).send(err);
            }

            const data = (await apiRes.json()) as {
                images?: Array<{ b64_json?: string; base64?: string; url?: string }>;
                data?: Array<{ b64_json?: string; base64?: string; url?: string }>;
            };

            const imgObj = Array.isArray(data.images) ? data.images[0] : data.data?.[0];
            if (!imgObj) return res.status(500).send('No image returned');

            let base64: string;
            if (imgObj.b64_json || imgObj.base64) {
                base64 = (imgObj.b64_json || imgObj.base64) as string;
            } else if (imgObj.url) {
                const blobRes = await fetch(imgObj.url);
                if (!blobRes.ok) throw new Error('Failed to fetch image URL');
                const buffer = await blobRes.arrayBuffer();
                base64 = Buffer.from(buffer).toString('base64');
            } else {
                throw new Error('Unsupported image format');
            }

            return res.json({ format: 'png', data: base64 });
        } catch (e) {
            console.error(e);
            return res.status(500).send('Internal error');
        }
    }),
);

export const workersaiRouter = express.Router();

workersaiRouter.post(
    '/models',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.WORKERS_AI);

            if (!key) {
                console.warn('Cloudflare Workers AI API key not found.');
                return response.sendStatus(400);
            }

            const accountId = String(request.body.account_id || '').trim();
            if (!accountId) {
                console.warn('Cloudflare Workers AI Account ID not found.');
                return response.sendStatus(400);
            }

            const apiUrl = new URL(
                `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/models/search`,
            );
            apiUrl.searchParams.set('task', 'Text-to-Image');
            apiUrl.searchParams.set('per_page', '1000');
            const result = await fetch(apiUrl, {
                method: 'GET',
                headers: {
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!result.ok) {
                console.warn('Cloudflare Workers AI returned an error.', result.statusText);
                return response.sendStatus(500);
            }

            const data = (await result.json()) as { success?: boolean; result?: Array<{ name: string }> };

            if (!data.success || !Array.isArray(data.result)) {
                console.warn('Cloudflare Workers AI returned invalid data.');
                return response.sendStatus(500);
            }

            const models = data.result.map((x) => ({ value: x.name, text: x.name }));
            return response.send(models);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

workersaiRouter.post(
    '/generate',
    asyncHandler(async (request, response) => {
        try {
            const key = readSecret(request.user.directories, SECRET_KEYS.WORKERS_AI);

            if (!key) {
                console.warn('Cloudflare Workers AI API key not found.');
                return response.sendStatus(400);
            }

            const accountId = String(request.body.account_id || '').trim();
            if (!accountId) {
                console.warn('Cloudflare Workers AI Account ID not found.');
                return response.sendStatus(400);
            }

            const model = String(request.body.model || '').trim();
            if (!model) {
                console.warn('Cloudflare Workers AI model not specified.');
                return response.sendStatus(400);
            }

            const apiUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;

            const rawBody: Record<string, unknown> = {
                prompt: request.body.prompt,
                negative_prompt: request.body.negative_prompt || undefined,
                width: request.body.width ? Number(request.body.width) : undefined,
                height: request.body.height ? Number(request.body.height) : undefined,
                num_steps: request.body.steps ? Number(request.body.steps) : undefined,
                guidance: request.body.scale ? Number(request.body.scale) : undefined,
                seed: request.body.seed >= 0 ? Number(request.body.seed) : undefined,
            };

            const body: Record<string, unknown> = {};
            for (const [prop, val] of Object.entries(rawBody)) {
                if (val !== undefined) {
                    body[prop] = val;
                }
            }

            console.debug('Cloudflare Workers AI request:', model, body);

            const apiRequest: RequestInit = {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${key}`,
                },
            };

            if (/flux-2/.test(model)) {
                const formData = new FormData();
                for (const [entryKey, value] of Object.entries(body)) {
                    formData.append(entryKey, String(value));
                }
                apiRequest.body = formData;
            } else {
                apiRequest.headers = {
                    Authorization: `Bearer ${key}`,
                    'Content-Type': 'application/json',
                };
                apiRequest.body = JSON.stringify(body);
            }

            const result = await fetch(apiUrl, apiRequest);
            if (!result.ok) {
                const text = await result.text();
                console.warn('Cloudflare Workers AI returned an error.', result.status, result.statusText, text);
                return response.status(500).send(text);
            }

            const contentType = result.headers.get('content-type') || '';

            // Partner models return JSON with base64 image
            if (contentType.includes('application/json')) {
                const data = (await result.json()) as { result?: { image?: string }; image?: string };
                const image = data?.result?.image || data?.image;
                if (!image) {
                    console.warn('Cloudflare Workers AI returned JSON without image data.');
                    return response.sendStatus(500);
                }
                return response.send({ format: 'png', image });
            }

            // Non-partner models return raw binary image data
            const buffer = await result.arrayBuffer();
            return response.send({ format: 'png', image: Buffer.from(buffer).toString('base64') });
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);
