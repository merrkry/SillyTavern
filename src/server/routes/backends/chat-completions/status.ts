import type { Request, Response } from 'express';
import {
    AIMLAPI_HEADERS,
    CHAT_COMPLETION_SOURCES,
    OPENROUTER_HEADERS,
    POLLINATIONS_ENDPOINT,
    SILICONFLOW_ENDPOINT,
} from '../../../core/constants.js';
import { color, getConfigValue, joinUrl, mergeObjectWithYaml, trimTrailingSlash } from '../../../core/util.js';
import { readSecret, SECRET_KEYS } from '../../secrets.js';
import { fetchGoogleModels, GoogleModelsHttpError } from '../google-models.js';
import {
    API_AIMLAPI,
    API_CHUTES,
    API_COHERE_V1,
    API_DEEPSEEK,
    API_ELECTRONHUB,
    API_GROQ,
    API_MAKERSUITE,
    API_MISTRAL,
    API_MOONSHOT,
    API_NANOGPT,
    API_OPENAI,
    API_OPENROUTER,
    API_SILICONFLOW,
    API_SILICONFLOW_CN,
    API_WORKERS_AI,
    API_XAI,
} from './helpers.js';

export async function handleStatusRequest(request: Request, statusResponse: Response): Promise<Response | undefined> {
    try {
        if (!request.body) return statusResponse.sendStatus(400);

        const source = request.body.chat_completion_source;
        let apiUrl = '';
        let apiKey = '';
        let headers: Record<string, string> = {};
        let queryParams: Record<string, string> = {};

        if (source === CHAT_COMPLETION_SOURCES.OPENAI) {
            apiUrl = new URL(request.body.reverse_proxy || API_OPENAI).toString();
            apiKey = request.body.reverse_proxy
                ? String(request.body.proxy_password ?? '')
                : readSecret(request.user.directories, SECRET_KEYS.OPENAI, request.body.secret_id);
        } else if (source === CHAT_COMPLETION_SOURCES.OPENROUTER) {
            apiUrl = API_OPENROUTER;
            apiKey = readSecret(request.user.directories, SECRET_KEYS.OPENROUTER, request.body.secret_id);
            headers = { ...OPENROUTER_HEADERS };
        } else if (source === CHAT_COMPLETION_SOURCES.MISTRALAI) {
            apiUrl = new URL(request.body.reverse_proxy || API_MISTRAL).toString();
            apiKey = request.body.reverse_proxy
                ? String(request.body.proxy_password ?? '')
                : readSecret(request.user.directories, SECRET_KEYS.MISTRALAI, request.body.secret_id);
        } else if (source === CHAT_COMPLETION_SOURCES.CUSTOM) {
            apiUrl = String(request.body.custom_url ?? '');
            apiKey = readSecret(request.user.directories, SECRET_KEYS.CUSTOM, request.body.secret_id);
            mergeObjectWithYaml(headers, request.body.custom_include_headers);
        } else if (source === CHAT_COMPLETION_SOURCES.COHERE) {
            apiUrl = API_COHERE_V1;
            apiKey = readSecret(request.user.directories, SECRET_KEYS.COHERE, request.body.secret_id);
        } else if (source === CHAT_COMPLETION_SOURCES.CHUTES) {
            apiUrl = API_CHUTES;
            apiKey = readSecret(request.user.directories, SECRET_KEYS.CHUTES, request.body.secret_id);
        } else if (source === CHAT_COMPLETION_SOURCES.ELECTRONHUB) {
            apiUrl = API_ELECTRONHUB;
            apiKey = readSecret(request.user.directories, SECRET_KEYS.ELECTRONHUB, request.body.secret_id);
        } else if (source === CHAT_COMPLETION_SOURCES.NANOGPT) {
            apiUrl = API_NANOGPT;
            apiKey = readSecret(request.user.directories, SECRET_KEYS.NANOGPT, request.body.secret_id);
            queryParams = { detailed: 'true' };
        } else if (source === CHAT_COMPLETION_SOURCES.DEEPSEEK) {
            apiUrl = new URL(request.body.reverse_proxy || API_DEEPSEEK.replace('/beta', '')).toString();
            apiKey = request.body.reverse_proxy
                ? String(request.body.proxy_password ?? '')
                : readSecret(request.user.directories, SECRET_KEYS.DEEPSEEK, request.body.secret_id);
        } else if (source === CHAT_COMPLETION_SOURCES.XAI) {
            apiUrl = new URL(request.body.reverse_proxy || API_XAI).toString();
            apiKey = request.body.reverse_proxy
                ? String(request.body.proxy_password ?? '')
                : readSecret(request.user.directories, SECRET_KEYS.XAI, request.body.secret_id);
        } else if (source === CHAT_COMPLETION_SOURCES.AIMLAPI) {
            apiUrl = API_AIMLAPI;
            apiKey = readSecret(request.user.directories, SECRET_KEYS.AIMLAPI, request.body.secret_id);
            headers = { ...AIMLAPI_HEADERS };
        } else if (source === CHAT_COMPLETION_SOURCES.POLLINATIONS) {
            const isAnonymous = request.body.pollinations_endpoint === POLLINATIONS_ENDPOINT.ANONYMOUS;
            apiUrl = 'https://gen.pollinations.ai/text';
            apiKey = isAnonymous
                ? 'anonymous'
                : readSecret(request.user.directories, SECRET_KEYS.POLLINATIONS, request.body.secret_id);
        } else if (source === CHAT_COMPLETION_SOURCES.GROQ) {
            apiUrl = API_GROQ;
            apiKey = readSecret(request.user.directories, SECRET_KEYS.GROQ, request.body.secret_id);
        } else if (source === CHAT_COMPLETION_SOURCES.MOONSHOT) {
            apiUrl = new URL(request.body.reverse_proxy || API_MOONSHOT).toString();
            apiKey = request.body.reverse_proxy
                ? String(request.body.proxy_password ?? '')
                : readSecret(request.user.directories, SECRET_KEYS.MOONSHOT, request.body.secret_id);
        } else if (source === CHAT_COMPLETION_SOURCES.FIREWORKS) {
            return await handleFireworksStatus(request, statusResponse);
        } else if (source === CHAT_COMPLETION_SOURCES.MAKERSUITE) {
            return await handleMakerSuiteStatus(request, statusResponse);
        } else if (source === CHAT_COMPLETION_SOURCES.AZURE_OPENAI) {
            return await handleAzureStatus(request, statusResponse);
        } else if (source === CHAT_COMPLETION_SOURCES.SILICONFLOW) {
            apiUrl =
                request.body.siliconflow_endpoint === SILICONFLOW_ENDPOINT.CN ? API_SILICONFLOW_CN : API_SILICONFLOW;
            apiKey = readSecret(request.user.directories, SECRET_KEYS.SILICONFLOW, request.body.secret_id);
            queryParams = { type: 'text', sub_type: 'chat' };
        } else if (source === CHAT_COMPLETION_SOURCES.WORKERS_AI) {
            return await handleWorkersAIStatus(request, statusResponse);
        } else {
            console.warn('This chat completion source is not supported yet.');
            return statusResponse.status(400).send({ error: true });
        }

        if (!apiKey && !request.body.reverse_proxy && source !== CHAT_COMPLETION_SOURCES.CUSTOM) {
            console.warn('Chat Completion API key is missing.');
            return statusResponse.status(400).send({ error: true });
        }

        const modelsUrl = new URL(joinUrl(apiUrl, '/models'));
        for (const [key, value] of Object.entries(queryParams)) {
            modelsUrl.searchParams.append(key, value);
        }

        const response = await fetch(modelsUrl, {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                ...headers,
            },
        });

        if (response.ok) {
            let data = (await response.json()) as any;

            if (source === CHAT_COMPLETION_SOURCES.POLLINATIONS && Array.isArray(data)) {
                data = { data: data.map((model: any) => ({ id: model.name, ...model })) };
            }

            if (source === CHAT_COMPLETION_SOURCES.CHUTES && Array.isArray(data?.data)) {
                data.data = data.data
                    .filter((model: any) => model?.id)
                    .map((model: any) => {
                        if (model.pricing?.prompt !== undefined && model.pricing?.completion !== undefined) {
                            return {
                                ...model,
                                pricing: {
                                    ...model.pricing,
                                    input: model.pricing.prompt,
                                    output: model.pricing.completion,
                                },
                            };
                        }
                        return model;
                    });
            }

            if (source === CHAT_COMPLETION_SOURCES.COHERE && Array.isArray(data?.models)) {
                data.data = data.models.map((model: any) => ({ id: model.name, ...model }));
            }

            statusResponse.send(data);

            if (source === CHAT_COMPLETION_SOURCES.OPENROUTER && Array.isArray(data?.data)) {
                const models: Record<string, { tokens_per_dollar: string; context_length: unknown }> = {};

                for (const model of data.data) {
                    const contextLength = model.context_length;
                    const tokensDollar = Number(1 / (1000 * model.pricing?.prompt));
                    const tokensRounded = (Math.round(tokensDollar * 1000) / 1000).toFixed(0);
                    models[String(model.id)] = {
                        tokens_per_dollar: `${tokensRounded}k`,
                        context_length: contextLength,
                    };
                }

                console.info('Available OpenRouter models:', models);
            } else if (source === CHAT_COMPLETION_SOURCES.MISTRALAI) {
                console.info(data?.data);
            } else {
                const models = data?.data;

                if (Array.isArray(models)) {
                    const modelIds = models
                        .filter((x: unknown): x is { id: string } => Boolean(x && typeof x === 'object'))
                        .map((x) => x.id)
                        .toSorted();
                    console.info('Available models:', modelIds);
                } else {
                    console.warn('Chat Completion endpoint did not return a list of models.');
                }
            }
            return;
        }

        console.error('Chat Completion status check failed. Either Access Token is incorrect or API endpoint is down.');
        return statusResponse.send({ error: true, data: { data: [] } });
    } catch (e) {
        console.error(e);

        if (!statusResponse.headersSent) {
            return statusResponse.send({ error: true });
        }
        statusResponse.end();
        return;
    }
}

