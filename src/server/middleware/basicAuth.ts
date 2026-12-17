/**
 * When applied, this middleware will ensure the request contains the required header for basic authentication and only
 * allow access to the endpoint after successful authentication.
 */
import { Buffer } from 'node:buffer';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import storage from 'node-persist';
import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible';
import type { UserProfile } from '../../shared/types.js';
import { getIpAddress, retryAfter } from '../core/express-common.js';
import { getAllUserHandles, getPasswordHash, toKey } from '../core/users.js';
import { getConfigValue, safeReadFileSync, timingSafeStringEqual } from '../core/util.js';

const PER_USER_BASIC_AUTH = Boolean(getConfigValue('perUserBasicAuth', false, 'boolean'));
const ENABLE_ACCOUNTS = Boolean(getConfigValue('enableUserAccounts', false, 'boolean'));
const PREFER_REAL_IP_HEADER = Boolean(getConfigValue('rateLimiting.preferRealIpHeader', false, 'boolean'));
const BASIC_AUTH_ATTEMPTS = Number(getConfigValue('rateLimiting.basicAuthMaxAttempts', 5, 'number'));

const basicAuthLimiter = new RateLimiterMemory({
    points: BASIC_AUTH_ATTEMPTS > 0 ? BASIC_AUTH_ATTEMPTS : Number.MAX_SAFE_INTEGER,
    duration: 60,
});

let cachedUnauthorizedWebpage: string | null = null;
let cachedUnauthorizedPath: string | null = null;

function getUnauthorizedWebpage(): string {
    const filePath = path.join(globalThis.DATA_ROOT, '_errors', 'unauthorized.html');
    if (cachedUnauthorizedWebpage !== null && cachedUnauthorizedPath === filePath) {
        return cachedUnauthorizedWebpage;
    }
    const content = safeReadFileSync(filePath) ?? '';
    cachedUnauthorizedPath = filePath;
    cachedUnauthorizedWebpage = content;
    return content;
}

function sendUnauthorizedResponse(res: Response): void {
    res.set('WWW-Authenticate', 'Basic realm="SillyTavern", charset="UTF-8"');
    res.status(401).send(getUnauthorizedWebpage());
}

const basicAuthMiddleware = async function basicAuthMiddleware(
    request: Request,
    response: Response,
    callback: NextFunction,
): Promise<void> {
    try {
        const ip = getIpAddress(request, PREFER_REAL_IP_HEADER);

        const basicAuthUserName = getConfigValue<unknown>('basicAuthUser.username');
        const basicAuthUserPassword = getConfigValue<unknown>('basicAuthUser.password');
        const authHeader = request.headers.authorization;

        if (!authHeader) {
            sendUnauthorizedResponse(response);
            return;
        }

        const [scheme, credentials] = authHeader.split(' ');

        if (scheme !== 'Basic' || !credentials) {
            sendUnauthorizedResponse(response);
            return;
        }

        const rateLimit = await basicAuthLimiter.get(ip);

        if (rateLimit !== null && rateLimit.consumedPoints > basicAuthLimiter.points) {
            throw rateLimit;
        }

        const usePerUserAuth = PER_USER_BASIC_AUTH && ENABLE_ACCOUNTS;
        const [username = '', ...passwordParts] = Buffer.from(credentials, 'base64').toString('utf8').split(':');
        const password = passwordParts.join(':');

        if (!usePerUserAuth && typeof basicAuthUserName === 'string' && typeof basicAuthUserPassword === 'string') {
            const usernameMatches = timingSafeStringEqual(username, basicAuthUserName);
            const passwordMatches = timingSafeStringEqual(password, basicAuthUserPassword);
            if (usernameMatches && passwordMatches) {
                await basicAuthLimiter.delete(ip);
                callback();
                return;
            }
        } else if (usePerUserAuth) {
            const userHandles = await getAllUserHandles();
            for (const userHandle of userHandles) {
                if (timingSafeStringEqual(username, userHandle)) {
                    const user = (await storage.getItem(toKey(userHandle))) as UserProfile | undefined;
                    if (
                        user?.enabled &&
                        user.password &&
                        timingSafeStringEqual(user.password, getPasswordHash(password, user.salt))
                    ) {
                        await basicAuthLimiter.delete(ip);
                        callback();
                        return;
                    }
                }
            }
        }

        await basicAuthLimiter.consume(ip);
        sendUnauthorizedResponse(response);
    } catch (error) {
        if (error instanceof RateLimiterRes) {
            console.error(
                'Basic auth failed: Rate limited from',
                getIpAddress(request, PREFER_REAL_IP_HEADER),
                request.method,
                request.originalUrl,
            );
            retryAfter(response, error).sendStatus(429);
            return;
        }
        console.error('Basic auth error:', error);
        response.sendStatus(500);
    }
};

export default basicAuthMiddleware;
