import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import archiver from 'archiver';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import ipMatching from 'ip-matching';
import _ from 'lodash';
import mime from 'mime-types';
import storage from 'node-persist';
import sanitize from 'sanitize-filename';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import type { UserDirectoryList, UserProfile } from '../../shared/types.js';
import { getContentOfType } from '../routes/content-manager.js';
import { extensionsEnabledFeatureGuard } from '../routes/extensions.js';
import { allowKeysExposure, readSecret, SECRETS_FILE, writeSecret } from '../routes/secrets.js';
import {
    DEFAULT_USER,
    PUBLIC_DIRECTORIES,
    SETTINGS_FILE,
    UPLOADS_DIRECTORY,
    USER_DIRECTORY_TEMPLATE,
} from './constants.js';
import { filterValidIpPatterns, getIpFromRequest } from './express-common.js';
import { serverDirectory } from './server-directory.js';
import {
    color,
    delay,
    generateTimestamp,
    getConfigValue,
    invalidateFirefoxCache,
    isPathUnderParent,
    setPermissionsSync,
    timingSafeStringEqual,
} from './util.js';

export type User = UserProfile;
export type { UserDirectoryList };

export interface UserViewModel {
    handle: string;
    name: string;
    avatar: string;
    admin?: boolean;
    password: boolean;
    enabled?: boolean;
    created?: number;
}

export const KEY_PREFIX = 'user:';
const AVATAR_PREFIX = 'avatar:';
const ANON_CSRF_SECRET = crypto.randomBytes(64).toString('base64');
const DIRECTORIES_CACHE = new Map<string, UserDirectoryList>();
const PUBLIC_USER_AVATAR = '/img/default-user.png';
const COOKIE_SECRET_PATH = 'cookie-secret.txt';

const STORAGE_KEYS = {
    csrfSecret: 'csrfSecret',
    /** @deprecated Read from COOKIE_SECRET_PATH in DATA_ROOT instead. */
    cookieSecret: 'cookieSecret',
} as const;

let cachedTrustedProxies: string[] | null = null;

function isAccountsEnabled(): boolean {
    return getConfigValue('enableUserAccounts', false, 'boolean');
}

function isAutheliaAuthEnabled(): boolean {
    return getConfigValue('sso.autheliaAuth', false, 'boolean');
}

function isAuthentikAuthEnabled(): boolean {
    return getConfigValue('sso.authentikAuth', false, 'boolean');
}

function isPerUserBasicAuthEnabled(): boolean {
    return getConfigValue('perUserBasicAuth', false, 'boolean');
}

function getTrustedProxies(): string[] {
    if (cachedTrustedProxies !== null) {
        return cachedTrustedProxies;
    }
    cachedTrustedProxies = filterValidIpPatterns(
        getConfigValue('sso.trustedProxies', ['127.0.0.1', '::1']) ?? [],
        (entry, message) =>
            `${color.red('Warning')}: Ignoring invalid sso.trustedProxies entry ${color.yellow(entry)} - ${message}`,
    );
    return cachedTrustedProxies;
}

/**
 * Ensures that the content directories exist.
 */
export async function ensurePublicDirectoriesExist(): Promise<UserDirectoryList[]> {
    for (const dir of Object.values(PUBLIC_DIRECTORIES)) {
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
    }

    const userHandles = await getAllUserHandles();
    const directoriesList = userHandles.map((handle) => getUserDirectories(handle));
    for (const userDirectories of directoriesList) {
        for (const dir of Object.values(userDirectories)) {
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
        }
    }
    return directoriesList;
}

function logSecurityAlert(message: string): void {
    const { basicAuthMode, whitelistMode } = globalThis.COMMAND_LINE_ARGS;
    if (basicAuthMode || whitelistMode) return;
    console.error(color.red(message));
    if (getConfigValue('securityOverride', false, 'boolean')) {
        console.warn(color.red("Security has been overridden. If it's not a trusted network, change the settings."));
        return;
    }
    process.exit(1);
}

/**
 * Verifies the security settings and prints warnings if necessary.
 */
