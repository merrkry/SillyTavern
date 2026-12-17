/// <reference types="multer" />
import crypto from 'node:crypto';
import fs, { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import readline from 'node:readline';
import express, { type Request, type Response } from 'express';
import _, { type DebouncedFunc } from 'lodash';
import sanitize from 'sanitize-filename';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import type { ChatMessage } from '../../shared/types.js';
import {
    asyncHandler,
    formatBytes,
    generateTimestamp,
    getConfigValue,
    humanizedDateTime,
    isPathUnderParent,
    readFirstLine,
    removeOldBackups,
    tryDeleteFile,
    tryParse,
    tryReadFileSync,
    tryWriteFileSync,
} from '../core/util.js';
import validateAvatarUrlMiddleware from '../middleware/validateFileName.js';

const isBackupEnabled = !!getConfigValue('backups.chat.enabled', true, 'boolean');
const maxTotalChatBackups = Number(getConfigValue('backups.chat.maxTotalBackups', -1, 'number'));
const throttleInterval = Number(getConfigValue('backups.chat.throttleInterval', 10_000, 'number'));
const checkIntegrity = !!getConfigValue('backups.chat.checkIntegrity', true, 'boolean');

const MAX_BACKUP_FUNCTIONS = 1000;

export const CHAT_BACKUPS_PREFIX = 'chat_';

export interface ChatInfo {
    file_id?: string;
    file_name?: string;
    file_size?: string;
    chat_items?: number;
    mes?: string;
    last_mes?: number | string;
    chat_metadata?: Record<string, unknown>;
    match?: boolean;
    group?: string;
    avatar?: string;
    [key: string]: unknown;
}

export interface IncrementalChatMatcher {
    matchLine: (text: string) => boolean;
}

export type ChatMatchFunction = ((textArray: string[]) => boolean) | IncrementalChatMatcher;

export interface SearchChatResult {
    file_name?: string;
    file_size?: string;
    message_count?: number;
    last_mes?: number | string;
    preview_message?: string;
}

interface PinnedChat {
    file_name?: string;
    avatar?: string;
    group?: string;
}

interface ChatFileEntry {
    pngFile?: string;
    groupId?: string;
    filePath: string;
    mtime: number;
}

/**
 * Builds a stable filename key for a chat's backups.
 * Non-ASCII characters are replaced with underscores, so names such as CJK ones
 * would all collapse to the same key and share one backup quota. A short hash of
 * the raw name keeps those keys distinct while ASCII names stay unchanged (#5780).
 */
export function getBackupKey(name: string): string {
    const sanitized = sanitize(name)
        .replace(/[^a-z0-9]/gi, '_')
        .toLowerCase();
    if (/[^\x20-\x7E]/.test(name)) {
        const hash = crypto.createHash('sha256').update(name).digest('hex').slice(0, 8);
        return `${sanitized}_${hash}`;
    }
    return sanitized;
}

/**
 * Saves a chat to the backups directory.
 */
export function backupChat(
    directory: string,
    name: string,
    data: string,
    backupPrefix: string = CHAT_BACKUPS_PREFIX,
): void {
    try {
        if (!isBackupEnabled) {
            return;
        }
        if (!fs.existsSync(directory)) {
            console.error(`The chat couldn't be backed up because no directory exists at ${directory}!`);
        }
        const backupName = getBackupKey(name);

        const backupFile = path.join(directory, `${backupPrefix}${backupName}_${generateTimestamp()}.jsonl`);

        tryWriteFileSync(backupFile, data);
        removeOldBackups(directory, `${backupPrefix}${backupName}_`);
        if (Number.isNaN(maxTotalChatBackups) || maxTotalChatBackups < 0) {
            return;
        }
        removeOldBackups(directory, backupPrefix, maxTotalChatBackups);
    } catch (err) {
        console.error(`Could not backup chat for ${name}`, err);
    }
}

/**
 * Bounded LRU map of throttled backup functions keyed by user handle and chat name.
 */
const backupFunctions = new Map<string, DebouncedFunc<typeof backupChat>>();

/**
 * Gets a backup function for a user and chat.
 * Throttling is keyed per user and chat so that rapid saves in one chat cannot
 * swallow the throttled backup of another chat saved in the same window.
 */
function getBackupFunction(handle: string, name: string): typeof backupChat {
    const key = `${handle} ${name}`;
    const existing = backupFunctions.get(key);
    if (existing) {
        backupFunctions.delete(key);
        backupFunctions.set(key, existing);
        return existing;
    }

    if (backupFunctions.size >= MAX_BACKUP_FUNCTIONS) {
        const oldestKey = backupFunctions.keys().next().value;
        if (oldestKey !== undefined) {
            const oldestFn = backupFunctions.get(oldestKey);
            oldestFn?.flush();
            oldestFn?.cancel();
            backupFunctions.delete(oldestKey);
        }
    }

    const throttled = _.throttle(backupChat, throttleInterval, { leading: true, trailing: true });
    backupFunctions.set(key, throttled);
    return throttled;
}

/**
 * Gets a preview message from a chat message string.
 */
function getPreviewMessage(lastMessage?: string): string {
    const strlen = 400;

    if (!lastMessage) {
        return '';
    }

    return lastMessage.length > strlen ? `...${lastMessage.substring(lastMessage.length - strlen)}` : lastMessage;
}

process.on('exit', () => {
    for (const func of backupFunctions.values()) {
        func.flush();
    }
});

/**
 * Per-file async lock to serialize concurrent delta appends on the same chat file.
 */
const fileOperationLocks = new Map<string, Promise<unknown>>();

async function withFileLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
    const previous = fileOperationLocks.get(filePath) ?? Promise.resolve();
    const current = previous.then(fn, fn);
    const tracked = current
        .then(
            () => undefined,
            () => undefined,
        )
        .finally(() => {
            if (fileOperationLocks.get(filePath) === tracked) {
                fileOperationLocks.delete(filePath);
            }
        });
    fileOperationLocks.set(filePath, tracked);
    return current;
}

function tryUnlinkSync(filePath: string): void {
    if (fs.existsSync(filePath)) {
        try {
            fs.unlinkSync(filePath);
        } catch {
            // ignore cleanup errors
        }
    }
}

