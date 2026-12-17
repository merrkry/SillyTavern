import fs from 'node:fs';
import path from 'node:path';
import bytes from 'bytes';
import express, { type Request, type Response } from 'express';
import _, { type DebouncedFunc } from 'lodash';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import { SETTINGS_FILE } from '../core/constants.js';
import { getAllUserHandles, getUserDirectories } from '../core/users.js';
import { asyncHandler, generateTimestamp, getConfigValue, removeOldBackups } from '../core/util.js';
import { getFileNameValidationFunction } from '../middleware/validateFileName.js';

const ENABLE_EXTENSIONS = !!getConfigValue('extensions.enabled', true, 'boolean');
const ENABLE_EXTENSIONS_AUTO_UPDATE = !!getConfigValue('extensions.autoUpdate', true, 'boolean');
const ENABLE_ACCOUNTS = !!getConfigValue('enableUserAccounts', false, 'boolean');
const ENABLE_REQUEST_COMPRESSION = !!getConfigValue('performance.requestCompression.enabled', false, 'boolean');
const REQUEST_COMPRESSION_MIN = bytes.parse(
    String(getConfigValue('performance.requestCompression.minPayloadSize', '256kb')),
);
const REQUEST_COMPRESSION_MAX = bytes.parse(
    String(getConfigValue('performance.requestCompression.maxPayloadSize', '8mb')),
);
const REQUEST_COMPRESSION_TIMEOUT = Number(getConfigValue('performance.requestCompression.timeout', 3000, 'number'));

// 10 minutes
const AUTOSAVE_INTERVAL = 10 * 60 * 1000;
const MAX_AUTOSAVE_ENTRIES = 1000;

/**
 * Bounded LRU map of throttled settings autosave functions keyed by user handle.
 */
const AUTOSAVE_FUNCTIONS = new Map<string, DebouncedFunc<() => void>>();

/**
 * Triggers autosave for a user every 10 minutes.
 */
function triggerAutoSave(handle: string): void {
    let functionToCall = AUTOSAVE_FUNCTIONS.get(handle);
    if (functionToCall) {
        // Refresh recency for LRU eviction
        AUTOSAVE_FUNCTIONS.delete(handle);
        AUTOSAVE_FUNCTIONS.set(handle, functionToCall);
    } else {
        if (AUTOSAVE_FUNCTIONS.size >= MAX_AUTOSAVE_ENTRIES) {
            const oldestKey = AUTOSAVE_FUNCTIONS.keys().next().value;
            if (oldestKey !== undefined) {
                const oldestFn = AUTOSAVE_FUNCTIONS.get(oldestKey);
                oldestFn?.flush();
                oldestFn?.cancel();
                AUTOSAVE_FUNCTIONS.delete(oldestKey);
            }
        }
        functionToCall = _.throttle(() => backupUserSettings(handle, true), AUTOSAVE_INTERVAL);
        AUTOSAVE_FUNCTIONS.set(handle, functionToCall);
    }

    functionToCall();
}

/**
 * Reads and parses files from a directory.
 */
function readAndParseFromDirectory(directoryPath: string, fileExtension = '.json'): unknown[] {
    if (!fs.existsSync(directoryPath)) {
        return [];
    }

    const files = fs
        .readdirSync(directoryPath)
        .filter((x) => path.parse(x).ext === fileExtension)
        .toSorted();

    const parsedFiles: unknown[] = [];

    for (const item of files) {
        try {
            const file = fs.readFileSync(path.join(directoryPath, item), 'utf-8');
            parsedFiles.push(fileExtension === '.json' ? JSON.parse(file) : file);
        } catch {
            // skip invalid files
        }
    }

    return parsedFiles;
}

/**
 * Gets a sort function for sorting strings by name.
 */
function sortByName(_dir?: string): (a: string, b: string) => number {
    return (a, b) => a.localeCompare(b);
}

/**
 * Gets backup file prefix for user settings.
 */
export function getSettingsBackupFilePrefix(handle: string): string {
    return `settings_${handle}_`;
}

interface ReadPresetsOptions {
    sortFunction?: (a: string, b: string) => number;
    removeFileExtension?: boolean;
    fileExtension?: string;
}

