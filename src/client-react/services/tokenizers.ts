import { CHAT_COMPLETION_SOURCES } from '../../shared/constants.js';
import { useAppStore } from '../stores/useAppStore.js';
import { apiPost } from './api.js';

export const BYTES_PER_TOKEN = 3.35;
export const CHARACTERS_PER_TOKEN_RATIO = 3.35;
export const TOKENIZER_WARNING_KEY = 'TokenizerWarningShown';
export const TOKENIZER_SUPPORTED_KEY = 'TokenizerSupported';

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
} as const;

export const ENCODE_TOKENIZERS: number[] = [
    tokenizers.GPT2,
    tokenizers.OPENAI,
    tokenizers.LLAMA,
    tokenizers.NERD,
    tokenizers.NERD2,
    tokenizers.MISTRAL,
    tokenizers.YI,
    tokenizers.CLAUDE,
    tokenizers.LLAMA3,
    tokenizers.GEMMA,
    tokenizers.JAMBA,
    tokenizers.QWEN2,
    tokenizers.COMMAND_R,
    tokenizers.NEMO,
    tokenizers.DEEPSEEK,
    tokenizers.COMMAND_A,
];

export const TEXTGEN_TOKENIZERS: number[] = [];

const TOKENIZER_ENDPOINT_MAP: Record<number, string> = {
    [tokenizers.NONE]: 'none',
    [tokenizers.GPT2]: 'gpt2',
    [tokenizers.OPENAI]: 'openai',
    [tokenizers.LLAMA]: 'llama',
    [tokenizers.NERD]: 'nerdstash',
    [tokenizers.NERD2]: 'nerdstash_v2',
    [tokenizers.MISTRAL]: 'mistral',
    [tokenizers.YI]: 'yi',
    [tokenizers.CLAUDE]: 'claude',
    [tokenizers.LLAMA3]: 'llama3',
    [tokenizers.GEMMA]: 'gemma',
    [tokenizers.JAMBA]: 'jamba',
    [tokenizers.QWEN2]: 'qwen2',
    [tokenizers.COMMAND_R]: 'command-r',
    [tokenizers.NEMO]: 'nemo',
    [tokenizers.DEEPSEEK]: 'deepseek',
    [tokenizers.COMMAND_A]: 'command-a',
};

const MAX_TOKEN_CACHE_ENTRIES = 5000;
const tokenCache = new Map<string, number>();

function cacheKey(model: string, text: string): string {
    return `${model}\0${text}`;
}

function cacheGet(model: string, text: string): number | undefined {
    const key = cacheKey(model, text);
    const val = tokenCache.get(key);
    if (val !== undefined) {
        tokenCache.delete(key);
        tokenCache.set(key, val);
    }
    return val;
}

function cacheSet(model: string, text: string, count: number): void {
    const key = cacheKey(model, text);
    if (tokenCache.has(key)) {
        tokenCache.delete(key);
    } else if (tokenCache.size >= MAX_TOKEN_CACHE_ENTRIES) {
        const oldest = tokenCache.keys().next().value;
        if (oldest !== undefined) {
            tokenCache.delete(oldest);
        }
    }
    tokenCache.set(key, count);
}

/**
 * Fast local heuristic token estimator (zero synchronous network XHR).
 * Accounts for CJK characters being roughly 1.5x denser in tokens than ASCII.
 */
export function guesstimate(text: string): number {
    if (!text) return 0;
    let cjk = 0;
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (
            (code >= 0x3000 && code <= 0x9fff) ||
            (code >= 0xac00 && code <= 0xd7af) ||
            (code >= 0xf900 && code <= 0xfaff)
        ) {
            cjk++;
        }
    }
    const ascii = text.length - cjk;
    return Math.ceil(ascii / CHARACTERS_PER_TOKEN_RATIO + cjk / 1.5);
}

export function getTokenizerModel(): string {
    const oai = useAppStore.getState().oai_settings;
    const source = oai?.chat_completion_source || CHAT_COMPLETION_SOURCES.OPENAI;
    switch (source) {
        case CHAT_COMPLETION_SOURCES.CLAUDE:
            return String(oai?.claude_model || 'claude');
        case CHAT_COMPLETION_SOURCES.MAKERSUITE:
            return String(oai?.google_model || oai?.makersuite_model || 'gemini-2.5-flash');
        case CHAT_COMPLETION_SOURCES.VERTEXAI:
            return String(oai?.vertexai_model || 'gemini-2.5-flash');
        case CHAT_COMPLETION_SOURCES.DEEPSEEK:
            return String(oai?.deepseek_model || 'deepseek-chat');
        case CHAT_COMPLETION_SOURCES.MISTRALAI:
            return String(oai?.mistralai_model || 'mistral');
        case CHAT_COMPLETION_SOURCES.COHERE:
            return String(oai?.cohere_model || 'command-a');
        case CHAT_COMPLETION_SOURCES.OPENROUTER:
            return String(oai?.openrouter_model || 'gpt-4o');
        case CHAT_COMPLETION_SOURCES.GROQ:
            return String(oai?.groq_model || 'llama3');
        case CHAT_COMPLETION_SOURCES.XAI:
            return String(oai?.xai_model || 'gpt-4o');
        case CHAT_COMPLETION_SOURCES.CUSTOM:
            return String(oai?.custom_model || 'gpt-4o');
        default:
            return String(oai?.openai_model || 'gpt-4o');
    }
}

export function getTokenCount(text: string, padding = 0): number {
    if (!text) return padding;
    const model = getTokenizerModel();
    const cached = cacheGet(model, text);
    if (cached !== undefined) {
        return cached + padding;
    }
    return guesstimate(text) + padding;
}