/**
 * Imports a chat from Ooba's format.
 */
function importOobaChat(userName: string, characterName: string, jsonData: any): string {
    const chat: Record<string, unknown>[] = [
        {
            chat_metadata: {},
            user_name: 'unused',
            character_name: 'unused',
        },
    ];

    for (const arr of jsonData.data_visible) {
        if (arr[0]) {
            const userMessage = {
                name: userName,
                is_user: true,
                send_date: new Date().toISOString(),
                mes: arr[0],
                extra: {},
            };
            chat.push(userMessage);
        }
        if (arr[1]) {
            const charMessage = {
                name: characterName,
                is_user: false,
                send_date: new Date().toISOString(),
                mes: arr[1],
                extra: {},
            };
            chat.push(charMessage);
        }
    }

    return chat.map((obj) => JSON.stringify(obj)).join('\n');
}

/**
 * Imports a chat from Agnai's format.
 */
function importAgnaiChat(userName: string, characterName: string, jsonData: any): string {
    const chat: Record<string, unknown>[] = [
        {
            chat_metadata: {},
            user_name: 'unused',
            character_name: 'unused',
        },
    ];

    for (const message of jsonData.messages) {
        const isUser = !!message.userId;
        chat.push({
            name: isUser ? userName : characterName,
            is_user: isUser,
            send_date: new Date().toISOString(),
            mes: message.msg,
            extra: {},
        });
    }

    return chat.map((obj) => JSON.stringify(obj)).join('\n');
}

/**
 * Imports a chat from CAI Tools format.
 */
function importCAIChat(userName: string, characterName: string, jsonData: any): string[] {
    function convert(history: any): Record<string, unknown>[] {
        const starter = {
            chat_metadata: {},
            user_name: 'unused',
            character_name: 'unused',
        };

        const historyData = (history?.msgs ?? []).map((msg: any) => ({
            name: msg.src.is_human ? userName : characterName,
            is_user: msg.src.is_human,
            send_date: new Date().toISOString(),
            mes: msg.text,
            extra: {},
        }));

        return [starter, ...historyData];
    }

    const histories: any[] = jsonData?.histories?.histories ?? [];
    return histories.map((history) =>
        convert(history)
            .map((obj) => JSON.stringify(obj))
            .join('\n'),
    );
}

/**
 * Imports a chat from Kobold Lite format.
 */
function importKoboldLiteChat(_userName: string, _characterName: string, data: any): string {
    const inputToken = '{{[INPUT]}}';
    const outputToken = '{{[OUTPUT]}}';

    // Create the header
    const userName = String(data.savedsettings.chatname);
    const characterName = String(data.savedsettings.chatopponent).split('||$||')[0];

    function processKoboldMessage(msg: string): Record<string, unknown> {
        const isUser = msg.includes(inputToken);
        return {
            name: isUser ? userName : characterName,
            is_user: isUser,
            mes: msg.replaceAll(inputToken, '').replaceAll(outputToken, '').trim(),
            send_date: new Date().toISOString(),
            extra: {},
        };
    }

    const header = {
        chat_metadata: {},
        user_name: 'unused',
        character_name: 'unused',
    };
    // Format messages
    const formattedMessages: Record<string, unknown>[] = data.actions.map(processKoboldMessage);
    // Add prompt if available
    if (data.prompt) {
        formattedMessages.unshift(processKoboldMessage(data.prompt));
    }
    // Combine header and messages
    const chatData = [header, ...formattedMessages];
    return chatData.map((obj) => JSON.stringify(obj)).join('\n');
}

function flattenChubSwipe(swipe: any): unknown {
    return swipe?.message ? swipe.message : swipe;
}

function flattenChubLine(line: string): string {
    const lineData = tryParse<Record<string, any>>(line);
    if (!lineData) {
        return line;
    }

    if (lineData.mes?.message) {
        lineData.mes = lineData.mes.message;
    }

    if (lineData.swipes && Array.isArray(lineData.swipes)) {
        lineData.swipes = lineData.swipes.map((swipe: unknown) => flattenChubSwipe(swipe));
    }

    return JSON.stringify(lineData);
}

/**
 * Flattens `msg` and `swipes` data from Chub Chat format.
 * Only changes enough to make it compatible with the standard chat serialization format.
 */
function flattenChubChat(_userName: string, _characterName: string, lines: string[]): string {
    return (lines ?? []).map(flattenChubLine).join('\n');
}

/**
 * Imports a chat from RisuAI format.
 */
function importRisuChat(userName: string, characterName: string, jsonData: any): string {
    const chat: Record<string, unknown>[] = [
        {
            chat_metadata: {},
            user_name: 'unused',
            character_name: 'unused',
        },
    ];

    for (const message of jsonData.data.message) {
        const isUser = message.role === 'user';
        chat.push({
            name: message.name ?? (isUser ? userName : characterName),
            is_user: isUser,
            send_date: new Date(Number(message.time ?? Date.now())).toISOString(),
            mes: message.data ?? '',
            extra: {},
        });
    }

    return chat.map((obj) => JSON.stringify(obj)).join('\n');
}

/**
 * Checks if the chat being saved has the same integrity as the one being loaded.
 */
export async function checkChatIntegrity(filePath: string, integritySlug: string): Promise<boolean> {
    // If the chat file doesn't exist, assume it's intact
    if (!fs.existsSync(filePath)) {
        return true;
    }

    // If the chat file is empty, there is nothing that could be lost by overwriting it
    if (fs.statSync(filePath).size === 0) {
        return true;
    }

    // Parse the first line of the chat file as JSON. Strip a UTF-8 BOM an external editor may have added.
    const firstLine = await readFirstLine(filePath);
    const jsonData = tryParse<Record<string, any>>(String(firstLine ?? '').replace(/^\uFEFF/, ''));

    // If the first line of a non-empty file is not a JSON object, the file may be corrupted or truncated.
    // Fail the check so the client asks for an explicit overwrite confirmation instead of silently losing data.
    if (typeof jsonData !== 'object' || jsonData === null || Array.isArray(jsonData)) {
        console.warn(
            `File "${filePath}" is not empty, but its first line could not be parsed as a chat header. Overwriting it requires an explicit confirmation.`,
        );
        return false;
    }

    const chatIntegrity = jsonData?.chat_metadata?.integrity;

    // If the chat has no integrity metadata, assume it's intact (legacy chats created before integrity checks existed)
    if (!chatIntegrity) {
        console.debug(
            `File "${filePath}" does not have integrity metadata matching "${integritySlug}". The integrity validation has been skipped.`,
        );
        return true;
    }

    // Check if the integrity matches
    return chatIntegrity === integritySlug;
}

