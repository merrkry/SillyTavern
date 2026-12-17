import crypto from 'node:crypto';
import { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import express from 'express';
import storage from 'node-persist';
import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible';
import type { UserProfile } from '../../shared/types.js';
import { SETTINGS_FILE } from '../core/constants.js';
import { getIpAddress, retryAfter } from '../core/express-common.js';
import {
    createBackupArchive,
    ensurePublicDirectoriesExist,
    getAccountVersion,
    getPasswordHash,
    getPasswordSalt,
    getUserAvatar,
    toAvatarKey,
    toKey,
} from '../core/users.js';
import { asyncHandler, Cache, color, getConfigValue, timingSafeStringEqual } from '../core/util.js';
import { CONTENT_TYPES, checkForNewContent } from './content-manager.js';

const RESET_POINTS = Number(getConfigValue('rateLimiting.accountsResetMaxAttempts', 5, 'number'));
const PREFER_REAL_IP_HEADER = Boolean(getConfigValue('rateLimiting.preferRealIpHeader', false, 'boolean'));
const RESET_CACHE = new Cache<string>(5 * 60 * 1000);

const generateResetCode = (): string => Array.from({ length: 6 }, () => crypto.randomInt(0, 10)).join('');

export const router = express.Router();

const resetLimiter = new RateLimiterMemory({
    points: RESET_POINTS > 0 ? RESET_POINTS : Number.MAX_SAFE_INTEGER,
    duration: 300,
});

router.post(
    '/logout',
    asyncHandler(async (request, response) => {
        try {
            if (!request.session) {
                console.error('Session not available');
                return response.sendStatus(500);
            }

            request.session.handle = null;
            request.session.csrfToken = null;
            request.session.version = null;
            request.session = null;
            return response.sendStatus(204);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.get(
    '/me',
    asyncHandler(async (request, response) => {
        try {
            if (!request.user) {
                return response.sendStatus(403);
            }

            const user = request.user.profile;
            const viewModel = {
                handle: user.handle,
                name: user.name,
                avatar: await getUserAvatar(user.handle),
                admin: user.admin,
                password: Boolean(user.password),
                created: user.created,
            };

            return response.json(viewModel);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/change-avatar',
    asyncHandler(async (request, response) => {
        try {
            if (!request.body?.handle || typeof request.body.handle !== 'string') {
                console.warn('Change avatar failed: Missing required fields');
                return response.status(400).json({ error: 'Missing required fields' });
            }

            if (request.body.handle !== request.user.profile.handle && !request.user.profile.admin) {
                console.error('Change avatar failed: Unauthorized');
                return response.status(403).json({ error: 'Unauthorized' });
            }

            if (
                typeof request.body.avatar !== 'string' ||
                (!request.body.avatar.startsWith('data:image/') && request.body.avatar !== '')
            ) {
                console.warn('Change avatar failed: Invalid data URL');
                return response.status(400).json({ error: 'Invalid data URL' });
            }

            const user = (await storage.getItem(toKey(request.body.handle))) as UserProfile | undefined;

            if (!user) {
                console.error('Change avatar failed: User not found');
                return response.status(404).json({ error: 'User not found' });
            }

            await storage.setItem(toAvatarKey(request.body.handle), request.body.avatar);

            return response.sendStatus(204);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/change-password',
    asyncHandler(async (request, response) => {
        try {
            if (!request.body?.handle || typeof request.body.handle !== 'string') {
                console.warn('Change password failed: Missing required fields');
                return response.status(400).json({ error: 'Missing required fields' });
            }

            if (request.body.handle !== request.user.profile.handle && !request.user.profile.admin) {
                console.error('Change password failed: Unauthorized');
                return response.status(403).json({ error: 'Unauthorized' });
            }

            const user = (await storage.getItem(toKey(request.body.handle))) as UserProfile | undefined;

            if (!user) {
                console.error('Change password failed: User not found');
                return response.status(404).json({ error: 'User not found' });
            }

            if (!user.enabled) {
                console.error('Change password failed: User is disabled');
                return response.status(403).json({ error: 'User is disabled' });
            }

            const oldPassword = typeof request.body.oldPassword === 'string' ? request.body.oldPassword : '';
            if (
                !request.user.profile.admin &&
                user.password &&
                !timingSafeStringEqual(user.password, getPasswordHash(oldPassword, user.salt))
            ) {
                console.error('Change password failed: Incorrect password');
                return response.status(403).json({ error: 'Incorrect password' });
            }

            if (typeof request.body.newPassword === 'string' && request.body.newPassword) {
                const salt = getPasswordSalt();
                user.password = getPasswordHash(request.body.newPassword, salt);
                user.salt = salt;
            } else {
                user.password = '';
                user.salt = '';
            }

            await storage.setItem(toKey(request.body.handle), user);

            // Update session version to keep the current session valid after password change
            if (request.session && request.session.handle === user.handle) {
                request.session.version = getAccountVersion(user);
            }

            return response.sendStatus(204);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/backup',
    asyncHandler(async (request, response) => {
        try {
            const allowFullDataBackup = Boolean(getConfigValue('backups.allowFullDataBackup', true, 'boolean'));

            if (!allowFullDataBackup) {
                console.warn('Backup failed: Full data backup is disabled in configuration');
                return response.status(403).json({ error: 'Full data backup is disabled' });
            }

            const handle = request.body?.handle;

            if (!handle || typeof handle !== 'string') {
                console.warn('Backup failed: Missing required fields');
                return response.status(400).json({ error: 'Missing required fields' });
            }

            if (handle !== request.user.profile.handle && !request.user.profile.admin) {
                console.error('Backup failed: Unauthorized');
                return response.status(403).json({ error: 'Unauthorized' });
            }

            if (handle !== request.user.profile.handle && !(await storage.getItem(toKey(handle)))) {
                console.warn('Backup failed: User not found');
                return response.status(404).json({ error: 'User not found' });
            }

            await createBackupArchive(handle, response);
        } catch (error) {
            console.error('Backup failed', error);
            if (!response.headersSent) {
                return response.sendStatus(500);
            }
        }
    }),
);

router.post(
    '/reset-settings',
    asyncHandler(async (request, response) => {
        try {
            const password = typeof request.body?.password === 'string' ? request.body.password : '';

            if (
                request.user.profile.password &&
                !timingSafeStringEqual(
                    request.user.profile.password,
                    getPasswordHash(password, request.user.profile.salt),
                )
            ) {
                console.warn('Reset settings failed: Incorrect password');
                return response.status(403).json({ error: 'Incorrect password' });
            }

            const pathToFile = path.join(request.user.directories.root, SETTINGS_FILE);
            await fsPromises.rm(pathToFile, { force: true });
            await checkForNewContent([request.user.directories], [CONTENT_TYPES.SETTINGS]);

            return response.sendStatus(204);
        } catch (error) {
            console.error('Reset settings failed', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/change-name',
    asyncHandler(async (request, response) => {
        try {
            if (
                !request.body?.name ||
                typeof request.body.name !== 'string' ||
                !request.body?.handle ||
                typeof request.body.handle !== 'string'
            ) {
                console.warn('Change name failed: Missing required fields');
                return response.status(400).json({ error: 'Missing required fields' });
            }

            if (request.body.handle !== request.user.profile.handle && !request.user.profile.admin) {
                console.error('Change name failed: Unauthorized');
                return response.status(403).json({ error: 'Unauthorized' });
            }

            const user = (await storage.getItem(toKey(request.body.handle))) as UserProfile | undefined;

            if (!user) {
                console.warn('Change name failed: User not found');
                return response.status(404).json({ error: 'User not found' });
            }

            user.name = request.body.name;
            await storage.setItem(toKey(request.body.handle), user);

            return response.sendStatus(204);
        } catch (error) {
            console.error('Change name failed', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/reset-step1',
    asyncHandler(async (request, response) => {
        try {
            const ip = getIpAddress(request, PREFER_REAL_IP_HEADER);
            const rateLimit = await resetLimiter.get(ip);

            if (rateLimit !== null && rateLimit.consumedPoints > resetLimiter.points) {
                throw rateLimit;
            }

            const resetCode = generateResetCode();
            console.log();
            console.log(
                color.magenta(`${request.user.profile.name}, your account reset code is: `) + color.red(resetCode),
            );
            console.log();
            RESET_CACHE.set(request.user.profile.handle, resetCode);
            return response.sendStatus(204);
        } catch (error) {
            if (error instanceof RateLimiterRes) {
                console.error('Reset step 1 failed: Rate limited from', getIpAddress(request, PREFER_REAL_IP_HEADER));
                return retryAfter(response, error)
                    .status(429)
                    .send({ error: 'Too many attempts. Try again later or contact your admin.' });
            }

            console.error('Reset step 1 failed:', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/reset-step2',
    asyncHandler(async (request, response) => {
        try {
            if (!request.body?.code) {
                console.warn('Reset step 2 failed: Missing required fields');
                return response.status(400).json({ error: 'Missing required fields' });
            }

            const candidatePassword = typeof request.body.password === 'string' ? request.body.password : '';
            if (
                request.user.profile.password &&
                !timingSafeStringEqual(
                    request.user.profile.password,
                    getPasswordHash(candidatePassword, request.user.profile.salt),
                )
            ) {
                console.warn('Reset step 2 failed: Incorrect password');
                return response.status(400).json({ error: 'Incorrect password' });
            }

            const ip = getIpAddress(request, PREFER_REAL_IP_HEADER);
            const rateLimit = await resetLimiter.get(ip);

            if (rateLimit !== null && rateLimit.consumedPoints > resetLimiter.points) {
                throw rateLimit;
            }

            const code = RESET_CACHE.get(request.user.profile.handle);
            const submittedCode = String(request.body.code);

            if (!code || !timingSafeStringEqual(code, submittedCode)) {
                await resetLimiter.consume(ip);
                console.warn('Reset step 2 failed: Incorrect code');
                return response.status(400).json({ error: 'Incorrect code' });
            }

            console.info('Resetting account data:', request.user.profile.handle);
            await fsPromises.rm(request.user.directories.root, { recursive: true, force: true });

            await ensurePublicDirectoriesExist();
            await checkForNewContent([request.user.directories]);

            await resetLimiter.delete(ip);
            RESET_CACHE.remove(request.user.profile.handle);
            return response.sendStatus(204);
        } catch (error) {
            if (error instanceof RateLimiterRes) {
                console.error('Reset step 2 failed: Rate limited from', getIpAddress(request, PREFER_REAL_IP_HEADER));
                return retryAfter(response, error)
                    .status(429)
                    .send({ error: 'Too many attempts. Try again later or contact your admin.' });
            }

            console.error('Reset step 2 failed:', error);
            return response.sendStatus(500);
        }
    }),
);
