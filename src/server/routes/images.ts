import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import sanitize from 'sanitize-filename';
import { MEDIA_EXTENSIONS, MEDIA_REQUEST_TYPE } from '../core/constants.js';
import { asyncHandler, clientRelativePath, getImages, isPathUnderParent, removeFileExtension } from '../core/util.js';

function ensureDirectoryExistence(filePath: string): void {
    const dirname = path.dirname(filePath);
    if (!fs.existsSync(dirname)) {
        fs.mkdirSync(dirname, { recursive: true });
    }
}

export const router = express.Router();

/**
 * Endpoint to handle image uploads.
 * The image should be provided in the request body in base64 format.
 * Optionally, a character name can be provided to save the image in a sub-folder.
 */
router.post(
    '/upload',
    asyncHandler(async (request, response) => {
        try {
            if (!request.body) {
                return response.status(400).send({ error: 'No data provided' });
            }

            const { image, format } = request.body;

            if (!image || typeof image !== 'string') {
                return response.status(400).send({ error: 'No image data provided' });
            }

            const validFormat = typeof format === 'string' && MEDIA_EXTENSIONS.includes(format);
            if (!validFormat) {
                return response.status(400).send({ error: 'Invalid image format' });
            }

            let filename: string;
            if (typeof request.body.filename === 'string' && request.body.filename) {
                filename = `${removeFileExtension(request.body.filename)}.${format}`;
            } else {
                filename = `${Date.now()}.${format}`;
            }

            const sanitizedFilename = sanitize(filename);
            if (!sanitizedFilename) {
                return response.status(400).send({ error: 'Invalid filename' });
            }
            let pathToNewFile = path.join(request.user.directories.userImages, sanitizedFilename);
            if (typeof request.body.ch_name === 'string' && request.body.ch_name) {
                const sanitizedCharFolder = sanitize(request.body.ch_name);
                if (sanitizedCharFolder) {
                    pathToNewFile = path.join(
                        request.user.directories.userImages,
                        sanitizedCharFolder,
                        sanitizedFilename,
                    );
                }
            }

            ensureDirectoryExistence(pathToNewFile);
            const imageBuffer = Buffer.from(image, 'base64');
            await fs.promises.writeFile(pathToNewFile, new Uint8Array(imageBuffer));
            return response.send({ path: clientRelativePath(request.user.directories.root, pathToNewFile) });
        } catch (error) {
            console.error(error);
            return response.status(500).send({ error: 'Failed to save the image' });
        }
    }),
);

router.post(
    '/list/:folder?',
    asyncHandler((request, response) => {
        try {
            if (request.params.folder) {
                if (request.body?.folder) {
                    return response.status(400).send({ error: 'Folder specified in both URL and body' });
                }

                console.warn('Deprecated: Use POST /api/images/list with folder in request body');
                request.body = request.body ?? {};
                request.body.folder = request.params.folder;
            }

            if (!request.body?.folder || typeof request.body.folder !== 'string') {
                return response.status(400).send({ error: 'No folder specified' });
            }

            const sanitizedFolder = sanitize(request.body.folder);
            if (!sanitizedFolder) {
                return response.status(400).send({ error: 'Invalid folder' });
            }
            const directoryPath = path.join(request.user.directories.userImages, sanitizedFolder);
            const type = Number(request.body.type ?? MEDIA_REQUEST_TYPE.IMAGE);
            const sort: 'name' | 'date' = request.body.sortField === 'name' ? 'name' : 'date';
            const order = request.body.sortOrder || 'asc';

            if (!fs.existsSync(directoryPath)) {
                fs.mkdirSync(directoryPath, { recursive: true });
            }

            const images = getImages(directoryPath, sort, type);
            if (order === 'desc') {
                images.reverse();
            }
            return response.send(images);
        } catch (error) {
            console.error(error);
            return response.status(500).send({ error: 'Unable to retrieve files' });
        }
    }),
);

router.post(
    '/folders',
    asyncHandler((request, response) => {
        try {
            const directoryPath = request.user.directories.userImages;
            if (!fs.existsSync(directoryPath)) {
                fs.mkdirSync(directoryPath, { recursive: true });
            }

            const folders = fs
                .readdirSync(directoryPath, { withFileTypes: true })
                .filter((dirent) => dirent.isDirectory())
                .map((dirent) => dirent.name);

            return response.send(folders);
        } catch (error) {
            console.error(error);
            return response.status(500).send({ error: 'Unable to retrieve folders' });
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

            const pathToDelete = path.join(request.user.directories.root, request.body.path);
            if (!isPathUnderParent(request.user.directories.userImages, pathToDelete)) {
                return response.status(400).send('Invalid path');
            }

            if (!fs.existsSync(pathToDelete)) {
                return response.status(404).send('File not found');
            }

            fs.unlinkSync(pathToDelete);
            console.info(`Deleted image: ${request.body.path} from ${request.user.profile.handle}`);
            return response.sendStatus(200);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);
