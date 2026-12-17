import type { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { ResizeStrategy } from '@jimp/plugin-resize';
import express from 'express';
import { imageSize as sizeOf } from 'image-size';
import sanitize from 'sanitize-filename';
import writeFileAtomic from 'write-file-atomic';
import type { UserDirectoryList } from '../../shared/types.js';
import { Jimp, JimpMime } from '../core/jimp.js';
import { asyncHandler, getConfigValue, invalidateFirefoxCache } from '../core/util.js';
import {
    thumbnailDimensions as dimensions,
    getThumbnailResolution,
    isAnimatedApng,
    isAnimatedWebP,
    type ThumbnailType,
} from './image-metadata.js';

export type { ThumbnailType };

export interface ThumbnailResult {
    path: string | null;
    aspectRatio: number | null;
    resolution: number | null;
}

interface ProcessImageResult {
    success: boolean;
    filename?: string;
    error?: string;
    aspectRatio?: number;
    resolution?: number;
}

export const publicRouter = express.Router();
export const apiRouter = express.Router();

export const SKIPPED_EXTENSIONS = new Set(['.apng', '.mp4', '.webm', '.avi', '.mkv', '.flv', '.gif']);
export const ALLOWED_IMAGE_EXTENSIONS = new Set([
    '.png',
    '.jpg',
    '.jpeg',
    '.gif',
    '.webp',
    '.bmp',
    '.tif',
    '.tiff',
    '.apng',
]);

function isThumbnailsEnabled(): boolean {
    return Boolean(getConfigValue('thumbnails.enabled', true, 'boolean'));
}

function getThumbnailQuality(): number {
    const raw = Number.parseInt(String(getConfigValue('thumbnails.quality', 95, 'number')), 10);
    return Math.min(100, Math.max(1, Number.isNaN(raw) ? 95 : raw));
}

function isPngThumbnailFormat(): boolean {
    return String(getConfigValue('thumbnails.format', 'jpg')).toLowerCase().trim() === 'png';
}

function getThumbnailFolder(directories: UserDirectoryList, type: ThumbnailType): string {
    switch (type) {
        case 'bg':
            return directories.thumbnailsBg;
        case 'avatar':
            return directories.thumbnailsAvatar;
        case 'persona':
            return directories.thumbnailsPersona;
    }
}

function getOriginalFolder(directories: UserDirectoryList, type: ThumbnailType): string {
    switch (type) {
        case 'bg':
            return directories.backgrounds;
        case 'avatar':
            return directories.characters;
        case 'persona':
            return directories.avatars;
    }
}

/**
 * Removes the generated thumbnail from the disk.
 */
export function invalidateThumbnail(directories: UserDirectoryList, type: ThumbnailType, file: string): void {
    const folder = getThumbnailFolder(directories, type);
    if (folder === undefined) throw new Error('Invalid thumbnail type');

    const pathToThumbnail = path.join(folder, sanitize(file));

    if (fs.existsSync(pathToThumbnail)) {
        fs.unlinkSync(pathToThumbnail);
    }
}

/**
 * Generates or retrieves a thumbnail for a given file.
 * Reads the original image buffer once asynchronously for both animation checks and resizing.
 */
export async function generateThumbnail(
    directories: UserDirectoryList,
    type: ThumbnailType,
    file: string,
    forceGenerate = false,
    isKnownAnimated: boolean | null = null,
): Promise<ThumbnailResult> {
    if (isKnownAnimated) {
        return { path: null, aspectRatio: null, resolution: null };
    }

    const thumbnailFolder = getThumbnailFolder(directories, type);
    const originalFolder = getOriginalFolder(directories, type);
    if (thumbnailFolder === undefined || originalFolder === undefined) {
        throw new Error('Invalid thumbnail type');
    }

    const pathToCachedFile = path.join(thumbnailFolder, file);

    try {
        const pathToOriginalFile = path.join(originalFolder, file);

        // Check if thumbnail already exists and return it if not forcing regeneration
        if (!forceGenerate) {
            try {
                const cachedStat = await fs.promises.stat(pathToCachedFile);
                try {
                    const originalStat = await fs.promises.stat(pathToOriginalFile);
                    if (originalStat.mtimeMs > cachedStat.ctimeMs) {
                        forceGenerate = true;
                    }
                } catch {
                    // Original does not exist or cannot be stat'd; serve cached if readable
                }

                if (!forceGenerate) {
                    const cachedBuffer = await fs.promises.readFile(pathToCachedFile);
                    const fileDimensions = sizeOf(cachedBuffer);
                    const ratio =
                        fileDimensions.height && fileDimensions.height > 0 && fileDimensions.width
                            ? fileDimensions.width / fileDimensions.height
                            : 1.0;
                    const resolution = getThumbnailResolution(type);
                    return { path: pathToCachedFile, aspectRatio: ratio, resolution };
                }
            } catch {
                // Cached thumbnail does not exist or could not be read; generate it
            }
        }

        const fileExtension = path.extname(file).toLowerCase();
        if (SKIPPED_EXTENSIONS.has(fileExtension)) {
            return { path: null, aspectRatio: null, resolution: null };
        }

        // Read the original image buffer ONCE asynchronously and reuse it for animation detection and Jimp processing
        let originalBuffer: Buffer;
        try {
            originalBuffer = await fs.promises.readFile(pathToOriginalFile);
        } catch (readError) {
            const code = (readError as NodeJS.ErrnoException)?.code;
            if (code === 'ENOENT') {
                console.error(
                    `[generateThumbnail] Cannot generate thumbnail, original file not found: ${pathToOriginalFile}`,
                );
            } else {
                console.error(`[generateThumbnail] Failed to read original file ${pathToOriginalFile}:`, readError);
            }
            return { path: null, aspectRatio: null, resolution: null };
        }

        // For WebP files, check if animated as Jimp cannot process animated WebP
        if (fileExtension === '.webp' && isKnownAnimated !== false) {
            if (isAnimatedWebP(originalBuffer)) {
                return { path: null, aspectRatio: null, resolution: null };
            }
        }

        // For PNG files, check if APNG
        if (fileExtension === '.png' && isKnownAnimated !== false) {
            if (isAnimatedApng(originalBuffer)) {
                return { path: null, aspectRatio: null, resolution: null };
            }
        }

        const result = await processSingleImage(file, originalBuffer, thumbnailFolder, type);
        if (result.success) {
            return {
                path: pathToCachedFile,
                aspectRatio: result.aspectRatio ?? null,
                resolution: result.resolution ?? null,
            };
        }

        console.error(`[generateThumbnail] Failed to process image ${file}:`, result.error);
        return { path: null, aspectRatio: null, resolution: null };
    } catch (error) {
        console.error(`[generateThumbnail] Unexpected error processing ${file}:`, error);
        return { path: null, aspectRatio: null, resolution: null };
    }
}

/**
 * Processes a single image buffer to generate its thumbnail.
 */
async function processSingleImage(
    file: string,
    fileBuffer: Buffer,
    thumbnailFolder: string,
    type: ThumbnailType,
): Promise<ProcessImageResult> {
    const pathToCachedFile = path.join(thumbnailFolder, file);

    try {
        const image = await Jimp.read(fileBuffer);

        const originalWidth = image.bitmap.width;
        const originalHeight = image.bitmap.height;
        const aspectRatio = originalHeight > 0 ? originalWidth / originalHeight : 1.0;

        const thumbImage = image.clone();
        const thumbnailResolution = getThumbnailResolution(type);

        if (type === 'bg') {
            const [configWidth, configHeight] = dimensions[type];
            const targetPixelArea = configWidth * configHeight;

            // Maintain target pixel area while preserving aspect ratio
            const thumbWidth = Math.round(Math.sqrt(targetPixelArea * aspectRatio));
            const thumbHeight = Math.round(Math.sqrt(targetPixelArea / aspectRatio));

            thumbImage.resize({ w: thumbWidth, h: thumbHeight, mode: ResizeStrategy.BILINEAR });
        } else if (type === 'avatar' || type === 'persona') {
            const [configWidth, configHeight] = dimensions[type];
            thumbImage.cover({ w: configWidth, h: configHeight });
        }

        const buffer = isPngThumbnailFormat()
            ? await thumbImage.getBuffer(JimpMime.png)
            : await thumbImage.getBuffer(JimpMime.jpeg, {
                  quality: getThumbnailQuality(),
                  jpegColorSpace: 'ycbcr',
              } as Record<string, unknown>);

        await writeFileAtomic(pathToCachedFile, buffer);

        return { success: true, aspectRatio, resolution: thumbnailResolution };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[Thumbnails] Failed to process image ${file}:`, error);
        return { success: false, filename: file, error: message };
    }
}

/**
 * Public endpoint for serving thumbnails.
 */
publicRouter.get(
    '/',
    asyncHandler(async (request, response) => {
        try {
            const { file: rawFile, type, animated } = request.query;
            if (typeof rawFile !== 'string' || typeof type !== 'string') return response.sendStatus(400);
            if (!(type === 'bg' || type === 'avatar' || type === 'persona')) {
                return response.sendStatus(400);
            }

            const file = sanitize(rawFile);
            if (!file || file !== rawFile) return response.sendStatus(403);

            const serveOriginal = () => {
                const folder = getOriginalFolder(request.user.directories, type);
                const pathToOriginalFile = path.resolve(path.join(folder, file));
                if (!fs.existsSync(pathToOriginalFile)) return response.sendStatus(404);
                invalidateFirefoxCache(pathToOriginalFile, request, response);
                return response.sendFile(pathToOriginalFile);
            };

            if (!isThumbnailsEnabled()) {
                return serveOriginal();
            }

            const animatedEnabled = animated === 'true';
            const fileExtension = path.extname(file).toLowerCase();
            const isAnimatedFormat = SKIPPED_EXTENSIONS.has(fileExtension);

            if (animatedEnabled && isAnimatedFormat) {
                return serveOriginal();
            }

            if (fileExtension === '.gif') {
                return serveOriginal();
            }

            const thumbnailFolder = getThumbnailFolder(request.user.directories, type);
            const pathToCachedFile = path.join(thumbnailFolder, file);

            if (!fs.existsSync(pathToCachedFile)) {
                const thumbResult = await generateThumbnail(request.user.directories, type, file, false);
                if (!thumbResult.path) {
                    return serveOriginal();
                }
            }

            if (fs.existsSync(pathToCachedFile)) {
                invalidateFirefoxCache(pathToCachedFile, request, response);
                return response.sendFile(file, { root: thumbnailFolder, dotfiles: 'allow' });
            }

            return response.sendStatus(404);
        } catch (error) {
            console.error('Failed getting thumbnail', error);
            return response.sendStatus(500);
        }
    }),
);

export const router = express.Router();
router.use(publicRouter);
router.use(apiRouter);