/**
 * Creates a streaming O(M) fragment matcher that tracks remaining unmatched fragments across lines
 * without buffering messages or re-scanning previous lines.
 */
function createFragmentMatcher(fragments: string[]): IncrementalChatMatcher {
    const remaining = new Set<string>(fragments);
    return {
        matchLine(text: string): boolean {
            if (remaining.size === 0) {
                return true;
            }
            const lower = String(text ?? '').toLowerCase();
            for (const fragment of remaining) {
                if (lower.includes(fragment)) {
                    remaining.delete(fragment);
                    if (remaining.size === 0) {
                        return true;
                    }
                }
            }
            return false;
        },
    };
}

/**
 * Reads the information from a chat file.
 */
export async function getChatInfo(
    pathToFile: string,
    additionalData: Record<string, unknown> = {},
    withMetadata = false,
    matcher: ChatMatchFunction | null = null,
): Promise<ChatInfo> {
    const parsedPath = path.parse(pathToFile);
    const isFunctionMatcher = typeof matcher === 'function';
    const isIncrementalMatcher =
        matcher !== null && typeof matcher === 'object' && typeof matcher.matchLine === 'function';
    const hasMatcher = isFunctionMatcher || isIncrementalMatcher;

    // A chat that is deleted while a scan is running is not an error: treat it like a corrupted chat and move on.
    const chatVanished = (): ChatInfo => {
        console.warn('Chat file was deleted while it was being scanned:', pathToFile);
        return { match: false };
    };

    let stats: fs.Stats;
    try {
        stats = await fsPromises.stat(pathToFile);
    } catch (error: any) {
        if (error?.code === 'ENOENT') {
            return chatVanished();
        }
        throw error;
    }

    const chatData: ChatInfo = {
        match: false,
        file_id: parsedPath.name,
        file_name: parsedPath.base,
        file_size: formatBytes(stats.size),
        chat_items: 0,
        mes: '[The chat is empty]',
        last_mes: stats.mtimeMs,
        ...additionalData,
    };

    if (stats.size === 0) {
        return chatData;
    }

    return new Promise<ChatInfo>((res, rej) => {
        const fileStream = fs.createReadStream(pathToFile);

        // The file can still disappear between the stat above and the stream opening
        fileStream.on('error', (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') {
                res(chatVanished());
                return;
            }
            rej(error);
        });

        const rl = readline.createInterface({
            input: fileStream,
            crlfDelay: Infinity,
        });

        // readline re-emits input stream errors; without a listener the emit throws
        rl.on('error', (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') {
                res(chatVanished());
                return;
            }
            rej(error);
        });

        let lastLine: string | undefined;
        let itemCounter = 0;
        let hasAnyMatch = false;
        const matchBuffer: string[] = [];

        rl.on('line', (line) => {
            if (withMetadata && itemCounter === 0) {
                const jsonData = tryParse<Record<string, any>>(line);
                if (jsonData && _.isObjectLike(jsonData.chat_metadata)) {
                    chatData.chat_metadata = jsonData.chat_metadata;
                }
            }
            // Skip matching if any match was already found
            if (hasMatcher && !hasAnyMatch && itemCounter > 0) {
                const jsonData = tryParse<Record<string, any>>(line);
                if (jsonData) {
                    const mesText = String(jsonData.mes || '');
                    if (isIncrementalMatcher) {
                        if (matcher.matchLine(mesText)) {
                            hasAnyMatch = true;
                        }
                    } else if (isFunctionMatcher) {
                        // Collect once and evaluate on close to avoid O(M^2) per-line re-scanning.
                        matchBuffer.push(mesText);
                    }
                }
            }
            itemCounter++;
            lastLine = line;
        });

        rl.on('close', () => {
            if (isFunctionMatcher && !hasAnyMatch && matchBuffer.length > 0) {
                hasAnyMatch = Boolean(matcher(matchBuffer));
            }

            if (lastLine) {
                const jsonData = tryParse<Record<string, any>>(lastLine);
                if (jsonData && (jsonData.name || jsonData.character_name || jsonData.chat_metadata)) {
                    chatData.chat_items = itemCounter - 1;
                    chatData.mes = jsonData.mes || '[The message is empty]';
                    chatData.last_mes = jsonData.send_date || new Date(Math.round(stats.mtimeMs)).toISOString();
                    chatData.match = hasMatcher ? hasAnyMatch : true;

                    res(chatData);
                } else {
                    // The last line is unparseable or lacks known fields (e.g. a truncated write or an external edit).
                    // Resolve a degraded preview from the stat data instead of hiding an otherwise intact chat
                    // from the chat list, search and recents.
                    console.warn('Found an invalid or corrupted last line in a chat file:', pathToFile);
                    // Exclude both the metadata line and the unreadable trailing line.
                    chatData.chat_items = Math.max(itemCounter - 2, 0);
                    chatData.mes = '[The message is empty]';
                    chatData.match = hasMatcher ? hasAnyMatch : true;
                    res(chatData);
                }
            } else {
                // The file was truncated after the stat reported a non-zero size; treat it like an empty chat
                res(chatData);
            }
        });
    });
}

export const router = express.Router();

export class IntegrityMismatchError extends Error {
    date: Date;

    constructor(message?: string) {
        super(message);
        this.name = 'IntegrityMismatchError';
        this.date = new Date();
    }
}

/**
 * Tries to save the chat data to a file, performing an integrity check if required.
 */
