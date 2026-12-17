import { localforage } from '../lib.js';
import { getRequestHeaders, main_api, nai_settings } from '../script.js';
import { power_user, registerDebugFunction } from './power-user.js';
import { chat_completion_sources, getModelById, oai_settings } from './openai.js';
import { getStringHash } from './utils.js';
export { BYTES_PER_TOKEN as CHARACTERS_PER_TOKEN_RATIO };

export const BYTES_PER_TOKEN = 3.35;
export const TOKENIZER_WARNING_KEY = 'tokenizationWarningShown';
export const TOKENIZER_SUPPORTED_KEY = 'tokenizationSupported';

export const tokenizers = {
    NONE: 0,
    GPT2: 1,
    OPENAI: 2,
    LLAMA: 3,
    NERD: 4,
    NERD2: 5,
    API_CURRENT: 6,
    MISTRAL: 7,
    YI: 8,
    API_TEXTGENERATIONWEBUI: 9,
    API_KOBOLD: 10,
    CLAUDE: 11,
    LLAMA3: 12,
    GEMMA: 13,
    JAMBA: 14,
    QWEN2: 15,
    COMMAND_R: 16,
    NEMO: 17,
    DEEPSEEK: 18,
    COMMAND_A: 19,
    BEST_MATCH: 99,
};

// A list of local tokenizers that support encoding and decoding token ids.
export const ENCODE_TOKENIZERS = [
    tokenizers.LLAMA,
    tokenizers.MISTRAL,
    tokenizers.YI,
    tokenizers.LLAMA3,
    tokenizers.GEMMA,
    tokenizers.JAMBA,
    tokenizers.QWEN2,
    tokenizers.COMMAND_R,
    tokenizers.COMMAND_A,
    tokenizers.NEMO,
    tokenizers.DEEPSEEK,
    // uncomment when NovelAI releases Kayra and Clio weights, lol
    //tokenizers.NERD,
    //tokenizers.NERD2,
];

/**
 * A list of Text Completion sources that support remote tokenization.
 * Populated in initTokenziers due to circular dependencies.
 * @type {string[]}
 */
export const TEXTGEN_TOKENIZERS: string[] = [];

const TOKENIZER_URLS: Record<number, { encode?: string; decode?: string; count?: string; batch?: string }> = {
    [tokenizers.GPT2]: {
        encode: '/api/tokenizers/gpt2/encode',
        decode: '/api/tokenizers/gpt2/decode',
        count: '/api/tokenizers/gpt2/encode',
        batch: '/api/tokenizers/gpt2/count-batch',
    },
    [tokenizers.OPENAI]: {
        encode: '/api/tokenizers/openai/encode',
        decode: '/api/tokenizers/openai/decode',
        count: '/api/tokenizers/openai/encode',
        batch: '/api/tokenizers/openai/count-batch',
    },
    [tokenizers.LLAMA]: {
        encode: '/api/tokenizers/llama/encode',
        decode: '/api/tokenizers/llama/decode',
        count: '/api/tokenizers/llama/encode',
        batch: '/api/tokenizers/llama/count-batch',
    },
    [tokenizers.NERD]: {
        encode: '/api/tokenizers/nerdstash/encode',
        decode: '/api/tokenizers/nerdstash/decode',
        count: '/api/tokenizers/nerdstash/encode',
        batch: '/api/tokenizers/nerdstash/count-batch',
    },
    [tokenizers.NERD2]: {
        encode: '/api/tokenizers/nerdstash_v2/encode',
        decode: '/api/tokenizers/nerdstash_v2/decode',
        count: '/api/tokenizers/nerdstash_v2/encode',
        batch: '/api/tokenizers/nerdstash_v2/count-batch',
    },
    [tokenizers.MISTRAL]: {
        encode: '/api/tokenizers/mistral/encode',
        decode: '/api/tokenizers/mistral/decode',
        count: '/api/tokenizers/mistral/encode',
        batch: '/api/tokenizers/mistral/count-batch',
    },
    [tokenizers.YI]: {
        encode: '/api/tokenizers/yi/encode',
        decode: '/api/tokenizers/yi/decode',
        count: '/api/tokenizers/yi/encode',
        batch: '/api/tokenizers/yi/count-batch',
    },
    [tokenizers.CLAUDE]: {
        encode: '/api/tokenizers/claude/encode',
        decode: '/api/tokenizers/claude/decode',
        count: '/api/tokenizers/claude/encode',
        batch: '/api/tokenizers/claude/count-batch',
    },
    [tokenizers.LLAMA3]: {
        encode: '/api/tokenizers/llama3/encode',
        decode: '/api/tokenizers/llama3/decode',
        count: '/api/tokenizers/llama3/encode',
        batch: '/api/tokenizers/llama3/count-batch',
    },
    [tokenizers.GEMMA]: {
        encode: '/api/tokenizers/gemma/encode',
        decode: '/api/tokenizers/gemma/decode',
        count: '/api/tokenizers/gemma/encode',
        batch: '/api/tokenizers/gemma/count-batch',
    },
    [tokenizers.JAMBA]: {
        encode: '/api/tokenizers/jamba/encode',
        decode: '/api/tokenizers/jamba/decode',
        count: '/api/tokenizers/jamba/encode',
        batch: '/api/tokenizers/jamba/count-batch',
    },
    [tokenizers.QWEN2]: {
        encode: '/api/tokenizers/qwen2/encode',
        decode: '/api/tokenizers/qwen2/decode',
        count: '/api/tokenizers/qwen2/encode',
        batch: '/api/tokenizers/qwen2/count-batch',
    },
    [tokenizers.COMMAND_R]: {
        encode: '/api/tokenizers/command-r/encode',
        decode: '/api/tokenizers/command-r/decode',
        count: '/api/tokenizers/command-r/encode',
        batch: '/api/tokenizers/command-r/count-batch',
    },
    [tokenizers.COMMAND_A]: {
        encode: '/api/tokenizers/command-a/encode',
        decode: '/api/tokenizers/command-a/decode',
        count: '/api/tokenizers/command-a/encode',
        batch: '/api/tokenizers/command-a/count-batch',
    },
    [tokenizers.NEMO]: {
        encode: '/api/tokenizers/nemo/encode',
        decode: '/api/tokenizers/nemo/decode',
        count: '/api/tokenizers/nemo/encode',
        batch: '/api/tokenizers/nemo/count-batch',
    },
    [tokenizers.DEEPSEEK]: {
        encode: '/api/tokenizers/deepseek/encode',
        decode: '/api/tokenizers/deepseek/decode',
        count: '/api/tokenizers/deepseek/encode',
        batch: '/api/tokenizers/deepseek/count-batch',
    },
};

