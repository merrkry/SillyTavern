import type { Request, Response } from 'express';
import { getCookieSecret } from '../../../core/users.js';
import { attachAbortOnClose, forwardFetchResponse, getConfigValue, tryParse } from '../../../core/util.js';

export const API_OPENAI = 'https://api.openai.com/v1';
export const API_CLAUDE = 'https://api.anthropic.com/v1';
export const API_MISTRAL = 'https://api.mistral.ai/v1';
export const API_COHERE_V1 = 'https://api.cohere.ai/v1';
export const API_COHERE_V2 = 'https://api.cohere.ai/v2';
export const API_PERPLEXITY = 'https://api.perplexity.ai';
export const API_GROQ = 'https://api.groq.com/openai/v1';
export const API_MAKERSUITE = 'https://generativelanguage.googleapis.com';
export const API_VERTEX_AI = 'https://us-central1-aiplatform.googleapis.com';
export const API_AI21 = 'https://api.ai21.com/studio/v1';
export const API_CHUTES = 'https://llm.chutes.ai/v1';
export const API_ELECTRONHUB = 'https://api.electronhub.ai/v1';
export const API_NANOGPT = 'https://nano-gpt.com/api/v1';
export const API_DEEPSEEK = 'https://api.deepseek.com/beta';
export const API_XAI = 'https://api.x.ai/v1';
export const API_AIMLAPI = 'https://api.aimlapi.com/v1';
export const API_POLLINATIONS = 'https://gen.pollinations.ai/v1';
export const API_POLLINATIONS_ANON = 'https://text.pollinations.ai/v1';
export const API_MOONSHOT = 'https://api.moonshot.ai/v1';
export const API_FIREWORKS = 'https://api.fireworks.ai/inference/v1';
export const API_ZAI_COMMON = 'https://api.z.ai/api/paas/v4';
export const API_ZAI_CODING = 'https://api.z.ai/api/coding/paas/v4';
export const API_SILICONFLOW = 'https://api.siliconflow.com/v1';
export const API_SILICONFLOW_CN = 'https://api.siliconflow.cn/v1';
export const API_MINIMAX = 'https://api.minimax.io/v1';
export const API_MINIMAX_CN = 'https://api.minimaxi.com/v1';
export const API_OPENROUTER = 'https://openrouter.ai/api/v1';
export const API_WORKERS_AI = 'https://api.cloudflare.com/client/v4/accounts';

export const cacheTTL: '1h' | '5m' = getConfigValue('claude.extendedTTL', false, 'boolean') ? '1h' : '5m';
export const enableSystemPromptCache = Boolean(getConfigValue('claude.enableSystemPromptCache', false, 'boolean'));
export const cachingAtDepth: number = (() => {
    const value = Number(getConfigValue('claude.cachingAtDepth', -1, 'number'));
    return Number.isInteger(value) && value >= 0 ? value : -1;
})();
export const enableAdaptiveThinking = Boolean(getConfigValue('claude.enableAdaptiveThinking', true, 'boolean'));

let affinityKey: string | undefined;

/**
 * Lazily-cached HMAC key (instance cookie secret) for session-affinity hashing.
 */
export function getAffinityKey(): string {
    if (affinityKey === undefined) {
        affinityKey = getCookieSecret(globalThis.DATA_ROOT);
    }
    return affinityKey;
}

const openRouterCacheableModels = new Set<string>();

/**
 * Checks if an OpenRouter model supports prompt cache writing.
 */
export async function isOpenRouterModelCacheable(modelId: string): Promise<boolean> {
    if (openRouterCacheableModels.has(modelId)) {
        return true;
    }

    try {
        const response = await fetch(`${API_OPENROUTER}/models`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(5000),
        });

        if (!response.ok) {
            console.warn(`OpenRouter models API returned ${response.status}: ${response.statusText}`);
            return false;
        }

        const data = (await response.json()) as {
            data?: Array<{ id?: string; pricing?: { input_cache_write?: unknown } }>;
        };

        if (!Array.isArray(data?.data)) {
            console.warn('OpenRouter API response format unexpected');
            return false;
        }

        const model = data.data.find((m) => m.id === modelId);
        const supportsCache = model?.pricing?.input_cache_write != null;

        if (supportsCache) {
            openRouterCacheableModels.add(modelId);
        }

        return supportsCache;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`Failed to check OpenRouter cache support for ${modelId}:`, message);
        return false;
    }
}

export function getOpenRouterTransforms(request: Request): string[] | undefined {
    switch (request.body.middleout) {
        case 'on':
            return ['middle-out'];
        case 'off':
            return [];
        case 'auto':
            return undefined;
        default:
            return undefined;
    }
}

export function getOpenRouterPlugins(request: Request): Array<{ id: string }> {
    const plugins: Array<{ id: string }> = [];

    if (request.body.enable_web_search) {
        plugins.push({ id: 'web' });
    }

    return plugins;
}

export interface JsonSchemaPayload {
    name?: string;
    description?: string;
    strict?: boolean;
    value: unknown;
}

/**
 * Fallback helper to request JSON schema compliance when a provider only supports `json_object`.
 */
export function setJsonObjectFormat(
    bodyParams: Record<string, unknown>,
    messages: Array<Record<string, unknown>>,
    jsonSchema: JsonSchemaPayload,
): void {
    bodyParams.response_format = {
        type: 'json_object',
    };
    messages.push({
        role: 'user',
        content: `JSON schema for the response:\n${JSON.stringify(jsonSchema.value, null, 4)}`,
    });
}

export function buildJsonSchemaResponseFormat(
    jsonSchema: JsonSchemaPayload,
    includeDescription = true,
): Record<string, unknown> {
    const schemaPayload: Record<string, unknown> = {
        name: jsonSchema.name,
        schema: jsonSchema.value,
        strict: jsonSchema.strict ?? true,
    };

    if (includeDescription) {
        schemaPayload.description = jsonSchema.description;
    }

    return {
        type: 'json_schema',
        json_schema: schemaPayload,
    };
}

export interface ProviderChatRequestOptions {
    providerName: string;
    endpointUrl: string;
    headers: Record<string, string>;
    requestBody: Record<string, unknown>;
    stream: boolean;
    request: Request;
    response: Response;
}

/**
 * Shared execution helper for providers that follow standard JSON/SSE fetch forwarding.
 */
export async function executeProviderChatRequest({
    providerName,
    endpointUrl,
    headers,
    requestBody,
    stream,
    request,
    response,
}: ProviderChatRequestOptions): Promise<Response | undefined> {
    const controller = new AbortController();
    const detachAbort = attachAbortOnClose(request, response, () => controller.abort());

    try {
        console.debug(`${providerName} request:`, requestBody);

        const generateResponse = await fetch(endpointUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(requestBody),
            signal: controller.signal,
        });

        if (stream) {
            await forwardFetchResponse(generateResponse, response);
            return;
        }

        if (!generateResponse.ok) {
            const errorText = await generateResponse.text();
            console.warn(
                `${providerName} returned error: ${generateResponse.status} ${generateResponse.statusText} ${errorText}`,
            );
            const errorJson = tryParse(errorText) ?? { error: true };
            return response.status(500).send(errorJson);
        }

        const generateResponseJson = await generateResponse.json();
        console.debug(`${providerName} response:`, generateResponseJson);
        return response.send(generateResponseJson);
    } catch (error) {
        console.error(`Error communicating with ${providerName}: `, error);
        if (!response.headersSent) {
            return response.send({ error: true });
        }
        if (!response.writableEnded) {
            response.end();
        }
        return;
    } finally {
        detachAbort();
    }
}