export async function trySaveChat(
    chatData: any[],
    filePath: string,
    skipIntegrityCheck = false,
    handle = '',
    cardName = '',
    backupDirectory = '',
): Promise<void> {
    const jsonlData = chatData?.map((m) => JSON.stringify(m)).join('\n');

    const doIntegrityCheck = checkIntegrity && !skipIntegrityCheck;
    const chatIntegritySlug = doIntegrityCheck ? chatData?.[0]?.chat_metadata?.integrity : undefined;

    if (chatIntegritySlug && !(await checkChatIntegrity(filePath, chatIntegritySlug))) {
        throw new IntegrityMismatchError(
            `Chat integrity check failed for "${filePath}". The expected integrity slug was "${chatIntegritySlug}".`,
        );
    }
    tryWriteFileSync(filePath, jsonlData);
    getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);
}

/**
 * Checks whether a non-empty file ends with a newline byte (0x0A) in O(1) I/O.
 */
async function fileEndsWithNewline(filePath: string, fileSize: number): Promise<boolean> {
    if (fileSize === 0) {
        return true;
    }
    const handle = await fsPromises.open(filePath, 'r');
    try {
        const buf = Buffer.alloc(1);
        await handle.read(buf, 0, 1, fileSize - 1);
        return buf[0] === 0x0a;
    } finally {
        await handle.close();
    }
}

export interface AppendChatOptions {
    filePath: string;
    messages: ChatMessage[];
    metadata?: Record<string, unknown>;
    integritySlug?: string;
    skipIntegrityCheck?: boolean;
    handle: string;
    cardName: string;
    backupDirectory: string;
}

/**
 * Appends delta messages (and optional metadata header updates) to an existing JSONL chat file
 * while maintaining integrity checks and backup safety.
 */
export async function tryAppendChat(options: AppendChatOptions): Promise<number> {
    const {
        filePath,
        messages,
        metadata,
        integritySlug,
        skipIntegrityCheck = false,
        handle,
        cardName,
        backupDirectory,
    } = options;

    return await withFileLock(filePath, async () => {
        const stat = await fsPromises.stat(filePath);

        const doIntegrityCheck = checkIntegrity && !skipIntegrityCheck;
        if (doIntegrityCheck && integritySlug && !(await checkChatIntegrity(filePath, integritySlug))) {
            throw new IntegrityMismatchError(
                `Chat integrity check failed for "${filePath}". The expected integrity slug was "${integritySlug}".`,
            );
        }

        const serializedMessages = messages.map((m) => JSON.stringify(m));

        // When metadata updates are supplied, rewrite atomically with updated header + appended lines.
        if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
            const existingRaw = await fsPromises.readFile(filePath, 'utf8');
            const cleanRaw = existingRaw.replace(/^\uFEFF/, '');
            const firstNewlineIdx = cleanRaw.indexOf('\n');
            const firstLine = firstNewlineIdx === -1 ? cleanRaw : cleanRaw.slice(0, firstNewlineIdx);
            const restOfFile = firstNewlineIdx === -1 ? '' : cleanRaw.slice(firstNewlineIdx + 1);

            const parsedHeader = tryParse<Record<string, any>>(firstLine);
            if (typeof parsedHeader !== 'object' || parsedHeader === null || Array.isArray(parsedHeader)) {
                throw new IntegrityMismatchError(
                    `Chat integrity check failed for "${filePath}". Could not parse chat header for metadata update.`,
                );
            }

            if (
                'chat_metadata' in metadata &&
                typeof metadata.chat_metadata === 'object' &&
                metadata.chat_metadata !== null &&
                !Array.isArray(metadata.chat_metadata)
            ) {
                const { chat_metadata: incomingMeta, ...otherHeaderFields } = metadata;
                Object.assign(parsedHeader, otherHeaderFields);
                parsedHeader.chat_metadata = {
                    ...(typeof parsedHeader.chat_metadata === 'object' && parsedHeader.chat_metadata !== null
                        ? parsedHeader.chat_metadata
                        : {}),
                    ...(incomingMeta as Record<string, unknown>),
                };
            } else {
                parsedHeader.chat_metadata = {
                    ...(typeof parsedHeader.chat_metadata === 'object' && parsedHeader.chat_metadata !== null
                        ? parsedHeader.chat_metadata
                        : {}),
                    ...metadata,
                };
            }

            const updatedHeaderLine = JSON.stringify(parsedHeader);
            const trimmedRest = restOfFile.replace(/\n+$/, '');
            const parts = [updatedHeaderLine];
            if (trimmedRest.length > 0) {
                parts.push(trimmedRest);
            }
            if (serializedMessages.length > 0) {
                parts.push(...serializedMessages);
            }
            const updatedContent = parts.join('\n');
            tryWriteFileSync(filePath, updatedContent);
            getBackupFunction(handle, cardName)(backupDirectory, cardName, updatedContent);
            return serializedMessages.length;
        }

        // Fast O(1) append path when only new messages are added.
        if (serializedMessages.length > 0) {
            const endsWithNewline = await fileEndsWithNewline(filePath, stat.size);
            const prefix = stat.size === 0 || endsWithNewline ? '' : '\n';
            await fsPromises.appendFile(filePath, `${prefix}${serializedMessages.join('\n')}`, 'utf8');

            if (isBackupEnabled) {
                const fullContent = await fsPromises.readFile(filePath, 'utf8');
                getBackupFunction(handle, cardName)(backupDirectory, cardName, fullContent);
            }
        }

        return serializedMessages.length;
    });
}

router.post(
    '/save',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        try {
            const handle = request.user.profile.handle;
            const cardName = String(request.body.avatar_url).replace('.png', '');
            const chatData = request.body.chat;
            const chatFileName = `${String(request.body.file_name)}.jsonl`;
            const chatFilePath = path.join(request.user.directories.chats, cardName, sanitize(chatFileName));
            if (!isPathUnderParent(request.user.directories.chats, chatFilePath)) {
                return response.sendStatus(400);
            }

            if (Array.isArray(chatData)) {
                await trySaveChat(
                    chatData,
                    chatFilePath,
                    request.body.force,
                    handle,
                    cardName,
                    request.user.directories.backups,
                );
                return response.send({ ok: true });
            }
            return response.status(400).send({ error: "The request's body.chat is not an array." });
        } catch (error) {
            if (error instanceof IntegrityMismatchError) {
                console.error(error.message);
                return response.status(400).send({ error: 'integrity' });
            }
            console.error(error);
            return response
                .status(500)
                .send({ error: 'An error has occurred, see the console logs for more information.' });
        }
    }),
);

