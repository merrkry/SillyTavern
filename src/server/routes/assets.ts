import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import express from 'express';
import mime from 'mime-types';
import sanitize from 'sanitize-filename';
import type { UserDirectoryList } from '../../shared/types.js';
import { UNSAFE_EXTENSIONS } from '../core/constants.js';
import { asyncHandler, clientRelativePath, isValidUrl } from '../core/util.js';
import { getHostFromUrl, isHostWhitelisted } from './content-manager.js';

const VALID_CATEGORIES = ['bgm', 'ambient', 'blip', 'live2d', 'vrm', 'character', 'temp'] as const;
type AssetCategory = (typeof VALID_CATEGORIES)[number];

export interface AssetValidationResult {
    error: boolean;
    message?: string;
}

interface VrmAssetList {
    model: string[];
    animation: string[];
}

type AssetListOutput = Record<string, string[] | VrmAssetList>;

function matchCategory(input: unknown): AssetCategory | null {
    if (typeof input !== 'string') {
        return null;
    }
    for (const category of VALID_CATEGORIES) {
        if (category === input) {
            return category;
        }
    }
    return null;
}

/**
 * Validates the input filename for an asset.
 */
export function validateAssetFileName(inputFilename: unknown): AssetValidationResult {
    if (typeof inputFilename !== 'string' || !inputFilename) {
        return {
            error: true,
            message: 'Filename is required.',
        };
    }

    if (!/^[a-zA-Z0-9_\-.]+$/.test(inputFilename)) {
        return {
            error: true,
            message: "Illegal character in filename; only alphanumeric, '_', '-' are accepted.",
        };
    }

    const inputExtension = path.extname(inputFilename).toLowerCase();
    if (UNSAFE_EXTENSIONS.some((ext) => ext === inputExtension)) {
        return {
            error: true,
            message: 'Forbidden file extension.',
        };
    }

    if (inputFilename.startsWith('.')) {
        return {
            error: true,
            message: "Filename cannot start with '.'",
        };
    }

    if (sanitize(inputFilename) !== inputFilename) {
        return {
            error: true,
            message: 'Reserved or long filename.',
        };
    }

    return { error: false };
}

/**
 * Recursively collects all file paths under a directory.
 */
function getFiles(dir: string, files: string[] = []): string[] {
    if (!fs.existsSync(dir)) return files;

    const fileList = fs.readdirSync(dir, { withFileTypes: true });
    for (const file of fileList) {
        const name = path.join(dir, file.name);
        if (file.isDirectory()) {
            getFiles(name, files);
        } else {
            files.push(name);
        }
    }
    return files;
}

/**
 * Ensures that all standard asset category folders exist.
 */
function ensureFoldersExist(directories: UserDirectoryList): void {
    const folderPath = path.join(directories.assets);

    for (const category of VALID_CATEGORIES) {
        const assetCategoryPath = path.join(folderPath, category);
        if (fs.existsSync(assetCategoryPath) && !fs.statSync(assetCategoryPath).isDirectory()) {
            fs.unlinkSync(assetCategoryPath);
        }
        if (!fs.existsSync(assetCategoryPath)) {
            fs.mkdirSync(assetCategoryPath, { recursive: true });
        }
    }
}

export const router = express.Router();

/**
 * POST /api/assets/get - Retrieve all user assets grouped by category.
 */
router.post(
    '/get',
    asyncHandler(async (request, response) => {
        const folderPath = path.join(request.user.directories.assets);
        const output: AssetListOutput = {};

        try {
            if (fs.existsSync(folderPath) && fs.statSync(folderPath).isDirectory()) {
                ensureFoldersExist(request.user.directories);

                const folders = fs
                    .readdirSync(folderPath, { withFileTypes: true })
                    .filter((file) => file.isDirectory());

                for (const { name: folder } of folders) {
                    if (folder === 'temp') {
                        continue;
                    }

                    if (folder === 'live2d') {
                        const live2dList: string[] = [];
                        const live2dFolder = path.normalize(path.join(folderPath, folder));
                        const files = getFiles(live2dFolder);
                        for (const file of files) {
                            if (file.includes('model') && file.endsWith('.json')) {
                                live2dList.push(clientRelativePath(request.user.directories.root, file));
                            }
                        }
                        output[folder] = live2dList;
                        continue;
                    }

                    if (folder === 'vrm') {
                        const vrmOutput: VrmAssetList = { model: [], animation: [] };

                        const vrmModelFolder = path.normalize(path.join(folderPath, 'vrm', 'model'));
                        for (const file of getFiles(vrmModelFolder)) {
                            if (!file.endsWith('.placeholder')) {
                                vrmOutput.model.push(clientRelativePath(request.user.directories.root, file));
                            }
                        }

                        const vrmAnimationFolder = path.normalize(path.join(folderPath, 'vrm', 'animation'));
                        for (const file of getFiles(vrmAnimationFolder)) {
                            if (!file.endsWith('.placeholder')) {
                                vrmOutput.animation.push(clientRelativePath(request.user.directories.root, file));
                            }
                        }

                        output[folder] = vrmOutput;
                        continue;
                    }

                    const files = fs
                        .readdirSync(path.join(folderPath, folder))
                        .filter((filename) => filename !== '.placeholder');
                    output[folder] = files.map((file) => `assets/${folder}/${file}`);
                }
            }
        } catch (err) {
            console.error(err);
        }
        return response.send(output);
    }),
);