export async function getTokenCountBatchAsync(texts: string[], modelOverride?: string): Promise<number[]> {
    if (!Array.isArray(texts) || texts.length === 0) {
        return [];
    }

    const model = modelOverride || getTokenizerModel();
    const results: number[] = Array.from({ length: texts.length }, () => 0);
    const missingIndices: number[] = [];
    const missingTexts: string[] = [];

    for (let i = 0; i < texts.length; i++) {
        const text = String(texts[i] ?? '');
        if (!text) {
            results[i] = 0;
            continue;
        }
        const cached = cacheGet(model, text);
        if (cached !== undefined) {
            results[i] = cached;
        } else {
            missingIndices.push(i);
            missingTexts.push(text);
        }
    }

    if (missingTexts.length === 0) {
        return results;
    }

    try {
        const data = await apiPost<{ counts?: number[] }>('/api/tokenizers/openai/count-batch', {
            model,
            texts: missingTexts,
        });
        const counts = Array.isArray(data?.counts) ? data.counts : [];
        for (let i = 0; i < missingIndices.length; i++) {
            const idx = missingIndices[i];
            const count = typeof counts[i] === 'number' ? counts[i] : guesstimate(missingTexts[i]);
            results[idx] = count;
            cacheSet(model, missingTexts[i], count);
        }
    } catch {
        for (let i = 0; i < missingIndices.length; i++) {
            const idx = missingIndices[i];
            const count = guesstimate(missingTexts[i]);
            results[idx] = count;
            cacheSet(model, missingTexts[i], count);
        }
    }

    return results;
}

export async function getTokenCountAsync(text: string, padding = 0): Promise<number> {
    if (!text) return padding;
    const [count] = await getTokenCountBatchAsync([text]);
    return (count ?? 0) + padding;
}

export async function countTokensOpenAIAsync(messages: Array<Record<string, any>>, _full = false): Promise<number> {
    if (!Array.isArray(messages) || messages.length === 0) return 0;
    const model = getTokenizerModel();
    try {
        const data = await apiPost<{ token_count?: number }>(
            `/api/tokenizers/openai/count?model=${encodeURIComponent(model)}`,
            messages,
        );
        if (typeof data?.token_count === 'number') {
            return data.token_count;
        }
    } catch {
        // Fallback to local sum
    }
    return countTokensOpenAI(messages, _full);
}

export function countTokensOpenAI(messages: Array<Record<string, any>>, _full = false): number {
    if (!Array.isArray(messages)) return 0;
    let total = 3;
    for (const msg of messages) {
        if (!msg) continue;
        total += 3;
        if (typeof msg.content === 'string') {
            total += getTokenCount(msg.content);
        } else if (Array.isArray(msg.content)) {
            for (const part of msg.content) {
                if (typeof part?.text === 'string') {
                    total += getTokenCount(part.text);
                }
            }
        }
        if (typeof msg.name === 'string') {
            total += getTokenCount(msg.name) + 1;
        }
    }
    return total;
}

export async function getTextTokens(
    tokenizerType: number,
    text: string,
): Promise<{ ids: number[]; count: number; chunks?: string[] }> {
    const endpoint = TOKENIZER_ENDPOINT_MAP[tokenizerType] || 'openai';
    const model = getTokenizerModel();
    const url =
        endpoint === 'openai'
            ? `/api/tokenizers/openai/encode?model=${encodeURIComponent(model)}`
            : `/api/tokenizers/${endpoint}/encode`;
    try {
        const res = await apiPost<{ ids?: number[]; count?: number; chunks?: string[] }>(url, { text });
        const ids = Array.isArray(res?.ids) ? res.ids : [];
        const count = typeof res?.count === 'number' ? res.count : ids.length || guesstimate(text);
        return { ids, count, chunks: res?.chunks };
    } catch {
        return { ids: [], count: guesstimate(text), chunks: [] };
    }
}

export async function decodeTextTokens(
    tokenizerType: number,
    ids: number[],
): Promise<{ text: string; chunks?: string[] }> {
    const endpoint = TOKENIZER_ENDPOINT_MAP[tokenizerType] || 'openai';
    const model = getTokenizerModel();
    const url =
        endpoint === 'openai'
            ? `/api/tokenizers/openai/decode?model=${encodeURIComponent(model)}`
            : `/api/tokenizers/${endpoint}/decode`;
    try {
        const res = await apiPost<{ text?: string; chunks?: string[] }>(url, { ids });
        return { text: res?.text ?? '', chunks: res?.chunks };
    } catch {
        return { text: '', chunks: [] };
    }
}

export function getAvailableTokenizers(): number[] {
    return Object.values(tokenizers);
}

export function selectTokenizer(): number {
    return tokenizers.BEST_MATCH;
}

export function getFriendlyTokenizerName(tokenizerType: number): string {
    return TOKENIZER_ENDPOINT_MAP[tokenizerType] || 'Best match';
}

export function getTokenizerBestMatch(): number {
    const model = getTokenizerModel().toLowerCase();
    if (model.includes('claude')) return tokenizers.CLAUDE;
    if (model.includes('deepseek')) return tokenizers.DEEPSEEK;
    if (model.includes('gemini') || model.includes('gemma')) return tokenizers.GEMMA;
    if (model.includes('llama-3') || model.includes('llama3')) return tokenizers.LLAMA3;
    if (model.includes('mistral')) return tokenizers.MISTRAL;
    if (model.includes('command-a')) return tokenizers.COMMAND_A;
    if (model.includes('command-r')) return tokenizers.COMMAND_R;
    if (model.includes('qwen')) return tokenizers.QWEN2;
    return tokenizers.OPENAI;
}

export function saveTokenCache(): void {
    // Bounded in-memory LRU cache only; no localStorage bloat.
}

export function initTokenizers(): void {
    // No-op in React frontend.
}
