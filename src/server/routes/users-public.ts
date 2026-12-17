import crypto from 'node:crypto';
import express from 'express';
import storage from 'node-persist';
import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible';
import type { UserProfile } from '../../shared/types.js';
import { getIpAddress, retryAfter } from '../core/express-common.js';
import {
    getAccountVersion,
    getPasswordHash,
    getPasswordSalt,
    getUserAvatar,
    KEY_PREFIX,
    toKey,
    type UserViewModel,
} from '../core/users.js';
import { asyncHandler, Cache, color, getConfigValue, timingSafeStringEqual } from '../core/util.js';

const DISCREET_LOGIN = Boolean(getConfigValue('enableDiscreetLogin', false, 'boolean'));
const PREFER_REAL_IP_HEADER = Boolean(getConfigValue('rateLimiting.preferRealIpHeader', false, 'boolean'));
const LOGIN_POINTS = Number(getConfigValue('rateLimiting.accountsLoginMaxAttempts', 5, 'number'));
const RECOVER_POINTS = Number(getConfigValue('rateLimiting.accountsRecoverMaxAttempts', 5, 'number'));
const MFA_CACHE = new Cache<string>(5 * 60 * 1000);

const generateRecoveryCode = (): string => Array.from({ length: 6 }, () => crypto.randomInt(0, 10)).join('');

export const router = express.Router();

const loginLimiter = new RateLimiterMemory({
    points: LOGIN_POINTS > 0 ? LOGIN_POINTS : Number.MAX_SAFE_INTEGER,
    duration: 60,
});

const recoverLimiter = new RateLimiterMemory({
    points: RECOVER_POINTS > 0 ? RECOVER_POINTS : Number.MAX_SAFE_INTEGER,
    duration: 300,
});

