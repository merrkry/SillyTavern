import express from 'express';
import { asyncHandler } from '../../../core/util.js';
import { readSecret, SECRET_KEYS } from '../../secrets.js';

export const multimodalModelsRouter = express.Router();

multimodalModelsRouter.post(
    '/pollinations',
    asyncHandler(async (_req, res) => {
        try {
            const response = await fetch('https://gen.pollinations.ai/models');

            if (!response.ok) {
                return res.json([]);
            }

            const data = (await response.json()) as Array<{ name?: string; input_modalities?: string[] }>;

            if (!Array.isArray(data)) {
                return res.json([]);
            }

            const models = data
                .filter((m) => Array.isArray(m?.input_modalities))
                .filter((m) => m.input_modalities!.includes('image'))
                .map((m) => m.name);
            return res.json(models);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

multimodalModelsRouter.post(
    '/aimlapi',
    asyncHandler(async (_req, res) => {
        try {
            const response = await fetch('https://api.aimlapi.com/v1/models');

            if (!response.ok) {
                return res.json([]);
            }

            const data = (await response.json()) as { data?: Array<{ id?: string; features?: string[] }> };

            if (!Array.isArray(data?.data)) {
                return res.json([]);
            }

            const models = data.data
                .filter((m) => m?.features?.includes('openai/chat-completion.vision'))
                .map((m) => m.id);
            return res.json(models);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

multimodalModelsRouter.post(
    '/nanogpt',
    asyncHandler(async (_req, res) => {
        try {
            const response = await fetch('https://nano-gpt.com/api/v1/models?detailed=true');

            if (!response.ok) {
                return res.json([]);
            }

            const data = (await response.json()) as {
                data?: Array<{ id?: string; capabilities?: { vision?: boolean } }>;
            };

            if (!Array.isArray(data?.data)) {
                return res.json([]);
            }

            const models = data.data.filter((m) => m?.capabilities?.vision).map((m) => m.id);
            return res.json(models);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

multimodalModelsRouter.post(
    '/electronhub',
    asyncHandler(async (_req, res) => {
        try {
            const response = await fetch('https://api.electronhub.ai/v1/models');

            if (!response.ok) {
                return res.json([]);
            }

            const data = (await response.json()) as { data?: Array<{ id?: string; metadata?: { vision?: boolean } }> };
            const models = Array.isArray(data?.data)
                ? data.data.filter((m) => m.metadata?.vision).map((m) => m.id)
                : [];
            return res.json(models);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

multimodalModelsRouter.post(
    '/chutes',
    asyncHandler(async (req, res) => {
        try {
            const key = readSecret(req.user.directories, SECRET_KEYS.CHUTES);

            if (!key) {
                return res.json([]);
            }

            const response = await fetch('https://llm.chutes.ai/v1/models', {
                headers: {
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!response.ok) {
                return res.json([]);
            }

            const modelsData = (await response.json()) as {
                object?: string;
                data?: Array<{ id: string; input_modalities?: string[] }>;
            };
            const models = Array.isArray(modelsData?.data)
                ? modelsData.data.filter((m) => m.input_modalities?.includes('image')).map((m) => m.id)
                : [];
            return res.json(models);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

multimodalModelsRouter.post(
    '/mistral',
    asyncHandler(async (req, res) => {
        try {
            const key = readSecret(req.user.directories, SECRET_KEYS.MISTRALAI);

            if (!key) {
                return res.json([]);
            }

            const response = await fetch('https://api.mistral.ai/v1/models', {
                headers: {
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!response.ok) {
                return res.json([]);
            }

            const data = (await response.json()) as {
                data?: Array<{ id?: string; capabilities?: { vision?: boolean } }>;
            };
            const models = Array.isArray(data?.data)
                ? data.data.filter((m) => m.capabilities?.vision).map((m) => m.id)
                : [];
            return res.json(models);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

multimodalModelsRouter.post(
    '/xai',
    asyncHandler(async (req, res) => {
        try {
            const key = readSecret(req.user.directories, SECRET_KEYS.XAI);

            if (!key) {
                return res.json([]);
            }

            // xAI's /models endpoint doesn't return modality info, so we must use /language-models instead
            const response = await fetch('https://api.x.ai/v1/language-models', {
                headers: {
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!response.ok) {
                return res.json([]);
            }

            const data = (await response.json()) as {
                models?: Array<{ id: string; input_modalities?: string[] }>;
            };
            const models = Array.isArray(data?.models)
                ? data.models.filter((m) => m.input_modalities?.includes('image')).map((m) => m.id)
                : [];
            if (!models.includes('grok-4-0709')) {
                // The endpoint says it doesn't support images, but it does
                models.push('grok-4-0709');
            }
            return res.json(models);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

multimodalModelsRouter.post(
    '/moonshot',
    asyncHandler(async (req, res) => {
        try {
            const key = readSecret(req.user.directories, SECRET_KEYS.MOONSHOT);

            if (!key) {
                return res.json([]);
            }

            const response = await fetch('https://api.moonshot.ai/v1/models', {
                headers: {
                    Authorization: `Bearer ${key}`,
                },
            });

            if (!response.ok) {
                return res.json([]);
            }

            const data = (await response.json()) as { data?: Array<{ id?: string; supports_image_in?: boolean }> };
            const models = Array.isArray(data?.data)
                ? data.data.filter((m) => m.supports_image_in).map((m) => m.id)
                : [];
            return res.json(models);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

multimodalModelsRouter.post(
    '/workers_ai',
    asyncHandler(async (req, res) => {
        try {
            const key = readSecret(req.user.directories, SECRET_KEYS.WORKERS_AI);
            const accountId = String(req.body.workers_ai_account_id || '').trim();

            if (!key || !accountId) {
                return res.json([]);
            }

            const apiUrl = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/models/search?task=Text+Generation&per_page=1000`;
            const response = await fetch(apiUrl, {
                method: 'GET',
                headers: { Authorization: `Bearer ${key}` },
            });

            if (!response.ok) {
                return res.json([]);
            }

            const data = (await response.json()) as {
                result?: Array<{
                    name: string;
                    properties?: Array<{ property_id?: string; value?: string }>;
                }>;
            };
            const models = Array.isArray(data?.result)
                ? data.result
                      .filter(
                          (m) =>
                              Array.isArray(m.properties) &&
                              m.properties.some((p) => p.property_id === 'vision' && p.value === 'true'),
                      )
                      .map((m) => m.name)
                : [];
            return res.json(models);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);
