import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mime from 'mime-types';
import { serverDirectory } from './server-directory.js';
import { getRequestURL, isFileURL, isPathUnderParent } from './util.js';

const originalFetch = globalThis.fetch;

const ALLOWED_EXTENSIONS = ['.wasm'];

globalThis.fetch = async (request: string | URL | Request, options?: RequestInit): Promise<Response> => {
    if (!isFileURL(request)) {
        return originalFetch(request, options);
    }
    const url = getRequestURL(request);
    const filePath = path.resolve(fileURLToPath(url));
    if (!isPathUnderParent(serverDirectory, filePath)) {
        throw new Error('Requested file path is outside of the server directory.');
    }
    const parsedPath = path.parse(filePath);
    if (!ALLOWED_EXTENSIONS.includes(parsedPath.ext)) {
        throw new Error('Unsupported file extension.');
    }
    const buffer = await fs.promises.readFile(filePath);
    return new Response(new Uint8Array(buffer), {
        status: 200,
        statusText: 'OK',
        headers: {
            'Content-Type': mime.lookup(parsedPath.base) || 'application/octet-stream',
            'Content-Length': buffer.length.toString(),
        },
    });
};
