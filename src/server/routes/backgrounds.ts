import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import sanitize from 'sanitize-filename';
import { asyncHandler, getImages } from '../core/util.js';
import { getFileNameValidationFunction } from '../middleware/validateFileName.js';
import {
    getOrGenerateMetadataBatch,
    readMetadataIndex,
    removeMetadata,
    renameMetadata,
    thumbnailDimensions,
} from './image-metadata.js';
import { invalidateThumbnail } from './thumbnails.js';

export const router = express.Router();

router.post(
    '/all',
    asyncHandler(async (request, response) => {
        try {
            const images = getImages(request.user.directories.backgrounds);
            const config = { width: thumbnailDimensions.bg[0], height: thumbnailDimensions.bg[1] };

            const relativePaths = images.map((img) => path.join('backgrounds', img));
            const { results: metadataMap } = await getOrGenerateMetadataBatch(
                request.user.directories.root,
                relativePaths,
                'bg',
            );

            const imagesWithMetadata = images.map((img) => {
                const relativePath = path.join('backgrounds', img);
                const metadata = metadataMap[relativePath];
                return {
                    filename: img,
                    isAnimated: metadata?.isAnimated ?? false,
                };
            });

            return response.json({ images: imagesWithMetadata, config });
        } catch (error) {
            console.error('[Backgrounds] Error fetching backgrounds:', error);
            return response.status(500).json({ error: 'Failed to fetch backgrounds' });
        }
    }),
);

/**
 * POST /api/backgrounds/folders
 * Returns folders and per-image folderIds from the metadata index.
 */
router.post(
    '/folders',
    asyncHandler(async (request, response) => {
        try {
            const index = await readMetadataIndex(request.user.directories.root);
            const folders = index.folders || [];

            const imageFolderMap: Record<string, string[]> = {};
            for (const [relativePath, meta] of Object.entries(index.images)) {
                if (Array.isArray(meta.folderIds) && meta.folderIds.length > 0) {
                    const filename = relativePath.split('/').pop() || relativePath;
                    imageFolderMap[filename] = meta.folderIds;
                }
            }

            return response.json({ folders, imageFolderMap });
        } catch (error) {
            console.error('[Backgrounds] Folders endpoint error:', error);
            return response.status(500).json({ error: 'Internal server error.' });
        }
    }),
);

router.post(
    '/delete',
    getFileNameValidationFunction('bg'),
    asyncHandler(async (request, response) => {
        try {
            if (!request.body || typeof request.body.bg !== 'string') return response.sendStatus(400);

            const bgName = sanitize(request.body.bg);
            if (!bgName || request.body.bg !== bgName) {
                console.error('Malicious bg name prevented');
                return response.sendStatus(403);
            }

            const fileName = path.join(request.user.directories.backgrounds, bgName);

            if (!fs.existsSync(fileName)) {
                console.error('BG file not found');
                return response.sendStatus(400);
            }

            fs.unlinkSync(fileName);
            invalidateThumbnail(request.user.directories, 'bg', bgName);

            const relativePath = path.join('backgrounds', bgName);
            await removeMetadata(request.user.directories.root, relativePath).catch((err: unknown) => {
                const message = err instanceof Error ? err.message : String(err);
                console.warn('[Backgrounds] Failed to remove metadata:', message);
            });

            return response.send('ok');
        } catch (err) {
            console.error(err);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/rename',
    asyncHandler(async (request, response) => {
        try {
            if (!request.body || typeof request.body.old_bg !== 'string' || typeof request.body.new_bg !== 'string') {
                return response.sendStatus(400);
            }

            const oldBg = sanitize(request.body.old_bg);
            const newBg = sanitize(request.body.new_bg);
            if (!oldBg || !newBg) {
                return response.sendStatus(400);
            }
            const oldFileName = path.join(request.user.directories.backgrounds, oldBg);
            const newFileName = path.join(request.user.directories.backgrounds, newBg);

            if (!fs.existsSync(oldFileName)) {
                console.error('BG file not found');
                return response.sendStatus(400);
            }

            if (fs.existsSync(newFileName)) {
                console.error('New BG file already exists');
                return response.sendStatus(400);
            }

            fs.copyFileSync(oldFileName, newFileName);
            fs.unlinkSync(oldFileName);
            invalidateThumbnail(request.user.directories, 'bg', oldBg);

            const oldRelativePath = path.join('backgrounds', oldBg);
            const newRelativePath = path.join('backgrounds', newBg);
            await renameMetadata(request.user.directories.root, oldRelativePath, newRelativePath).catch(
                (err: unknown) => {
                    const message = err instanceof Error ? err.message : String(err);
                    console.warn('[Backgrounds] Failed to rename metadata:', message);
                },
            );

            return response.send('ok');
        } catch (err) {
            console.error(err);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/upload',
    asyncHandler(async (request, response) => {
        try {
            if (!request.body || !request.file) return response.sendStatus(400);

            const imgPath = path.join(request.file.destination, request.file.filename);
            const filename = sanitize(request.file.originalname);
            if (!filename) {
                fs.unlinkSync(imgPath);
                return response.sendStatus(400);
            }
            fs.copyFileSync(imgPath, path.join(request.user.directories.backgrounds, filename));
            fs.unlinkSync(imgPath);
            invalidateThumbnail(request.user.directories, 'bg', filename);

            const relativePath = path.join('backgrounds', filename);
            await getOrGenerateMetadataBatch(request.user.directories.root, [relativePath], 'bg').catch(
                (err: unknown) => {
                    const message = err instanceof Error ? err.message : String(err);
                    console.warn('[Backgrounds] Failed to generate metadata for upload:', message);
                },
            );

            return response.send(filename);
        } catch (err) {
            console.error(err);
            return response.sendStatus(500);
        }
    }),
);