router.post(
    '/append',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        try {
            const { ch_name, file_name, avatar_url, messages, metadata, force, integrity } = request.body ?? {};

            if (!file_name || typeof file_name !== 'string') {
                return response.status(400).send({ error: 'Missing or invalid file_name.' });
            }

            if (!Array.isArray(messages)) {
                return response.status(400).send({ error: "The request's body.messages is not an array." });
            }

            const cardName =
                typeof avatar_url === 'string' && avatar_url.length > 0
                    ? avatar_url.replace('.png', '')
                    : typeof ch_name === 'string' && ch_name.length > 0
                      ? sanitize(ch_name)
                      : '';

            if (!cardName) {
                return response.status(400).send({ error: 'Missing avatar_url or ch_name.' });
            }

            const rawFileName = file_name.endsWith('.jsonl') ? file_name : `${file_name}.jsonl`;
            const sanitizedFileName = sanitize(rawFileName);
            if (!sanitizedFileName) {
                return response.status(400).send({ error: 'Invalid file_name.' });
            }

            const chatFilePath = path.join(request.user.directories.chats, cardName, sanitizedFileName);
            if (!isPathUnderParent(request.user.directories.chats, chatFilePath)) {
                return response.sendStatus(400);
            }

            if (!fs.existsSync(chatFilePath)) {
                return response.status(404).send({ error: 'Chat file not found.' });
            }

            const metaObj =
                metadata && typeof metadata === 'object' && !Array.isArray(metadata)
                    ? (metadata as Record<string, unknown>)
                    : undefined;
            const nestedMeta =
                metaObj?.chat_metadata && typeof metaObj.chat_metadata === 'object'
                    ? (metaObj.chat_metadata as Record<string, unknown>)
                    : undefined;
            const integritySlug =
                typeof integrity === 'string'
                    ? integrity
                    : typeof metaObj?.integrity === 'string'
                      ? metaObj.integrity
                      : typeof nestedMeta?.integrity === 'string'
                        ? nestedMeta.integrity
                        : undefined;

            const appended = await tryAppendChat({
                filePath: chatFilePath,
                messages: messages as ChatMessage[],
                metadata: metaObj,
                integritySlug,
                skipIntegrityCheck: Boolean(force),
                handle: request.user.profile.handle,
                cardName,
                backupDirectory: request.user.directories.backups,
            });

            return response.send({ ok: true, appended });
        } catch (error: any) {
            if (error instanceof IntegrityMismatchError) {
                console.error(error.message);
                return response.status(400).send({ error: 'integrity' });
            }
            if (error?.code === 'ENOENT') {
                return response.status(404).send({ error: 'Chat file not found.' });
            }
            console.error(error);
            return response
                .status(500)
                .send({ error: 'An error has occurred, see the console logs for more information.' });
        }
    }),
);

/**
 * Gets the chat as an array of parsed JSON objects.
 */
export function getChatData(chatFilePath: string): Record<string, unknown>[] {
    let chatData: Record<string, unknown>[] = [];

    const chatJSON = tryReadFileSync(chatFilePath) ?? '';
    if (chatJSON.length > 0) {
        const lines = chatJSON.split('\n');
        // Iterate through the array of strings and parse each line as JSON
        chatData = lines
            .map((line) => tryParse<Record<string, unknown>>(line))
            .filter((x): x is Record<string, unknown> => Boolean(x));
    } else {
        console.warn(`File not found: ${chatFilePath}. The chat does not exist or is empty.`);
    }

    return chatData;
}

router.post(
    '/get',
    validateAvatarUrlMiddleware,
    asyncHandler((request: Request, response: Response) => {
        try {
            const dirName = String(request.body.avatar_url).replace('.png', '');
            const directoryPath = path.join(request.user.directories.chats, dirName);
            if (!isPathUnderParent(request.user.directories.chats, directoryPath)) {
                return response.sendStatus(400);
            }
            const chatDirExists = fs.existsSync(directoryPath);

            // If no chat dir for the character is found, make one with the character name
            if (!chatDirExists) {
                fs.mkdirSync(directoryPath, { recursive: true });
                return response.send({});
            }

            if (!request.body.file_name) {
                return response.send({});
            }

            const chatFileName = `${String(request.body.file_name)}.jsonl`;
            const chatFilePath = path.join(directoryPath, sanitize(chatFileName));

            return response.send(getChatData(chatFilePath));
        } catch (error) {
            console.error(error);
            return response.send({});
        }
    }),
);

router.post(
    '/rename',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        try {
            if (!request.body?.original_file || !request.body.renamed_file) {
                return response.sendStatus(400);
            }

            const pathToFolder = request.body.is_group
                ? request.user.directories.groupChats
                : path.join(request.user.directories.chats, String(request.body.avatar_url).replace('.png', ''));
            if (!request.body.is_group && !isPathUnderParent(request.user.directories.chats, pathToFolder)) {
                return response.sendStatus(400);
            }
            const pathToOriginalFile = path.join(pathToFolder, sanitize(String(request.body.original_file)));
            const pathToRenamedFile = path.join(pathToFolder, sanitize(String(request.body.renamed_file)));
            const sanitizedFileName = path.parse(pathToRenamedFile).name;
            console.debug('Old chat name', pathToOriginalFile);
            console.debug('New chat name', pathToRenamedFile);

            if (!fs.existsSync(pathToOriginalFile) || fs.existsSync(pathToRenamedFile)) {
                console.error('Either Source or Destination files are not available');
                return response.status(400).send({ error: true });
            }

            fs.copyFileSync(pathToOriginalFile, pathToRenamedFile);
            fs.unlinkSync(pathToOriginalFile);
            console.info('Successfully renamed chat file.');
            return response.send({ ok: true, sanitizedFileName });
        } catch (error) {
            console.error('Error renaming chat file:', error);
            return response.status(500).send({ error: true });
        }
    }),
);