function readPresetsFromDirectory(
    directoryPath: string,
    options: ReadPresetsOptions = {},
): { fileContents: string[]; fileNames: string[] } {
    const { sortFunction, removeFileExtension = false, fileExtension = '.json' } = options;

    if (!fs.existsSync(directoryPath)) {
        return { fileContents: [], fileNames: [] };
    }

    const files = fs
        .readdirSync(directoryPath)
        .toSorted(sortFunction)
        .filter((x) => path.parse(x).ext === fileExtension);
    const fileContents: string[] = [];
    const fileNames: string[] = [];

    for (const item of files) {
        try {
            const file = fs.readFileSync(path.join(directoryPath, item), 'utf8');
            JSON.parse(file);
            fileContents.push(file);
            fileNames.push(removeFileExtension ? item.replace(/\.[^/.]+$/, '') : item);
        } catch {
            console.warn(`${item} is not a valid JSON`);
        }
    }

    return { fileContents, fileNames };
}

async function backupSettings(): Promise<void> {
    try {
        const userHandles = await getAllUserHandles();

        for (const handle of userHandles) {
            backupUserSettings(handle, true);
        }
    } catch (err) {
        console.error('Could not backup settings file', err);
    }
}

/**
 * Makes a backup of the user's settings file.
 */
function backupUserSettings(handle: string, preventDuplicates: boolean): void {
    const userDirectories = getUserDirectories(handle);

    if (!fs.existsSync(userDirectories.root)) {
        return;
    }

    const backupFile = path.join(
        userDirectories.backups,
        `${getSettingsBackupFilePrefix(handle)}${generateTimestamp()}.json`,
    );
    const sourceFile = path.join(userDirectories.root, SETTINGS_FILE);

    if (preventDuplicates && isDuplicateBackup(handle, sourceFile)) {
        return;
    }

    if (!fs.existsSync(sourceFile)) {
        return;
    }

    fs.copyFileSync(sourceFile, backupFile);
    removeOldBackups(userDirectories.backups, `settings_${handle}`);
}

/**
 * Checks if the backup would be a duplicate.
 */
function isDuplicateBackup(handle: string, sourceFile: string): boolean {
    const latestBackup = getLatestBackup(handle);
    if (!latestBackup) {
        return false;
    }
    return areFilesEqual(latestBackup, sourceFile);
}

/**
 * Returns true if the two files have identical contents.
 */
function areFilesEqual(file1: string, file2: string): boolean {
    if (!fs.existsSync(file1) || !fs.existsSync(file2)) {
        return false;
    }

    const content1 = fs.readFileSync(file1);
    const content2 = fs.readFileSync(file2);
    return content1.equals(content2);
}

/**
 * Gets the latest backup file for a user.
 */
function getLatestBackup(handle: string): string | null {
    const userDirectories = getUserDirectories(handle);
    if (!fs.existsSync(userDirectories.backups)) {
        return null;
    }
    const backupFiles = fs
        .readdirSync(userDirectories.backups)
        .filter((x) => x.startsWith(getSettingsBackupFilePrefix(handle)))
        .map((x) => ({ name: x, ctime: fs.statSync(path.join(userDirectories.backups, x)).ctimeMs }));
    const latestBackup = backupFiles.toSorted((a, b) => b.ctime - a.ctime)[0]?.name;
    if (!latestBackup) {
        return null;
    }
    return path.join(userDirectories.backups, latestBackup);
}

export const router = express.Router();

router.post(
    '/save',
    asyncHandler((request: Request, response: Response) => {
        try {
            const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);
            writeFileAtomicSync(pathToSettings, JSON.stringify(request.body, null, 4), 'utf8');
            triggerAutoSave(request.user.profile.handle);
            response.send({ result: 'ok' });
        } catch (err) {
            console.error(err);
            response.send(err);
        }
    }),
);

