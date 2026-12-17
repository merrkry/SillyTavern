/// <reference types="multer" />
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import _ from 'lodash';
import sanitize from 'sanitize-filename';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import type { UserDirectoryList, WorldInfoBook } from '../../shared/types.js';
import { asyncHandler, tryParse } from '../core/util.js';

export type WorldInfoFileData = WorldInfoBook & {
    originalData?: Record<string, unknown>;
    name?: string;
    extensions?: Record<string, unknown>;
};

/**
 * Reads a World Info file and returns its contents.
 */
export function readWorldInfoFile(
    directories: UserDirectoryList,
    worldInfoName: string,
    allowDummy: true,
): WorldInfoFileData;
export function readWorldInfoFile(
    directories: UserDirectoryList,
    worldInfoName: string,
    allowDummy?: boolean,
): WorldInfoFileData | null;
export function readWorldInfoFile(
    directories: UserDirectoryList,
    worldInfoName: string,
    allowDummy = false,
): WorldInfoFileData | null {
    const dummyObject: WorldInfoFileData | null = allowDummy ? { entries: {} } : null;

    if (!worldInfoName) {
        return dummyObject;
    }

    const filename = sanitize(`${worldInfoName}.json`);
    const pathToWorldInfo = path.join(directories.worlds, filename);

    if (!fs.existsSync(pathToWorldInfo)) {
        console.error(`World info file ${filename} doesn't exist.`);
        return dummyObject;
    }

    const worldInfoText = fs.readFileSync(pathToWorldInfo, 'utf8');
    const worldInfo = JSON.parse(worldInfoText) as WorldInfoFileData;
    return worldInfo;
}

export const router = express.Router();

router.post(
    '/list',
    asyncHandler(async (request: Request, response: Response) => {
        try {
            const data: Array<{ file_id: string; name: string; extensions: Record<string, unknown> }> = [];
            const jsonFiles = (await fs.promises.readdir(request.user.directories.worlds, { withFileTypes: true }))
                .filter((file) => file.isFile() && path.extname(file.name).toLowerCase() === '.json')
                .toSorted((a, b) => a.name.localeCompare(b.name));

            for (const file of jsonFiles) {
                try {
                    const filePath = path.join(request.user.directories.worlds, file.name);
                    const fileContents = await fs.promises.readFile(filePath, 'utf8');
                    const fileContentsParsed = tryParse<Record<string, unknown>>(fileContents) || {};
                    const fileExtensions = fileContentsParsed?.extensions || {};
                    const fileNameWithoutExt = path.parse(file.name).name;
                    const fileData = {
                        file_id: fileNameWithoutExt,
                        name:
                            typeof fileContentsParsed?.name === 'string' && fileContentsParsed.name
                                ? fileContentsParsed.name
                                : fileNameWithoutExt,
                        extensions: _.isObjectLike(fileExtensions) ? (fileExtensions as Record<string, unknown>) : {},
                    };
                    data.push(fileData);
                } catch (err) {
                    console.warn(`Error reading or parsing World Info file ${file.name}:`, err);
                }
            }

            return response.send(data);
        } catch (err) {
            console.error('Error reading World Info directory:', err);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/get',
    asyncHandler((request: Request, response: Response) => {
        if (!request.body?.name) {
            return response.sendStatus(400);
        }

        const file = readWorldInfoFile(request.user.directories, String(request.body.name), true);

        return response.send(file);
    }),
);

router.post(
    '/delete',
    asyncHandler((request: Request, response: Response) => {
        if (!request.body?.name) {
            return response.sendStatus(400);
        }

        const worldInfoName = String(request.body.name);
        const filename = sanitize(`${worldInfoName}.json`);
        const pathToWorldInfo = path.join(request.user.directories.worlds, filename);

        if (!fs.existsSync(pathToWorldInfo)) {
            throw new Error(`World info file ${filename} doesn't exist.`);
        }

        fs.unlinkSync(pathToWorldInfo);

        return response.sendStatus(200);
    }),
);

router.post(
    '/import',
    asyncHandler((request: Request, response: Response) => {
        if (!request.file) {
            return response.sendStatus(400);
        }

        const pathToUpload = path.join(request.file.destination, request.file.filename);

        try {
            const filename = `${path.parse(sanitize(request.file.originalname)).name}.json`;

            const fileContents = request.body?.convertedData
                ? String(request.body.convertedData)
                : fs.readFileSync(pathToUpload, 'utf8');

            try {
                const worldContent: unknown = JSON.parse(fileContents);
                if (!worldContent || typeof worldContent !== 'object' || !('entries' in worldContent)) {
                    throw new Error('File must contain a world info entries list');
                }
            } catch {
                return response.status(400).send('Is not a valid world info file');
            }

            const pathToNewFile = path.join(request.user.directories.worlds, filename);
            const worldName = path.parse(pathToNewFile).name;

            if (!worldName) {
                return response.status(400).send('World file must have a name');
            }

            writeFileAtomicSync(pathToNewFile, fileContents);
            return response.send({ name: worldName });
        } finally {
            if (fs.existsSync(pathToUpload)) {
                try {
                    fs.unlinkSync(pathToUpload);
                } catch {
                    // ignore cleanup failure
                }
            }
        }
    }),
);

router.post(
    '/edit',
    asyncHandler((request: Request, response: Response) => {
        if (!request.body) {
            return response.sendStatus(400);
        }

        if (!request.body.name) {
            return response.status(400).send('World file must have a name');
        }

        try {
            if (!request.body.data || typeof request.body.data !== 'object' || !('entries' in request.body.data)) {
                throw new Error('World info must contain an entries list');
            }
        } catch {
            return response.status(400).send('Is not a valid world info file');
        }

        const filename = sanitize(`${String(request.body.name)}.json`);
        const pathToFile = path.join(request.user.directories.worlds, filename);

        writeFileAtomicSync(pathToFile, JSON.stringify(request.body.data, null, 4));

        return response.send({ ok: true });
    }),
);