router.post(
    '/delete',
    validateAvatarUrlMiddleware,
    asyncHandler((request: Request, response: Response) => {
        try {
            let chatFileName = String(request.body.chatfile);
            if (!path.extname(chatFileName)) {
                chatFileName += '.jsonl';
            }

            const dirName = String(request.body.avatar_url).replace('.png', '');
            const chatFilePath = path.join(request.user.directories.chats, dirName, sanitize(chatFileName));
            if (!isPathUnderParent(request.user.directories.chats, chatFilePath)) {
                return response.sendStatus(400);
            }
            // Return success if the file was deleted.
            if (tryDeleteFile(chatFilePath)) {
                return response.send({ ok: true });
            }
            console.error('The chat file was not deleted.');
            return response.sendStatus(400);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/export',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        if (!request.body?.file || (!request.body.avatar_url && request.body.is_group === false)) {
            return response.sendStatus(400);
        }
        const pathToFolder = request.body.is_group
            ? request.user.directories.groupChats
            : path.join(request.user.directories.chats, String(request.body.avatar_url).replace('.png', ''));
        const filename = path.join(pathToFolder, sanitize(String(request.body.file)));
        if (!request.body.is_group && !isPathUnderParent(request.user.directories.chats, filename)) {
            return response.sendStatus(400);
        }
        const exportfilename = request.body.exportfilename;
        if (!fs.existsSync(filename)) {
            const errorMessage = {
                message: `Could not find JSONL file to export. Source chat file: ${filename}.`,
            };
            console.error(errorMessage.message);
            return response.status(404).json(errorMessage);
        }
        try {
            // Short path for JSONL files
            if (request.body.format === 'jsonl') {
                try {
                    const rawFile = fs.readFileSync(filename, 'utf8');
                    const successMessage = {
                        message: `Chat saved to ${exportfilename}`,
                        result: rawFile,
                    };

                    console.info(`Chat exported as ${exportfilename}`);
                    return response.status(200).json(successMessage);
                } catch (err) {
                    console.error(err);
                    const errorMessage = {
                        message: `Could not read JSONL file to export. Source chat file: ${filename}.`,
                    };
                    console.error(errorMessage.message);
                    return response.status(500).json(errorMessage);
                }
            }

            const buffer = await new Promise<string>((resolve, reject) => {
                const readStream = fs.createReadStream(filename);
                const rl = readline.createInterface({
                    input: readStream,
                    crlfDelay: Infinity,
                });
                let output = '';
                let settled = false;

                const onError = (err: Error) => {
                    if (!settled) {
                        settled = true;
                        rl.close();
                        readStream.destroy();
                        reject(err);
                    }
                };

                readStream.on('error', onError);
                rl.on('error', onError);

                rl.on('line', (line) => {
                    if (!line.trim()) {
                        return;
                    }
                    try {
                        const data = JSON.parse(line) as Record<string, any>;
                        if (!data || typeof data !== 'object') {
                            return;
                        }
                        // Skip non-printable/prompt-hidden messages
                        if (data.is_system) {
                            return;
                        }
                        if (data.mes) {
                            const name = data.name;
                            const message = String(data?.extra?.display_text || data?.mes || '').replace(
                                /\r?\n/g,
                                '\n',
                            );
                            output += `${name}: ${message}\n\n`;
                        }
                    } catch (parseError) {
                        console.warn(`Skipping corrupt JSONL line during chat export (${filename}):`, parseError);
                    }
                });

                rl.on('close', () => {
                    if (!settled) {
                        settled = true;
                        resolve(output);
                    }
                });
            });

            const successMessage = {
                message: `Chat saved to ${exportfilename}`,
                result: buffer,
            };
            console.info(`Chat exported as ${exportfilename}`);
            return response.status(200).json(successMessage);
        } catch (err) {
            console.error('chat export failed.', err);
            return response.sendStatus(400);
        }
    }),
);

router.post(
    '/group/import',
    asyncHandler((request: Request, response: Response) => {
        const filedata = request.file;
        if (!filedata) {
            return response.sendStatus(400);
        }

        const pathToUpload = path.join(filedata.destination, filedata.filename);
        try {
            const chatname = humanizedDateTime();
            const pathToNewFile = path.join(request.user.directories.groupChats, `${chatname}.jsonl`);
            fs.copyFileSync(pathToUpload, pathToNewFile);
            return response.send({ res: chatname });
        } catch (error) {
            console.error(error);
            return response.send({ error: true });
        } finally {
            tryUnlinkSync(pathToUpload);
        }
    }),
);