export async function verifySecuritySettings(): Promise<void> {
    const { listen, basicAuthMode } = globalThis.COMMAND_LINE_ARGS;

    if (!listen) {
        return;
    }

    const accountsEnabled = isAccountsEnabled();
    if (!accountsEnabled) {
        logSecurityAlert(
            'Your current SillyTavern configuration is insecure (listening to non-localhost). Enable whitelisting, basic authentication or user accounts.',
        );
    }

    const users = await getAllEnabledUsers();
    const unprotectedUsers = users.filter((x) => !x.password);
    const unprotectedAdminUsers = unprotectedUsers.filter((x) => x.admin);

    if (unprotectedUsers.length > 0) {
        console.warn(color.blue('A friendly reminder that the following users are not password protected:'));
        for (const u of unprotectedUsers) {
            console.warn(`${color.yellow(u.handle)} ${color.red(u.admin ? '(admin)' : '')}`);
        }
        console.log();
        console.warn(
            `Consider setting a password in the admin panel or by using the ${color.blue('recover.js')} script.`,
        );
        console.log();

        if (unprotectedAdminUsers.length > 0) {
            logSecurityAlert(
                'If you are not using basic authentication or whitelisting, you should set a password for all admin users.',
            );
        }
    }

    if (basicAuthMode) {
        const perUserBasicAuth = isPerUserBasicAuthEnabled();
        if (perUserBasicAuth && !accountsEnabled) {
            console.error(
                color.red(
                    'Per-user basic authentication is enabled, but user accounts are disabled. This configuration may be insecure.',
                ),
            );
        } else if (!perUserBasicAuth) {
            const basicAuthUserName = getConfigValue<string>('basicAuthUser.username', '');
            const basicAuthUserPassword = getConfigValue<string>('basicAuthUser.password', '');
            if (!basicAuthUserName || !basicAuthUserPassword) {
                console.warn(
                    color.yellow('Basic Authentication is enabled, but username or password is not set or empty!'),
                );
            }
        }
    }
}

export function cleanUploads(): void {
    try {
        const uploadsPath = path.join(globalThis.DATA_ROOT, UPLOADS_DIRECTORY);
        if (fs.existsSync(uploadsPath)) {
            const uploads = fs.readdirSync(uploadsPath);
            if (!uploads.length) {
                return;
            }

            console.debug(`Cleaning uploads folder (${uploads.length} files)`);
            for (const file of uploads) {
                const pathToFile = path.join(uploadsPath, file);
                fs.unlinkSync(pathToFile);
            }
        }
    } catch (err) {
        console.error(err);
    }
}

/**
 * Gets a list of all user directories.
 */
export async function getUserDirectoriesList(): Promise<UserDirectoryList[]> {
    const userHandles = await getAllUserHandles();
    return userHandles.map((handle) => getUserDirectories(handle));
}

/**
 * Perform migration from the old user data format to the new one.
 */
