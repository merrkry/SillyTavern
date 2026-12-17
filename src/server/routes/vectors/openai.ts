import type { UserDirectoryList } from '../../../shared/types.js';
import { OPENROUTER_HEADERS } from '../../core/constants.js';
import { readSecret, SECRET_KEYS } from '../secrets.js';

interface OpenAIVectorBody {
    input: string[];
    model: string | null;
}

interface OpenAIVectorSourceConfig {
    secretKey: string;
    url: string;
    model: string;
    headers: Record<string, string>;
    processBody?: (body: OpenAIVectorBody) => void;
}

const SOURCES: Record<string, OpenAIVectorSourceConfig> = {
    togetherai: {
        secretKey: SECRET_KEYS.TOGETHERAI,
        url: 'https://api.together.xyz/v1',
        model: 'togethercomputer/m2-bert-80M-32k-retrieval',
        headers: {},
    },
    mistral: {
        secretKey: SECRET_KEYS.MISTRALAI,
        url: 'https://api.mistral.ai/v1',
        model: 'mistral-embed',
        headers: {},
    },
    openai: {
        secretKey: SECRET_KEYS.OPENAI,
        url: 'https://api.openai.com/v1',
        model: 'text-embedding-ada-002',
        headers: {},
    },
    electronhub: {
        secretKey: SECRET_KEYS.ELECTRONHUB,
        url: 'https://api.electronhub.ai/v1',
        model: 'text-embedding-3-small',
        headers: {},
    },
    openrouter: {
        secretKey: SECRET_KEYS.OPENROUTER,
        url: 'https://openrouter.ai/api/v1',
        model: 'openai/text-embedding-3-large',
        headers: { ...OPENROUTER_HEADERS },
    },
    chutes: {
        secretKey: SECRET_KEYS.CHUTES,
        url: 'https://{{MODEL}}.chutes.ai/v1',
        model: 'chutes-qwen-qwen3-embedding-8b',
        headers: {},
        processBody: (body) => {
            body.model = null;
        },
    },
    nanogpt: {
        secretKey: SECRET_KEYS.NANOGPT,
        url: 'https://nano-gpt.com/api/v1',
        model: 'text-embedding-3-small',
        headers: {},
    },
    siliconflow: {
        secretKey: SECRET_KEYS.SILICONFLOW,
        url: 'https://api.siliconflow.com/v1',
        model: 'Qwen/Qwen3-Embedding-0.6B',
        headers: {},
    },
    workers_ai: {
        secretKey: SECRET_KEYS.WORKERS_AI,
        url: '', // Constructed at runtime from account ID via urlOverride
        model: '@cf/baai/bge-m3',
        headers: {},
    },
};

/**
 * Gets the vector for the given text batch from an OpenAI compatible endpoint.
 */
export async function getOpenAIBatchVector(
    texts: string[],
    source: string,
    directories: UserDirectoryList,
    model = '',
    urlOverride: string | null = null,
): Promise<number[][]> {
    const config = SOURCES[source];

    if (!config) {
        console.error('Unknown source', source);
        throw new Error('Unknown source');
    }

    const key = readSecret(directories, config.secretKey);

    if (!key) {
        console.warn('No API key found');
        throw new Error('No API key found');
    }

    const modelName = model || config.model;
    const url = urlOverride || config.url?.replace('{{MODEL}}', modelName);

    if (!url) {
        throw new Error(`No API URL configured for source ${source}`);
    }

    const body: OpenAIVectorBody = {
        input: texts,
        model: modelName,
    };

    if (typeof config.processBody === 'function') {
        config.processBody(body);
    }

    const response = await fetch(`${url}/embeddings`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`,
            ...config.headers,
        },
        body: JSON.stringify(body),
    });

    if (!response.ok) {
        const text = await response.text();
        console.warn('API request failed', response.statusText, text);
        throw new Error('API request failed');
    }

    const data = (await response.json()) as {
        data?: Array<{ index: number; embedding: number[] }>;
    };

    if (!Array.isArray(data?.data)) {
        console.warn('API response was not an array');
        throw new Error('API response was not an array');
    }

    // Sort data by x.index to ensure the order is correct
    return data.data.toSorted((a, b) => a.index - b.index).map((x) => x.embedding);
}

/**
 * Gets the vector for the given text from an OpenAI compatible endpoint.
 */
export async function getOpenAIVector(
    text: string,
    source: string,
    directories: UserDirectoryList,
    model = '',
    urlOverride: string | null = null,
): Promise<number[]> {
    const vectors = await getOpenAIBatchVector([text], source, directories, model, urlOverride);
    return vectors[0];
}