const MAX_TOKEN_CACHE_ENTRIES = 5000;
const TOKEN_CACHE_SAVE_INTERVAL_MS = 30_000;

const textEncoder = new TextEncoder();
const objectStore = localforage.createInstance({ name: 'SillyTavern_ChatCompletions' });

// Bounded LRU cache (Map iteration order is insertion order: oldest first, newest last)
const tokenCache = new Map<string, number>();
let tokenCacheDirty = false;
let lastTokenCacheSaveTime = Date.now();
let tokenCacheSaveTimer: ReturnType<typeof setTimeout> | null = null;
let tokenCacheSavePromise: Promise<void> | null = null;
const inFlightWarmKeys = new Set<string>();

function tokenCacheGet(key: string): number | undefined {
    const value = tokenCache.get(key);
    if (value !== undefined) {
        tokenCache.delete(key);
        tokenCache.set(key, value);
    }
    return value;
}

function tokenCacheSet(key: string, value: number, markDirty = true): void {
    if (typeof value !== 'number' || Number.isNaN(value)) {
        return;
    }
    const existing = tokenCache.get(key);
    if (existing === value) {
        tokenCache.delete(key);
        tokenCache.set(key, value);
        return;
    }
    if (tokenCache.has(key)) {
        tokenCache.delete(key);
    } else if (tokenCache.size >= MAX_TOKEN_CACHE_ENTRIES) {
        const oldestKey = tokenCache.keys().next().value;
        if (oldestKey !== undefined) {
            tokenCache.delete(oldestKey);
        }
    }
    tokenCache.set(key, value);
    if (markDirty) {
        tokenCacheDirty = true;
    }
}

/**
 * Guesstimates the token count for a string.
 * @param {string} str String to tokenize.
 * @returns {number} Token count.
 */
export function guesstimate(str) {
    const byteLength = textEncoder.encode(str).length;
    return Math.ceil(byteLength / BYTES_PER_TOKEN);
}

async function loadTokenCache() {
    try {
        console.debug('Chat Completions: loading token cache');
        const stored = await objectStore.getItem('tokenCache');
        tokenCache.clear();
        if (Array.isArray(stored)) {
            const start = Math.max(0, stored.length - MAX_TOKEN_CACHE_ENTRIES);
            for (let i = start; i < stored.length; i++) {
                const entry = stored[i];
                if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'number' && !Number.isNaN(entry[1])) {
                    tokenCacheSet(entry[0], entry[1], false);
                }
            }
        } else if (stored && typeof stored === 'object') {
            // Migrate legacy flat or nested { [chatId]: { [cacheKey]: count } } cache formats
            for (const [key, value] of Object.entries(stored as Record<string, unknown>)) {
                if (typeof value === 'number' && !Number.isNaN(value)) {
                    tokenCacheSet(key, value, false);
                } else if (value && typeof value === 'object') {
                    for (const [innerKey, innerValue] of Object.entries(value as Record<string, unknown>)) {
                        if (typeof innerValue === 'number' && !Number.isNaN(innerValue)) {
                            tokenCacheSet(innerKey, innerValue, false);
                        }
                    }
                }
            }
        }
        tokenCacheDirty = false;
        lastTokenCacheSaveTime = Date.now();
    } catch (e) {
        console.log('Chat Completions: unable to load token cache, using default value', e);
        tokenCache.clear();
        tokenCacheDirty = false;
        lastTokenCacheSaveTime = Date.now();
    }
}

async function flushTokenCache(): Promise<void> {
    if (!tokenCacheDirty) {
        return;
    }
    if (tokenCacheSavePromise) {
        return tokenCacheSavePromise;
    }

    const entries = Array.from(tokenCache.entries());
    tokenCacheDirty = false;
    lastTokenCacheSaveTime = Date.now();

    tokenCacheSavePromise = (async () => {
        try {
            console.debug('Chat Completions: saving token cache');
            await objectStore.setItem('tokenCache', entries);
        } catch (e) {
            tokenCacheDirty = true;
            console.log('Chat Completions: unable to save token cache', e);
        } finally {
            tokenCacheSavePromise = null;
        }
    })();

    return tokenCacheSavePromise;
}

export async function saveTokenCache() {
    if (!tokenCacheDirty) {
        return;
    }

    const elapsed = Date.now() - lastTokenCacheSaveTime;
    const remaining = TOKEN_CACHE_SAVE_INTERVAL_MS - elapsed;

    if (remaining <= 0) {
        if (tokenCacheSaveTimer !== null) {
            clearTimeout(tokenCacheSaveTimer);
            tokenCacheSaveTimer = null;
        }
        await flushTokenCache();
    } else if (tokenCacheSaveTimer === null) {
        tokenCacheSaveTimer = setTimeout(() => {
            tokenCacheSaveTimer = null;
            void flushTokenCache();
        }, remaining);
    }
}

async function resetTokenCache() {
    try {
        console.debug('Chat Completions: resetting token cache');
        if (tokenCacheSaveTimer !== null) {
            clearTimeout(tokenCacheSaveTimer);
            tokenCacheSaveTimer = null;
        }
        tokenCache.clear();
        tokenCacheDirty = false;
        await objectStore.removeItem('tokenCache');
        toastr.success('Token cache cleared. Please reload the chat to re-tokenize it.');
    } catch (e) {
        console.log('Chat Completions: unable to reset token cache', e);
    }
}

