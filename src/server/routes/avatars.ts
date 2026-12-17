import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import sanitize from 'sanitize-filename';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import { Jimp } from '../core/jimp.js';
import { asyncHandler, getImages, tryParse } from '../core/util.js';
import cacheBuster from '../middleware/cacheBuster.js';
import { getFileNameValidationFunction } from '../middleware/validateFileName.js';
import { applyAvatarCropResize } from './characters.js';
import { invalidateThumbnail } from './thumbnails.js';

export const router = express.Router();

router.post(
    '/get',
    asyncHandler((request, response) => {
        const images = getImages(request.user.directories.avatars);
        return response.send(images);
    }),
);

router.post(
    '/delete',
    getFileNameValidationFunction('avatar'),
    asyncHandler((request, response) => {
        if (!request.body || typeof request.body.avatar !== 'string') {
            return response.sendStatus(400);
        }

        const sanitizedAvatar = sanitize(request.body.avatar);
        if (!sanitizedAvatar || request.body.avatar !== sanitizedAvatar) {
            console.error('Malicious avatar name prevented');
            return response.sendStatus(403);
        }

        const fileName = path.join(request.user.directories.avatars, sanitizedAvatar);

        if (fs.existsSync(fileName)) {
            fs.unlinkSync(fileName);
            invalidateThumbnail(request.user.directories, 'persona', sanitizedAvatar);
            return response.send({ result: 'ok' });
        }

        return response.sendStatus(404);
    }),
);

router.post(
    '/upload',
    getFileNameValidationFunction('overwrite_name'),
    asyncHandler(async (request, response) => {
        if (!request.file) return response.sendStatus(400);

        try {
            const pathToUpload = path.join(request.file.destination, request.file.filename);
            const crop = typeof request.query.crop === 'string' ? tryParse(request.query.crop) : undefined;
            const rawImg = await Jimp.read(pathToUpload);
            const image = await applyAvatarCropResize(rawImg, crop);

            const overwriteName = typeof request.body?.overwrite_name === 'string' ? request.body.overwrite_name : '';
            if (overwriteName) {
                invalidateThumbnail(request.user.directories, 'persona', sanitize(overwriteName));
                cacheBuster.bust(request, response);
            }

            const filename = sanitize(overwriteName || `${Date.now()}.png`);
            const pathToNewFile = path.join(request.user.directories.avatars, filename);
            writeFileAtomicSync(pathToNewFile, image);
            fs.unlinkSync(pathToUpload);
            return response.send({ path: filename });
        } catch (err) {
            console.error('Error uploading user avatar:', err);
            return response.status(400).send('Is not a valid image');
        }
    }),
);
