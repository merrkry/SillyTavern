import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import Handlebars from 'handlebars';
import ipMatching, { type IPMatch } from 'ip-matching';
import { filterValidIpPatterns, getIpFromRequest, getRealOrForwardedIp } from '../core/express-common.js';
import { color, getConfigValue, isDocker, safeReadFileSync } from '../core/util.js';

const whitelistPath = path.join(process.cwd(), './whitelist.txt');
const enableForwardedWhitelist = Boolean(getConfigValue('enableForwardedWhitelist', false, 'boolean'));
const whitelistDockerHosts = Boolean(getConfigValue('whitelistDockerHosts', true, 'boolean'));

let rawWhitelist: unknown = getConfigValue('whitelist', []);

if (fs.existsSync(whitelistPath)) {
    console.warn(color.yellow('whitelist.txt is deprecated and will be removed in a future release.'));
    console.warn(
        color.yellow(
            'Please migrate its contents to the whitelist field in config.yaml. See the documentation for more details.',
        ),
    );
    try {
        const whitelistTxt = fs.readFileSync(whitelistPath, 'utf-8');
        rawWhitelist = whitelistTxt
            .split('\n')
            .filter((ip) => ip)
            .map((ip) => ip.trim());
    } catch {
        // Ignore errors that may occur when reading the whitelist (e.g. permissions)
    }
}

const validWhitelistEntries = filterValidIpPatterns(
    rawWhitelist,
    (entry, message) => `${color.red('Warning')}: Ignoring invalid whitelist entry ${color.yellow(entry)} - ${message}`,
);

// Precompile CIDR/IP matchers once when loading the whitelist instead of on every HTTP request
const baseWhitelistMatchers: readonly IPMatch[] = validWhitelistEntries.map((entry) => ipMatching.getMatch(entry));

/**
 * Resolves the IP addresses of Docker hostnames and appends their precompiled matchers.
 */
async function addDockerHostsToMatchers(matchers: IPMatch[]): Promise<void> {
    if (!whitelistDockerHosts || !isDocker()) {
        return;
    }

    const whitelistHosts = ['host.docker.internal', 'gateway.docker.internal'];

    for (const entry of whitelistHosts) {
        try {
            const result = await dns.promises.lookup(entry);
            console.info(
                `Resolved whitelist hostname ${color.green(entry)} to IPv${result.family} address ${color.green(result.address)}`,
            );
            matchers.push(ipMatching.getMatch(result.address));
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.warn(`Failed to resolve whitelist hostname ${color.red(entry)}: ${message}`);
        }
    }
}

/**
 * Checks if an IP address matches any precompiled whitelist matcher.
 */
function isIPInWhitelist(matchers: readonly IPMatch[], ip: string): boolean {
    try {
        const parsedIp = ipMatching.getIP(ip);
        if (!parsedIp) {
            return false;
        }
        return matchers.some((matcher) => matcher.matches(parsedIp));
    } catch {
        return false;
    }
}

/**
 * Returns a middleware function that checks if the client IP is in the whitelist.
 */
export default async function getWhitelistMiddleware(): Promise<RequestHandler> {
    const forbiddenWebpage = Handlebars.compile<{ ipDetails: string }>(
        safeReadFileSync(path.join(globalThis.DATA_ROOT, '_errors', 'forbidden-by-whitelist.html')) ?? '',
    );

    const noLogPaths = ['/favicon.ico'];

    const activeMatchers: IPMatch[] = [...baseWhitelistMatchers];
    await addDockerHostsToMatchers(activeMatchers);

    return function whitelistMiddleware(req: Request, res: Response, next: NextFunction): void {
        const clientIp = getIpFromRequest(req);
        const forwardedIp = enableForwardedWhitelist ? getRealOrForwardedIp(req) : undefined;
        const userAgent = req.headers['user-agent'];

        if (
            !isIPInWhitelist(activeMatchers, clientIp) ||
            (forwardedIp !== undefined && !isIPInWhitelist(activeMatchers, forwardedIp))
        ) {
            // Log the connection attempt with real IP address
            const ipDetails = forwardedIp ? `${clientIp} (forwarded from ${forwardedIp})` : clientIp;

            if (!noLogPaths.includes(req.path)) {
                console.warn(
                    color.red(
                        `Blocked connection from ${ipDetails}; User Agent: ${userAgent}\n\tTo allow this connection, add its IP address to the whitelist or disable whitelist mode by editing config.yaml in the root directory of your SillyTavern installation.\n`,
                    ),
                );
            }

            res.status(403).send(forbiddenWebpage({ ipDetails }));
            return;
        }

        next();
    };
}
