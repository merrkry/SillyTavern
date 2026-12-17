import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { hostValidationMiddleware, isHostAllowed } from 'host-validation-middleware';
import { color, getConfigValue, safeReadFileSync } from '../core/util.js';

const knownHosts = new Set<string>();
const maxKnownHosts = 1000;

const hostWhitelistEnabled = Boolean(getConfigValue('hostWhitelist.enabled', false, 'boolean'));
const rawHostWhitelist = getConfigValue<unknown>('hostWhitelist.hosts', []);
const hostWhitelist: readonly string[] = Object.freeze(
    Array.isArray(rawHostWhitelist) ? rawHostWhitelist.map(String) : [],
);
const hostWhitelistScan = Boolean(getConfigValue('hostWhitelist.scan', false, 'boolean'));

let cachedErrorPage: string | null = null;
let cachedErrorPagePath: string | null = null;

function getHostNotAllowedPage(): string {
    const filePath = path.join(globalThis.DATA_ROOT, '_errors', 'host-not-allowed.html');
    if (cachedErrorPage !== null && cachedErrorPagePath === filePath) {
        return cachedErrorPage;
    }
    const content = safeReadFileSync(filePath) ?? '';
    cachedErrorPagePath = filePath;
    cachedErrorPage = content;
    return content;
}

const validationMiddleware = hostValidationMiddleware({
    allowedHosts: hostWhitelist,
    generateErrorMessage: () => getHostNotAllowedPage(),
    errorResponseContentType: 'text/html',
});

/**
 * Middleware to validate remote hosts.
 * Useful to protect against DNS rebinding attacks.
 */
export default function hostWhitelistMiddleware(req: Request, res: Response, next: NextFunction): void | Promise<void> {
    const hostValue = req.headers.host;
    if (
        hostWhitelistScan &&
        hostValue !== undefined &&
        !isHostAllowed(hostValue, hostWhitelist) &&
        !knownHosts.has(hostValue) &&
        knownHosts.size < maxKnownHosts
    ) {
        const isFirstWarning = knownHosts.size === 0;
        console.warn(color.red('Request from untrusted host:'), hostValue);
        console.warn(`If you trust this host, you can add it to ${color.yellow('hostWhitelist.hosts')} in config.yaml`);
        if (!hostWhitelistEnabled && isFirstWarning) {
            console.warn(
                `To protect against host spoofing, consider setting ${color.yellow('hostWhitelist.enabled')} to true`,
            );
        }
        if (isFirstWarning) {
            console.warn(`To disable this warning, set ${color.yellow('hostWhitelist.scan')} to false`);
        }
        knownHosts.add(hostValue);
    }

    if (!hostWhitelistEnabled) {
        next();
        return;
    }

    return validationMiddleware(req, res, next);
}