/**
 * @typedef {object} Tokenizer
 * @property {number} tokenizerId - The id of the tokenizer option
 * @property {string} tokenizerKey - Internal name/key of the tokenizer
 * @property {string} tokenizerName - Human-readable detailed name of the tokenizer (as displayed in the UI)
 */

/**
 * Gets all tokenizers available to the user.
 * @returns {Tokenizer[]} Tokenizer info.
 */
export function getAvailableTokenizers() {
    const tokenizerOptions = $('#tokenizer').find('option').toArray();
    return tokenizerOptions.map(tokenizerOption => ({
        tokenizerId: Number(tokenizerOption.value),
        tokenizerKey: Object.entries(tokenizers).find(([_, value]) => value === Number(tokenizerOption.value))[0].toLocaleLowerCase(),
        tokenizerName: tokenizerOption.text,
    }));
}

/**
 * Selects tokenizer if not already selected.
 * @param {number} tokenizerId Tokenizer ID.
 */
export function selectTokenizer(tokenizerId) {
    if (tokenizerId !== power_user.tokenizer) {
        const tokenizer = getAvailableTokenizers().find(tokenizer => tokenizer.tokenizerId === tokenizerId);
        if (!tokenizer) {
            console.warn('Failed to find tokenizer with id', tokenizerId);
            return;
        }
        $('#tokenizer').val(tokenizer.tokenizerId).trigger('change');
        toastr.info(`Tokenizer: "${tokenizer.tokenizerName}" selected`);
    }
}

/**
 * Gets the friendly name of the current tokenizer.
 * @param {string} forApi API to get the tokenizer for. Defaults to the main API.
 * @returns {Tokenizer} Tokenizer info
 */
export function getFriendlyTokenizerName(forApi?: string) {
    if (!forApi) {
        forApi = main_api;
    }

    const tokenizerOption = $('#tokenizer').find(':selected');
    let tokenizerId = Number(tokenizerOption.val());
    let tokenizerName = tokenizerOption.text();

    if (forApi !== 'openai' && tokenizerId === tokenizers.BEST_MATCH) {
        tokenizerId = getTokenizerBestMatch(forApi);
        tokenizerName = $(`#tokenizer option[value="${tokenizerId}"]`).text();
    }

    tokenizerName = forApi == 'openai'
        ? getTokenizerModel()
        : tokenizerName;

    tokenizerId = forApi == 'openai'
        ? tokenizers.OPENAI
        : tokenizerId;

    const tokenizerKey = Object.entries(tokenizers).find(([_, value]) => value === tokenizerId)[0].toLocaleLowerCase();

    return { tokenizerName, tokenizerKey, tokenizerId };
}

/**
 * Gets the best tokenizer for the current API.
 * @param {string} forApi API to get the tokenizer for. Defaults to the main API.
 * @returns {number} Tokenizer type.
 */
export function getTokenizerBestMatch(forApi?: string) {
    if (!forApi) {
        forApi = main_api;
    }

    if (forApi === 'novel') {
        if (nai_settings.model_novel.includes('clio')) {
            return tokenizers.NERD;
        }
        if (nai_settings.model_novel.includes('kayra')) {
            return tokenizers.NERD2;
        }
        if (nai_settings.model_novel.includes('erato')) {
            return tokenizers.LLAMA3;
        }
    }

    return tokenizers.NONE;
}

function isLocalEstimateTokenizer(type: number): boolean {
    return type === tokenizers.NONE || type === tokenizers.API_CURRENT || type === tokenizers.API_KOBOLD || type === tokenizers.API_TEXTGENERATIONWEBUI;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
    const response = await fetch(url, {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify(body),
    });

    if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    return await response.json() as T;
}

async function callTokenizerAsync(type: number, str: string): Promise<{ count: number; exact: boolean }> {
    if (isLocalEstimateTokenizer(type)) {
        return { count: guesstimate(str), exact: false };
    }

    let endpointUrl = TOKENIZER_URLS[type]?.count;
    if (!endpointUrl) {
        console.warn('Unknown tokenizer type', type);
        return { count: apiFailureTokenCount(str), exact: false };
    }

    if (type === tokenizers.OPENAI) {
        endpointUrl += `?model=${encodeURIComponent(getTokenizerModel())}`;
    }

    return countTokensFromServerAsync(endpointUrl, str);
}

function getTokenizerCacheKey(tokenizerType: number, str: string): string {
    const hash = getStringHash(str);
    const modelSuffix = tokenizerType === tokenizers.OPENAI ? `-${getTokenizerModel()}` : '';
    return `${tokenizerType}${modelSuffix}-${hash}+0`;
}

function warmTokenizerCache(tokenizerType: number, str: string, cacheKey: string): void {
    if (inFlightWarmKeys.has(cacheKey)) {
        return;
    }
    inFlightWarmKeys.add(cacheKey);
    void callTokenizerAsync(tokenizerType, str)
        .then(({ count, exact }) => {
            if (exact && !Number.isNaN(count)) {
                tokenCacheSet(cacheKey, count);
            }
        })
        .catch(() => {
            // Best-effort background cache warming
        })
        .finally(() => {
            inFlightWarmKeys.delete(cacheKey);
        });
}

/**
 * Gets the token count for a string using the current model tokenizer.
 * @param {string} str String to tokenize
 * @param {number | undefined} padding Optional padding tokens. Defaults to 0.
 * @returns {Promise<number>} Token count.
 */
export async function getTokenCountAsync(str, padding = undefined) {
    if (typeof str !== 'string' || !str?.length) {
        return 0;
    }

    let tokenizerType = power_user.tokenizer;

    if (main_api === 'openai') {
        if (padding === power_user.token_padding) {
            // For main "shadow" prompt building
            tokenizerType = tokenizers.NONE;
        } else {
            // For extensions and WI
            return counterWrapperOpenAIAsync(str);
        }
    }

    if (tokenizerType === tokenizers.BEST_MATCH) {
        tokenizerType = getTokenizerBestMatch(main_api);
    }

    const resolvedPadding = padding ?? 0;

    if (isLocalEstimateTokenizer(tokenizerType)) {
        return guesstimate(str) + resolvedPadding;
    }

    const cacheKey = getTokenizerCacheKey(tokenizerType, str);
    const cached = tokenCacheGet(cacheKey);
    if (typeof cached === 'number') {
        return cached + resolvedPadding;
    }

    const { count: baseCount, exact } = await callTokenizerAsync(tokenizerType, str);

    if (isNaN(baseCount)) {
        console.warn('Token count calculation returned NaN');
        return 0;
    }

    if (exact) {
        tokenCacheSet(cacheKey, baseCount);
    }
    return baseCount + resolvedPadding;
}

