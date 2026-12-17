import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import sanitize from 'sanitize-filename';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import type { UserDirectoryList } from '../../shared/types.js';
import { write } from '../core/character-card-parser.js';
import { DEFAULT_AVATAR_PATH } from '../core/constants.js';
import { Jimp, JimpMime } from '../core/jimp.js';
import { serverDirectory } from '../core/server-directory.js';
import { asyncHandler, color, getConfigValue, isValidUrl, setPermissionsSync } from '../core/util.js';

const contentDirectory = path.join(serverDirectory, 'default/content');
const scaffoldDirectory = path.join(serverDirectory, 'default/scaffold');
const contentIndexPath = path.join(contentDirectory, 'index.json');
const scaffoldIndexPath = path.join(scaffoldDirectory, 'index.json');

const USER_AGENT = 'SillyTavern';

export const CONTENT_TYPES = {
    SETTINGS: 'settings',
    CHARACTER: 'character',
    SPRITES: 'sprites',
    BACKGROUND: 'background',
    WORLD: 'world',
    AVATAR: 'avatar',
    THEME: 'theme',
    OPENAI_PRESET: 'openai_preset',
    NOVEL_PRESET: 'novel_preset',
    INSTRUCT: 'instruct',
    CONTEXT: 'context',
    MOVING_UI: 'moving_ui',
    QUICK_REPLIES: 'quick_replies',
    SYSPROMPT: 'sysprompt',
    REASONING: 'reasoning',
    ERROR_PAGE: 'error_page',
    STYLESHEET: 'stylesheet',
} as const;

export type ContentType = (typeof CONTENT_TYPES)[keyof typeof CONTENT_TYPES];

export const CONTENT_SCOPE = {
    USER: 'user',
    GLOBAL: 'global',
} as const;

export type ContentScope = (typeof CONTENT_SCOPE)[keyof typeof CONTENT_SCOPE];

export interface ContentItem {
    filename: string;
    type: string;
    name?: string;
    folder?: string | null;
    scope?: ContentScope;
}

export interface DownloadedContent {
    buffer: Buffer;
    fileName: string;
    fileType: string | null;
}

function getScopeByType(type: string): ContentScope {
    const globalTypes: readonly string[] = [CONTENT_TYPES.ERROR_PAGE, CONTENT_TYPES.STYLESHEET];
    return globalTypes.includes(type) ? CONTENT_SCOPE.GLOBAL : CONTENT_SCOPE.USER;
}

/**
 * Checks whether a URL hostname exactly matches a domain or is a subdomain of it.
 */
function matchesDomain(host: string, domain: string): boolean {
    const normalizedHost = host.toLowerCase();
    const normalizedDomain = domain.toLowerCase();
    return normalizedHost === normalizedDomain || normalizedHost.endsWith(`.${normalizedDomain}`);
}

/**
 * Sanitizes and percent-encodes a filename placed in a Content-Disposition header
 * to prevent header/CRLF injection and parameter smuggling.
 */