export async function migrateUserData(): Promise<void> {
    const publicDirectory = path.join(process.cwd(), 'public');

    if (!fs.existsSync(path.join(publicDirectory, 'characters'))) {
        return;
    }

    const TIMEOUT = 10;

    console.log();
    console.log(color.magenta('Preparing to migrate user data...'));
    console.log(`All public data will be moved to the ${globalThis.DATA_ROOT} directory.`);
    console.log('This process may take a while depending on the amount of data to move.');
    console.log(`Backups will be placed in the ${PUBLIC_DIRECTORIES.backups} directory.`);
    console.log(`The process will start in ${TIMEOUT} seconds. Press Ctrl+C to cancel.`);

    for (let i = TIMEOUT; i > 0; i--) {
        console.log(`${i}...`);
        await delay(1000);
    }

    console.log(color.magenta('Starting migration... Do not interrupt the process!'));

    const userDirectories = getUserDirectories(DEFAULT_USER.handle);

    const dataMigrationMap: Array<{ old: string; new: string; file: boolean }> = [
        { old: path.join(publicDirectory, 'assets'), new: userDirectories.assets, file: false },
        { old: path.join(publicDirectory, 'backgrounds'), new: userDirectories.backgrounds, file: false },
        { old: path.join(publicDirectory, 'characters'), new: userDirectories.characters, file: false },
        { old: path.join(publicDirectory, 'chats'), new: userDirectories.chats, file: false },
        { old: path.join(publicDirectory, 'context'), new: userDirectories.context, file: false },
        { old: path.join(publicDirectory, 'group chats'), new: userDirectories.groupChats, file: false },
        { old: path.join(publicDirectory, 'groups'), new: userDirectories.groups, file: false },
        { old: path.join(publicDirectory, 'instruct'), new: userDirectories.instruct, file: false },
        { old: path.join(publicDirectory, 'movingUI'), new: userDirectories.movingUI, file: false },
        { old: path.join(publicDirectory, 'NovelAI Settings'), new: userDirectories.novelAI_Settings, file: false },
        { old: path.join(publicDirectory, 'OpenAI Settings'), new: userDirectories.openAI_Settings, file: false },
        { old: path.join(publicDirectory, 'QuickReplies'), new: userDirectories.quickreplies, file: false },
        { old: path.join(publicDirectory, 'themes'), new: userDirectories.themes, file: false },
        { old: path.join(publicDirectory, 'user'), new: userDirectories.user, file: false },
        { old: path.join(publicDirectory, 'User Avatars'), new: userDirectories.avatars, file: false },
        { old: path.join(publicDirectory, 'worlds'), new: userDirectories.worlds, file: false },
        {
            old: path.join(publicDirectory, 'scripts/extensions/third-party'),
            new: userDirectories.extensions,
            file: false,
        },
        { old: path.join(process.cwd(), 'thumbnails'), new: userDirectories.thumbnails, file: false },
        { old: path.join(process.cwd(), 'vectors'), new: userDirectories.vectors, file: false },
        {
            old: path.join(process.cwd(), 'secrets.json'),
            new: path.join(userDirectories.root, 'secrets.json'),
            file: true,
        },
        {
            old: path.join(publicDirectory, 'settings.json'),
            new: path.join(userDirectories.root, 'settings.json'),
            file: true,
        },
        {
            old: path.join(publicDirectory, 'stats.json'),
            new: path.join(userDirectories.root, 'stats.json'),
            file: true,
        },
    ];

    const currentDate = new Date().toISOString().split('T')[0];
    const backupDirectory = path.join(process.cwd(), PUBLIC_DIRECTORIES.backups, '_migration', currentDate);

    if (!fs.existsSync(backupDirectory)) {
        fs.mkdirSync(backupDirectory, { recursive: true });
    }

    const errors: string[] = [];

    for (const migration of dataMigrationMap) {
        console.log(`Migrating ${migration.old} to ${migration.new}...`);

        try {
            if (!fs.existsSync(migration.old)) {
                console.log(color.yellow(`Skipping migration of ${migration.old} as it does not exist.`));
                continue;
            }

            if (migration.file) {
                fs.cpSync(migration.old, migration.new, { force: true });
                fs.cpSync(migration.old, path.join(backupDirectory, path.basename(migration.old)), {
                    recursive: true,
                    force: true,
                });
                fs.rmSync(migration.old, { recursive: true, force: true });
            } else {
                fs.cpSync(migration.old, migration.new, { recursive: true, force: true });
                fs.cpSync(migration.old, path.join(backupDirectory, path.basename(migration.old)), {
                    recursive: true,
                    force: true,
                });
                fs.rmSync(migration.old, { recursive: true, force: true });
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.error(color.red(`Error migrating ${migration.old} to ${migration.new}:`), message);
            errors.push(migration.old);
        }
    }

    if (errors.length > 0) {
        console.log(color.red('Migration completed with errors. Move the following files manually:'));
        for (const errPath of errors) {
            console.error(errPath);
        }
    }

    console.log(color.green('Migration completed!'));
}

async function getDefaultSystemPrompts(): Promise<Array<{ content?: string }>> {
    try {
        return (getContentOfType('sysprompt', 'json') as Array<{ content?: string }>) ?? [];
    } catch {
        return [];
    }
}

export async function migrateSystemPrompts(): Promise<void> {
    const directories = await getUserDirectoriesList();
    for (const directory of directories) {
        try {
            const migrateMarker = path.join(directory.sysprompt, '.migrated');
            if (fs.existsSync(migrateMarker)) {
                continue;
            }
            const backupsPath = path.join(directory.backups, '_sysprompt');
            fs.mkdirSync(backupsPath, { recursive: true });
            const defaultPrompts = await getDefaultSystemPrompts();
            const instructs = fs.readdirSync(directory.instruct);
            let migratedPrompts: Array<{ name: string; content: string }> = [];
            for (const instruct of instructs) {
                const instructPath = path.join(directory.instruct, instruct);
                const sysPromptPath = path.join(directory.sysprompt, instruct);
                if (path.extname(instruct) === '.json' && !fs.existsSync(sysPromptPath)) {
                    const instructData = JSON.parse(fs.readFileSync(instructPath, 'utf8')) as Record<string, any>;
                    if ('system_prompt' in instructData && 'name' in instructData) {
                        const backupPath = path.join(backupsPath, `${instructData.name}.json`);
                        fs.cpSync(instructPath, backupPath, { force: true });
                        const syspromptData = {
                            name: String(instructData.name),
                            content: String(instructData.system_prompt),
                        };
                        migratedPrompts.push(syspromptData);
                        delete instructData.system_prompt;
                        writeFileAtomicSync(instructPath, JSON.stringify(instructData, null, 4));
                    }
                }
            }
            migratedPrompts = _.uniqBy(migratedPrompts, 'content');
            migratedPrompts = migratedPrompts.filter((x) => !defaultPrompts.some((y) => y.content === x.content));
            for (const sysPromptData of migratedPrompts) {
                sysPromptData.name = `[Migrated] ${sysPromptData.name}`;
                const syspromptPath = path.join(directory.sysprompt, `${sysPromptData.name}.json`);
                writeFileAtomicSync(syspromptPath, JSON.stringify(sysPromptData, null, 4));
                console.log(`Migrated system prompt ${sysPromptData.name} for ${directory.root.split(path.sep).pop()}`);
            }
            writeFileAtomicSync(migrateMarker, '');
        } catch (error) {
            console.error('Error migrating system prompts:', error);
        }
    }
}

export async function migratePublicOverrides(): Promise<void> {
    const migrationMap = [
        {
            oldPath: path.join(serverDirectory, 'public', 'error', 'forbidden-by-whitelist.html'),
            newPath: path.join(globalThis.DATA_ROOT, '_errors', 'forbidden-by-whitelist.html'),
        },
        {
            oldPath: path.join(serverDirectory, 'public', 'error', 'host-not-allowed.html'),
            newPath: path.join(globalThis.DATA_ROOT, '_errors', 'host-not-allowed.html'),
        },
        {
            oldPath: path.join(serverDirectory, 'public', 'error', 'unauthorized.html'),
            newPath: path.join(globalThis.DATA_ROOT, '_errors', 'unauthorized.html'),
        },
        {
            oldPath: path.join(serverDirectory, 'public', 'error', 'url-not-found.html'),
            newPath: path.join(globalThis.DATA_ROOT, '_errors', 'url-not-found.html'),
        },
        {
            oldPath: path.join(serverDirectory, 'public', 'css', 'user.css'),
            newPath: path.join(globalThis.DATA_ROOT, '_css', 'user.css'),
        },
    ];

    for (const { oldPath, newPath } of migrationMap) {
        try {
            if (fs.existsSync(newPath)) {
                continue;
            }
            if (fs.existsSync(oldPath)) {
                fs.mkdirSync(path.dirname(newPath), { recursive: true });
                fs.cpSync(oldPath, newPath, { force: true });
                fs.unlinkSync(oldPath);
                setPermissionsSync(newPath);
                console.log(`Migrated ${path.basename(oldPath)} to data root.`);
            }
        } catch (error) {
            console.error(`Error migrating ${oldPath} to ${newPath}:`, error);
        }
    }
}

/**
 * Converts a user handle to a storage key.
 */
export function toKey(handle: string): string {
    return `${KEY_PREFIX}${handle}`;
}

/**
 * Converts a user handle to a storage key for avatars.
 */
export function toAvatarKey(handle: string): string {
    return `${AVATAR_PREFIX}${handle}`;
}

/**
 * Initializes the user storage.
 */
export async function initUserStorage(dataRoot: string): Promise<void> {
    console.log('Using data root:', color.green(dataRoot));
    await storage.init({
        dir: path.join(dataRoot, '_storage'),
        ttl: false,
        expiredInterval: 0,
    });

    const keys = await getAllUserHandles();

    if (keys.length === 0) {
        await storage.setItem(toKey(DEFAULT_USER.handle), DEFAULT_USER);
    }
}

/**
 * Get the cookie secret from the data root. If it doesn't exist, generate a new one.
 */
export function getCookieSecret(dataRoot: string): string {
    const cookieSecretPath = path.join(dataRoot, COOKIE_SECRET_PATH);

    if (fs.existsSync(cookieSecretPath)) {
        const stat = fs.statSync(cookieSecretPath);
        if (stat.size > 0) {
            return fs.readFileSync(cookieSecretPath, 'utf8');
        }
    }

    const oldSecret = getConfigValue<string | null>(STORAGE_KEYS.cookieSecret, null);
    if (oldSecret) {
        console.log('Migrating cookie secret from config.yaml...');
        writeFileAtomicSync(cookieSecretPath, oldSecret, { encoding: 'utf8' });
        return oldSecret;
    }

    console.warn(color.yellow('Cookie secret is missing from data root. Generating a new one...'));
    const secret = crypto.randomBytes(64).toString('base64');
    writeFileAtomicSync(cookieSecretPath, secret, { encoding: 'utf8' });
    return secret;
}

/**
 * Generates a random password salt.
 */
export function getPasswordSalt(): string {
    return crypto.randomBytes(16).toString('base64');
}

/**
 * Get the session name for the current server.
 */
export function getCookieSessionName(): string {
    const hostname = os.hostname() || 'localhost';
    const suffix = crypto.createHash('sha256').update(hostname).digest('hex').slice(0, 8);
    return `session-${suffix}`;
}

export function getSessionCookieAge(): number | undefined {
    const configValue = getConfigValue<number>('sessionTimeout', -1, 'number');

    if (configValue > 0) {
        return configValue * 1000;
    }

    // "No expiration" is 400 days per RFC 6265
    if (configValue < 0) {
        return 400 * 24 * 60 * 60 * 1000;
    }

    // 0 means session cookie expires when browser session ends
    return undefined;
}

/**
 * Hashes a password using scrypt with the provided salt.
 */
export function getPasswordHash(password: string, salt: string): string {
    return crypto.scryptSync(password.normalize(), salt, 64).toString('base64');
}

/**
 * Get the CSRF secret from storage.
 */
export function getCsrfSecret(request?: Request): string {
    if (!request?.user) {
        return ANON_CSRF_SECRET;
    }

    let csrfSecret: string = readSecret(request.user.directories, STORAGE_KEYS.csrfSecret);

    if (!csrfSecret) {
        csrfSecret = crypto.randomBytes(64).toString('base64');
        writeSecret(request.user.directories, STORAGE_KEYS.csrfSecret, csrfSecret);
    }

    return csrfSecret;
}

/**
 * Gets a list of all user handles.
 */
export async function getAllUserHandles(): Promise<string[]> {
    const keys = await storage.keys((x) => x.key.startsWith(KEY_PREFIX));
    return keys.map((x) => x.replace(KEY_PREFIX, ''));
}

/**
 * Gets the directories listing for the provided user.
 */
export function getUserDirectories(handle: string): UserDirectoryList {
    const cached = DIRECTORIES_CACHE.get(handle);
    if (cached) {
        return cached;
    }

    const directories = { ...USER_DIRECTORY_TEMPLATE } as UserDirectoryList;
    for (const key of Object.keys(USER_DIRECTORY_TEMPLATE)) {
        directories[key] = path.join(globalThis.DATA_ROOT, handle, USER_DIRECTORY_TEMPLATE[key]);
    }
    DIRECTORIES_CACHE.set(handle, directories);
    return directories;
}

/**
 * Gets the avatar URL for the provided user.
 */
export async function getUserAvatar(handle: string): Promise<string> {
    try {
        const avatarKey = toAvatarKey(handle);
        const avatar = (await storage.getItem(avatarKey)) as string | undefined;

        if (avatar) {
            return avatar;
        }

        const directory = getUserDirectories(handle);
        const pathToSettings = path.join(directory.root, SETTINGS_FILE);
        const settings = fs.existsSync(pathToSettings)
            ? (JSON.parse(fs.readFileSync(pathToSettings, 'utf8')) as Record<string, any>)
            : {};
        const avatarFile: string | undefined = settings?.power_user?.default_persona || settings?.user_avatar;
        if (!avatarFile) {
            return PUBLIC_USER_AVATAR;
        }
        const avatarPath = path.join(directory.avatars, sanitize(avatarFile));
        if (!fs.existsSync(avatarPath)) {
            return PUBLIC_USER_AVATAR;
        }
        const mimeType = mime.lookup(avatarPath);
        const base64Content = fs.readFileSync(avatarPath, 'base64');
        return `data:${mimeType};base64,${base64Content}`;
    } catch {
        return PUBLIC_USER_AVATAR;
    }
}

/**
 * Checks if the user should be redirected to the login page.
 */
export function shouldRedirectToLogin(request: Request): boolean {
    return isAccountsEnabled() && !request.user;
}

/**
 * Tries auto-login if there is only one user and it's not password protected,
 * or another configured method such as Authelia, Authentik, or per-user Basic auth.
 */
export async function tryAutoLogin(request: Request, basicAuthMode: boolean): Promise<boolean> {
    if (!isAccountsEnabled() || request.user || !request.session) {
        return false;
    }

    if (!request.query.noauto) {
        if (await singleUserLogin(request)) {
            return true;
        }

        if (isAutheliaAuthEnabled() && (await autheliaUserLogin(request))) {
            return true;
        }

        if (isAuthentikAuthEnabled() && (await authentikUserLogin(request))) {
            return true;
        }

        if (basicAuthMode && isPerUserBasicAuthEnabled() && (await basicUserLogin(request))) {
            return true;
        }
    }

    return false;
}

async function singleUserLogin(request: Request): Promise<boolean> {
    if (!request.session) {
        return false;
    }

    const userHandles = await getAllUserHandles();
    if (userHandles.length === 1) {
        const user = (await storage.getItem(toKey(userHandles[0]))) as User | undefined;
        if (user && !user.password) {
            request.session.handle = userHandles[0];
            request.session.version = getAccountVersion(user);
            return true;
        }
    }
    return false;
}

async function autheliaUserLogin(request: Request): Promise<boolean> {
    return headerUserLogin(request, 'Remote-User');
}

async function authentikUserLogin(request: Request): Promise<boolean> {
    return headerUserLogin(request, 'X-Authentik-Username');
}

function isRequestFromTrustedProxy(ip: string): boolean {
    const trustedProxies = getTrustedProxies();

    if (trustedProxies.length === 1 && trustedProxies[0] === '*') {
        console.warn(
            color.yellow(
                'sso.trustedProxies is set to accept all IPs. This is not recommended for production environments.',
            ),
        );
        return true;
    }

    if (!ip || ip === 'unknown') {
        return false;
    }

    for (const entry of trustedProxies) {
        try {
            const match = ipMatching.getMatch(entry);
            if (ipMatching.matches(ip, match)) {
                return true;
            }
        } catch {}
    }

    return false;
}

async function headerUserLogin(request: Request, header = 'Remote-User'): Promise<boolean> {
    if (!request.session) {
        return false;
    }

    const remoteUser = request.get(header);
    if (!remoteUser) {
        return false;
    }
    console.debug(`Attempting auto-login for user from header ${header}: ${remoteUser}`);

    const ip = getIpFromRequest(request);
    const isTrusted = isRequestFromTrustedProxy(ip);
    if (!isTrusted) {
        console.warn(color.yellow(`Received ${header} header from untrusted IP ${ip}. Ignoring for auto-login.`));
        return false;
    }

    const userHandles = await getAllUserHandles();
    for (const userHandle of userHandles) {
        if (remoteUser.toLowerCase() === userHandle) {
            const user = (await storage.getItem(toKey(userHandle))) as User | undefined;
            if (user?.enabled) {
                request.session.handle = userHandle;
                request.session.version = getAccountVersion(user);
                return true;
            }
        }
    }
    return false;
}

async function basicUserLogin(request: Request): Promise<boolean> {
    if (!request.session) {
        return false;
    }

    const authHeader = request.headers.authorization;
    if (!authHeader) {
        return false;
    }

    const [scheme, credentials] = authHeader.split(' ');
    if (scheme !== 'Basic' || !credentials) {
        return false;
    }

    const [username, ...passwordParts] = Buffer.from(credentials, 'base64').toString('utf8').split(':');
    const password = passwordParts.join(':');

    const userHandles = await getAllUserHandles();
    for (const userHandle of userHandles) {
        if (username === userHandle) {
            const user = (await storage.getItem(toKey(userHandle))) as User | undefined;
            if (
                user?.enabled &&
                user.password &&
                timingSafeStringEqual(user.password, getPasswordHash(password, user.salt))
            ) {
                request.session.handle = userHandle;
                request.session.version = getAccountVersion(user);
                return true;
            }
        }
    }

    return false;
}

/**
 * Gets the account version tag for the provided user.
 */
export function getAccountVersion(user: User): string {
    return crypto
        .createHash('shake256', { outputLength: 8 })
        .update(JSON.stringify([user.handle, user.password, user.salt]))
        .digest('hex');
}

/**
 * Middleware to add user data to the request object.
 */
export async function setUserDataMiddleware(request: Request, response: Response, next: NextFunction): Promise<void> {
    if (!isAccountsEnabled()) {
        const handle = DEFAULT_USER.handle;
        const directories = getUserDirectories(handle);
        request.user = {
            profile: DEFAULT_USER,
            directories,
        };
        next();
        return;
    }

    if (!request.session) {
        console.error('Session not available');
        response.sendStatus(500);
        return;
    }

    const handle = request.session.handle;
    if (!handle) {
        next();
        return;
    }

    const user = (await storage.getItem(toKey(handle))) as User | undefined;

    if (!user) {
        console.error('User not found:', handle);
        next();
        return;
    }

    if (!user.enabled) {
        console.error('User is disabled:', handle);
        next();
        return;
    }

    const accountVersion = getAccountVersion(user);
    if (Object.hasOwn(request.session, 'version')) {
        if (!request.session.version || !timingSafeStringEqual(request.session.version, accountVersion)) {
            console.warn('User data has changed since the session was created. Invalidating session for user:', handle);
            request.session.handle = null;
            request.session.csrfToken = null;
            request.session.version = null;
            request.session = null;
            response.sendStatus(403);
            return;
        }
    } else {
        request.session.version = accountVersion;
    }

    const directories = getUserDirectories(handle);
    request.user = {
        profile: user,
        directories,
    };

    if (request.method === 'GET' && request.path === '/') {
        request.session.touch = Date.now();
    }

    next();
}

/**
 * Middleware to require an authenticated user.
 */
export function requireLoginMiddleware(request: Request, response: Response, next: NextFunction): void {
    if (!request.user) {
        response.sendStatus(403);
        return;
    }

    next();
}

/**
 * Middleware to host the login page.
 */
export async function loginPageMiddleware(request: Request, response: Response): Promise<void> {
    if (!isAccountsEnabled()) {
        console.log('User accounts are disabled. Redirecting to index page.');
        response.redirect('/');
        return;
    }

    try {
        const { basicAuthMode } = globalThis.COMMAND_LINE_ARGS;
        const autoLogin = await tryAutoLogin(request, basicAuthMode);

        if (autoLogin) {
            response.redirect('/');
            return;
        }
    } catch (error) {
        console.error('Error during auto-login:', error);
    }

    response.sendFile('login.html', { root: path.join(serverDirectory, 'public') });
}

function createRouteHandler(directoryFn: (req: Request) => string): RequestHandler {
    return (req, res) => {
        try {
            const directory = directoryFn(req);
            const filePath = decodeURIComponent(req.params[0]);
            const fullPath = path.join(directory, filePath);
            if (!isPathUnderParent(directory, path.resolve(fullPath))) {
                res.sendStatus(403);
                return;
            }
            if (!fs.existsSync(fullPath)) {
                res.sendStatus(404);
                return;
            }

            invalidateFirefoxCache(filePath, req, res);
            res.sendFile(filePath, { root: directory });
        } catch {
            res.sendStatus(500);
        }
    };
}

function createExtensionsRouteHandler(directoryFn: (req: Request) => string): RequestHandler {
    return (req, res) => {
        try {
            const directory = directoryFn(req);
            const filePath = decodeURIComponent(req.params[0]);
            const localPath = path.join(directory, filePath);
            if (!isPathUnderParent(directory, path.resolve(localPath))) {
                res.sendStatus(403);
                return;
            }
            if (fs.existsSync(localPath)) {
                res.sendFile(filePath, { root: directory });
                return;
            }

            const globalPath = path.join(PUBLIC_DIRECTORIES.globalExtensions, filePath);
            if (!isPathUnderParent(PUBLIC_DIRECTORIES.globalExtensions, path.resolve(globalPath))) {
                res.sendStatus(403);
                return;
            }
            if (fs.existsSync(globalPath)) {
                res.sendFile(filePath, { root: PUBLIC_DIRECTORIES.globalExtensions });
                return;
            }

            res.sendStatus(404);
        } catch {
            res.sendStatus(500);
        }
    };
}

/**
 * Verifies that the current user is an admin.
 */
export function requireAdminMiddleware(request: Request, response: Response, next: NextFunction): void {
    if (!request.user) {
        response.sendStatus(403);
        return;
    }

    if (request.user.profile.admin) {
        next();
        return;
    }

    console.warn('Unauthorized access to admin endpoint:', request.originalUrl);
    response.sendStatus(403);
}

/**
 * Creates an archive of the user's data root directory.
 */
export async function createBackupArchive(handle: string, response: Response): Promise<void> {
    const directories = getUserDirectories(handle);

    console.info('Backup requested for', handle);
    const archive = archiver('zip');

    archive.on('error', (err) => {
        response.status(500).send({ error: err.message });
    });

    archive.on('end', () => {
        console.info('Archive wrote %d bytes', archive.pointer());
        response.end();
    });

    const timestamp = generateTimestamp();
    response.attachment(`${handle}-${timestamp}.zip`);

    archive.pipe(response);

    const ignore: string[] = allowKeysExposure ? [] : [SECRETS_FILE, 'backups/secrets_migration_*.json'];
    archive.glob('**/*', {
        cwd: directories.root,
        follow: false,
        stat: true,
        dot: true,
        ignore,
    });
    await archive.finalize();
}

async function getAllUsers(): Promise<User[]> {
    if (!isAccountsEnabled()) {
        return [];
    }
    return (await storage.values()) as User[];
}

/**
 * Gets all enabled users.
 */
export async function getAllEnabledUsers(): Promise<User[]> {
    const users = await getAllUsers();
    return users.filter((x) => x.enabled);
}

/**
 * Express router for serving files from the user's directories.
 */
export const router = express.Router();
router.use(
    '/backgrounds/*',
    createRouteHandler((req) => req.user.directories.backgrounds),
);
router.use(
    '/characters/*',
    createRouteHandler((req) => req.user.directories.characters),
);
router.use(
    '/User%20Avatars/*',
    createRouteHandler((req) => req.user.directories.avatars),
);
router.use(
    '/assets/*',
    createRouteHandler((req) => req.user.directories.assets),
);
router.use(
    '/user/images/*',
    createRouteHandler((req) => req.user.directories.userImages),
);
router.use(
    '/user/files/*',
    createRouteHandler((req) => req.user.directories.files),
);
router.use(
    '/scripts/extensions/third-party/*',
    extensionsEnabledFeatureGuard,
    createExtensionsRouteHandler((req) => req.user.directories.extensions),
);
