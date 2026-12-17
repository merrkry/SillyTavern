import type { NextFunction, Request, Response } from 'express';
import ipMatching from 'ip-matching';
import ipaddr from 'ipaddr.js';
import { RateLimiterRes } from 'rate-limiter-flexible';
import { getConfigValue } from './config.js';

const noopMiddleware = (_req: Request, _res: Response, next: NextFunction): void => next();

/** @deprecated A global middleware is provided at the application level. */
export const jsonParser = noopMiddleware;
/** @deprecated A global middleware is provided at the application level. */
export const urlencodedParser = noopMiddleware;

export function getIpFromRequest(req: Request): string {
    const clientIp = req.socket.remoteAddress;
    if (!clientIp) {
        return 'unknown';
    }
    const ip = ipaddr.parse(clientIp);
    if (ip.kind() === 'ipv6' && ip instanceof ipaddr.IPv6 && ip.isIPv4MappedAddress()) {
        return ip.toIPv4Address().toString();
    }
    return ip.toString();
}

export function getRealOrForwardedIp(req: Request): string | undefined {
    const xRealIpEnabled = !!getConfigValue('forwardedHeaders.xRealIp', true, 'boolean');
    const cfConnectingIpEnabled = !!getConfigValue('forwardedHeaders.cfConnectingIp', false, 'boolean');
    const xForwardedForEnabled = !!getConfigValue('forwardedHeaders.xForwardedFor', true, 'boolean');

    if (req.headers['x-real-ip'] && xRealIpEnabled) {
        return req.headers['x-real-ip'].toString();
    }
    if (req.headers['cf-connecting-ip'] && cfConnectingIpEnabled) {
        return req.headers['cf-connecting-ip'].toString();
    }
    if (req.headers['x-forwarded-for'] && xForwardedForEnabled) {
        const ipList = req.headers['x-forwarded-for']
            .toString()
            .split(',')
            .map((ip) => ip.trim());
        return ipList[0];
    }
    return undefined;
}

export function getIpAddress(request: Request, includeHeaderIp: boolean): string {
    const socketIp = getIpFromRequest(request);
    const forwardedIp = includeHeaderIp ? getRealOrForwardedIp(request) : undefined;
    return forwardedIp ? `${socketIp} (forwarded: ${forwardedIp})` : socketIp;
}

export function isFirefox(req: Request): boolean {
    const userAgent = req.headers['user-agent'] || '';
    return /firefox/i.test(userAgent);
}

export function filterValidIpPatterns(
    entries: unknown,
    formatLog?: (entry: string, message: string) => string,
): string[] {
    const validEntries: string[] = [];
    if (!Array.isArray(entries)) {
        return validEntries;
    }

    for (const entry of entries) {
        try {
            ipMatching.getMatch(String(entry));
            validEntries.push(String(entry));
        } catch (e) {
            if (typeof formatLog === 'function') {
                const message = e instanceof Error ? e.message : 'Unknown error';
                console.warn(formatLog(String(entry), message));
            }
        }
    }
    return validEntries;
}

export function retryAfter(response: Response, rateLimit: unknown): Response {
    if (response.headersSent || !(rateLimit instanceof RateLimiterRes)) {
        return response;
    }
    const seconds = Math.ceil(rateLimit.msBeforeNext / 1000);
    response.set('Retry-After', seconds.toString());
    return response;
}
