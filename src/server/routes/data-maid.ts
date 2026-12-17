import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import mime from 'mime-types';
import type { UserDirectoryList } from '../../shared/types.js';
import { SETTINGS_FILE } from '../core/constants.js';
import { asyncHandler, isPathUnderParent, readFirstLine, tryParse } from '../core/util.js';
import { CHAT_BACKUPS_PREFIX } from './chats.js';
import { getSettingsBackupFilePrefix } from './settings.js';

const sha256 = (str: string): string => crypto.createHash('sha256').update(str).digest('hex');

const CHAT_SCAN_CONCURRENCY = 8;

export interface DataMaidRawReport {
    images: string[];
    files: string[];
    chats: string[];
    groupChats: string[];
    avatarThumbnails: string[];
    backgroundThumbnails: string[];
    personaThumbnails: string[];
    chatBackups: string[];
    settingsBackups: string[];
}

export interface DataMaidSanitizedRecord {
    name: string;
    hash: string;
    parent?: string;
    size?: number;
    mtime?: number;
}

export interface DataMaidSanitizedReport {
    images: DataMaidSanitizedRecord[];
    files: DataMaidSanitizedRecord[];
    chats: DataMaidSanitizedRecord[];
    groupChats: DataMaidSanitizedRecord[];
    avatarThumbnails: DataMaidSanitizedRecord[];
    backgroundThumbnails: DataMaidSanitizedRecord[];
    personaThumbnails: DataMaidSanitizedRecord[];
    chatBackups: DataMaidSanitizedRecord[];
    settingsBackups: DataMaidSanitizedRecord[];
}

interface DataMaidFile {
    url?: string;
}

interface DataMaidMedia {
    url?: string;
}

interface DataMaidChatMetadata {
    attachments?: DataMaidFile[];
    chat_backgrounds?: string[];
}

interface DataMaidMessageExtra {
    image?: string;
    video?: string;
    image_swipes?: string[];
    media?: DataMaidMedia[];
    file?: DataMaidFile;
    files?: DataMaidFile[];
}

interface DataMaidMessage {
    extra?: DataMaidMessageExtra;
    chat_metadata?: DataMaidChatMetadata;
}

interface GroupDefinition {
    chat_id?: string;
    chats?: string[];
    chat_metadata?: DataMaidChatMetadata;
    past_metadata?: Record<string, DataMaidChatMetadata>;
}

export interface DataMaidTokenEntry {
    handle: string;
    paths: Array<{ path: string; hash: string }>;
}

interface ChatReferenceScan {
    knownImages: Set<string>;
    knownFiles: Set<string>;
    knownGroupChats: Set<string>;
}

async function runWithConcurrency<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
    if (items.length === 0) return;
    let nextIndex = 0;
    const workerCount = Math.min(limit, items.length);
    const workers = Array.from({ length: workerCount }, async () => {
        while (nextIndex < items.length) {
            const current = items[nextIndex++];
            await worker(current);
        }
    });
    await Promise.all(workers);
}

function collectMetadataReferences(
    metadata: DataMaidChatMetadata | undefined,
    knownImages: Set<string>,
    knownFiles: Set<string>,
): void {
    if (!metadata) return;

    if (Array.isArray(metadata.chat_backgrounds)) {
        for (const background of metadata.chat_backgrounds) {
            if (typeof background === 'string' && background) {
                knownImages.add(background);
            }
        }
    }

    if (Array.isArray(metadata.attachments)) {
        for (const attachment of metadata.attachments) {
            if (typeof attachment?.url === 'string' && attachment.url) {
                knownFiles.add(attachment.url);
            }
        }
    }
}

function collectMessageReferences(message: DataMaidMessage, knownImages: Set<string>, knownFiles: Set<string>): void {
    const extra = message.extra;
    if (!extra) return;

    if (typeof extra.image === 'string' && extra.image) {
        knownImages.add(extra.image);
    }
    if (typeof extra.video === 'string' && extra.video) {
        knownImages.add(extra.video);
    }
    if (Array.isArray(extra.image_swipes)) {
        for (const swipe of extra.image_swipes) {
            if (typeof swipe === 'string' && swipe) {
                knownImages.add(swipe);
            }
        }
    }
    if (Array.isArray(extra.media)) {
        for (const media of extra.media) {
            if (typeof media?.url === 'string' && media.url) {
                knownImages.add(media.url);
            }
        }
    }
    if (typeof extra.file?.url === 'string' && extra.file.url) {
        knownFiles.add(extra.file.url);
    }
    if (Array.isArray(extra.files)) {
        for (const file of extra.files) {
            if (typeof file?.url === 'string' && file.url) {
                knownFiles.add(file.url);
            }
        }
    }
}

