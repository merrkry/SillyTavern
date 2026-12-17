/**
 * Generic image metadata service.
 * Provides on-demand metadata generation with file mtime-based caching.
 */

import type { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { imageSize } from 'image-size';
import writeFileAtomic from 'write-file-atomic';
import { Jimp } from '../core/jimp.js';
import { asyncHandler, getConfigValue, isPathUnderParent, uuidv4 } from '../core/util.js';

export const METADATA_FILE = 'image-metadata.json';

export type ThumbnailType = 'bg' | 'avatar' | 'persona';

export interface ImageMetadata {
    hash?: string;
    aspectRatio?: number;
    isAnimated?: boolean;
    dominantColor?: string;
    folderIds: string[];
    addedTimestamp?: number;
    thumbnailResolution?: number;
    mtime?: number;
}

export interface MetadataFolder {
    id: string;
    name: string;
    thumbnailFile: string;
}

export interface MetadataIndex {
    version: number;
    images: Record<string, ImageMetadata>;
    folders: MetadataFolder[];
}

export const thumbnailDimensions: Record<ThumbnailType, [number, number]> = {
    bg: getConfigValue<[number, number]>('thumbnails.dimensions.bg', [160, 90]),
    avatar: getConfigValue<[number, number]>('thumbnails.dimensions.avatar', [96, 144]),
    persona: getConfigValue<[number, number]>('thumbnails.dimensions.persona', [96, 144]),
};

/**
 * Gets the configured resolution for a given thumbnail type.
 */
export function getThumbnailResolution(type: ThumbnailType): number {
    const dims = thumbnailDimensions[type];
    if (Array.isArray(dims) && dims.length >= 2) {
        return Number(dims[0]) * Number(dims[1]);
    }
    return 0;
}

/**
 * Checks if a buffer contains an animated PNG (APNG) by looking for the 'acTL' chunk.
 */
export function isAnimatedApng(buffer: Buffer): boolean {
    return buffer.subarray(0, 200).includes('acTL');
}

/**
 * Checks if a WebP buffer is animated by looking for 'ANIM' or 'ANMF' chunks.
 */
export function isAnimatedWebP(buffer: Buffer): boolean {
    const headerBuffer = buffer.length > 200 ? buffer.subarray(0, 200) : buffer;
    return headerBuffer.includes('ANIM') || headerBuffer.includes('ANMF');
}

function toHexChannel(c: number): string {
    return c.toString(16).padStart(2, '0');
}

/**
 * Calculate average color using Jimp by resizing to 1x1.
 */
async function getAverageColorWithJimp(buffer: Buffer): Promise<string> {
    try {
        const image = await Jimp.read(buffer);
        image.resize({ w: 1, h: 1 });

        const colorInt = image.getPixelColor(0, 0);
        const r = (colorInt >> 24) & 255;
        const g = (colorInt >> 16) & 255;
        const b = (colorInt >> 8) & 255;

        return `#${toHexChannel(r)}${toHexChannel(g)}${toHexChannel(b)}`;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn('[Jimp] Failed to calculate average color:', message);
        return '#808080';
    }
}

/**
 * Generates metadata for a single image file.
 */
export async function generateImageMetadata(filePath: string, type: ThumbnailType): Promise<ImageMetadata> {
    const buffer = await fs.readFile(filePath);
    const hash = crypto.createHash('sha256').update(buffer).digest('hex');
    const dimensions = imageSize(buffer);

    if (!dimensions?.width || !dimensions.height) {
        throw new Error('Could not determine image dimensions.');
    }

    const aspectRatio = dimensions.width / dimensions.height;
    let isAnimated = false;

    switch (dimensions.type) {
        case 'gif':
            isAnimated = true;
            break;
        case 'png':
            isAnimated = isAnimatedApng(buffer);
            break;
        case 'webp':
            isAnimated = isAnimatedWebP(buffer);
            break;
    }

    let dominantColor: string;
    if (isAnimated) {
        dominantColor = '#808080';
    } else {
        dominantColor = await getAverageColorWithJimp(buffer);
    }

    let addedTimestamp: number;
    try {
        const stats = await fs.stat(filePath);
        addedTimestamp = Math.floor(stats.birthtimeMs || stats.mtimeMs);
    } catch {
        addedTimestamp = Date.now();
    }

    return {
        hash,
        aspectRatio: Number.parseFloat(aspectRatio.toFixed(4)),
        isAnimated,
        dominantColor,
        folderIds: [],
        addedTimestamp,
        thumbnailResolution: getThumbnailResolution(type),
    };
}

/**
 * Reads the centralized metadata index from the user data root.
 */
export async function readMetadataIndex(userDataRoot: string): Promise<MetadataIndex> {
    const indexPath = path.join(userDataRoot, METADATA_FILE);
    try {
        const rawData = await fs.readFile(indexPath, 'utf8');
        const parsed = JSON.parse(rawData) as Partial<MetadataIndex>;
        return {
            version: typeof parsed.version === 'number' ? parsed.version : 1,
            images: parsed.images && typeof parsed.images === 'object' ? parsed.images : {},
            folders: Array.isArray(parsed.folders) ? parsed.folders : [],
        };
    } catch {
        return { version: 1, images: {}, folders: [] };
    }
}

/**
 * Writes the centralized metadata index to the user data root.
 */
export async function writeMetadataIndex(userDataRoot: string, metadata: MetadataIndex): Promise<void> {
    const indexPath = path.join(userDataRoot, METADATA_FILE);
    const jsonString = JSON.stringify(metadata, null, 4);
    await writeFileAtomic(indexPath, jsonString, 'utf8');
}

/**
 * Gets metadata for multiple images, generating on-demand as needed.
 * Uses relative paths from the user data root as keys in the centralized index.
 */
export async function getOrGenerateMetadataBatch(
    userDataRoot: string,
    relativePaths: string[],
    type: ThumbnailType,
): Promise<{ results: Record<string, ImageMetadata>; generatedCount: number }> {
    const results: Record<string, ImageMetadata> = {};
    const index = await readMetadataIndex(userDataRoot);
    let indexModified = false;
    let generatedCount = 0;

    for (const relativePath of relativePaths) {
        const posixPath = relativePath.replaceAll(path.sep, path.posix.sep);
        const fullPath = path.join(userDataRoot, relativePath);

        let stats: Awaited<ReturnType<typeof fs.stat>>;
        try {
            stats = await fs.stat(fullPath);
        } catch {
            continue;
        }

        const currentMtime = stats.mtimeMs;
        const cached = index.images[posixPath];

        if (cached && cached.mtime === currentMtime) {
            results[relativePath] = cached;
            continue;
        }

        try {
            const metadata = await generateImageMetadata(fullPath, type);
            metadata.mtime = currentMtime;

            if (cached?.folderIds) {
                metadata.folderIds = cached.folderIds;
            }

            index.images[posixPath] = metadata;
            results[relativePath] = metadata;
            indexModified = true;
            generatedCount++;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.warn(`[ImageMetadata] Failed to generate metadata for ${relativePath}:`, message);
        }
    }

    if (indexModified) {
        await writeMetadataIndex(userDataRoot, index);
    }

    return { results, generatedCount };
}

/**
 * Removes metadata for an image from the centralized index.
 */
export async function removeMetadata(userDataRoot: string, relativePath: string): Promise<void> {
    const posixPath = relativePath.replaceAll(path.sep, path.posix.sep);
    const index = await readMetadataIndex(userDataRoot);
    if (index.images[posixPath]) {
        delete index.images[posixPath];

        const deletedFileName = path.posix.basename(posixPath);
        if (Array.isArray(index.folders)) {
            for (const folder of index.folders) {
                if (folder.thumbnailFile === deletedFileName) {
                    folder.thumbnailFile = '';
                }
            }
        }

        await writeMetadataIndex(userDataRoot, index);
    }
}

/**
 * Updates metadata for an image (e.g., after rename).
 */
export async function renameMetadata(
    userDataRoot: string,
    oldRelativePath: string,
    newRelativePath: string,
): Promise<ImageMetadata> {
    const posixOldPath = oldRelativePath.replaceAll(path.sep, path.posix.sep);
    const posixNewPath = newRelativePath.replaceAll(path.sep, path.posix.sep);
    const index = await readMetadataIndex(userDataRoot);
    const data = index.images[posixOldPath];

    if (!data) {
        throw new Error(`Image '${oldRelativePath}' not found in metadata.`);
    }

    delete index.images[posixOldPath];
    index.images[posixNewPath] = data;

    const oldFileName = path.posix.basename(posixOldPath);
    const newFileName = path.posix.basename(posixNewPath);
    if (oldFileName !== newFileName && Array.isArray(index.folders)) {
        for (const folder of index.folders) {
            if (folder.thumbnailFile === oldFileName) {
                folder.thumbnailFile = newFileName;
            }
        }
    }

    await writeMetadataIndex(userDataRoot, index);

    return data;
}

/**
 * Cleans up orphaned entries from the metadata index whose files no longer exist.
 */
export async function cleanupOrphanedMetadata(userDataRoot: string): Promise<string[]> {
    const index = await readMetadataIndex(userDataRoot);
    const orphanedPaths: string[] = [];

    for (const relativePath of Object.keys(index.images)) {
        const fullPath = path.resolve(userDataRoot, relativePath);

        if (!isPathUnderParent(userDataRoot, fullPath)) {
            orphanedPaths.push(relativePath);
            delete index.images[relativePath];
            continue;
        }

        try {
            await fs.access(fullPath);
        } catch {
            orphanedPaths.push(relativePath);
            delete index.images[relativePath];
        }
    }

    if (orphanedPaths.length > 0) {
        await writeMetadataIndex(userDataRoot, index);
        console.log(`[ImageMetadata] Cleaned up ${orphanedPaths.length} orphaned metadata entries`);
    }

    return orphanedPaths;
}

/**
 * Creates a new virtual folder.
 */
export async function createFolder(userDataRoot: string, name: string): Promise<MetadataFolder> {
    const index = await readMetadataIndex(userDataRoot);
    const id = uuidv4();
    const folder: MetadataFolder = { id, name, thumbnailFile: '' };
    index.folders.push(folder);
    await writeMetadataIndex(userDataRoot, index);
    return folder;
}

/**
 * Sets thumbnail files for multiple folders in a single atomic read-modify-write.
 * Folders not found in the index are silently skipped.
 */
export async function setFolderThumbnailsBatch(
    userDataRoot: string,
    updates: Array<{ id: string; thumbnailFile: string }>,
): Promise<void> {
    const index = await readMetadataIndex(userDataRoot);
    for (const { id, thumbnailFile } of updates) {
        const folder = index.folders.find((f) => f.id === id);
        if (folder) {
            folder.thumbnailFile = thumbnailFile;
        }
    }
    await writeMetadataIndex(userDataRoot, index);
}

/**
 * Renames or updates a virtual folder.
 */
export async function updateFolder(
    userDataRoot: string,
    folderId: string,
    updates: { name?: string; thumbnailFile?: string },
): Promise<MetadataFolder> {
    const index = await readMetadataIndex(userDataRoot);
    const folder = index.folders.find((f) => f.id === folderId);
    if (!folder) throw new Error(`Folder '${folderId}' not found.`);
    if (updates.name !== undefined) folder.name = updates.name;
    if (updates.thumbnailFile !== undefined) folder.thumbnailFile = updates.thumbnailFile;
    await writeMetadataIndex(userDataRoot, index);
    return folder;
}

/**
 * Deletes a virtual folder and removes its ID from all images.
 */
export async function deleteFolder(userDataRoot: string, folderId: string): Promise<void> {
    const index = await readMetadataIndex(userDataRoot);
    const idx = index.folders.findIndex((f) => f.id === folderId);
    if (idx === -1) throw new Error(`Folder '${folderId}' not found.`);
    index.folders.splice(idx, 1);
    for (const meta of Object.values(index.images)) {
        if (Array.isArray(meta.folderIds)) {
            const fi = meta.folderIds.indexOf(folderId);
            if (fi !== -1) meta.folderIds.splice(fi, 1);
        }
    }
    await writeMetadataIndex(userDataRoot, index);
}

/**
 * Assigns images to a folder.
 */
export async function assignImagesToFolder(
    userDataRoot: string,
    folderId: string,
    relativePaths: string[],
): Promise<void> {
    const index = await readMetadataIndex(userDataRoot);
    if (!index.folders.some((f) => f.id === folderId)) {
        throw new Error(`Folder '${folderId}' not found.`);
    }
    for (const rp of relativePaths) {
        const posixPath = rp.replaceAll(path.sep, path.posix.sep);

        const normalized = path.posix.normalize(posixPath);
        if (!normalized.startsWith('backgrounds/') || normalized.split('/').some((seg) => seg === '..')) {
            throw new Error(`Invalid background path: '${posixPath}'`);
        }

        const absPath = path.join(userDataRoot, normalized);
        try {
            await fs.access(absPath);
        } catch {
            console.warn(`[ImageMetadata] Skipping missing background file: '${posixPath}'`);
            continue;
        }

        let meta = index.images[normalized];
        if (!meta) {
            meta = { folderIds: [] };
            index.images[normalized] = meta;
        }
        if (!Array.isArray(meta.folderIds)) meta.folderIds = [];
        if (!meta.folderIds.includes(folderId)) {
            meta.folderIds.push(folderId);
        }
    }
    await writeMetadataIndex(userDataRoot, index);
}

/**
 * Unassigns images from a folder.
 */
export async function unassignImagesFromFolder(
    userDataRoot: string,
    folderId: string,
    relativePaths: string[],
): Promise<void> {
    const index = await readMetadataIndex(userDataRoot);
    for (const rp of relativePaths) {
        const posixPath = rp.replaceAll(path.sep, path.posix.sep);
        const meta = index.images[posixPath];
        if (!meta || !Array.isArray(meta.folderIds)) continue;
        const fi = meta.folderIds.indexOf(folderId);
        if (fi !== -1) meta.folderIds.splice(fi, 1);
    }
    await writeMetadataIndex(userDataRoot, index);
}

export const router = express.Router();

/**
 * POST /api/image-metadata/folders/get
 */
router.post(
    '/folders/get',
    asyncHandler(async (request, response) => {
        try {
            const index = await readMetadataIndex(request.user.directories.root);
            return response.json(index.folders || []);
        } catch (error) {
            console.error('[ImageMetadata] Folders list error:', error);
            return response.status(500).json({ error: 'Internal server error.' });
        }
    }),
);

/**
 * POST /api/image-metadata/folders/create
 */
router.post(
    '/folders/create',
    asyncHandler(async (request, response) => {
        try {
            const { name } = request.body ?? {};
            if (!name || typeof name !== 'string') {
                return response.status(400).json({ error: '"name" is required.' });
            }
            const folder = await createFolder(request.user.directories.root, name.trim());
            return response.json(folder);
        } catch (error) {
            console.error('[ImageMetadata] Folder create error:', error);
            return response.status(500).json({ error: 'Internal server error.' });
        }
    }),
);

/**
 * POST /api/image-metadata/folders/set-thumbnails
 */
router.post(
    '/folders/set-thumbnails',
    asyncHandler(async (request, response) => {
        try {
            const { updates } = request.body ?? {};
            if (
                !Array.isArray(updates) ||
                updates.some((u: unknown) => {
                    const entry = u as { id?: unknown; thumbnailFile?: unknown } | null;
                    return (
                        !entry || typeof entry.id !== 'string' || !entry.id || typeof entry.thumbnailFile !== 'string'
                    );
                })
            ) {
                return response.status(400).json({ error: '"updates" must be an array of {id, thumbnailFile}.' });
            }
            await setFolderThumbnailsBatch(request.user.directories.root, updates);
            return response.json({ ok: true });
        } catch (error) {
            console.error('[ImageMetadata] Folder set-thumbnails error:', error);
            return response.status(500).json({ error: 'Internal server error.' });
        }
    }),
);

/**
 * POST /api/image-metadata/folders/update
 */
router.post(
    '/folders/update',
    asyncHandler(async (request, response) => {
        try {
            const { id, ...updates } = request.body ?? {};
            if (!id || typeof id !== 'string') {
                return response.status(400).json({ error: '"id" is required.' });
            }
            const folder = await updateFolder(request.user.directories.root, id, updates);
            return response.json(folder);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (message.includes('not found')) {
                return response.status(404).json({ error: message });
            }
            console.error('[ImageMetadata] Folder update error:', error);
            return response.status(500).json({ error: 'Internal server error.' });
        }
    }),
);

/**
 * POST /api/image-metadata/folders/delete
 */
router.post(
    '/folders/delete',
    asyncHandler(async (request, response) => {
        try {
            const { id } = request.body ?? {};
            if (!id || typeof id !== 'string') {
                return response.status(400).json({ error: '"id" is required.' });
            }
            await deleteFolder(request.user.directories.root, id);
            return response.json({ ok: true });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (message.includes('not found')) {
                return response.status(404).json({ error: message });
            }
            console.error('[ImageMetadata] Folder delete error:', error);
            return response.status(500).json({ error: 'Internal server error.' });
        }
    }),
);

/**
 * POST /api/image-metadata/folders/assign
 */
router.post(
    '/folders/assign',
    asyncHandler(async (request, response) => {
        try {
            const { id, paths } = request.body ?? {};
            if (!id || typeof id !== 'string') {
                return response.status(400).json({ error: '"id" is required.' });
            }
            if (!Array.isArray(paths)) {
                return response.status(400).json({ error: '"paths" array is required.' });
            }
            await assignImagesToFolder(request.user.directories.root, id, paths);
            return response.json({ ok: true });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (message.includes('not found')) {
                return response.status(404).json({ error: message });
            }
            console.error('[ImageMetadata] Folder assign error:', error);
            return response.status(500).json({ error: 'Internal server error.' });
        }
    }),
);

/**
 * POST /api/image-metadata/folders/unassign
 */
router.post(
    '/folders/unassign',
    asyncHandler(async (request, response) => {
        try {
            const { id, paths } = request.body ?? {};
            if (!id || typeof id !== 'string') {
                return response.status(400).json({ error: '"id" is required.' });
            }
            if (!Array.isArray(paths)) {
                return response.status(400).json({ error: '"paths" array is required.' });
            }
            await unassignImagesFromFolder(request.user.directories.root, id, paths);
            return response.json({ ok: true });
        } catch (error) {
            console.error('[ImageMetadata] Folder unassign error:', error);
            return response.status(500).json({ error: 'Internal server error.' });
        }
    }),
);

/**
 * POST /api/image-metadata
 * Get metadata for image(s) by path.
 */
router.post(
    '/',
    asyncHandler(async (request, response) => {
        try {
            const { path: singlePath, paths, type } = request.body ?? {};

            if (!singlePath && !paths) {
                return response.status(400).json({ error: 'Either "path" or "paths" is required.' });
            }

            const userDataRoot = request.user.directories.root;

            const validatePath = (relativePath: string): string => {
                const fullPath = path.resolve(userDataRoot, relativePath);
                if (!isPathUnderParent(userDataRoot, fullPath)) {
                    throw new Error(`Path "${relativePath}" is outside the user data directory.`);
                }
                return relativePath;
            };

            if (typeof singlePath === 'string' && singlePath && !paths) {
                const relativePath = validatePath(singlePath);
                const fullPath = path.join(userDataRoot, relativePath);

                try {
                    await fs.access(fullPath);
                } catch {
                    return response.status(404).json({ error: 'File not found.' });
                }

                const { results: metadataResults } = await getOrGenerateMetadataBatch(
                    userDataRoot,
                    [relativePath],
                    type as ThumbnailType,
                );
                const metadata = metadataResults[relativePath];

                if (!metadata) {
                    return response.status(404).json({ error: 'Could not generate metadata for file.' });
                }

                return response.json(metadata);
            }

            if (paths && Array.isArray(paths)) {
                const results: Record<string, ImageMetadata | { error: string }> = {};
                const validPaths: string[] = [];

                for (const relativePath of paths) {
                    if (typeof relativePath !== 'string') {
                        continue;
                    }
                    try {
                        validatePath(relativePath);
                        validPaths.push(relativePath);
                    } catch (error) {
                        const message = error instanceof Error ? error.message : String(error);
                        results[relativePath] = { error: message };
                    }
                }

                const { results: batchMetadata } = await getOrGenerateMetadataBatch(
                    userDataRoot,
                    validPaths,
                    type as ThumbnailType,
                );

                for (const relativePath of validPaths) {
                    if (batchMetadata[relativePath]) {
                        results[relativePath] = batchMetadata[relativePath];
                    } else {
                        results[relativePath] = { error: 'File not found or could not process.' };
                    }
                }

                return response.json(results);
            }

            return response.status(400).json({ error: 'Invalid request format.' });
        } catch (error) {
            console.error('[ImageMetadata] API error:', error);
            return response.status(500).json({ error: 'Internal server error.' });
        }
    }),
);

/**
 * POST /api/image-metadata/all
 */
router.post(
    '/all',
    asyncHandler(async (request, response) => {
        try {
            const userDataRoot = request.user.directories.root;
            const prefix = String(request.body?.prefix || '');
            const index = await readMetadataIndex(userDataRoot);

            if (prefix) {
                const filteredImages: Record<string, ImageMetadata> = {};
                for (const [key, value] of Object.entries(index.images)) {
                    if (key.startsWith(prefix)) {
                        filteredImages[key] = value;
                    }
                }
                return response.json({ version: index.version, images: filteredImages });
            }

            return response.json(index);
        } catch (error) {
            console.error('[ImageMetadata] Failed to read metadata index:', error);
            return response.status(500).json({ error: 'Internal server error.' });
        }
    }),
);

/**
 * POST /api/image-metadata/cleanup
 */
router.post(
    '/cleanup',
    asyncHandler(async (request, response) => {
        try {
            const userDataRoot = request.user.directories.root;
            const removed = await cleanupOrphanedMetadata(userDataRoot);
            return response.json({ removed, count: removed.length });
        } catch (error) {
            console.error('[ImageMetadata] Cleanup error:', error);
            return response.status(500).json({ error: 'Internal server error.' });
        }
    }),
);