router.post(
    '/import',
    validateAvatarUrlMiddleware,
    asyncHandler((request: Request, response: Response) => {
        if (!request.body || !request.file) {
            return response.sendStatus(400);
        }

        const pathToUpload = path.join(request.file.destination, request.file.filename);

        try {
            const format = request.body.file_type;
            if (!request.body.avatar_url || typeof request.body.avatar_url !== 'string') {
                return response.sendStatus(400);
            }
            const avatarUrl = request.body.avatar_url.replace('.png', '');
            const characterName = sanitize(String(request.body.character_name ?? '')) || 'Character';
            const userName = sanitize(String(request.body.user_name ?? '')) || 'User';
            const fileNames: string[] = [];

            const directoryPath = path.join(request.user.directories.chats, avatarUrl);
            if (!isPathUnderParent(request.user.directories.chats, directoryPath)) {
                return response.sendStatus(400);
            }

            if (format !== 'json' && format !== 'jsonl') {
                return response.status(400).send({ error: `Unsupported chat import format: ${String(format)}` });
            }

            if (!fs.existsSync(directoryPath)) {
                fs.mkdirSync(directoryPath, { recursive: true });
            }

            const data = fs.readFileSync(pathToUpload, 'utf8');

            if (format === 'json') {
                const jsonData = JSON.parse(data) as Record<string, any>;

                let importFunc: (userName: string, characterName: string, jsonData: any) => string | string[];

                if (jsonData.savedsettings !== undefined) {
                    // Kobold Lite format
                    importFunc = importKoboldLiteChat;
                } else if (jsonData.histories !== undefined) {
                    // CAI Tools format
                    importFunc = importCAIChat;
                } else if (Array.isArray(jsonData.data_visible)) {
                    // oobabooga's format
                    importFunc = importOobaChat;
                } else if (Array.isArray(jsonData.messages)) {
                    // Agnai's format
                    importFunc = importAgnaiChat;
                } else if (jsonData.type === 'risuChat') {
                    // RisuAI format
                    importFunc = importRisuChat;
                } else {
                    // Unknown format
                    console.error('Incorrect chat format .json');
                    return response.send({ error: true });
                }

                const handleChat = (chat: string) => {
                    const fileName = `${characterName} - ${humanizedDateTime()} imported.jsonl`;
                    const filePath = path.join(directoryPath, fileName);
                    fileNames.push(fileName);
                    writeFileAtomicSync(filePath, chat, 'utf8');
                };

                const chat = importFunc(userName, characterName, jsonData);

                if (Array.isArray(chat)) {
                    chat.forEach(handleChat);
                } else {
                    handleChat(chat);
                }

                return response.send({ res: true, fileNames });
            }

            // format === 'jsonl'
            const lines = data.split('\n');
            const header = lines[0];

            const jsonData = JSON.parse(header) as Record<string, unknown>;

            if (
                !(
                    jsonData.user_name !== undefined ||
                    jsonData.name !== undefined ||
                    jsonData.chat_metadata !== undefined
                )
            ) {
                console.error('Incorrect chat format .jsonl');
                return response.send({ error: true });
            }

            // Do a tiny bit of work to import Chub Chat data.
            // Processing the entire file is so fast that it's not worth checking if it's a Chub chat first.
            let flattenedChat = data;
            try {
                // Flattening is unlikely to break, but it's not worth failing to
                // import normal chats in an attempt to import a Chub chat.
                flattenedChat = flattenChubChat(userName, characterName, lines);
            } catch (error) {
                console.warn('Failed to flatten Chub Chat data: ', error);
            }

            const fileName = `${characterName} - ${humanizedDateTime()} imported.jsonl`;
            const filePath = path.join(directoryPath, fileName);
            fileNames.push(fileName);
            if (flattenedChat !== data) {
                writeFileAtomicSync(filePath, flattenedChat, 'utf8');
            } else {
                fs.copyFileSync(pathToUpload, filePath);
            }
            return response.send({ res: true, fileNames });
        } catch (error) {
            console.error(error);
            return response.send({ error: true });
        } finally {
            tryUnlinkSync(pathToUpload);
        }
    }),
);

router.post(
    '/group/get',
    asyncHandler((request: Request, response: Response) => {
        if (!request.body?.id) {
            return response.sendStatus(400);
        }

        const id = String(request.body.id);
        const chatFilePath = path.join(request.user.directories.groupChats, sanitize(`${id}.jsonl`));

        return response.send(getChatData(chatFilePath));
    }),
);

