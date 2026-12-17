import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';
import type { Response as ExpressResponse, NextFunction, Request, RequestHandler } from 'express';

export type FetchLikeResponse = {
    ok: boolean;
    status: number;
    statusText: string;
    body: ReadableStream<Uint8Array> | Readable | null;
    text(): Promise<string>;
};

/**
 * Wraps an async Express 4 route handler so rejected promises propagate to Express error middleware.
 */
export function asyncHandler(
    fn: (req: Request, res: ExpressResponse, next: NextFunction) => unknown | Promise<unknown>,
): RequestHandler {
    return (req, res, next) => {
        Promise.resolve(fn(req, res, next)).catch(next);
    };
}

/**
 * Safely attaches a client-disconnect handler without stripping unrelated listeners from the underlying TCP socket.
 * Returns a cleanup callback to detach the listener once the request finishes normally.
 */
export function attachAbortOnClose(req: Request, res: ExpressResponse, onClose: () => void): () => void {
    let closed = false;
    const handler = () => {
        if (closed || res.writableEnded) {
            return;
        }
        closed = true;
        onClose();
    };
    res.once('close', handler);
    req.once('aborted', handler);
    return () => {
        closed = true;
        res.off('close', handler);
        req.off('aborted', handler);
    };
}

export function getBasicAuthHeader(auth: string): string {
    const encoded = Buffer.from(`${auth}`).toString('base64');
    return `Basic ${encoded}`;
}

export function trimV1(str: unknown): string {
    return String(str ?? '')
        .replace(/\/$/, '')
        .replace(/\/v1$/, '');
}

export function trimTrailingSlash(str: unknown): string {
    return String(str ?? '').replace(/\/$/, '');
}

export function isValidUrl(url: string): boolean {
    return URL.canParse(url);
}

export function joinUrl(...parts: string[]): string {
    return parts
        .filter((part) => part !== undefined && part !== null && part !== '')
        .map((part, index) => {
            if (index === 0) return part.replace(/\/+$/, '');
            return part.replace(/^\/+/, '').replace(/\/+$/, '');
        })
        .join('/');
}

/**
 * Pipes a Web Fetch Response (or Node Readable-backed response) to an Express Response.
 */
export async function forwardFetchResponse(from: FetchLikeResponse, to: ExpressResponse): Promise<void> {
    let statusCode = from.status;
    const statusText = from.statusText;

    // Avoid forwarding 401 as it triggers browser Basic Auth reset.
    if (statusCode === 401) {
        statusCode = 400;
    }

    to.statusCode = statusCode;
    to.statusMessage = statusText;

    if (!from.ok) {
        try {
            const rawErrorText = await from.text();
            const detail = rawErrorText || 'Unknown error occurred';
            console.warn(`Streaming request failed with status ${from.status} ${statusText}: ${detail}`);
            to.end(rawErrorText, 'utf-8');
        } catch {
            console.warn(`Streaming request failed with status ${from.status} ${statusText}: Unknown error occurred`);
            to.end();
        }
        return;
    }

    if (!from.body) {
        to.end();
        return;
    }

    if (from.body instanceof Readable) {
        const nodeStream = from.body;
        const onSocketClose = () => {
            nodeStream.destroy();
            if (!to.writableEnded) {
                to.end();
            }
        };
        if (to.socket) {
            to.socket.once('close', onSocketClose);
        }
        nodeStream.on('error', (error) => {
            console.error('Error while forwarding stream:', error);
            if (!to.writableEnded) {
                to.end();
            }
        });
        nodeStream.on('end', () => {
            console.info('Streaming request finished');
            if (to.socket) {
                to.socket.off('close', onSocketClose);
            }
            if (!to.writableEnded) {
                to.end();
            }
        });
        nodeStream.pipe(to);
        return;
    }

    // Native Web ReadableStream (Node 22+ fetch / undici)
    const reader = from.body.getReader();
    let aborted = false;
    const onClose = () => {
        aborted = true;
        reader.cancel().catch(() => {});
        if (!to.writableEnded) {
            to.end();
        }
    };
    to.once('close', onClose);

    try {
        while (true) {
            if (aborted) break;
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            if (value && value.byteLength > 0 && !to.writableEnded) {
                const canContinue = to.write(value);
                if (!canContinue) {
                    await new Promise<void>((resolve) => to.once('drain', resolve));
                }
            }
        }
        console.info('Streaming request finished');
    } catch (error) {
        if (!aborted) {
            console.error('Error forwarding streaming response:', error);
        }
    } finally {
        to.off('close', onClose);
        if (!to.writableEnded) {
            to.end();
        }
    }
}