function sanitizeContentDispositionFilename(fileName: string): string {
    let withoutControl = '';
    for (const ch of String(fileName ?? '')) {
        const code = ch.charCodeAt(0);
        if (code >= 0x20 && code !== 0x7f && ch !== '"' && ch !== '\\' && ch !== ';') {
            withoutControl += ch;
        }
    }
    const safe =
        sanitize(withoutControl)
            .replace(/["\\;]/g, '')
            .trim() || 'download';
    return encodeURIComponent(safe);
}

/**
 * Gets the default presets from the content directory.
 */
export function getDefaultPresets(directories: UserDirectoryList): ContentItem[] {
    try {
        const contentIndex = getContentIndex(CONTENT_SCOPE.USER);
        const presets: ContentItem[] = [];

        for (const contentItem of contentIndex) {
            if (
                contentItem.type.endsWith('_preset') ||
                ['instruct', 'context', 'sysprompt', 'reasoning'].includes(contentItem.type)
            ) {
                contentItem.name = path.parse(contentItem.filename).name;
                contentItem.folder = getUserTargetByType(contentItem.type, directories);
                presets.push(contentItem);
            }
        }

        return presets;
    } catch (err) {
        console.warn('Failed to get default presets', err);
        return [];
    }
}

/**
 * Gets a default JSON file from the content directory.
 */
export function getDefaultPresetFile(filename: string): Record<string, unknown> | null {
    try {
        const contentPath = path.join(contentDirectory, filename);

        if (!fs.existsSync(contentPath)) {
            return null;
        }

        const fileContent = fs.readFileSync(contentPath, 'utf8');
        return JSON.parse(fileContent) as Record<string, unknown>;
    } catch (err) {
        console.warn(`Failed to get default file ${filename}`, err);
        return null;
    }
}

function seedContent(
    contentIndex: ContentItem[],
    contentLogPath: string,
    resolveTarget: (type: string) => string | null,
    forceCategories?: string[],
): boolean {
    let anyContentAdded = false;
    const contentLog = getContentLog(contentLogPath);

    for (const contentItem of contentIndex) {
        if (contentLog.includes(contentItem.filename) && !forceCategories?.includes(contentItem.type)) {
            continue;
        }

        if (!contentItem.folder) {
            console.warn(`Content file ${contentItem.filename} has no parent folder`);
            continue;
        }

        const contentPath = path.join(contentItem.folder, contentItem.filename);

        if (!fs.existsSync(contentPath)) {
            console.warn(`Content file ${contentItem.filename} is missing`);
            continue;
        }

        const contentTarget = resolveTarget(contentItem.type);

        if (!contentTarget) {
            console.warn(`Content file ${contentItem.filename} has unknown type ${contentItem.type}`);
            continue;
        }

        const basePath = path.parse(contentItem.filename).base;
        const targetPath = path.join(contentTarget, basePath);
        contentLog.push(contentItem.filename);

        if (fs.existsSync(targetPath)) {
            console.warn(`Content file ${contentItem.filename} already exists in ${contentTarget}`);
            continue;
        }

        fs.mkdirSync(contentTarget, { recursive: true });
        fs.cpSync(contentPath, targetPath, { recursive: true, force: false });
        setPermissionsSync(targetPath);
        console.info(`Content file ${contentItem.filename} copied to ${contentTarget}`);
        anyContentAdded = true;
    }

    writeFileAtomicSync(contentLogPath, contentLog.join('\n'));
    return anyContentAdded;
}

async function seedContentForUser(
    contentIndex: ContentItem[],
    directories: UserDirectoryList,
    forceCategories: string[],
): Promise<boolean> {
    if (!fs.existsSync(directories.root)) {
        fs.mkdirSync(directories.root, { recursive: true });
    }

    const contentLogPath = path.join(directories.root, 'content.log');
    return seedContent(contentIndex, contentLogPath, (type) => getUserTargetByType(type, directories), forceCategories);
}

async function seedGlobalContent(contentIndex: ContentItem[]): Promise<boolean> {
    const contentLogPath = path.join(globalThis.DATA_ROOT, 'content.log');
    return seedContent(contentIndex, contentLogPath, getGlobalTargetByType);
}

/**
 * Checks for new content and seeds it for all users.
 */
export async function checkForNewContent(
    directoriesList: UserDirectoryList[],
    forceCategories: string[] = [],
): Promise<void> {
    try {
        const contentCheckSkip = Boolean(getConfigValue('skipContentCheck', false, 'boolean'));
        if (contentCheckSkip && forceCategories.length === 0) {
            return;
        }

        const userContentIndex = getContentIndex(CONTENT_SCOPE.USER);
        const globalContentIndex = getContentIndex(CONTENT_SCOPE.GLOBAL);
        let anyContentAdded = false;

        const globalSeedResult = await seedGlobalContent(globalContentIndex);
        if (globalSeedResult) {
            anyContentAdded = true;
        }

        for (const directories of directoriesList) {
            const userSeedResult = await seedContentForUser(userContentIndex, directories, forceCategories);
            if (userSeedResult) {
                anyContentAdded = true;
            }
        }

        if (anyContentAdded && !contentCheckSkip && forceCategories.length === 0) {
            console.info();
            console.info(
                `${color.blue("If you don't want to receive content updates in the future, set")} ${color.yellow('skipContentCheck')} ${color.blue('to true in the config.yaml file.')}`,
            );
            console.info();
        }
    } catch (err) {
        console.error('Content check failed', err);
    }
}

function getContentIndex(scope: ContentScope = CONTENT_SCOPE.USER): ContentItem[] {
    const result: ContentItem[] = [];

    if (fs.existsSync(scaffoldIndexPath)) {
        const scaffoldIndexText = fs.readFileSync(scaffoldIndexPath, 'utf8');
        const scaffoldIndex = JSON.parse(scaffoldIndexText) as unknown;
        if (Array.isArray(scaffoldIndex)) {
            for (const item of scaffoldIndex as ContentItem[]) {
                item.folder = scaffoldDirectory;
                item.scope = getScopeByType(item.type);
                result.push(item);
            }
        }
    }

    if (fs.existsSync(contentIndexPath)) {
        const contentIndexText = fs.readFileSync(contentIndexPath, 'utf8');
        const contentIndex = JSON.parse(contentIndexText) as unknown;
        if (Array.isArray(contentIndex)) {
            for (const item of contentIndex as ContentItem[]) {
                item.folder = contentDirectory;
                item.scope = getScopeByType(item.type);
                result.push(item);
            }
        }
    }

    return result.filter((item) => item.scope === scope);
}

export function getContentOfType(type: string, format: 'json', scope?: ContentScope): any[];
export function getContentOfType(type: string, format: 'string', scope?: ContentScope): string[];
export function getContentOfType(type: string, format: 'raw', scope?: ContentScope): Buffer[];
export function getContentOfType(
    type: string,
    format: 'json' | 'string' | 'raw',
    scope: ContentScope = CONTENT_SCOPE.USER,
): any[] {
    const contentIndex = getContentIndex(scope);
    const indexItems = contentIndex.filter((item) => item.type === type && item.folder);
    const files: any[] = [];
    for (const item of indexItems) {
        if (!item.folder) {
            continue;
        }
        try {
            const filePath = path.join(item.folder, item.filename);
            const fileContent = fs.readFileSync(filePath);
            switch (format) {
                case 'json':
                    files.push(JSON.parse(fileContent.toString()));
                    break;
                case 'string':
                    files.push(fileContent.toString());
                    break;
                case 'raw':
                    files.push(fileContent);
                    break;
            }
        } catch {
            // Ignore errors
        }
    }
    return files;
}

/**
 * Gets the target directory for the specified user content type.
 */
export function getUserTargetByType(type: string, directories: UserDirectoryList): string | null {
    switch (type) {
        case CONTENT_TYPES.SETTINGS:
            return directories.root;
        case CONTENT_TYPES.CHARACTER:
            return directories.characters;
        case CONTENT_TYPES.SPRITES:
            return directories.characters;
        case CONTENT_TYPES.BACKGROUND:
            return directories.backgrounds;
        case CONTENT_TYPES.WORLD:
            return directories.worlds;
        case CONTENT_TYPES.AVATAR:
            return directories.avatars;
        case CONTENT_TYPES.THEME:
            return directories.themes;
        case CONTENT_TYPES.OPENAI_PRESET:
            return directories.openAI_Settings;
        case CONTENT_TYPES.NOVEL_PRESET:
            return directories.novelAI_Settings;
        case CONTENT_TYPES.INSTRUCT:
            return directories.instruct;
        case CONTENT_TYPES.CONTEXT:
            return directories.context;
        case CONTENT_TYPES.MOVING_UI:
            return directories.movingUI;
        case CONTENT_TYPES.QUICK_REPLIES:
            return directories.quickreplies;
        case CONTENT_TYPES.SYSPROMPT:
            return directories.sysprompt;
        case CONTENT_TYPES.REASONING:
            return directories.reasoning;
        default:
            return null;
    }
}

/**
 * Gets the target directory for global content types.
 */
export function getGlobalTargetByType(type: string): string | null {
    switch (type) {
        case CONTENT_TYPES.ERROR_PAGE:
            return path.join(globalThis.DATA_ROOT, '_errors');
        case CONTENT_TYPES.STYLESHEET:
            return path.join(globalThis.DATA_ROOT, '_css');
        default:
            return null;
    }
}

function getContentLog(contentLogPath: string): string[] {
    if (!fs.existsSync(contentLogPath)) {
        return [];
    }

    const contentLogText = fs.readFileSync(contentLogPath, 'utf8');
    return contentLogText.split('\n');
}

async function downloadChubLorebook(id: string): Promise<DownloadedContent> {
    const [lorebooks, creatorName, projectName] = id.split('/');
    const result = await fetch(`https://api.chub.ai/api/${lorebooks}/${creatorName}/${projectName}`, {
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    });

    if (!result.ok) {
        const text = await result.text();
        console.error('Chub returned error', result.statusText, text);
        throw new Error('Failed to fetch lorebook metadata');
    }

    const metadata = (await result.json()) as { node?: { id?: string | number } };
    const projectId = metadata.node?.id;

    if (!projectId) {
        throw new Error('Project ID not found in lorebook metadata');
    }

    const downloadUrl = `https://api.chub.ai/api/v4/projects/${projectId}/repository/files/raw%252Fsillytavern_raw.json/raw`;
    const downloadResult = await fetch(downloadUrl, {
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    });

    if (!downloadResult.ok) {
        const text = await downloadResult.text();
        console.error('Chub returned error', downloadResult.statusText, text);
        throw new Error('Failed to download lorebook');
    }

    const buffer = Buffer.from(await downloadResult.arrayBuffer());
    const fileName = `${sanitize(projectName || 'lorebook') || 'lorebook'}.json`;
    const fileType = downloadResult.headers.get('content-type');

    return { buffer, fileName, fileType };
}

async function downloadChubCharacter(id: string): Promise<DownloadedContent> {
    const [creatorName, projectName] = id.split('/');
    const result = await fetch(`https://api.chub.ai/api/characters/${creatorName}/${projectName}?full=true`, {
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    });

    if (!result.ok) {
        const text = await result.text();
        console.error('Chub returned error', result.statusText, text);
        throw new Error('Failed to fetch character metadata');
    }

    const metadata = (await result.json()) as {
        node: {
            definition: Record<string, any>;
            topics: string[];
            max_res_url?: string;
        };
    };
    const { definition, topics } = metadata.node;

    const characterCard: TavernCardV2 = {
        data: {
            name: definition.name,
            description: definition.personality,
            personality: definition.tavern_personality,
            scenario: definition.scenario,
            first_mes: definition.first_message,
            mes_example: definition.example_dialogs,
            creator_notes: definition.description,
            system_prompt: definition.system_prompt,
            post_history_instructions: definition.post_history_instructions,
            alternate_greetings: definition.alternate_greetings,
            tags: topics,
            creator: creatorName,
            character_version: '',
            character_book: definition.embedded_lorebook,
            extensions: definition.extensions,
        },
        spec: 'chara_card_v2',
        spec_version: '2.0',
    };

    const defaultAvatarPath = path.join(serverDirectory, DEFAULT_AVATAR_PATH);
    const defaultAvatarBuffer = fs.readFileSync(defaultAvatarPath);

    let imageBuffer = defaultAvatarBuffer;
    const imageUrl = metadata.node?.max_res_url;

    if (imageUrl) {
        const downloadResult = await fetch(imageUrl);
        if (downloadResult.ok) {
            imageBuffer = Buffer.from(await downloadResult.arrayBuffer());
        }
    }

    const buffer = write(imageBuffer, JSON.stringify(characterCard));
    const fileName = `${sanitize(characterCard.data.name || 'character') || 'character'}.png`;
    const fileType = 'image/png';

    return { buffer, fileName, fileType };
}

async function downloadPygmalionCharacter(id: string): Promise<DownloadedContent> {
    const result = await fetch(`https://server.pygmalion.chat/api/export/character/${id}/v2`);

    if (!result.ok) {
        const text = await result.text();
        console.error('Pygsite returned error', result.status, text);
        throw new Error('Failed to download character');
    }

    const jsonData = (await result.json()) as { character?: Record<string, any> };
    const characterData = jsonData?.character;

    if (!characterData || typeof characterData !== 'object') {
        console.error('Pygsite returned invalid character data', jsonData);
        throw new Error('Failed to download character');
    }

    try {
        const avatarUrl = characterData?.data?.avatar;

        if (!avatarUrl || typeof avatarUrl !== 'string') {
            console.error('Pygsite character does not have an avatar', characterData);
            throw new Error('Failed to download avatar');
        }

        const avatarResult = await fetch(avatarUrl);
        const avatarBuffer = Buffer.from(await avatarResult.arrayBuffer());
        const cardBuffer = write(avatarBuffer, JSON.stringify(characterData));

        return {
            buffer: cardBuffer,
            fileName: `${sanitize(id) || 'character'}.png`,
            fileType: 'image/png',
        };
    } catch (e) {
        console.error('Failed to download avatar, using JSON instead', e);
        return {
            buffer: Buffer.from(JSON.stringify(jsonData)),
            fileName: `${sanitize(id) || 'character'}.json`,
            fileType: 'application/json',
        };
    }
}

function parseChubUrl(str: string): { id: string; type: 'character' | 'lorebook' } | null {
    const splitStr = str.split('/');
    let domainIndex = -1;

    splitStr.forEach((part, index) => {
        const lower = part.toLowerCase();
        if (
            lower === 'www.chub.ai' ||
            lower === 'chub.ai' ||
            lower === 'www.characterhub.org' ||
            lower === 'characterhub.org'
        ) {
            domainIndex = index;
        }
    });

    const cleanUrl = domainIndex !== -1 ? splitStr.slice(domainIndex + 1) : splitStr;
    const length = cleanUrl.length;

    if (length < 2) {
        return null;
    }

    const firstPart = cleanUrl[0].toLowerCase();

    if (firstPart === 'characters' || firstPart === 'lorebooks') {
        const type = firstPart === 'characters' ? 'character' : 'lorebook';
        const id = type === 'character' ? cleanUrl.slice(1).join('/') : cleanUrl.join('/');
        return { id, type };
    }

    if (length === 2) {
        return {
            id: cleanUrl.join('/'),
            type: 'character',
        };
    }

    return null;
}

async function downloadJannyCharacter(uuid: string): Promise<DownloadedContent> {
    const result = await fetch('https://api.jannyai.com/api/v1/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ characterId: uuid }),
    });

    if (result.ok) {
        const downloadResult = (await result.json()) as { status?: string; downloadUrl?: string };
        if (downloadResult.status === 'ok' && downloadResult.downloadUrl) {
            const imageResult = await fetch(downloadResult.downloadUrl);
            const buffer = Buffer.from(await imageResult.arrayBuffer());
            const fileName = `${sanitize(uuid) || 'character'}.png`;
            const fileType = imageResult.headers.get('content-type');

            return { buffer, fileName, fileType };
        }
        console.error('Janny failed to download', downloadResult);
    } else {
        console.error('Janny returned error', result.statusText, await result.text());
    }

    throw new Error('Failed to download character');
}

async function downloadAICCCharacter(id: string): Promise<DownloadedContent> {
    const apiURL = `https://aicharactercards.com/wp-json/pngapi/v1/image/${id}`;
    try {
        const response = await fetch(apiURL);
        if (!response.ok) {
            throw new Error(`Failed to download character: ${response.statusText}`);
        }

        const contentType = response.headers.get('content-type') || 'image/png';
        const buffer = Buffer.from(await response.arrayBuffer());
        const fileName = `${sanitize(id) || 'character'}.png`;

        return {
            buffer,
            fileName,
            fileType: contentType,
        };
    } catch (error) {
        console.error('Error downloading character:', error);
        throw error;
    }
}

function parseAICC(url: string): string | null {
    try {
        if (isValidUrl(url)) {
            const urlObj = new URL(url);
            const parts = urlObj.pathname.split('/').filter(Boolean);
            if (parts.length >= 2) {
                return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
            }
        } else {
            const parts = url.split('/').filter(Boolean);
            if (parts.length >= 2) {
                return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
            }
        }
    } catch (e) {
        console.error('Error parsing AICC URL:', e);
    }
    return null;
}

async function downloadGenericPng(url: string): Promise<DownloadedContent | null> {
    try {
        const result = await fetch(url);

        if (result.ok) {
            const buffer = Buffer.from(await result.arrayBuffer());
            let fileName = sanitize(result.url.split('?')[0].split('/').at(-1) || 'character');
            const contentType = result.headers.get('content-type') || 'image/png';

            if (contentType === 'image/png') {
                const ext = fileName.match(/\.(\w+)$/);
                if (!ext) {
                    fileName += '.png';
                }
            }

            return {
                buffer,
                fileName,
                fileType: contentType,
            };
        }
    } catch (error) {
        console.error('Error downloading file: ', error);
        throw error;
    }
    return null;
}

function parseRisuUrl(url: string): string | null {
    const pattern = /^https?:\/\/realm\.risuai\.net\/character\/([a-f0-9-]+)\/?$/i;
    const match = url.match(pattern);
    return match ? match[1] : null;
}

async function downloadRisuCharacter(uuid: string): Promise<DownloadedContent> {
    const result = await fetch(`https://realm.risuai.net/api/v1/download/png-v3/${uuid}?non_commercial=true`);

    if (!result.ok) {
        const text = await result.text();
        console.error('RisuAI returned error', result.statusText, text);
        throw new Error('Failed to download character');
    }

    const buffer = Buffer.from(await result.arrayBuffer());
    const fileName = `${sanitize(uuid) || 'character'}.png`;
    const fileType = 'image/png';

    return { buffer, fileName, fileType };
}

function isPerchanceUUID(uuid: string): boolean {
    if (!uuid) {
        return false;
    }
    const uuidRegex = /^\w+~[a-f0-9]{32}\.gz$/;
    return uuidRegex.test(uuid);
}

function parsePerchanceSlug(url: string): string {
    return url?.split('~')[1] || '';
}

async function downloadPerchanceCharacter(slug: string): Promise<DownloadedContent | null> {
    const perchanceBaseURL = 'https://user.uploads.dev/file';

    try {
        const charURL = `${perchanceBaseURL}/${slug}`;
        console.log('Downloading Perchance character from URL:', charURL);
        const result = await fetch(charURL, {
            headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
        });

        if (result.ok) {
            const perchanceChar = await extractPerchanceCharacterFromGz(result);
            const avatarUrl = typeof perchanceChar.avatar?.url === 'string' ? perchanceChar.avatar.url : '';
            const isAvatarBase64 = avatarUrl.startsWith('data:image/');

            const charData = {
                name: perchanceChar.name || 'Unnamed Perchance Character',
                first_mes: '',
                tags: [],
                description: perchanceChar.roleInstruction || '',
                creator: perchanceChar.metaTitle || '',
                creator_notes: perchanceChar.metaDescription || '',
                alternate_greetings: [],
                character_version: '',
                mes_example: '',
                post_history_instructions: '',
                system_prompt: '',
                scenario: '',
                personality: perchanceChar.reminderMessage || '',
                extensions: {
                    perchance_data: {
                        slug,
                        char_url: charURL,
                        uuid: perchanceChar.uuid || null,
                        avatar_url: isAvatarBase64 ? null : avatarUrl || null,
                        folder_path: perchanceChar.folderPath || null,
                        folder_name: perchanceChar.folderName || null,
                        custom_data: perchanceChar.customData || {},
                    },
                },
            };

            const avatarBuffer = await fetchPerchanceAvatar(avatarUrl, isAvatarBase64);

            const buffer = write(
                avatarBuffer,
                JSON.stringify({
                    spec: 'chara_card_v2',
                    spec_version: '2.0',
                    data: charData,
                }),
            );

            const fileName = `${sanitize(String(charData.name)) || 'character'}.png`;
            const fileType = 'image/png';

            return { buffer, fileName, fileType };
        }
    } catch (error) {
        console.error('Error downloading character:', error);
        throw error;
    }
    return null;
}

async function extractPerchanceCharacterFromGz(result: globalThis.Response): Promise<Record<string, any>> {
    const compressedBuffer = await result.arrayBuffer();
    const decompressedBuffer = zlib.gunzipSync(compressedBuffer);

    if (!decompressedBuffer || decompressedBuffer.length === 0) {
        console.error('Perchance character data is empty or invalid');
        throw new Error('Failed to download character: Invalid Perchance character data');
    }

    const perchanceCharData = JSON.parse(decompressedBuffer.toString()) as { addCharacter?: Record<string, any> };

    if (!perchanceCharData?.addCharacter) {
        console.error('Perchance character data is missing addCharacter field', perchanceCharData);
        throw new Error('Failed to download character: Invalid Perchance character data');
    }

    return perchanceCharData.addCharacter;
}

async function fetchPerchanceAvatar(avatarUrl: string, isAvatarBase64: boolean): Promise<Buffer> {
    const defaultAvatarPath = path.join(serverDirectory, DEFAULT_AVATAR_PATH);
    const defaultAvatarBuffer = fs.readFileSync(defaultAvatarPath);

    if (!avatarUrl || (!isAvatarBase64 && !isValidUrl(avatarUrl))) {
        console.warn(
            'Perchance character does not have an avatar, it is not base64, or it is an invalid url, using default avatar',
        );
        return defaultAvatarBuffer;
    }

    if (isAvatarBase64) {
        const isPng = avatarUrl.startsWith('data:image/png;base64,');
        const base64 = avatarUrl.split(',')[1] ?? '';
        const buffer = Buffer.from(base64, 'base64');

        if (isPng) {
            return buffer;
        }
        console.debug('Perchance character avatar is not PNG, converting to PNG...');
        return await Jimp.read(buffer).then((image) => image.getBuffer(JimpMime.png));
    }

    console.log('Fetching Perchance avatar from URL:', avatarUrl);
    const avatarResponse = await fetch(avatarUrl, { headers: { 'User-Agent': USER_AGENT } });

    if (avatarResponse.ok) {
        const avatarContentType = avatarResponse.headers.get('content-type');
        const avatarBuffer = Buffer.from(await avatarResponse.arrayBuffer());

        if (avatarContentType === 'image/png') {
            return avatarBuffer;
        }
        console.debug(`Perchance character avatar is not PNG: ${avatarContentType}. Converting to PNG...`);
        return await Jimp.read(avatarBuffer).then((image) => image.getBuffer(JimpMime.png));
    }

    console.error('Failed to fetch Perchance avatar:', avatarResponse.statusText);
    if (matchesDomain(getHostFromUrl(avatarUrl), 'user-uploads.perchance.org')) {
        console.warn(
            'Files from https://user-uploads.perchance.org are sometimes blocked by CloudFlare, try reuploading it in https://perchance.org/upload to get the new link from https://user-uploads.dev instead.',
        );
    }

    console.warn('You can also download the avatar manually and assign it to the character:', avatarUrl);
    return defaultAvatarBuffer;
}

function getUuidFromUrl(url: string): string | null {
    const uuidRegex = /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/;
    const matches = url.match(uuidRegex);
    return matches ? matches[0] : null;
}

/**
 * Extracts the hostname of a URL instead of performing raw substring searches.
 */
export function getHostFromUrl(url: string): string {
    try {
        const urlObj = new URL(url);
        return urlObj.hostname;
    } catch {
        return '';
    }
}

/**
 * Checks if a host is in the configured generic import domain whitelist.
 */
export function isHostWhitelisted(host: string): boolean {
    const whitelist = getConfigValue<string[]>('whitelistImportDomains', []);
    return Array.isArray(whitelist) && whitelist.includes(host);
}

export const router = express.Router();

router.post(
    '/importURL',
    asyncHandler(async (request, response) => {
        if (!request.body?.url || typeof request.body.url !== 'string') {
            return response.sendStatus(400);
        }

        try {
            const url = request.body.url;
            const host = getHostFromUrl(url);
            let result: DownloadedContent | null = null;
            let type: string | undefined;

            const isChub = matchesDomain(host, 'chub.ai') || matchesDomain(host, 'characterhub.org');
            const isJannnyContent =
                matchesDomain(host, 'janitorai.com') ||
                matchesDomain(host, 'janitorai.me') ||
                matchesDomain(host, 'jannyai.com') ||
                matchesDomain(host, 'jannyai.me');
            const isPygmalionContent = matchesDomain(host, 'pygmalion.chat');
            const isAICharacterCardsContent = matchesDomain(host, 'aicharactercards.com');
            const isRisu = matchesDomain(host, 'realm.risuai.net');
            const isPerchance = matchesDomain(host, 'perchance.org');
            const isGeneric = isHostWhitelisted(host);

            if (isPygmalionContent) {
                const uuid = getUuidFromUrl(url);
                if (!uuid) {
                    return response.sendStatus(404);
                }

                type = 'character';
                result = await downloadPygmalionCharacter(uuid);
            } else if (isJannnyContent) {
                const uuid = getUuidFromUrl(url);
                if (!uuid) {
                    return response.sendStatus(404);
                }

                type = 'character';
                result = await downloadJannyCharacter(uuid);
            } else if (isAICharacterCardsContent) {
                const AICCParsed = parseAICC(url);
                if (!AICCParsed) {
                    return response.sendStatus(404);
                }
                type = 'character';
                result = await downloadAICCCharacter(AICCParsed);
            } else if (isChub) {
                const chubParsed = parseChubUrl(url);
                type = chubParsed?.type;

                if (chubParsed?.type === 'character') {
                    console.info('Downloading chub character:', chubParsed.id);
                    result = await downloadChubCharacter(chubParsed.id);
                } else if (chubParsed?.type === 'lorebook') {
                    console.info('Downloading chub lorebook:', chubParsed.id);
                    result = await downloadChubLorebook(chubParsed.id);
                } else {
                    return response.sendStatus(404);
                }
            } else if (isRisu) {
                const uuid = parseRisuUrl(url);
                if (!uuid) {
                    return response.sendStatus(404);
                }

                type = 'character';
                result = await downloadRisuCharacter(uuid);
            } else if (isPerchance) {
                const perchanceSlug = parsePerchanceSlug(url);
                if (!perchanceSlug) {
                    return response.sendStatus(404);
                }
                type = 'character';
                result = await downloadPerchanceCharacter(perchanceSlug);
            } else if (isGeneric) {
                console.info('Downloading from generic url:', url);
                type = 'character';
                result = await downloadGenericPng(url);
            } else {
                console.error(
                    `Received an import for "${host}", but site is not whitelisted. This domain must be added to the config key "whitelistImportDomains" to allow import from this source.`,
                );
                return response.sendStatus(404);
            }

            if (!result) {
                return response.sendStatus(404);
            }

            if (result.fileType) response.set('Content-Type', result.fileType);
            response.set(
                'Content-Disposition',
                `attachment; filename="${sanitizeContentDispositionFilename(result.fileName)}"`,
            );
            if (type) response.set('X-Custom-Content-Type', type);
            return response.send(result.buffer);
        } catch (error) {
            console.error('Importing custom content failed', error);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/importUUID',
    asyncHandler(async (request, response) => {
        if (!request.body?.url || typeof request.body.url !== 'string') {
            return response.sendStatus(400);
        }

        try {
            const uuid = request.body.url;
            let result: DownloadedContent | null = null;

            const isJannny = uuid.includes('_character');
            const isPygmalion = !isJannny && uuid.length === 36;
            const isAICC = uuid.startsWith('AICC/');
            const isPerchance = isPerchanceUUID(uuid);
            const uuidType = uuid.includes('lorebook') ? 'lorebook' : 'character';

            if (isPygmalion) {
                console.info('Downloading Pygmalion character:', uuid);
                result = await downloadPygmalionCharacter(uuid);
            } else if (isJannny) {
                const janitorId = uuid.split('_')[0];
                console.info('Downloading Janitor character:', janitorId);
                result = await downloadJannyCharacter(janitorId);
            } else if (isAICC) {
                const [, author, card] = uuid.split('/');
                console.info('Downloading AICC character:', `${author}/${card}`);
                result = await downloadAICCCharacter(`${author}/${card}`);
            } else if (isPerchance) {
                console.info('Downloading Perchance character:', uuid);
                const parsedUuid = parsePerchanceSlug(uuid);
                result = await downloadPerchanceCharacter(parsedUuid);
            } else if (uuidType === 'character') {
                console.info('Downloading chub character:', uuid);
                result = await downloadChubCharacter(uuid);
            } else if (uuidType === 'lorebook') {
                console.info('Downloading chub lorebook:', uuid);
                result = await downloadChubLorebook(uuid);
            } else {
                return response.sendStatus(404);
            }

            if (!result) {
                throw new Error('Failed to download content');
            }

            if (result.fileType) response.set('Content-Type', result.fileType);
            response.set(
                'Content-Disposition',
                `attachment; filename="${sanitizeContentDispositionFilename(result.fileName)}"`,
            );
            response.set('X-Custom-Content-Type', uuidType);
            return response.send(result.buffer);
        } catch (error) {
            console.error('Importing custom content failed', error);
            return response.sendStatus(500);
        }
    }),
);