/**
 * Gets token counts for an array of strings using a single batched server request for cache misses.
 * Falls back gracefully to individual `getTokenCountAsync` calls if the batch endpoint fails.
 * @param {string[]} texts Strings to tokenize.
 * @param {number} [padding=0] Optional padding tokens per non-empty string.
 * @returns {Promise<number[]>} Token counts in the same order as `texts`.
 */
export async function getTokenCountBatchAsync(texts: string[], padding = 0): Promise<number[]> {
    if (!Array.isArray(texts) || texts.length === 0) {
        return [];
    }

    let tokenizerType = power_user.tokenizer;

    if (main_api === 'openai') {
        if (padding !== 0 && padding === power_user.token_padding) {
            // For main "shadow" prompt building
            tokenizerType = tokenizers.NONE;
        } else {
            const results = Array.from({ length: texts.length }, () => 0);
            const nonEmptyIndices: number[] = [];
            const messages: { content: string }[] = [];
            for (let i = 0; i < texts.length; i++) {
                const str = texts[i];
                if (typeof str === 'string' && str.length > 0) {
                    nonEmptyIndices.push(i);
                    messages.push({ content: str });
                }
            }
            if (messages.length === 0) {
                return results;
            }
            const counts = await countTokensOpenAIBatchAsync(messages, true);
            for (let i = 0; i < nonEmptyIndices.length; i++) {
                results[nonEmptyIndices[i]] = counts[i] ?? 0;
            }
            return results;
        }
    }

    if (tokenizerType === tokenizers.BEST_MATCH) {
        tokenizerType = getTokenizerBestMatch(main_api);
    }

    const resolvedPadding = padding ?? 0;

    if (isLocalEstimateTokenizer(tokenizerType)) {
        return texts.map((str) => (typeof str !== 'string' || !str.length ? 0 : guesstimate(str) + resolvedPadding));
    }

    const results = Array.from({ length: texts.length }, () => 0);
    const missedByKey = new Map<string, { text: string; indices: number[] }>();

    for (let i = 0; i < texts.length; i++) {
        const str = texts[i];
        if (typeof str !== 'string' || !str.length) {
            results[i] = 0;
            continue;
        }

        const cacheKey = getTokenizerCacheKey(tokenizerType, str);
        const cached = tokenCacheGet(cacheKey);
        if (typeof cached === 'number') {
            results[i] = cached + resolvedPadding;
            continue;
        }

        let entry = missedByKey.get(cacheKey);
        if (!entry) {
            entry = { text: str, indices: [] };
            missedByKey.set(cacheKey, entry);
        }
        entry.indices.push(i);
    }

    if (missedByKey.size === 0) {
        return results;
    }

    const batchUrl = TOKENIZER_URLS[tokenizerType]?.batch;
    if (!batchUrl) {
        return Promise.all(texts.map((text) => getTokenCountAsync(text, resolvedPadding)));
    }

    const missedKeys = Array.from(missedByKey.keys());
    const missedTexts = missedKeys.map((key) => missedByKey.get(key)!.text);

    try {
        const isOpenAI = tokenizerType === tokenizers.OPENAI;
        const model = isOpenAI ? getTokenizerModel() : undefined;
        const url = isOpenAI ? `${batchUrl}?model=${encodeURIComponent(model)}` : batchUrl;
        const payload = isOpenAI ? { model, texts: missedTexts } : { texts: missedTexts };
        const data = await postJson<{ counts?: number[] }>(url, payload);

        if (!Array.isArray(data?.counts) || data.counts.length !== missedTexts.length) {
            throw new Error('Invalid batch tokenizer response');
        }

        for (let i = 0; i < missedKeys.length; i++) {
            const key = missedKeys[i];
            const entry = missedByKey.get(key)!;
            const rawCount = Number(data.counts[i]);
            if (Number.isNaN(rawCount)) {
                console.warn('Token count calculation returned NaN');
                for (const idx of entry.indices) {
                    results[idx] = 0;
                }
            } else {
                tokenCacheSet(key, rawCount);
                for (const idx of entry.indices) {
                    results[idx] = rawCount + resolvedPadding;
                }
            }
        }

        return results;
    } catch (error) {
        console.warn('Batch tokenizer request failed, falling back to individual requests', error);
        const fallbackCounts = await Promise.all(missedTexts.map((text) => getTokenCountAsync(text, resolvedPadding)));
        for (let i = 0; i < missedKeys.length; i++) {
            const entry = missedByKey.get(missedKeys[i])!;
            const count = fallbackCounts[i] ?? 0;
            for (const idx of entry.indices) {
                results[idx] = count;
            }
        }
        return results;
    }
}

/**
 * Gets the token count for a string using the current model tokenizer.
 * Returns the cached count when available, or a fast UTF-8 byte-ratio estimate while warming the cache asynchronously.
 * @param {string} str String to tokenize
 * @param {number | undefined} padding Optional padding tokens. Defaults to 0.
 * @returns {number} Token count.
 * @deprecated Use getTokenCountAsync instead.
 */