async function handleFireworksStatus(request: Request, statusResponse: Response): Promise<Response> {
    const apiKey = readSecret(request.user.directories, SECRET_KEYS.FIREWORKS, request.body.secret_id);
    const modelsUrl =
        'https://api.fireworks.ai/v1/accounts/fireworks/models?filter=supports_serverless%3Dtrue&pageSize=200';

    try {
        const response = await fetch(modelsUrl, {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${apiKey}`,
            },
        });

        if (response.ok) {
            const data = (await response.json()) as { models?: any[] };
            const models = Array.isArray(data?.models)
                ? data.models
                      .filter((m) => m?.contextLength > 0 && m?.kind !== 'EMBEDDING_MODEL')
                      .map((m) => ({
                          id: String(m.name),
                          name: String(m.displayName ?? ''),
                          context_length: m.contextLength,
                          supports_tools: m.supportsTools,
                          supports_image_input: m.supportsImageInput,
                      }))
                : [];

            const fastRouters: Record<string, string> = {
                'accounts/fireworks/models/glm-5p2': 'accounts/fireworks/routers/glm-5p2-fast',
                'accounts/fireworks/models/kimi-k2p6': 'accounts/fireworks/routers/kimi-k2p6-fast',
                'accounts/fireworks/models/kimi-k2p7-code': 'accounts/fireworks/routers/kimi-k2p7-code-fast',
                'accounts/fireworks/models/kimi-k3': 'accounts/fireworks/routers/kimi-k3-fast',
            };

            for (const [standardId, fastId] of Object.entries(fastRouters)) {
                const standard = models.find((m) => m.id === standardId);
                if (standard) {
                    models.push({
                        ...standard,
                        id: fastId,
                        name: `${standard.name} (fast)`,
                    });
                }
            }

            console.debug(
                'Available Fireworks models:',
                models.map((m) => m.id),
            );
            return statusResponse.send({ data: models });
        }

        console.warn('Fireworks models endpoint failed:', response.status, response.statusText);
        return statusResponse.send({ error: true, data: { data: [] } });
    } catch (error) {
        console.error('Error fetching Fireworks models:', error);
        return statusResponse.send({ error: true, data: { data: [] } });
    }
}

async function handleMakerSuiteStatus(request: Request, statusResponse: Response): Promise<Response> {
    const apiKey = request.body.reverse_proxy
        ? String(request.body.proxy_password ?? '')
        : readSecret(request.user.directories, SECRET_KEYS.MAKERSUITE, request.body.secret_id);
    const apiUrl = trimTrailingSlash(request.body.reverse_proxy || API_MAKERSUITE);
    const apiVersion = String(getConfigValue('gemini.apiVersion', 'v1beta'));
    const modelsUrl =
        !apiKey && request.body.reverse_proxy
            ? `${apiUrl}/${apiVersion}/models`
            : `${apiUrl}/${apiVersion}/models?key=${apiKey}`;

    if (!apiKey && !request.body.reverse_proxy) {
        console.warn('Google AI Studio API key is missing.');
        return statusResponse.status(400).send({ error: true });
    }

    try {
        const models = await fetchGoogleModels(modelsUrl);
        console.info(
            'Available Google AI Studio models:',
            models.map((m) => m.id),
        );
        return statusResponse.send({ data: models });
    } catch (error) {
        if (error instanceof GoogleModelsHttpError) {
            console.warn('Google AI Studio models endpoint failed:', error.status, error.statusText);
            return statusResponse.send({ error: true, bypass: true, data: { data: [] } });
        }

        console.error('Error fetching Google AI Studio models:', error);
        return statusResponse.send({ error: true, bypass: true, data: { data: [] } });
    }
}

async function handleAzureStatus(request: Request, statusResponse: Response): Promise<Response> {
    const { azure_base_url, azure_deployment_name, azure_api_version } = request.body;
    const apiKey = readSecret(request.user.directories, SECRET_KEYS.AZURE_OPENAI, request.body.secret_id);

    if (!apiKey || !azure_base_url || !azure_deployment_name || !azure_api_version) {
        console.warn('Azure OpenAI status check failed: missing config from frontend.');
        return statusResponse.status(400).send({ error: true, message: 'Azure configuration is incomplete.' });
    }

    const modelsUrl = new URL('/openai/models', String(azure_base_url));
    modelsUrl.searchParams.set('api-version', String(azure_api_version));

    const chatUrl = new URL(`/openai/deployments/${azure_deployment_name}/chat/completions`, String(azure_base_url));
    chatUrl.searchParams.set('api-version', String(azure_api_version));

    const azureStatusErrorMap: Record<number, string> = {
        400: 'API version may be invalid for this resource.',
        401: 'Invalid API key or insufficient permissions.',
        403: 'Invalid API key or insufficient permissions.',
        404: 'Endpoint URL appears incorrect (404).',
    };

    try {
        const apiConfigTest = await fetch(modelsUrl, {
            method: 'GET',
            headers: { 'api-key': apiKey, Accept: 'application/json' },
        });

        if (!apiConfigTest.ok) {
            let errText = '';
            try {
                errText = await apiConfigTest.text();
            } catch {
                // response body may be empty
            }

            console.warn(
                'Azure OpenAI GET /models failed:',
                apiConfigTest.status,
                apiConfigTest.statusText,
                errText || '',
            );

            const defaultMessage = `Azure Models endpoint error: ${apiConfigTest.statusText}`;
            const message = azureStatusErrorMap[apiConfigTest.status] ?? defaultMessage;
            return statusResponse.status(apiConfigTest.status).send({ error: true, message });
        }

        const modelPayload = {
            messages: [{ role: 'user', content: 'Say word Hi' }],
            stream: false,
            max_completion_tokens: 5,
        };

        const modelRequest = await fetch(chatUrl, {
            method: 'POST',
            headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(modelPayload),
        });

        let modelResponse: Record<string, unknown>;
        try {
            modelResponse = (await modelRequest.json()) as Record<string, unknown>;
        } catch {
            modelResponse = { raw: 'Failed to parse JSON response from chat completions probe.' };
        }

        const modelId = modelResponse?.model;
        if (!modelId) {
            console.warn('Azure status check succeeded but could not find a model ID in the response.');
            console.debug('Azure Response Body:', modelResponse);
            return statusResponse.send({ data: [] });
        }

        console.info(color.green('Azure OpenAI connection successful. Detected model:'), modelId);
        return statusResponse.send({ data: [{ id: modelId }] });
    } catch (error) {
        console.error('Azure OpenAI status check connection error:', error);
        return statusResponse.status(500).send({ error: true, message: 'Failed to connect to the Azure endpoint.' });
    }
}

async function handleWorkersAIStatus(request: Request, statusResponse: Response): Promise<Response> {
    const apiKey = readSecret(request.user.directories, SECRET_KEYS.WORKERS_AI, request.body.secret_id);

    if (!apiKey) {
        console.warn('Cloudflare Workers AI API key is missing.');
        return statusResponse.status(400).send({ error: true });
    }

    try {
        const accountId = String(request.body.workers_ai_account_id || '').trim();
        if (!accountId) {
            console.warn('Cloudflare Workers AI Account ID is missing.');
            return statusResponse.status(400).send({ error: true });
        }

        const modelsUrl = new URL(`${API_WORKERS_AI}/${encodeURIComponent(accountId)}/ai/models/search`);
        modelsUrl.searchParams.set('task', 'Text Generation');
        modelsUrl.searchParams.set('per_page', '1000');

        const response = await fetch(modelsUrl, {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${apiKey}`,
            },
        });

        if (response.ok) {
            const data = (await response.json()) as { result?: Array<{ name: string; [key: string]: unknown }> };
            const models = Array.isArray(data?.result)
                ? data.result.map((model) => ({ ...model, id: model.name }))
                : [];

            console.debug(
                'Available Cloudflare Workers AI models:',
                models.map((m) => m.id),
            );
            return statusResponse.send({ data: models });
        }

        console.warn('Cloudflare Workers AI models endpoint failed:', response.status, response.statusText);
        return statusResponse.status(response.status).send({ error: true });
    } catch (error) {
        console.error('Error fetching Cloudflare Workers AI models:', error);
        return statusResponse.status(500).send({ error: true });
    }
}
