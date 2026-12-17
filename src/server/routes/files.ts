import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import sanitize from 'sanitize-filename';
import { sync as writeFileSyncAtomic } from 'write-file-atomic';
import { asyncHandler, clientRelativePath, isPathUnderParent } from '../core/util.js';
import { validateAssetFileName } from './assets.js';

export const router = express.Router();

router.post(
    '/sanitize-filename',
    asyncHandler(async (request, response) => {
        try {
            const fileName = typeof request.body?.fileName === 'string' ? request.body.fileName : '';
            if (!fileName) {
                return response.status(400).send('No fileName specified');
            }

            const sanitizedFilename = sanitize(fileName);
            return response.send({ fileName: sanitizedFilename });
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/upload',
    asyncHandler(async (request, response) => {
        try {
            if (!request.body?.name || typeof request.body.name !== 'string') {
                return response.status(400).send('No upload name specified');
            }

            if (!request.body?.data || typeof request.body.data !== 'string') {
                return response.status(400).send('No upload data specified');
            }

            const validation = validateAssetFileName(request.body.name);
            if (validation.error) {
                return response.status(400).send(validation.message);
            }

            const pathToUpload = path.join(request.user.directories.files, request.body.name);
            writeFileSyncAtomic(pathToUpload, Buffer.from(request.body.data, 'base64'));
            const url = clientRelativePath(request.user.directories.root, pathToUpload);
            console.info(`Uploaded file: ${url} from ${request.user.profile.handle}`);
            return response.send({ path: url });
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/delete',
    asyncHandler(async (request, response) => {
        try {
            if (!request.body?.path || typeof request.body.path !== 'string') {
                return response.status(400).send('No path specified');
            }

            const resolvedFilesDir = path.resolve(request.user.directories.files);
            const resolvedPath = path.resolve(path.join(request.user.directories.root, request.body.path));
            if (!isPathUnderParent(resolvedFilesDir, resolvedPath) || resolvedPath === resolvedFilesDir) {
                return response.status(400).send('Invalid path');
            }

            if (!fs.existsSync(resolvedPath)) {
                return response.status(404).send('File not found');
            }

            fs.unlinkSync(resolvedPath);
            console.info(`Deleted file: ${request.body.path} from ${request.user.profile.handle}`);
            return response.sendStatus(200);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/verify',
    asyncHandler(async (request, response) => {
        try {
            if (!Array.isArray(request.body?.urls)) {
                return response.status(400).send('No URLs specified');
            }

            const verified: Record<string, boolean> = {};
            const resolvedFilesDir = path.resolve(request.user.directories.files);

            for (const url of request.body.urls) {
                if (typeof url !== 'string') {
                    continue;
                }
                const resolvedPath = path.resolve(path.join(request.user.directories.root, url));
                if (!isPathUnderParent(resolvedFilesDir, resolvedPath) || resolvedPath === resolvedFilesDir) {
                    console.warn(`File verification: Invalid path: ${resolvedPath}`);
                    continue;
                }
                verified[url] = fs.existsSync(resolvedPath);
            }

            return response.send(verified);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);
