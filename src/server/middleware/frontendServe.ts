import fs from 'node:fs';
import path from 'node:path';
import express, { type RequestHandler } from 'express';
import { serverDirectory } from '../core/server-directory.js';

export interface FrontendServeResult {
    middleware: RequestHandler;
    indexHtmlPath: string;
    distDir: string;
}

/**
 * Creates middleware and resolves entry paths for serving the built frontend
 * (`dist/client`) ahead of the `public/` static fallback.
 */
export function createFrontendServeMiddleware(): FrontendServeResult {
    const distDir = path.join(serverDirectory, 'dist', 'client');

    const builtIndexHtmlPath = path.join(distDir, 'index.html');
    const fallbackIndexHtmlPath = path.join(serverDirectory, 'public', 'index.html');
    const indexHtmlPath = fs.existsSync(builtIndexHtmlPath) ? builtIndexHtmlPath : fallbackIndexHtmlPath;

    // Serve built static assets (/script.js, /lib.js, /scripts/*.js, /assets/*, etc.)
    // from distDir before falling through to public/ static assets.
    // Disable index serving here so `/` still flows through cacheBuster + login redirect logic.
    const middleware: RequestHandler = express.static(distDir, { index: false });

    return {
        middleware,
        indexHtmlPath,
        distDir,
    };
}

export default createFrontendServeMiddleware;