export function getTokenCount(str, padding = undefined) {
    if (typeof str !== 'string' || !str?.length) {
        return 0;
    }

    let tokenizerType = power_user.tokenizer;

    if (main_api === 'openai') {
        if (padding === power_user.token_padding) {
            // For main "shadow" prompt building
            tokenizerType = tokenizers.NONE;
        } else {
            // For extensions and WI
            return counterWrapperOpenAI(str);
        }
    }

    if (tokenizerType === tokenizers.BEST_MATCH) {
        tokenizerType = getTokenizerBestMatch(main_api);
    }

    const resolvedPadding = padding ?? 0;

    if (isLocalEstimateTokenizer(tokenizerType)) {
        return guesstimate(str) + resolvedPadding;
    }

    const cacheKey = getTokenizerCacheKey(tokenizerType, str);
    const cached = tokenCacheGet(cacheKey);
    if (typeof cached === 'number') {
        return cached + resolvedPadding;
    }

    warmTokenizerCache(tokenizerType, str, cacheKey);
    return guesstimate(str) + resolvedPadding;
}

/**
 * Gets the token count for a string using the OpenAI tokenizer.
 * @param {string} text Text to tokenize.
 * @returns {number} Token count.
 * @deprecated Use counterWrapperOpenAIAsync instead.
 */
function counterWrapperOpenAI(text) {
    const message = { content: text };
    return countTokensOpenAI(message, true);
}

/**
 * Gets the token count for a string using the OpenAI tokenizer.
 * @param {string} text Text to tokenize.
 * @returns {Promise<number>} Token count.
 */
function counterWrapperOpenAIAsync(text) {
    const message = { content: text };
    return countTokensOpenAIAsync(message, true);
}

