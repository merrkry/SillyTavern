import type { UserDirectoryList } from '../../../shared/types.js';
import { readSecret, SECRET_KEYS } from '../secrets.js';

/**
 * Gets the vector for the given text batch from Cohere.
 */
export async function getCohereBatchVector(
    texts: string[],
    isQuery: boolean,
    directories: UserDirectoryList,
    model: string,
): Promise<number[][]> {
    const key = readSecret(directories, SECRET_KEYS.COHERE);

    if (!key) {
        console.warn('No API key found');
        throw new Error('No API key found');
    }

    const response = await fetch('https://api.cohere.ai/v2/embed', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
            texts,
            model,
            embedding_types: ['float'],
            input_type: isQuery ? 'search_query' : 'search_document',
            truncate: 'END',
        }),
    });

    if (!response.ok) {
        const text = await response.text();
        console.warn('API request failed', response.statusText, text);
        throw new Error('API request failed');
    }

    const data = (await response.json()) as { embeddings?: { float?: number[][] } };
    if (!Array.isArray(data?.embeddings?.float)) {
        console.warn('API response was not an array');
        throw new Error('API response was not an array');
    }

    return data.embeddings.float;
}

/**
 * Gets the vector for the given text from Cohere.
 */
export async function getCohereVector(
    text: string,
    isQuery: boolean,
    directories: UserDirectoryList,
    model: string,
): Promise<number[]> {
    const vectors = await getCohereBatchVector([text], isQuery, directories, model);
    return vectors[0];
}
