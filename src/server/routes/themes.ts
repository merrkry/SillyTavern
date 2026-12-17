import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import sanitize from 'sanitize-filename';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import { asyncHandler } from '../core/util.js';

export const router = express.Router();

router.post(
    '/save',
    asyncHandler((request, response) => {
        if (!request.body || typeof request.body.name !== 'string' || !request.body.name) {
            return response.sendStatus(400);
        }

        const sanitizedName = sanitize(`${request.body.name}.json`);
        if (!sanitizedName) {
            return response.sendStatus(400);
        }

        const filename = path.join(request.user.directories.themes, sanitizedName);
        writeFileAtomicSync(filename, JSON.stringify(request.body, null, 4), 'utf8');

        return response.sendStatus(200);
    }),
);

router.post(
    '/delete',
    asyncHandler((request, response) => {
        if (!request.body || typeof request.body.name !== 'string' || !request.body.name) {
            return response.sendStatus(400);
        }

        try {
            const sanitizedName = sanitize(`${request.body.name}.json`);
            if (!sanitizedName) {
                return response.sendStatus(400);
            }

            const filename = path.join(request.user.directories.themes, sanitizedName);
            if (!fs.existsSync(filename)) {
                console.error('Theme file not found:', filename);
                return response.sendStatus(404);
            }
            fs.unlinkSync(filename);
            return response.sendStatus(200);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);