export function getTokenizerModel() {
    // OpenAI models always provide their own tokenizer
    if (oai_settings.chat_completion_source == chat_completion_sources.OPENAI) {
        return oai_settings.openai_model;
    }

    const turboTokenizer = 'gpt-3.5-turbo';
    const gpt4Tokenizer = 'gpt-4';
    const gpt4oTokenizer = 'gpt-4o';
    const gpt2Tokenizer = 'gpt2';
    const claudeTokenizer = 'claude';
    const llamaTokenizer = 'llama';
    const llama3Tokenizer = 'llama3';
    const mistralTokenizer = 'mistral';
    const yiTokenizer = 'yi';
    const gemmaTokenizer = 'gemma';
    const jambaTokenizer = 'jamba';
    const qwen2Tokenizer = 'qwen2';
    const commandRTokenizer = 'command-r';
    const commandATokenizer = 'command-a';
    const nemoTokenizer = 'nemo';
    const deepseekTokenizer = 'deepseek';

    if (oai_settings.chat_completion_source == chat_completion_sources.AZURE_OPENAI) {
        return oai_settings.azure_openai_model || turboTokenizer;
    }

    if (oai_settings.chat_completion_source == chat_completion_sources.DEEPSEEK) {
        return deepseekTokenizer;
    }

    // And for OpenRouter (if not a site model, then it's impossible to determine the tokenizer)
    if (main_api == 'openai' && oai_settings.chat_completion_source == chat_completion_sources.OPENROUTER && oai_settings.openrouter_model) {
        const model = getModelById(oai_settings.openrouter_model);

        if (model?.architecture?.tokenizer === 'Llama2') {
            return llamaTokenizer;
        } else if (model?.architecture?.tokenizer === 'Llama3') {
            return llama3Tokenizer;
        } else if (model?.architecture?.tokenizer === 'Mistral') {
            return mistralTokenizer;
        } else if (model?.architecture?.tokenizer === 'Yi') {
            return yiTokenizer;
        } else if (model?.architecture?.tokenizer === 'Gemini') {
            return gemmaTokenizer;
        } else if (model?.architecture?.tokenizer === 'Qwen') {
            return qwen2Tokenizer;
        } else if (model?.architecture?.tokenizer === 'Cohere') {
            if (model?.id && model?.id.includes('command-a')) {
                return commandATokenizer;
            }
            return commandRTokenizer;
        } else if (oai_settings.openrouter_model.includes('gpt-4o')) {
            return gpt4oTokenizer;
        } else if (oai_settings.openrouter_model.includes('gpt-4')) {
            return gpt4Tokenizer;
        } else if (oai_settings.openrouter_model.includes('gpt-3.5-turbo')) {
            return turboTokenizer;
        } else if (oai_settings.openrouter_model.includes('claude')) {
            return claudeTokenizer;
        } else if (oai_settings.openrouter_model.includes('GPT-NeoXT')) {
            return gpt2Tokenizer;
        } else if (oai_settings.openrouter_model.includes('jamba')) {
            return jambaTokenizer;
        } else if (oai_settings.openrouter_model.includes('deepseek')) {
            return deepseekTokenizer;
        }
    }

    if (oai_settings.chat_completion_source == chat_completion_sources.ELECTRONHUB && oai_settings.electronhub_model) {
        if (oai_settings.electronhub_model.includes('gpt-4o') || oai_settings.electronhub_model.includes('gpt-5') || oai_settings.electronhub_model.includes('gpt-6-astra')) {
            return gpt4oTokenizer;
        } else if (oai_settings.electronhub_model.includes('gpt-4.1') || oai_settings.electronhub_model.includes('gpt-4.5')) {
            return gpt4oTokenizer;
        } else if (oai_settings.electronhub_model.includes('gpt-4')) {
            return gpt4Tokenizer;
        } else if (oai_settings.electronhub_model.includes('gpt-3.5-turbo')) {
            return turboTokenizer;
        } else if (oai_settings.electronhub_model.includes('claude')) {
            return claudeTokenizer;
        } else if (oai_settings.electronhub_model.includes('jamba')) {
            return jambaTokenizer;
        } else if (oai_settings.electronhub_model.includes('deepseek') || oai_settings.electronhub_model.includes('sonar-reasoning') || oai_settings.electronhub_model.includes('r1')) {
            return deepseekTokenizer;
        } else if (oai_settings.electronhub_model.includes('qwen')) {
            return qwen2Tokenizer;
        } else if (oai_settings.electronhub_model.includes('gemma')) {
            return gemmaTokenizer;
        } else if (oai_settings.electronhub_model.includes('mistral')) {
            return mistralTokenizer;
        } else if (oai_settings.electronhub_model.includes('yi')) {
            return yiTokenizer;
        } else if (oai_settings.electronhub_model.includes('llama3') || oai_settings.electronhub_model.includes('llama-3') || oai_settings.electronhub_model.startsWith('l3')) {
            return llama3Tokenizer;
        } else if (oai_settings.electronhub_model.includes('llama')) {
            return llamaTokenizer;
        } else if (oai_settings.electronhub_model.includes('command-a')) {
            return commandATokenizer;
        } else if (oai_settings.electronhub_model.includes('command-r')) {
            return commandRTokenizer;
        } else if (oai_settings.electronhub_model.includes('nemo')) {
            return nemoTokenizer;
        }
    }

    if (oai_settings.chat_completion_source == chat_completion_sources.CHUTES && oai_settings.chutes_model) {
        const model = oai_settings.chutes_model.toLowerCase();

        if (model.includes('deepseek') || model.includes('mai-ds')) {
            return deepseekTokenizer;
        } else if (model.includes('qwen') || model.includes('qwq') || model.includes('tongyi') || model.includes('kimi')) {
            return qwen2Tokenizer;
        } else if (model.includes('llama') || model.includes('longcat') || model.includes('hermes')) {
            return llama3Tokenizer;
        } else if (model.includes('gemma')) {
            return gemmaTokenizer;
        } else if (model.includes('nemo')) {
            return nemoTokenizer;
        } else if (model.includes('mistral')) {
            return mistralTokenizer;
        } else if (model.includes('gpt-oss')) {
            return gpt4oTokenizer;
        }
    }

    if (oai_settings.chat_completion_source == chat_completion_sources.MINIMAX) {
        // MiniMax uses a proprietary tokenizer; fall back to a coarse OpenAI estimation.
        return 'gpt-3.5-turbo';
    }

    if (oai_settings.chat_completion_source == chat_completion_sources.WORKERS_AI && oai_settings.workers_ai_model) {
        const model = oai_settings.workers_ai_model.toLowerCase();

        if (model.includes('deepseek')) {
            return deepseekTokenizer;
        } else if (model.includes('qwen') || model.includes('qwq') || model.includes('kimi')) {
            return qwen2Tokenizer;
        } else if (model.includes('llama-3') || model.includes('llama-4')) {
            return llama3Tokenizer;
        } else if (model.includes('llama')) {
            return llamaTokenizer;
        } else if (model.includes('gemma')) {
            return gemmaTokenizer;
        } else if (model.includes('mistral')) {
            return mistralTokenizer;
        } else if (model.includes('phi')) {
            return turboTokenizer;
        } else if (model.includes('gpt-oss')) {
            return gpt4oTokenizer;
        }
    }

    if (oai_settings.chat_completion_source == chat_completion_sources.COHERE) {
        if (oai_settings.cohere_model.includes('command-a')) {
            return commandATokenizer;
        }
        return commandRTokenizer;
    }

    if (oai_settings.chat_completion_source == chat_completion_sources.MAKERSUITE) {
        return gemmaTokenizer;
    }

    if (oai_settings.chat_completion_source == chat_completion_sources.VERTEXAI) {
        return gemmaTokenizer;
    }

    if (oai_settings.chat_completion_source == chat_completion_sources.AI21) {
        return jambaTokenizer;
    }

    if (oai_settings.chat_completion_source == chat_completion_sources.CLAUDE) {
        return claudeTokenizer;
    }

    if (oai_settings.chat_completion_source == chat_completion_sources.MISTRALAI) {
        if (oai_settings.mistralai_model.includes('nemo') || oai_settings.mistralai_model.includes('pixtral')) {
            return nemoTokenizer;
        }
        return mistralTokenizer;
    }

    if (oai_settings.chat_completion_source == chat_completion_sources.CUSTOM) {
        return oai_settings.custom_model;
    }

    if (oai_settings.chat_completion_source === chat_completion_sources.PERPLEXITY) {
        if (oai_settings.perplexity_model.includes('sonar-reasoning') || oai_settings.perplexity_model.includes('r1-1776')) {
            return deepseekTokenizer;
        }
        if (oai_settings.perplexity_model.includes('llama-3') || oai_settings.perplexity_model.includes('llama3')) {
            return llama3Tokenizer;
        }
        if (oai_settings.perplexity_model.includes('llama')) {
            return llamaTokenizer;
        }
        if (oai_settings.perplexity_model.includes('mistral') || oai_settings.perplexity_model.includes('mixtral')) {
            return mistralTokenizer;
        }
    }

    if (oai_settings.chat_completion_source === chat_completion_sources.GROQ) {
        if (oai_settings.groq_model.includes('qwen')) {
            return qwen2Tokenizer;
        }
        if (oai_settings.groq_model.includes('llama-3') || oai_settings.groq_model.includes('llama3')) {
            return llama3Tokenizer;
        }
        if (oai_settings.groq_model.includes('mistral') || oai_settings.groq_model.includes('mixtral')) {
            return mistralTokenizer;
        }
        if (oai_settings.groq_model.includes('gemma')) {
            return gemmaTokenizer;
        }
    }

    // Default to Turbo 3.5
    return turboTokenizer;
}

function estimateOpenAIMessageTokens(message: any, model: string): number {
    if (typeof message === 'string') {
        return guesstimate(message);
    }
    if (!message || typeof message !== 'object') {
        return 0;
    }

    let text = '';
    if (typeof message.content === 'string') {
        text = message.content;
    } else if (Array.isArray(message.content)) {
        text = message.content
            .map((part) => (typeof part?.text === 'string' ? part.text : ''))
            .join('');
    } else {
        text = JSON.stringify(message);
    }

    if (typeof message.name === 'string') {
        text += message.name;
    }

    const baseEstimate = guesstimate(text);
    // Include framing overhead for full chat message objects so subtracting 2 when !full never goes negative
    if (typeof message.role === 'string' && model !== 'claude') {
        return baseEstimate + 6;
    }
    return baseEstimate;
}

/**
 * Returns the token count for messages using the OpenAI tokenizer without synchronous XHR.
 * Uses cached exact counts when present and falls back to a fast UTF-8 byte-ratio estimate while warming the cache asynchronously.
 * @param {any[] | Object} messages
 * @param {boolean} [full=false]
 * @deprecated Use countTokensOpenAIAsync instead.
 */
