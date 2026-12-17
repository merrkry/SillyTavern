import type { Request, Response } from 'express';
import { forwardFetchResponse } from '../core/http.js';

const HEADERS_TO_REMOVE = new Set([
    'x-csrf-token',
    'host',
    'referer',
    'origin',
    'cookie',
    'x-forwarded-for',
    'x-forwarded-protocol',
    'x-forwarded-proto',
    'x-forwarded-host',
    'x-real-ip',
    'sec-fetch-mode',
    'sec-fetch-site',
    'sec-fetch-dest',
    'content-length',
    'transfer-encoding',
]);

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH']);

/**
 * Middleware to proxy requests to a different domain.
 */
export default async function corsProxyMiddleware(req: Request, res: Response): Promise<void> {
    const url = req.params.url;

    if (!url) {
        res.status(400).send('Missing target URL');
        return;
    }

    // Disallow circular requests
    const host = req.get('host');
    if (host) {
        const serverUrl = `${req.protocol}://${host}`;
        if (url.startsWith(serverUrl)) {
            res.status(400).send('Circular requests are not allowed');
            return;
        }
    }

    try {
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
            if (HEADERS_TO_REMOVE.has(key.toLowerCase()) || value === undefined) {
                continue;
            }
            if (Array.isArray(value)) {
                for (const item of value) {
                    headers.append(key, item);
                }
            } else {
                headers.set(key, value);
            }
        }

        // Force a set of encodings that undici/native fetch can transparently decompress.
        // Some origins (e.g. Cloudflare-fronted sites) respond with zstd when a browser's
        // full Accept-Encoding list is forwarded as-is; native fetch may not decode zstd,
        // which would pipe compressed bytes straight through to the client as garbage.
        headers.set('accept-encoding', 'gzip, deflate, br');

        const response = await fetch(url, {
            method: req.method,
            headers,
            body: BODY_METHODS.has(req.method.toUpperCase()) ? JSON.stringify(req.body) : undefined,
        });

        // Copy over relevant response params to the proxy response
        await forwardFetchResponse(response, res);
    } catch (error) {
        console.error('Error in CORS proxy middleware:', error);
        if (!res.headersSent) {
            res.sendStatus(500);
            return;
        }
        res.end();
    }
}
