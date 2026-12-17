import fs, { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import express from 'express';
import sanitize from 'sanitize-filename';
import { asyncHandler } from '../core/util.js';
import { CHAT_BACKUPS_PREFIX, getChatInfo } from './chats.js';

export const router = express.Router();

router.post(
    '/chat/get',
    asyncHandler(async (request, response) => {
        try {
            const backupModels: unknown[] = [];
            const entries = await fsPromises.readdir(request.user.directories.backups, { withFileTypes: true });
            const backupFiles = entries
                .filter(
                    (d) => d.isFile() && path.extname(d.name) === '.jsonl' && d.name.startsWith(CHAT_BACKUPS_PREFIX),
                )
                .map((d) => d.name);

            for (const name of backupFiles) {
                const filePath = path.join(request.user.directories.backups, name);
                const info = await getChatInfo(filePath);
                if (!info?.file_name) {
                    continue;
                }
                backupModels.push(info);
            }

            return response.json(backupModels);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/chat/delete',
    asyncHandler(async (request, response) => {
        try {
            const name = typeof request.body?.name === 'string' ? request.body.name : '';
            const sanitizedName = sanitize(name);
            if (!sanitizedName) {
                return response.sendStatus(400);
            }

            const filePath = path.join(request.user.directories.backups, sanitizedName);
            if (!path.parse(filePath).base.startsWith(CHAT_BACKUPS_PREFIX)) {
                console.warn('Attempt to delete non-chat backup file:', name);
                return response.sendStatus(400);
            }

            if (!fs.existsSync(filePath)) {
                return response.sendStatus(404);
            }

            await fsPromises.unlink(filePath);
            return response.sendStatus(200);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/chat/download',
    asyncHandler(async (request, response) => {
        try {
            const name = typeof request.body?.name === 'string' ? request.body.name : '';
            const sanitizedName = sanitize(name);
            if (!sanitizedName) {
                return response.sendStatus(400);
            }

            const filePath = path.join(request.user.directories.backups, sanitizedName);
            if (!path.parse(filePath).base.startsWith(CHAT_BACKUPS_PREFIX)) {
                console.warn('Attempt to download non-chat backup file:', name);
                return response.sendStatus(400);
            }

            if (!fs.existsSync(filePath)) {
                return response.sendStatus(404);
            }

            return response.download(filePath);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);
