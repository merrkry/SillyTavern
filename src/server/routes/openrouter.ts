import express from 'express';
import mime from 'mime-types';
import { OPENROUTER_HEADERS } from '../core/constants.js';
import { asyncHandler } from '../core/util.js';
import { readSecret, SECRET_KEYS } from './secrets.js';

export const router = express.Router();
const API_OPENROUTER = 'https://openrouter.ai/api/v1';

interface OpenRouterModel {
    id: string;
    name?: string;
    architecture?: {
        input_modalities?: string[];
        output_modalities?: string[];
    };
}

router.post(
    '/models/providers',
    asyncHandler(async (req, res) => {
        try {
            const { model } = req.body;
            const response = await fetch(`${API_OPENROUTER}/models/${model}/endpoints`, {
                method: 'GET',
                headers: {
                    Accept: 'application/json',
                },
            });

            if (!response.ok) {
                return res.json([]);
            }

            const data = (await response.json()) as {
                data?: { endpoints?: Array<{ provider_name?: string }> };
            };
            const endpoints = data?.data?.endpoints || [];
            const providerNames = endpoints.map((e) => e.provider_name);

            return res.json(providerNames);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

async function fetchModelsByModality<T = OpenRouterModel>(
    endpoint: string,
    inputModality: string,
    outputModality: string,
    mapFn?: ((model: OpenRouterModel) => T) | null,
): Promise<T[]> {
    const response = await fetch(
        `${API_OPENROUTER}${endpoint}?output_modalities=${encodeURIComponent(outputModality)}`,
        {
            method: 'GET',
            headers: { Accept: 'application/json' },
        },
    );

    if (!response.ok) {
        console.warn('OpenRouter API request failed', response.statusText);
        return [];
    }

    const data = (await response.json()) as { data?: OpenRouterModel[] };

    if (!Array.isArray(data?.data)) {
        console.warn('OpenRouter API response was not an array');
        return [];
    }

    const filtered = data.data
        .filter((m) => Array.isArray(m?.architecture?.input_modalities))
        .filter((m) => m.architecture!.input_modalities!.includes(inputModality))
        .filter((m) => Array.isArray(m?.architecture?.output_modalities))
        .filter((m) => m.architecture!.output_modalities!.includes(outputModality))
        .toSorted((a, b) => (a?.id && b?.id ? a.id.localeCompare(b.id) : 0));

    return typeof mapFn === 'function' ? filtered.map(mapFn) : (filtered as unknown as T[]);
}

router.post(
    '/models/multimodal',
    asyncHandler(async (_req, res) => {
        try {
            const models = await fetchModelsByModality('/models', 'image', 'text', (m) => m.id);
            return res.json(models);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

router.post(
    '/models/embedding',
    asyncHandler(async (_req, res) => {
        try {
            const models = await fetchModelsByModality('/models', 'text', 'embeddings', (m) => ({
                id: m.id,
                name: m.name,
            }));
            return res.json(models);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

router.post(
    '/models/image',
    asyncHandler(async (_req, res) => {
        try {
            const models = await fetchModelsByModality('/models', 'text', 'image', (m) => ({
                value: m.id,
                text: m.name || m.id,
            }));
            return res.json(models);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

router.post(
    '/credits',
    asyncHandler(async (req, res) => {
        try {
            const key = readSecret(req.user.directories, SECRET_KEYS.OPENROUTER);

            if (!key) {
                console.warn('OpenRouter API key not found');
                return res.sendStatus(400);
            }

            const response = await fetch(`${API_OPENROUTER}/credits`, {
                method: 'GET',
                headers: {
                    Accept: 'application/json',
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!response.ok) {
                console.warn('OpenRouter credits request failed', response.statusText);
                return res.sendStatus(500);
            }

            const data = (await response.json()) as {
                data?: { total_credits?: number; total_usage?: number };
            };
            const totalCredits = data.data?.total_credits ?? 0;
            const totalUsage = data.data?.total_usage ?? 0;
            const remaining = totalCredits - totalUsage;

            return res.json({ remaining, total_credits: totalCredits, total_usage: totalUsage });
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

router.post(
    '/image/generate',
    asyncHandler(async (req, res) => {
        try {
            const key = readSecret(req.user.directories, SECRET_KEYS.OPENROUTER);

            if (!key) {
                console.warn('OpenRouter API key not found');
                return res.status(400).json({ error: 'OpenRouter API key not found' });
            }

            console.debug('OpenRouter image generation request', req.body);

            const { model, prompt } = req.body;

            if (!model || !prompt) {
                return res.status(400).json({ error: 'Model and prompt are required' });
            }

            const response = await fetch(`${API_OPENROUTER}/chat/completions`, {
                method: 'POST',
                headers: {
                    ...OPENROUTER_HEADERS,
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${key}`,
                },
                body: JSON.stringify({
                    model,
                    messages: [
                        {
                            role: 'user',
                            content: prompt,
                        },
                    ],
                    modalities: ['image'],
                    image_config: {
                        aspect_ratio: req.body.aspect_ratio || '1:1',
                    },
                }),
            });

            if (!response.ok) {
                console.warn('OpenRouter image generation failed', await response.text());
                return res.sendStatus(500);
            }

            const data = (await response.json()) as {
                choices?: Array<{
                    message?: {
                        images?: Array<{ image_url?: { url?: string } }>;
                    };
                }>;
            };

            const imageUrl = data?.choices?.[0]?.message?.images?.[0]?.image_url?.url;

            if (!imageUrl) {
                console.warn('No image URL found in OpenRouter response', data);
                return res.sendStatus(500);
            }

            const [mimeType, base64Data] = /^data:(.*);base64,(.*)$/.exec(imageUrl)?.slice(1) || [];

            if (!mimeType || !base64Data) {
                console.warn('Invalid image data format', imageUrl);
                return res.sendStatus(500);
            }

            const result = {
                format: mime.extension(mimeType) || 'png',
                image: base64Data,
            };

            return res.json(result);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);