/**
 * Service for detecting and managing loose user data files.
 * Scans all group definitions and chat JSONL files in a single pass per report.
 */
export class DataMaidService {
    static TOKENS = new Map<string, DataMaidTokenEntry>();

    readonly handle: string;
    readonly directories: UserDirectoryList;

    constructor(handle: string, directories: UserDirectoryList) {
        this.handle = handle;
        this.directories = directories;
    }

    /**
     * Generates a report of loose user data, parsing each chat file at most once.
     */
    async generateReport(): Promise<DataMaidRawReport> {
        const [userImageCandidates, userFileCandidates] = await Promise.all([
            this.#listUserImages(),
            this.#listUserFiles(),
        ]);

        const needMessageScan = userImageCandidates.length > 0 || userFileCandidates.length > 0;
        const refs = await this.#scanReferences({
            scanChats: needMessageScan,
            includeMessages: needMessageScan,
        });

        const [
            images,
            files,
            chats,
            groupChats,
            avatarThumbnails,
            backgroundThumbnails,
            personaThumbnails,
            chatBackups,
            settingsBackups,
        ] = await Promise.all([
            this.#collectImages(userImageCandidates, refs.knownImages),
            this.#collectFiles(userFileCandidates, refs.knownFiles),
            this.#collectChats(),
            this.#collectGroupChats(refs.knownGroupChats),
            this.#collectAvatarThumbnails(),
            this.#collectBackgroundThumbnails(),
            this.#collectPersonaThumbnails(),
            this.#collectChatBackups(),
            this.#collectSettingsBackups(),
        ]);

        return {
            images,
            files,
            chats,
            groupChats,
            avatarThumbnails,
            backgroundThumbnails,
            personaThumbnails,
            chatBackups,
            settingsBackups,
        };
    }

    async #sanitizeRecord(filePath: string, withParent: boolean): Promise<DataMaidSanitizedRecord> {
        const stat = fs.existsSync(filePath) ? await fs.promises.stat(filePath) : null;
        return {
            name: path.basename(filePath),
            hash: sha256(filePath),
            parent: withParent ? path.basename(path.dirname(filePath)) : undefined,
            size: stat?.size,
            mtime: stat?.mtimeMs,
        };
    }

    async sanitizeReport(report: DataMaidRawReport): Promise<DataMaidSanitizedReport> {
        return {
            images: await Promise.all(report.images.map((i) => this.#sanitizeRecord(i, true))),
            files: await Promise.all(report.files.map((i) => this.#sanitizeRecord(i, false))),
            chats: await Promise.all(report.chats.map((i) => this.#sanitizeRecord(i, true))),
            groupChats: await Promise.all(report.groupChats.map((i) => this.#sanitizeRecord(i, false))),
            avatarThumbnails: await Promise.all(report.avatarThumbnails.map((i) => this.#sanitizeRecord(i, false))),
            backgroundThumbnails: await Promise.all(
                report.backgroundThumbnails.map((i) => this.#sanitizeRecord(i, false)),
            ),
            personaThumbnails: await Promise.all(report.personaThumbnails.map((i) => this.#sanitizeRecord(i, false))),
            chatBackups: await Promise.all(report.chatBackups.map((i) => this.#sanitizeRecord(i, false))),
            settingsBackups: await Promise.all(report.settingsBackups.map((i) => this.#sanitizeRecord(i, false))),
        };
    }

    async #listUserImages(): Promise<string[]> {
        const candidates: string[] = [];
        try {
            const images = await fs.promises.readdir(this.directories.userImages, { withFileTypes: true });
            for (const dirent of images) {
                const direntPath = path.normalize(path.join(this.directories.userImages, dirent.name));
                if (dirent.isFile()) {
                    candidates.push(direntPath);
                } else if (dirent.isDirectory()) {
                    const subdirFiles = await fs.promises.readdir(direntPath, { withFileTypes: true });
                    for (const file of subdirFiles) {
                        if (file.isFile()) {
                            candidates.push(path.normalize(path.join(direntPath, file.name)));
                        }
                    }
                }
            }
        } catch (error) {
            console.error('[Data Maid] Error listing user images:', error);
        }
        return candidates;
    }

    async #listUserFiles(): Promise<string[]> {
        const candidates: string[] = [];
        try {
            const files = await fs.promises.readdir(this.directories.files, { withFileTypes: true });
            for (const file of files) {
                if (file.isFile()) {
                    candidates.push(path.normalize(path.join(this.directories.files, file.name)));
                }
            }
        } catch (error) {
            console.error('[Data Maid] Error listing user files:', error);
        }
        return candidates;
    }

    /**
     * Collects all referenced images, files, metadata, and group chats in a single pass.
     * When `includeMessages` is false, reads only line 1 of each chat file for metadata.
     */
    async #scanReferences(options: { scanChats: boolean; includeMessages: boolean }): Promise<ChatReferenceScan> {
        const knownImages = new Set<string>();
        const knownFiles = new Set<string>();
        const knownGroupChats = new Set<string>();

        // 1. Single pass over group definition files
        try {
            const groups = await fs.promises.readdir(this.directories.groups, { withFileTypes: true });
            for (const file of groups) {
                if (file.isFile() && path.parse(file.name).ext === '.json') {
                    try {
                        const pathToFile = path.join(this.directories.groups, file.name);
                        const fileContent = await fs.promises.readFile(pathToFile, 'utf-8');
                        const groupData = tryParse<GroupDefinition>(fileContent);
                        if (!groupData) continue;

                        if (groupData.chat_id) {
                            knownGroupChats.add(groupData.chat_id);
                        }
                        if (Array.isArray(groupData.chats)) {
                            for (const chat of groupData.chats) {
                                knownGroupChats.add(chat);
                            }
                        }
                        if (groupData.chat_metadata) {
                            console.warn(
                                'Found group chat metadata in group definition - this is deprecated behavior.',
                            );
                            collectMetadataReferences(groupData.chat_metadata, knownImages, knownFiles);
                        }
                        if (groupData.past_metadata && typeof groupData.past_metadata === 'object') {
                            console.warn(
                                'Found group past chat metadata in group definition - this is deprecated behavior.',
                            );
                            for (const pastMeta of Object.values(groupData.past_metadata)) {
                                collectMetadataReferences(pastMeta, knownImages, knownFiles);
                            }
                        }
                    } catch (error) {
                        console.error(`[Data Maid] Error parsing group chat file ${file.name}:`, error);
                    }
                }
            }
        } catch (error) {
            console.error('[Data Maid] Error reading groups directory:', error);
        }

        if (!options.scanChats) {
            return { knownImages, knownFiles, knownGroupChats };
        }

        // 2. Gather all chat JSONL files (both group chats and character chats)
        const chatFilePaths: string[] = [];
        try {
            const groupChats = await fs.promises.readdir(this.directories.groupChats, { withFileTypes: true });
            for (const file of groupChats) {
                if (file.isFile() && path.parse(file.name).ext === '.jsonl') {
                    chatFilePaths.push(path.join(this.directories.groupChats, file.name));
                }
            }
        } catch (error) {
            console.error('[Data Maid] Error listing group chats:', error);
        }

        try {
            const chatDirectories = await fs.promises.readdir(this.directories.chats, { withFileTypes: true });
            for (const directory of chatDirectories) {
                if (directory.isDirectory()) {
                    const dirPath = path.join(this.directories.chats, directory.name);
                    const chatFiles = await fs.promises.readdir(dirPath, { withFileTypes: true });
                    for (const file of chatFiles) {
                        if (file.isFile() && path.parse(file.name).ext === '.jsonl') {
                            chatFilePaths.push(path.join(dirPath, file.name));
                        }
                    }
                }
            }
        } catch (error) {
            console.error('[Data Maid] Error listing character chats:', error);
        }

        // 3. Single pass over each chat file with bounded concurrency
        await runWithConcurrency(chatFilePaths, CHAT_SCAN_CONCURRENCY, async (filePath) => {
            if (!options.includeMessages) {
                await this.#scanChatMetadataOnly(filePath, knownImages, knownFiles);
            } else {
                await this.#scanChatFileOnce(filePath, knownImages, knownFiles);
            }
        });

        return { knownImages, knownFiles, knownGroupChats };
    }

    /**
     * Reads only the first line of a chat file when only chat metadata is needed.
     */
    async #scanChatMetadataOnly(filePath: string, knownImages: Set<string>, knownFiles: Set<string>): Promise<void> {
        try {
            const firstLine = await readFirstLine(filePath);
            if (!firstLine) return;
            const header = tryParse<DataMaidMessage>(firstLine);
            if (header?.chat_metadata) {
                collectMetadataReferences(header.chat_metadata, knownImages, knownFiles);
            }
        } catch (error) {
            console.error(`[Data Maid] Error reading chat metadata from ${filePath}:`, error);
        }
    }

    /**
     * Parses a chat JSONL file once, collecting metadata from the first valid entry
     * and image/file references from all messages in a single pass.
     */
    async #scanChatFileOnce(filePath: string, knownImages: Set<string>, knownFiles: Set<string>): Promise<void> {
        try {
            const content = await fs.promises.readFile(filePath, 'utf-8');
            const lines = content.split('\n');
            let isFirstEntry = true;

            for (const line of lines) {
                if (!line.trim()) continue;
                const entry = tryParse<DataMaidMessage>(line);
                if (!entry) continue;

                if (isFirstEntry) {
                    isFirstEntry = false;
                    if (entry.chat_metadata) {
                        collectMetadataReferences(entry.chat_metadata, knownImages, knownFiles);
                    }
                }

                if (entry.extra) {
                    collectMessageReferences(entry, knownImages, knownFiles);
                }
            }
        } catch (error) {
            console.error(`[Data Maid] Error reading chat file ${filePath}:`, error);
        }
    }

    async #collectImages(candidates: string[], knownImages: Set<string>): Promise<string[]> {
        if (candidates.length === 0) return [];
        const knownImageFullPaths = new Set<string>();
        for (const image of knownImages) {
            if (image.startsWith('http') || image.startsWith('data:')) {
                continue;
            }
            knownImageFullPaths.add(path.normalize(path.join(this.directories.root, image)));
        }
        return candidates.filter((filePath) => !knownImageFullPaths.has(filePath));
    }

    async #collectFiles(candidates: string[], chatKnownFiles: Set<string>): Promise<string[]> {
        if (candidates.length === 0) return [];
        const knownFiles = new Set<string>(chatKnownFiles);

        const pathToSettings = path.join(this.directories.root, SETTINGS_FILE);
        if (fs.existsSync(pathToSettings)) {
            try {
                const settingsContent = await fs.promises.readFile(pathToSettings, 'utf-8');
                const settings = tryParse<Record<string, any>>(settingsContent);
                if (Array.isArray(settings?.extension_settings?.attachments)) {
                    for (const file of settings.extension_settings.attachments) {
                        if (typeof file?.url === 'string' && file.url) {
                            knownFiles.add(file.url);
                        }
                    }
                }
                if (
                    settings?.extension_settings?.character_attachments &&
                    typeof settings.extension_settings.character_attachments === 'object'
                ) {
                    for (const files of Object.values(settings.extension_settings.character_attachments)) {
                        if (!Array.isArray(files)) continue;
                        for (const file of files) {
                            if (typeof file?.url === 'string' && file.url) {
                                knownFiles.add(file.url);
                            }
                        }
                    }
                }
            } catch (error) {
                console.error('[Data Maid] Error reading settings file:', error);
            }
        }

        const knownFileFullPaths = new Set<string>();
        for (const file of knownFiles) {
            knownFileFullPaths.add(path.normalize(path.join(this.directories.root, file)));
        }

        return candidates.filter((filePath) => !knownFileFullPaths.has(filePath));
    }

    async #collectChats(): Promise<string[]> {
        const result: string[] = [];

        try {
            const knownChatFolders = new Set<string>();
            const characters = await fs.promises.readdir(this.directories.characters, { withFileTypes: true });
            for (const file of characters) {
                if (file.isFile() && path.parse(file.name).ext === '.png') {
                    knownChatFolders.add(file.name.replace('.png', ''));
                }
            }
            const chatFolders = await fs.promises.readdir(this.directories.chats, { withFileTypes: true });
            for (const folder of chatFolders) {
                if (folder.isDirectory() && !knownChatFolders.has(folder.name)) {
                    const chatFiles = await fs.promises.readdir(path.join(this.directories.chats, folder.name), {
                        withFileTypes: true,
                    });
                    for (const file of chatFiles) {
                        if (file.isFile() && path.parse(file.name).ext === '.jsonl') {
                            result.push(path.join(this.directories.chats, folder.name, file.name));
                        }
                    }
                }
            }
        } catch (error) {
            console.error('[Data Maid] Error collecting character chats:', error);
        }

        return result;
    }

    async #collectGroupChats(knownGroupChats: Set<string>): Promise<string[]> {
        const result: string[] = [];

        try {
            const groupChats = await fs.promises.readdir(this.directories.groupChats, { withFileTypes: true });
            for (const file of groupChats) {
                if (file.isFile() && path.parse(file.name).ext === '.jsonl') {
                    if (!knownGroupChats.has(path.parse(file.name).name)) {
                        result.push(path.join(this.directories.groupChats, file.name));
                    }
                }
            }
        } catch (error) {
            console.error('[Data Maid] Error collecting group chats:', error);
        }

        return result;
    }

    async #collectAvatarThumbnails(): Promise<string[]> {
        const result: string[] = [];

        try {
            const knownAvatars = new Set<string>();
            const avatars = await fs.promises.readdir(this.directories.characters, { withFileTypes: true });
            for (const file of avatars) {
                if (file.isFile()) {
                    knownAvatars.add(file.name);
                }
            }
            const avatarThumbnails = await fs.promises.readdir(this.directories.thumbnailsAvatar, {
                withFileTypes: true,
            });
            for (const file of avatarThumbnails) {
                if (file.isFile() && !knownAvatars.has(file.name)) {
                    result.push(path.join(this.directories.thumbnailsAvatar, file.name));
                }
            }
        } catch (error) {
            console.error('[Data Maid] Error collecting avatar thumbnails:', error);
        }

        return result;
    }

    async #collectBackgroundThumbnails(): Promise<string[]> {
        const result: string[] = [];

        try {
            const knownBackgrounds = new Set<string>();
            const backgrounds = await fs.promises.readdir(this.directories.backgrounds, { withFileTypes: true });
            for (const file of backgrounds) {
                if (file.isFile()) {
                    knownBackgrounds.add(file.name);
                }
            }
            const backgroundThumbnails = await fs.promises.readdir(this.directories.thumbnailsBg, {
                withFileTypes: true,
            });
            for (const file of backgroundThumbnails) {
                if (file.isFile() && !knownBackgrounds.has(file.name)) {
                    result.push(path.join(this.directories.thumbnailsBg, file.name));
                }
            }
        } catch (error) {
            console.error('[Data Maid] Error collecting background thumbnails:', error);
        }

        return result;
    }

    async #collectPersonaThumbnails(): Promise<string[]> {
        const result: string[] = [];

        try {
            const knownPersonas = new Set<string>();
            const personas = await fs.promises.readdir(this.directories.avatars, { withFileTypes: true });
            for (const file of personas) {
                if (file.isFile()) {
                    knownPersonas.add(file.name);
                }
            }
            const personaThumbnails = await fs.promises.readdir(this.directories.thumbnailsPersona, {
                withFileTypes: true,
            });
            for (const file of personaThumbnails) {
                if (file.isFile() && !knownPersonas.has(file.name)) {
                    result.push(path.join(this.directories.thumbnailsPersona, file.name));
                }
            }
        } catch (error) {
            console.error('[Data Maid] Error collecting persona thumbnails:', error);
        }

        return result;
    }

    async #collectChatBackups(): Promise<string[]> {
        const result: string[] = [];

        try {
            const prefix = CHAT_BACKUPS_PREFIX;
            const backups = await fs.promises.readdir(this.directories.backups, { withFileTypes: true });
            for (const file of backups) {
                if (file.isFile() && file.name.startsWith(prefix)) {
                    result.push(path.join(this.directories.backups, file.name));
                }
            }
        } catch (error) {
            console.error('[Data Maid] Error collecting chat backups:', error);
        }

        return result;
    }

    async #collectSettingsBackups(): Promise<string[]> {
        const result: string[] = [];

        try {
            const prefix = getSettingsBackupFilePrefix(this.handle);
            const backups = await fs.promises.readdir(this.directories.backups, { withFileTypes: true });
            for (const file of backups) {
                if (file.isFile() && file.name.startsWith(prefix)) {
                    result.push(path.join(this.directories.backups, file.name));
                }
            }
        } catch (error) {
            console.error('[Data Maid] Error collecting settings backups:', error);
        }

        return result;
    }

    /**
     * Generates a unique cleanup token for the user, replacing any existing token for that user.
     */
    static generateToken(handle: string, report: DataMaidRawReport): string {
        for (const [token, entry] of DataMaidService.TOKENS.entries()) {
            if (entry.handle === handle) {
                DataMaidService.TOKENS.delete(token);
            }
        }

        const token = crypto.randomBytes(32).toString('hex');
        const allPaths = Object.values(report)
            .filter((v): v is string[] => Array.isArray(v))
            .flat();
        const tokenEntry: DataMaidTokenEntry = {
            handle,
            paths: allPaths.map((x) => ({ path: x, hash: sha256(x) })),
        };
        DataMaidService.TOKENS.set(token, tokenEntry);
        return token;
    }
}

export const router = express.Router();

router.post(
    '/report',
    asyncHandler(async (req, res) => {
        try {
            if (!req.user?.directories) {
                return res.sendStatus(403);
            }

            const dataMaid = new DataMaidService(req.user.profile.handle, req.user.directories);
            const rawReport = await dataMaid.generateReport();

            const report = await dataMaid.sanitizeReport(rawReport);
            const token = DataMaidService.generateToken(req.user.profile.handle, rawReport);

            return res.json({ report, token });
        } catch (error) {
            console.error('[Data Maid] Error generating data maid report:', error);
            return res.sendStatus(500);
        }
    }),
);

router.post(
    '/finalize',
    asyncHandler(async (req, res) => {
        try {
            if (!req.user?.directories) {
                return res.sendStatus(403);
            }

            if (!req.body?.token) {
                return res.sendStatus(400);
            }

            const token = String(req.body.token);
            const tokenEntry = DataMaidService.TOKENS.get(token);
            if (!tokenEntry || tokenEntry.handle !== req.user.profile.handle) {
                return res.sendStatus(403);
            }

            DataMaidService.TOKENS.delete(token);
            return res.sendStatus(204);
        } catch (error) {
            console.error('[Data Maid] Error finalizing the token:', error);
            return res.sendStatus(500);
        }
    }),
);

router.get(
    '/view',
    asyncHandler(async (req, res) => {
        try {
            if (!req.user?.directories) {
                return res.sendStatus(403);
            }

            if (!req.query.token || !req.query.hash) {
                return res.sendStatus(400);
            }

            const token = String(req.query.token);
            const hash = String(req.query.hash);

            const tokenEntry = DataMaidService.TOKENS.get(token);
            if (!tokenEntry || tokenEntry.handle !== req.user.profile.handle) {
                return res.sendStatus(403);
            }

            const fileEntry = tokenEntry.paths.find((entry) => entry.hash === hash);
            if (!fileEntry) {
                return res.sendStatus(404);
            }

            if (!isPathUnderParent(req.user.directories.root, fileEntry.path)) {
                console.warn('[Data Maid] Attempted access to a file outside of the user directory:', fileEntry.path);
                return res.sendStatus(403);
            }

            const pathToFile = fileEntry.path;
            if (!fs.existsSync(pathToFile)) {
                return res.sendStatus(404);
            }

            const fileBuffer = await fs.promises.readFile(pathToFile);
            const mimeType = mime.lookup(pathToFile) || 'text/plain';
            res.setHeader('Content-Type', mimeType);
            return res.send(fileBuffer);
        } catch (error) {
            console.error('[Data Maid] Error viewing file:', error);
            return res.sendStatus(500);
        }
    }),
);

router.post(
    '/delete',
    asyncHandler(async (req, res) => {
        try {
            if (!req.user?.directories) {
                return res.sendStatus(403);
            }

            const { token, hashes } = req.body ?? {};
            if (typeof token !== 'string' || !token || !Array.isArray(hashes) || hashes.length === 0) {
                return res.sendStatus(400);
            }

            const tokenEntry = DataMaidService.TOKENS.get(token);
            if (!tokenEntry || tokenEntry.handle !== req.user.profile.handle) {
                return res.sendStatus(403);
            }

            for (const hash of hashes) {
                const fileEntry = tokenEntry.paths.find((entry) => entry.hash === hash);
                if (!fileEntry) {
                    continue;
                }

                if (!isPathUnderParent(req.user.directories.root, fileEntry.path)) {
                    console.warn(
                        '[Data Maid] Attempted deletion of a file outside of the user directory:',
                        fileEntry.path,
                    );
                    continue;
                }

                if (!fs.existsSync(fileEntry.path)) {
                    continue;
                }

                await fs.promises.unlink(fileEntry.path);
            }

            return res.sendStatus(204);
        } catch (error) {
            console.error('[Data Maid] Error deleting files:', error);
            return res.sendStatus(500);
        }
    }),
);