router.post(
    '/list',
    asyncHandler(async (_request, response) => {
        try {
            if (DISCREET_LOGIN) {
                return response.sendStatus(204);
            }

            const users = (await storage.values((x) => x.key.startsWith(KEY_PREFIX))) as UserProfile[];

            const viewModels: UserViewModel[] = await Promise.all(
                users
                    .filter((x) => x.enabled)
                    .map(async (user) => ({
                        handle: user.handle,
                        name: user.name,
                        created: user.created,
                        avatar: await getUserAvatar(user.handle),
                        password: Boolean(user.password),
                    })),
            );

            viewModels.sort((x, y) => (x.created ?? 0) - (y.created ?? 0));
            return response.json(viewModels);
        } catch (error) {
            console.error('User list failed:', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/login',
    asyncHandler(async (request, response) => {
        try {
            if (!request.body?.handle || typeof request.body.handle !== 'string') {
                console.warn('Login failed: Missing required fields');
                return response.status(400).json({ error: 'Missing required fields' });
            }

            const ip = getIpAddress(request, PREFER_REAL_IP_HEADER);
            await loginLimiter.consume(ip);

            const user = (await storage.getItem(toKey(request.body.handle))) as UserProfile | undefined;

            if (!user) {
                console.error('Login failed: User', request.body.handle, 'not found');
                return response.status(403).json({ error: 'Incorrect credentials' });
            }

            if (!user.enabled) {
                console.warn('Login failed: User', user.handle, 'is disabled');
                return response.status(403).json({ error: 'User is disabled' });
            }

            const candidatePassword = typeof request.body.password === 'string' ? request.body.password : '';
            if (user.password && !timingSafeStringEqual(user.password, getPasswordHash(candidatePassword, user.salt))) {
                console.warn('Login failed: Incorrect password for', user.handle);
                return response.status(403).json({ error: 'Incorrect credentials' });
            }

            if (!request.session) {
                console.error('Session not available');
                return response.sendStatus(500);
            }

            await loginLimiter.delete(ip);
            request.session.handle = user.handle;
            request.session.version = getAccountVersion(user);
            console.info('Login successful:', user.handle, 'from', ip, 'at', new Date().toLocaleString());
            return response.json({ handle: user.handle });
        } catch (error) {
            if (error instanceof RateLimiterRes) {
                console.error('Login failed: Rate limited from', getIpAddress(request, PREFER_REAL_IP_HEADER));
                return retryAfter(response, error)
                    .status(429)
                    .send({ error: 'Too many attempts. Try again later or recover your password.' });
            }

            console.error('Login failed:', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/recover-step1',
    asyncHandler(async (request, response) => {
        try {
            if (!request.body?.handle || typeof request.body.handle !== 'string') {
                console.warn('Recover step 1 failed: Missing required fields');
                return response.status(400).json({ error: 'Missing required fields' });
            }

            const ip = getIpAddress(request, PREFER_REAL_IP_HEADER);
            await recoverLimiter.consume(ip);

            const user = (await storage.getItem(toKey(request.body.handle))) as UserProfile | undefined;

            if (!user) {
                console.error('Recover step 1 failed: User', request.body.handle, 'not found');
                return response.status(404).json({ error: 'User not found' });
            }

            if (!user.enabled) {
                console.error('Recover step 1 failed: User', user.handle, 'is disabled');
                return response.status(403).json({ error: 'User is disabled' });
            }

            const mfaCode = generateRecoveryCode();
            console.log();
            console.log(color.blue(`${user.name}, your password recovery code is: `) + color.magenta(mfaCode));
            console.log();
            MFA_CACHE.set(user.handle, mfaCode);
            return response.sendStatus(204);
        } catch (error) {
            if (error instanceof RateLimiterRes) {
                console.error('Recover step 1 failed: Rate limited from', getIpAddress(request, PREFER_REAL_IP_HEADER));
                return retryAfter(response, error)
                    .status(429)
                    .send({ error: 'Too many attempts. Try again later or contact your admin.' });
            }

            console.error('Recover step 1 failed:', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/recover-step2',
    asyncHandler(async (request, response) => {
        try {
            if (!request.body?.handle || typeof request.body.handle !== 'string' || !request.body?.code) {
                console.warn('Recover step 2 failed: Missing required fields');
                return response.status(400).json({ error: 'Missing required fields' });
            }

            const user = (await storage.getItem(toKey(request.body.handle))) as UserProfile | undefined;
            const ip = getIpAddress(request, PREFER_REAL_IP_HEADER);
            const rateLimit = await recoverLimiter.get(ip);

            if (rateLimit !== null && rateLimit.consumedPoints > recoverLimiter.points) {
                throw rateLimit;
            }

            if (!user) {
                console.error('Recover step 2 failed: User', request.body.handle, 'not found');
                return response.status(404).json({ error: 'User not found' });
            }

            if (!user.enabled) {
                console.warn('Recover step 2 failed: User', user.handle, 'is disabled');
                return response.status(403).json({ error: 'User is disabled' });
            }

            const mfaCode = MFA_CACHE.get(user.handle);
            const submittedCode = String(request.body.code);

            if (!mfaCode || !timingSafeStringEqual(submittedCode, mfaCode)) {
                await recoverLimiter.consume(ip);
                console.warn('Recover step 2 failed: Incorrect code');
                return response.status(403).json({ error: 'Incorrect code' });
            }

            if (typeof request.body.newPassword === 'string' && request.body.newPassword) {
                const salt = getPasswordSalt();
                user.password = getPasswordHash(request.body.newPassword, salt);
                user.salt = salt;
                await storage.setItem(toKey(user.handle), user);
            } else {
                user.password = '';
                user.salt = '';
                await storage.setItem(toKey(user.handle), user);
            }

            if (request.session && request.session.handle === user.handle) {
                request.session.version = getAccountVersion(user);
            }

            await recoverLimiter.delete(ip);
            MFA_CACHE.remove(user.handle);
            return response.sendStatus(204);
        } catch (error) {
            if (error instanceof RateLimiterRes) {
                console.error('Recover step 2 failed: Rate limited from', getIpAddress(request, PREFER_REAL_IP_HEADER));
                return retryAfter(response, error)
                    .status(429)
                    .send({ error: 'Too many attempts. Try again later or contact your admin.' });
            }

            console.error('Recover step 2 failed:', error);
            return response.sendStatus(500);
        }
    }),
);