export function countTokensOpenAI(messages, full = false) {
    if (!Array.isArray(messages)) {
        messages = [messages];
    }

    if (messages.length === 0) {
        return 0;
    }

    const model = getTokenizerModel();
    const effectiveFull = full || model === 'claude';

    let token_count = 0;
    const toWarm: { key: string; message: any }[] = [];

    for (const message of messages) {
        const hash = getStringHash(JSON.stringify(message));
        const cacheKey = `${model}-${hash}`;
        const cachedCount = tokenCacheGet(cacheKey);

        if (typeof cachedCount === 'number') {
            token_count += cachedCount;
        } else {
            token_count += estimateOpenAIMessageTokens(message, model);
            if (!inFlightWarmKeys.has(cacheKey)) {
                inFlightWarmKeys.add(cacheKey);
                toWarm.push({ key: cacheKey, message });
            }
        }
    }

    if (toWarm.length > 0) {
        void countTokensOpenAIBatchAsync(toWarm.map((item) => item.message), true)
            .catch(() => {
                // Best-effort background cache warming
            })
            .finally(() => {
                for (const item of toWarm) {
                    inFlightWarmKeys.delete(item.key);
                }
            });
    }

    if (!effectiveFull) token_count -= 2;

    return token_count;
}

async function fetchOpenAIMessageTokenCount(tokenizerEndpoint: string, message: any, model: string): Promise<{ count: number; exact: boolean }> {
    try {
        const data = await postJson<{ token_count?: number }>(tokenizerEndpoint, [message]);
        const count = Number(data?.token_count);
        if (!Number.isNaN(count)) {
            return { count, exact: true };
        }
    } catch (error) {
        console.error('Error counting OpenAI tokens', error);
    }
    return { count: estimateOpenAIMessageTokens(message, model), exact: false };
}

/**
 * Returns the token count for a message using the OpenAI tokenizer.
 * @param {object[]|object} messages
 * @param {boolean} full
 * @returns {Promise<number>} Token count.
 */
export async function countTokensOpenAIAsync(messages, full = false) {
    const model = getTokenizerModel();
    const tokenizerEndpoint = `/api/tokenizers/openai/count?model=${encodeURIComponent(model)}`;

    if (!Array.isArray(messages)) {
        messages = [messages];
    }

    if (messages.length === 0) {
        return 0;
    }

    const effectiveFull = full || model === 'claude';
    let token_count = 0;
    const uncached: { cacheKey: string; message: any }[] = [];

    for (const message of messages) {
        const hash = getStringHash(JSON.stringify(message));
        const cacheKey = `${model}-${hash}`;
        const cachedCount = tokenCacheGet(cacheKey);

        if (typeof cachedCount === 'number') {
            token_count += cachedCount;
        } else {
            uncached.push({ cacheKey, message });
        }
    }

    if (uncached.length > 0) {
        const counts = await Promise.all(
            uncached.map(async ({ cacheKey, message }) => {
                const { count, exact } = await fetchOpenAIMessageTokenCount(tokenizerEndpoint, message, model);
                if (exact) {
                    tokenCacheSet(cacheKey, count);
                }
                return count;
            }),
        );
        for (const count of counts) {
            token_count += count;
        }
    }

    if (!effectiveFull) token_count -= 2;

    return token_count;
}

/**
 * Counts tokens for an array of OpenAI message objects in a single batched HTTP request for cache misses.
 * Populates the cache and returns per-message token counts in the same order as `messages`.
 * Falls back gracefully to individual `countTokensOpenAIAsync` calls if the batch endpoint fails.
 * @param {any[]} messages Array of message objects to tokenize.
 * @param {boolean} [full=false] Whether to include full padding tokens (no -2 adjustment).
 * @returns {Promise<number[]>} Token counts corresponding to each message.
 */
export async function countTokensOpenAIBatchAsync(messages: any[], full = false): Promise<number[]> {
    if (!Array.isArray(messages) || messages.length === 0) {
        return [];
    }

    const model = getTokenizerModel();
    const effectiveFull = full || model === 'claude';
    const rawCounts = Array.from({ length: messages.length }, () => 0);
    const missedByKey = new Map<string, { message: any; indices: number[] }>();

    for (let i = 0; i < messages.length; i++) {
        const message = messages[i];
        const hash = getStringHash(JSON.stringify(message));
        const cacheKey = `${model}-${hash}`;
        const cachedCount = tokenCacheGet(cacheKey);

        if (typeof cachedCount === 'number') {
            rawCounts[i] = cachedCount;
        } else {
            let entry = missedByKey.get(cacheKey);
            if (!entry) {
                entry = { message, indices: [] };
                missedByKey.set(cacheKey, entry);
            }
            entry.indices.push(i);
        }
    }

    if (missedByKey.size > 0) {
        const missedKeys = Array.from(missedByKey.keys());
        const missedMessages = missedKeys.map((key) => missedByKey.get(key)!.message);

        try {
            const batchEndpoint = `/api/tokenizers/openai/count-batch?model=${encodeURIComponent(model)}`;
            const data = await postJson<{ counts?: number[] }>(batchEndpoint, {
                model,
                messages: missedMessages,
            });

            if (!Array.isArray(data?.counts) || data.counts.length !== missedMessages.length) {
                throw new Error('Invalid OpenAI batch tokenizer response');
            }

            for (let i = 0; i < missedKeys.length; i++) {
                const key = missedKeys[i];
                const entry = missedByKey.get(key)!;
                const rawCount = Number(data.counts[i]);
                const resolvedCount = Number.isNaN(rawCount) ? estimateOpenAIMessageTokens(entry.message, model) : rawCount;
                if (!Number.isNaN(rawCount)) {
                    tokenCacheSet(key, rawCount);
                }
                for (const idx of entry.indices) {
                    rawCounts[idx] = resolvedCount;
                }
            }
        } catch (error) {
            console.warn('OpenAI batch tokenizer request failed, falling back to individual requests', error);
            const fallbackCounts = await Promise.all(missedMessages.map((msg) => countTokensOpenAIAsync(msg, true)));
            for (let i = 0; i < missedKeys.length; i++) {
                const entry = missedByKey.get(missedKeys[i])!;
                const rawCount = fallbackCounts[i] ?? 0;
                for (const idx of entry.indices) {
                    rawCounts[idx] = rawCount;
                }
            }
        }
    }

    return effectiveFull ? rawCounts : rawCounts.map((count) => count - 2);
}