router.post(
    '/get',
    asyncHandler((request: Request, response: Response) => {
        let settings: string;
        try {
            const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);
            settings = fs.readFileSync(pathToSettings, 'utf8');
        } catch {
            return response.sendStatus(500);
        }

        // NovelAI Settings
        const { fileContents: novelai_settings, fileNames: novelai_setting_names } = readPresetsFromDirectory(
            request.user.directories.novelAI_Settings,
            {
                sortFunction: sortByName(request.user.directories.novelAI_Settings),
                removeFileExtension: true,
            },
        );

        // OpenAI Settings
        const { fileContents: openai_settings, fileNames: openai_setting_names } = readPresetsFromDirectory(
            request.user.directories.openAI_Settings,
            {
                sortFunction: sortByName(request.user.directories.openAI_Settings),
                removeFileExtension: true,
            },
        );

        const worldFiles = fs.existsSync(request.user.directories.worlds)
            ? fs
                  .readdirSync(request.user.directories.worlds)
                  .filter((file) => path.extname(file).toLowerCase() === '.json')
                  .toSorted((a, b) => a.localeCompare(b))
            : [];
        const world_names = worldFiles.map((item) => path.parse(item).name);

        const themes = readAndParseFromDirectory(request.user.directories.themes);
        const movingUIPresets = readAndParseFromDirectory(request.user.directories.movingUI);
        const quickReplyPresets = readAndParseFromDirectory(request.user.directories.quickreplies);

        const instruct = readAndParseFromDirectory(request.user.directories.instruct);
        const context = readAndParseFromDirectory(request.user.directories.context);
        const sysprompt = readAndParseFromDirectory(request.user.directories.sysprompt);
        const reasoning = readAndParseFromDirectory(request.user.directories.reasoning);

        return response.send({
            settings,
            world_names,
            novelai_settings,
            novelai_setting_names,
            openai_settings,
            openai_setting_names,
            themes,
            movingUIPresets,
            quickReplyPresets,
            instruct,
            context,
            sysprompt,
            reasoning,
            enable_extensions: ENABLE_EXTENSIONS,
            enable_extensions_auto_update: ENABLE_EXTENSIONS_AUTO_UPDATE,
            enable_accounts: ENABLE_ACCOUNTS,
            request_compression: {
                enabled: ENABLE_REQUEST_COMPRESSION,
                minPayloadSize: REQUEST_COMPRESSION_MIN || 0,
                maxPayloadSize: REQUEST_COMPRESSION_MAX || 0,
                timeout: REQUEST_COMPRESSION_TIMEOUT || 0,
            },
        });
    }),
);

router.post(
    '/get-snapshots',
    asyncHandler(async (request: Request, response: Response) => {
        try {
            const snapshots = fs.readdirSync(request.user.directories.backups);
            const userFilesPattern = getSettingsBackupFilePrefix(request.user.profile.handle);
            const userSnapshots = snapshots.filter((x) => x.startsWith(userFilesPattern));

            const result = userSnapshots.map((x) => {
                const stat = fs.statSync(path.join(request.user.directories.backups, x));
                return { date: stat.ctimeMs, name: x, size: stat.size };
            });

            return response.json(result);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/load-snapshot',
    getFileNameValidationFunction('name'),
    asyncHandler(async (request: Request, response: Response) => {
        try {
            const userFilesPattern = getSettingsBackupFilePrefix(request.user.profile.handle);

            if (
                !request.body?.name ||
                typeof request.body.name !== 'string' ||
                !request.body.name.startsWith(userFilesPattern)
            ) {
                return response.status(400).send({ error: 'Invalid snapshot name' });
            }

            const snapshotName = request.body.name;
            const snapshotPath = path.join(request.user.directories.backups, snapshotName);

            if (!fs.existsSync(snapshotPath)) {
                return response.sendStatus(404);
            }

            const content = fs.readFileSync(snapshotPath, 'utf8');

            return response.send(content);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/make-snapshot',
    asyncHandler(async (request: Request, response: Response) => {
        try {
            backupUserSettings(request.user.profile.handle, false);
            return response.sendStatus(204);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/restore-snapshot',
    getFileNameValidationFunction('name'),
    asyncHandler(async (request: Request, response: Response) => {
        try {
            const userFilesPattern = getSettingsBackupFilePrefix(request.user.profile.handle);

            if (
                !request.body?.name ||
                typeof request.body.name !== 'string' ||
                !request.body.name.startsWith(userFilesPattern)
            ) {
                return response.status(400).send({ error: 'Invalid snapshot name' });
            }

            const snapshotName = request.body.name;
            const snapshotPath = path.join(request.user.directories.backups, snapshotName);

            if (!fs.existsSync(snapshotPath)) {
                return response.sendStatus(404);
            }

            const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);
            const snapshotContent = fs.readFileSync(snapshotPath);
            writeFileAtomicSync(pathToSettings, snapshotContent);

            return response.sendStatus(204);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

/**
 * Initializes the settings endpoint.
 */
export async function init(): Promise<void> {
    await backupSettings();
}
