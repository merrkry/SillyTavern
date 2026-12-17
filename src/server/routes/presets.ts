import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import sanitize from 'sanitize-filename';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import type { UserDirectoryList } from '../../shared/types.js';
import { asyncHandler } from '../core/util.js';
import { getDefaultPresetFile, getDefaultPresets } from './content-manager.js';

interface PresetSettingsTarget {
    folder: string | null;
    extension: string | null;
}

/**
 * Gets the folder and extension for the preset settings based on the API source ID.
 */
function getPresetSettingsByAPI(apiId: unknown, directories: UserDirectoryList): PresetSettingsTarget {
    switch (apiId) {
        case 'novel':
            return { folder: directories.novelAI_Settings, extension: '.json' };
        case 'openai':
            return { folder: directories.openAI_Settings, extension: '.json' };
        case 'instruct':
            return { folder: directories.instruct, extension: '.json' };
        case 'context':
            return { folder: directories.context, extension: '.json' };
        case 'sysprompt':
            return { folder: directories.sysprompt, extension: '.json' };
        case 'reasoning':
            return { folder: directories.reasoning, extension: '.json' };
        default:
            return { folder: null, extension: null };
    }
}

export const router = express.Router();

router.post(
    '/save',
    asyncHandler((request: Request, response: Response) => {
        const name = typeof request.body?.name === 'string' ? sanitize(request.body.name) : '';
        if (!request.body?.preset || !name) {
            return response.sendStatus(400);
        }

        const settings = getPresetSettingsByAPI(request.body.apiId, request.user.directories);
        if (!settings.folder || !settings.extension) {
            return response.sendStatus(400);
        }

        const filename = name + settings.extension;
        const fullpath = path.join(settings.folder, filename);
        writeFileAtomicSync(fullpath, JSON.stringify(request.body.preset, null, 4), 'utf-8');
        return response.send({ name });
    }),
);

router.post(
    '/delete',
    asyncHandler((request: Request, response: Response) => {
        const name = typeof request.body?.name === 'string' ? sanitize(request.body.name) : '';
        if (!name) {
            return response.sendStatus(400);
        }

        const settings = getPresetSettingsByAPI(request.body.apiId, request.user.directories);
        if (!settings.folder || !settings.extension) {
            return response.sendStatus(400);
        }

        const filename = name + settings.extension;
        const fullpath = path.join(settings.folder, filename);

        if (fs.existsSync(fullpath)) {
            fs.unlinkSync(fullpath);
            return response.sendStatus(200);
        }
        return response.sendStatus(404);
    }),
);

router.post(
    '/restore',
    asyncHandler((request: Request, response: Response) => {
        try {
            const settings = getPresetSettingsByAPI(request.body?.apiId, request.user.directories);
            const name = typeof request.body?.name === 'string' ? sanitize(request.body.name) : '';
            const defaultPresets = getDefaultPresets(request.user.directories);

            const defaultPreset = settings.folder
                ? defaultPresets.find(
                      (p: { name?: string; folder?: string | null; filename: string }) =>
                          p.name === name && p.folder === settings.folder,
                  )
                : undefined;

            const result: { isDefault: boolean; preset: Record<string, unknown> } = {
                isDefault: false,
                preset: {},
            };

            if (defaultPreset) {
                result.isDefault = true;
                result.preset = (getDefaultPresetFile(defaultPreset.filename) as Record<string, unknown> | null) || {};
            }

            return response.send(result);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);
