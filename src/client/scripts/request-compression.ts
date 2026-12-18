import { gzip } from '../lib.js';

export interface RequestCompressionConfig {
    enabled: boolean;
    minPayloadSize: number;
    maxPayloadSize: number;
    timeout: number;
}

const requestCompressionConfig: RequestCompressionConfig = {
    enabled: false,
    minPayloadSize: 0,
    maxPayloadSize: 0,
    timeout: 0,
};

/**
 * Sets the configuration for request compression from the server.
 */
export function setRequestCompressionConfig(config?: Partial<RequestCompressionConfig> | null): void {
    Object.assign(requestCompressionConfig, config ?? {});
}

const noop = (): void => {};

function gzipBuffer(input: Uint8Array<ArrayBuffer>): {
    promise: Promise<Uint8Array<ArrayBuffer>>;
    terminate: () => void;
} {
    let terminate: () => void = noop;
    const promise = new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
        try {
            terminate = gzip(input, (error, compressed) => {
                if (error) {
                    reject(error);
                    return;
                }

                resolve(new Uint8Array(compressed));
            });
        } catch (error) {
            reject(error);
        }
    });
    return { promise, terminate };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error(`${label}_timeout`)), timeoutMs);
    });

    try {
        return await Promise.race([promise, timeoutPromise]);
    } finally {
        if (timeoutId !== null) {
            clearTimeout(timeoutId);
        }
    }
}

/**
 * Compresses a fetch request using gzip when supported and worthwhile.
 * Compression is skipped when disabled, body is too small/large,
 * body is not a string, or compression fails/times out.
 */
export async function compressRequest(request: RequestInit): Promise<RequestInit> {
    const plainRequest: RequestInit = { ...request };
    const requestBody = plainRequest.body;

    if (!requestCompressionConfig.enabled) {
        return plainRequest;
    }

    if (!requestBody || typeof requestBody !== 'string') {
        return plainRequest;
    }

    const textEncoder = new TextEncoder();
    const encodedBody = textEncoder.encode(requestBody);
    const bodySize = encodedBody.byteLength;
    const minBytes = Number(requestCompressionConfig.minPayloadSize) || 0;
    const maxBytes = Number(requestCompressionConfig.maxPayloadSize) || 0;

    if (bodySize < minBytes || (maxBytes > 0 && bodySize > maxBytes)) {
        return plainRequest;
    }

    const { promise, terminate } = gzipBuffer(encodedBody);

    try {
        const compressedBody = await withTimeout(promise, requestCompressionConfig.timeout, 'compress_fflate_gzip');

        if (!compressedBody || compressedBody.byteLength >= bodySize) {
            return plainRequest;
        }

        const headers = new Headers(plainRequest.headers ?? {});
        headers.set('Content-Encoding', 'gzip');

        return {
            ...plainRequest,
            headers,
            body: compressedBody,
        };
    } catch (error) {
        terminate();
        console.warn('Failed to compress request body, using plain request.', error);
        return plainRequest;
    }
}