/**
 * POST /api/assets/download - Download a whitelisted external asset into user storage.
 */
router.post(
    '/download',
    asyncHandler(async (request, response) => {
        try {
            if (typeof request.body?.url !== 'string' || !isValidUrl(request.body.url)) {
                console.warn('Asset download failed: Must be a valid URL');
                return response.sendStatus(400);
            }

            const url = String(request.body.url);
            const host = getHostFromUrl(url);
            if (!isHostWhitelisted(host)) {
                console.error(
                    `Received an import for "${host}", but site is not whitelisted. This domain must be added to the config key "whitelistImportDomains" to allow import from this source.`,
                );
                return response.sendStatus(404);
            }

            const category = matchCategory(request.body?.category);
            if (category === null) {
                console.error('Bad request: unsupported asset category.');
                return response.sendStatus(400);
            }

            ensureFoldersExist(request.user.directories);
            const validation = validateAssetFileName(request.body?.filename);
            if (validation.error) {
                return response.status(400).send(validation.message);
            }

            const filename = String(request.body.filename);
            const tempPath = path.join(request.user.directories.assets, 'temp', filename);
            const filePath = path.join(request.user.directories.assets, category, filename);
            console.info('Request received to download', url, 'to', filePath);

            const res = await fetch(url);
            if (!res.ok || res.body === null) {
                throw new Error(`Unexpected response ${res.statusText}`);
            }

            const destination = path.resolve(tempPath);
            if (fs.existsSync(tempPath)) {
                await fs.promises.unlink(tempPath);
            }

            const fileStream = fs.createWriteStream(destination, { flags: 'wx' });
            try {
                await pipeline(Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>), fileStream);
            } catch (streamError) {
                await fs.promises.unlink(destination).catch(() => {});
                throw streamError;
            }

            if (category === 'character') {
                const fileContent = await fs.promises.readFile(tempPath);
                const contentType = mime.lookup(tempPath) || 'application/octet-stream';
                response.setHeader('Content-Type', contentType);
                response.send(fileContent);
                await fs.promises.unlink(tempPath);
                return;
            }

            if (tempPath !== filePath) {
                console.info('Download finished, moving file from', tempPath, 'to', filePath);
                await fs.promises.copyFile(tempPath, filePath);
                await fs.promises.unlink(tempPath);
            }

            return response.sendStatus(200);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

/**
 * POST /api/assets/delete - Delete a user asset.
 */
router.post(
    '/delete',
    asyncHandler(async (request, response) => {
        const category = matchCategory(request.body?.category);
        if (category === null) {
            console.error('Bad request: unsupported asset category.');
            return response.sendStatus(400);
        }

        const validation = validateAssetFileName(request.body?.filename);
        if (validation.error) {
            return response.status(400).send(validation.message);
        }

        const filePath = path.join(request.user.directories.assets, category, String(request.body.filename));
        console.info('Request received to delete', category, filePath);

        try {
            if (!fs.existsSync(filePath)) {
                console.error('Asset not found.');
                return response.sendStatus(400);
            }

            await fs.promises.unlink(filePath);
            console.info('Asset deleted.');
            return response.sendStatus(200);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

/**
 * POST /api/assets/character - Retrieve character-specific assets for a category.
 */
router.post(
    '/character',
    asyncHandler(async (request, response) => {
        if (request.query.name === undefined) {
            return response.sendStatus(400);
        }

        // For backwards compatibility, don't reject invalid character names, just sanitize them
        const name = sanitize(String(request.query.name));
        const category = matchCategory(request.query.category);

        if (category === null) {
            console.error('Bad request: unsupported asset category.');
            return response.sendStatus(400);
        }

        const folderPath = path.join(request.user.directories.characters, name, category);
        const output: string[] = [];

        try {
            if (fs.existsSync(folderPath) && fs.statSync(folderPath).isDirectory()) {
                if (category === 'live2d') {
                    const folders = fs.readdirSync(folderPath, { withFileTypes: true });
                    for (const folderInfo of folders) {
                        if (!folderInfo.isDirectory()) continue;

                        const modelFolder = folderInfo.name;
                        const live2dModelPath = path.join(folderPath, modelFolder);
                        for (const file of fs.readdirSync(live2dModelPath)) {
                            if (file.includes('model') && file.endsWith('.json')) {
                                output.push(path.join('characters', name, category, modelFolder, file));
                            }
                        }
                    }
                    return response.send(output);
                }

                const files = fs.readdirSync(folderPath).filter((filename) => filename !== '.placeholder');
                for (const file of files) {
                    output.push(`/characters/${name}/${category}/${file}`);
                }
            }
            return response.send(output);
        } catch (err) {
            console.error(err);
            return response.sendStatus(500);
        }
    }),
);