/**
 * Count tokens asynchronously using the server API via fetch.
 * @param {string} endpoint API endpoint.
 * @param {string} str String to tokenize.
 * @returns {Promise<number>} Token count.
 */
async function countTokensFromServerAsync(endpoint: string, str: string): Promise<{ count: number; exact: boolean }> {
    try {
        const data = await postJson<{ count?: number }>(endpoint, { text: str });
        if (typeof data?.count === 'number' && !Number.isNaN(data.count)) {
            return { count: data.count, exact: true };
        }
        return { count: apiFailureTokenCount(str), exact: false };
    } catch {
        return { count: apiFailureTokenCount(str), exact: false };
    }
}

function apiFailureTokenCount(str: string) {
    console.error('Error counting tokens');
    if (!sessionStorage.getItem(TOKENIZER_WARNING_KEY)) {
        sessionStorage.setItem(TOKENIZER_WARNING_KEY, String(true));
    }

    return guesstimate(str);
}

/**
 * Calls the underlying tokenizer model to encode a string to tokens.
 * @param {string} endpoint API endpoint.
 * @param {string} str String to tokenize.
 * @param {function} [resolve] Promise resolve function.
 * @returns {number[]} Array of token ids.
 */
function getTextTokensFromServer(endpoint: string, str: string, resolve?: (ids: number[]) => void) {
    const isAsync = typeof resolve === 'function';
    let ids = [];
    jQuery.ajax({
        async: isAsync,
        type: 'POST',
        url: endpoint,
        data: JSON.stringify({ text: str }),
        dataType: 'json',
        contentType: 'application/json',
        success: function (data) {
            ids = data.ids;

            // Don't want to break reverse compatibility, so sprinkle in some of the JS magic
            if (Array.isArray(data.chunks)) {
                Object.defineProperty(ids, 'chunks', { value: data.chunks });
            }

            isAsync && resolve(ids);
        },
    });
    return ids;
}

/**
 * Calls the underlying tokenizer model to decode token ids to text.
 * @param {string} endpoint API endpoint.
 * @param {number[]} ids Array of token ids
 * @param {function} [resolve] Promise resolve function.
 * @returns {({ text: string, chunks?: string[] })} Decoded token text as a single string and individual chunks (if available).
 */
function decodeTextTokensFromServer(endpoint: string, ids: number[], resolve?: (result: { text: string; chunks?: string[] }) => void) {
    const isAsync = typeof resolve === 'function';
    let text = '';
    let chunks = [];
    jQuery.ajax({
        async: isAsync,
        type: 'POST',
        url: endpoint,
        data: JSON.stringify({ ids: ids }),
        dataType: 'json',
        contentType: 'application/json',
        success: function (data) {
            text = data.text;
            chunks = data.chunks;
            isAsync && resolve({ text, chunks });
        },
    });
    return { text, chunks };
}

/**
 * Encodes a string to tokens using the server API.
 * @param {number} tokenizerType Tokenizer type.
 * @param {string} str String to tokenize.
 * @returns {number[]} Array of token ids.
 */
export function getTextTokens(tokenizerType: number, str: string) {
    if (tokenizerType === tokenizers.API_CURRENT || tokenizerType === tokenizers.API_TEXTGENERATIONWEBUI || tokenizerType === tokenizers.API_KOBOLD) {
        return [];
    }
    const tokenizerEndpoints = TOKENIZER_URLS[tokenizerType];
    if (!tokenizerEndpoints) {
        apiFailureTokenCount(str);
        console.warn('Unknown tokenizer type', tokenizerType);
        return [];
    }
    let endpointUrl = tokenizerEndpoints.encode;
    if (!endpointUrl) {
        apiFailureTokenCount(str);
        console.warn('This tokenizer type does not support encoding', tokenizerType);
        return [];
    }
    if (tokenizerType === tokenizers.OPENAI) {
        endpointUrl += `?model=${getTokenizerModel()}`;
    }
    return getTextTokensFromServer(endpointUrl, str);
}

/**
 * Decodes token ids to text using the server API.
 * @param {number} tokenizerType Tokenizer type.
 * @param {number[]} ids Array of token ids
 * @returns {({ text: string, chunks?: string[] })} Decoded token text as a single string and individual chunks (if available).
 */
export function decodeTextTokens(tokenizerType: number, ids: number[]) {
    if (tokenizerType === tokenizers.API_CURRENT || tokenizerType === tokenizers.API_TEXTGENERATIONWEBUI || tokenizerType === tokenizers.API_KOBOLD) {
        return decodeTextTokens(tokenizers.NONE, ids);
    }
    const tokenizerEndpoints = TOKENIZER_URLS[tokenizerType];
    if (!tokenizerEndpoints) {
        console.warn('Unknown tokenizer type', tokenizerType);
        return { text: '', chunks: [] };
    }
    let endpointUrl = tokenizerEndpoints.decode;
    if (!endpointUrl) {
        console.warn('This tokenizer type does not support decoding', tokenizerType);
        return { text: '', chunks: [] };
    }
    if (tokenizerType === tokenizers.OPENAI) {
        endpointUrl += `?model=${getTokenizerModel()}`;
    }
    return decodeTextTokensFromServer(endpointUrl, ids);
}

export async function initTokenizers() {
    await loadTokenCache();
    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden' && tokenCacheDirty) {
                void flushTokenCache();
            }
        });
    }
    registerDebugFunction('resetTokenCache', 'Reset token cache', 'Purges the calculated token counts. Use this if you want to force a full re-tokenization of all chats or suspect the token counts are wrong.', resetTokenCache);
}