router.post(
    '/group/info',
    asyncHandler(async (request: Request, response: Response) => {
        try {
            if (!request.body?.id) {
                return response.sendStatus(400);
            }

            const id = String(request.body.id);
            const chatFilePath = path.join(request.user.directories.groupChats, sanitize(`${id}.jsonl`));

            const chatInfo = await getChatInfo(chatFilePath);
            return response.send(chatInfo);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/group/delete',
    asyncHandler((request: Request, response: Response) => {
        try {
            if (!request.body?.id) {
                return response.sendStatus(400);
            }

            const id = String(request.body.id);
            const chatFilePath = path.join(request.user.directories.groupChats, sanitize(`${id}.jsonl`));

            // Return success if the file was deleted.
            if (tryDeleteFile(chatFilePath)) {
                return response.send({ ok: true });
            }
            console.error('The group chat file was not deleted.');
            return response.sendStatus(400);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/group/save',
    asyncHandler(async (request: Request, response: Response) => {
        try {
            if (!request.body?.id) {
                return response.sendStatus(400);
            }

            const id = request.body.id;
            const handle = request.user.profile.handle;
            const chatFilePath = path.join(request.user.directories.groupChats, sanitize(`${id}.jsonl`));
            const chatData = request.body.chat;

            if (Array.isArray(chatData)) {
                await trySaveChat(
                    chatData,
                    chatFilePath,
                    request.body.force,
                    handle,
                    String(id),
                    request.user.directories.backups,
                );
                return response.send({ ok: true });
            }
            return response.status(400).send({ error: "The request's body.chat is not an array." });
        } catch (error) {
            if (error instanceof IntegrityMismatchError) {
                console.error(error.message);
                return response.status(400).send({ error: 'integrity' });
            }
            console.error(error);
            return response
                .status(500)
                .send({ error: 'An error has occurred, see the console logs for more information.' });
        }
    }),
);

router.post(
    '/search',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        try {
            const { query, avatar_url, group_id } = request.body ?? {};

            let chatFiles: string[] = [];

            if (group_id) {
                // Find group's chat IDs first
                const groupDir = path.join(request.user.directories.groups);
                const groupFiles = fs.readdirSync(groupDir).filter((file) => path.extname(file) === '.json');

                let targetGroup: { id?: string; chats?: string[] } | undefined;
                for (const groupFile of groupFiles) {
                    try {
                        const groupData = JSON.parse(fs.readFileSync(path.join(groupDir, groupFile), 'utf8')) as {
                            id?: string;
                            chats?: string[];
                        };
                        if (groupData.id === group_id) {
                            targetGroup = groupData;
                            break;
                        }
                    } catch (error) {
                        console.warn(groupFile, 'group file is corrupted:', error);
                    }
                }

                if (!Array.isArray(targetGroup?.chats)) {
                    return response.send([]);
                }

                // Find group chat files for given group ID
                const groupChatsDir = path.join(request.user.directories.groupChats);
                chatFiles = targetGroup.chats
                    .map((chatId) => path.join(groupChatsDir, `${chatId}.jsonl`))
                    .filter((fileName) => fs.existsSync(fileName));
            } else {
                if (typeof avatar_url !== 'string' || !avatar_url) {
                    return response.send([]);
                }
                // Regular character chat directory
                const character_name = avatar_url.replace('.png', '');
                const directoryPath = path.join(request.user.directories.chats, character_name);

                if (!fs.existsSync(directoryPath)) {
                    return response.send([]);
                }

                chatFiles = fs
                    .readdirSync(directoryPath)
                    .filter((file) => path.extname(file) === '.jsonl')
                    .map((fileName) => path.join(directoryPath, fileName));
            }

            const results: SearchChatResult[] = [];
            const fragments: string[] =
                typeof query === 'string' ? query.trim().toLowerCase().split(/\s+/).filter(Boolean) : [];

            const matchesFileId = (fileId: string): boolean => {
                if (fragments.length === 0) {
                    return true;
                }
                const lower = fileId.toLowerCase();
                return fragments.every((fragment) => lower.includes(fragment));
            };

            for (const chatFile of chatFiles) {
                const fileId = path.parse(chatFile).name;
                const fileNameMatches = matchesFileId(fileId);
                const matcher = query && !fileNameMatches ? createFragmentMatcher(fragments) : null;
                const chatInfo = await getChatInfo(chatFile, {}, false, matcher);
                const hasMatch = fileNameMatches || Boolean(chatInfo.match);

                // Skip corrupted or invalid chat files
                if (!chatInfo.file_name) {
                    continue;
                }

                // Empty chats without a file name match are skipped when searching with a query
                if (query && chatInfo.chat_items === 0 && !hasMatch) {
                    continue;
                }

                // If no search query or a match was found, include the chat in results
                if (!query || hasMatch) {
                    results.push({
                        file_name: chatInfo.file_id,
                        file_size: chatInfo.file_size,
                        message_count: chatInfo.chat_items,
                        last_mes: chatInfo.last_mes,
                        preview_message: getPreviewMessage(chatInfo.mes),
                    });
                }
            }

            return response.send(results);
        } catch (error) {
            console.error('Chat search error:', error);
            return response.status(500).json({ error: 'Search failed' });
        }
    }),
);

router.post(
    '/recent',
    asyncHandler(async (request: Request, response: Response) => {
        try {
            const allChatFiles: ChatFileEntry[] = [];
            const pinnedChats: PinnedChat[] = Array.isArray(request.body?.pinned) ? request.body.pinned : [];

            const getCharacterChatFiles = async () => {
                const pngDirents = await fsPromises.readdir(request.user.directories.characters, {
                    withFileTypes: true,
                });
                const pngFiles = pngDirents
                    .filter((e) => e.isFile() && path.extname(e.name) === '.png')
                    .map((e) => e.name);

                for (const pngFile of pngFiles) {
                    const chatsDirectory = pngFile.replace('.png', '');
                    const pathToChats = path.join(request.user.directories.chats, chatsDirectory);
                    if (!fs.existsSync(pathToChats)) {
                        continue;
                    }
                    const pathStats = await fsPromises.stat(pathToChats);
                    if (pathStats.isDirectory()) {
                        const chatFiles = await fsPromises.readdir(pathToChats);
                        const jsonlFiles = chatFiles.filter((file) => path.extname(file) === '.jsonl');

                        for (const file of jsonlFiles) {
                            const filePath = path.join(pathToChats, file);
                            const stats = await fsPromises.stat(filePath);
                            allChatFiles.push({ pngFile, filePath, mtime: stats.mtimeMs });
                        }
                    }
                }
            };

            const getGroupChatFiles = async () => {
                const groupDirents = await fsPromises.readdir(request.user.directories.groups, {
                    withFileTypes: true,
                });
                const groups = groupDirents
                    .filter((e) => e.isFile() && path.extname(e.name) === '.json')
                    .map((e) => e.name);

                for (const group of groups) {
                    try {
                        const groupPath = path.join(request.user.directories.groups, group);
                        const groupContents = await fsPromises.readFile(groupPath, 'utf8');
                        const groupData = JSON.parse(groupContents) as { id?: string; chats?: string[] };

                        if (Array.isArray(groupData.chats)) {
                            for (const chat of groupData.chats) {
                                const filePath = path.join(request.user.directories.groupChats, `${chat}.jsonl`);
                                if (!fs.existsSync(filePath)) {
                                    continue;
                                }
                                const stats = await fsPromises.stat(filePath);
                                allChatFiles.push({ groupId: groupData.id, filePath, mtime: stats.mtimeMs });
                            }
                        }
                    } catch {
                        // Skip group files that can't be read or parsed
                    }
                }
            };

            const getRootChatFiles = async () => {
                const dirents = await fsPromises.readdir(request.user.directories.chats, { withFileTypes: true });
                const chatFiles = dirents
                    .filter((e) => e.isFile() && path.extname(e.name) === '.jsonl')
                    .map((e) => e.name);

                for (const file of chatFiles) {
                    const filePath = path.join(request.user.directories.chats, file);
                    const stats = await fsPromises.stat(filePath);
                    allChatFiles.push({ filePath, mtime: stats.mtimeMs });
                }
            };

            await Promise.allSettled([getCharacterChatFiles(), getGroupChatFiles(), getRootChatFiles()]);

            const max = Number.parseInt(String(request.body?.max ?? Number.MAX_SAFE_INTEGER), 10) + pinnedChats.length;
            const isPinned = (chatFile: ChatFileEntry) =>
                pinnedChats.some(
                    (p) =>
                        p.file_name === path.basename(chatFile.filePath) &&
                        (p.avatar === chatFile.pngFile || p.group === chatFile.groupId),
                );
            const recentChats = allChatFiles
                .toSorted((a, b) => {
                    const isAPinned = isPinned(a);
                    const isBPinned = isPinned(b);

                    if (isAPinned && !isBPinned) return -1;
                    if (!isAPinned && isBPinned) return 1;

                    return b.mtime - a.mtime;
                })
                .slice(0, max);

            const jsonFilesPromise = recentChats.map((file) => {
                const withMetadata = !!request.body?.metadata;
                return file.groupId
                    ? getChatInfo(file.filePath, { group: file.groupId }, withMetadata)
                    : getChatInfo(file.filePath, { avatar: file.pngFile }, withMetadata);
            });

            const chatData = (await Promise.allSettled(jsonFilesPromise))
                .filter((x): x is PromiseFulfilledResult<ChatInfo> => x.status === 'fulfilled')
                .map((x) => x.value);
            const validFiles = chatData.filter((i) => i.file_name);

            return response.send(validFiles);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);
