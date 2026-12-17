/// <reference types="multer" />
import { Buffer } from 'node:buffer';
import fs, { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import _ from 'lodash';
import mime from 'mime-types';
import storage, { type LocalStorage } from 'node-persist';
import sanitize from 'sanitize-filename';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import yaml from 'yaml';
import type { UserDirectoryList } from '../../shared/types.js';
import { ByafParser } from '../core/byaf.js';
import { parse, read, write } from '../core/character-card-parser.js';
import { CharXParser, persistCharXAssets } from '../core/charx.js';
import { AVATAR_HEIGHT, AVATAR_WIDTH, DEFAULT_AVATAR_PATH } from '../core/constants.js';
import { Jimp, JimpMime } from '../core/jimp.js';
import { TavernCardValidator } from '../core/tavern-card-validator.js';
import { getUserDirectories } from '../core/users.js';
import {
    asyncHandler,
    clientRelativePath,
    deepMerge,
    getArrayBufferSlice,
    getConfigValue,
    getUniqueName,
    humanizedDateTime,
    MemoryLimitedMap,
    mutateJsonString,
    sanitizeSafeCharacterReplacements,
    tryParse,
} from '../core/util.js';
import cacheBuster from '../middleware/cacheBuster.js';
import validateAvatarUrlMiddleware, {
    forbiddenRegExp,
    getFileNameValidationFunction,
} from '../middleware/validateFileName.js';
import { getChatInfo } from './chats.js';
import { importRisuSprites } from './sprites.js';
import { invalidateThumbnail } from './thumbnails.js';
import { readWorldInfoFile } from './worldinfo.js';

export interface AvatarCrop {
    x: number;
    y: number;
    width: number;
    height: number;
    want_resize?: boolean;
}

export type Crop = AvatarCrop;

// With 100 MB limit it would take roughly 3000 characters to reach this limit
const memoryCacheCapacity = getConfigValue<string | number>('performance.memoryCacheCapacity', '100mb');
const memoryCache = new MemoryLimitedMap(memoryCacheCapacity);
// Some Android devices require tighter memory management
const isAndroid = process.platform === 'android';
// Use shallow character data for the character list
const useShallowCharacters = !!getConfigValue('performance.lazyLoadCharacters', false, 'boolean');
const useDiskCache = !!getConfigValue('performance.useDiskCache', true, 'boolean');

/** Concurrency cap for async character library scanning in POST /all to avoid EMFILE */
const ALL_CHARACTERS_CONCURRENCY = 32;

function tryUnlinkSync(filePath: string | null): void {
    if (!filePath) {
        return;
    }
    if (fs.existsSync(filePath)) {
        try {
            fs.unlinkSync(filePath);
        } catch {
            // ignore cleanup errors
        }
    }
}

function parseCropQuery(raw: unknown): AvatarCrop | undefined {
    if (typeof raw !== 'string') {
        return undefined;
    }
    return tryParse<AvatarCrop>(raw);
}

class DiskCache {
    static readonly DIRECTORY = 'characters';
    static readonly SYNC_INTERVAL = 5 * 60 * 1000;

    #instance: LocalStorage | undefined;
    #syncInterval: NodeJS.Timeout | undefined;

    /**
     * Queue of user handles to sync.
     */
    readonly syncQueue = new Set<string>();

    /**
     * Path to the cache directory.
     */
    get cachePath(): string {
        return path.join(globalThis.DATA_ROOT, '_cache', DiskCache.DIRECTORY);
    }

    /**
     * Returns the list of hashed keys in the cache.
     */
    get hashedKeys(): string[] {
        return fs.readdirSync(this.cachePath);
    }

    /**
     * Processes the synchronization queue.
     */
    async #syncCacheEntries(): Promise<void> {
        try {
            if (!useDiskCache || this.syncQueue.size === 0) {
                return;
            }

            const directories = [...this.syncQueue].map((entry) => getUserDirectories(entry));
            this.syncQueue.clear();

            await this.verify(directories);
        } catch (error) {
            console.error('Error while synchronizing cache entries:', error);
        }
    }

    /**
     * Gets the disk cache instance.
     */
    async instance(): Promise<LocalStorage> {
        if (this.#instance) {
            return this.#instance;
        }

        const options: storage.InitOptions & { maxFileDescriptors?: number } = {
            dir: this.cachePath,
            ttl: false,
            forgiveParseErrors: true,
            expiredInterval: 0,
            maxFileDescriptors: 100,
        };
        this.#instance = storage.create(options);
        await this.#instance.init();
        this.#syncInterval = setInterval(this.#syncCacheEntries.bind(this), DiskCache.SYNC_INTERVAL);
        return this.#instance;
    }

    /**
     * Verifies disk cache size and prunes it if necessary.
     */
    async verify(directoriesList: UserDirectoryList[]): Promise<void> {
        try {
            if (!useDiskCache) {
                return;
            }

            const cache = await this.instance();
            const validKeys = new Set<string>();
            for (const dir of directoriesList) {
                let files: fs.Dirent[];
                try {
                    files = await fsPromises.readdir(dir.characters, { withFileTypes: true });
                } catch {
                    continue;
                }
                for (const file of files.filter((f) => f.isFile() && path.extname(f.name) === '.png')) {
                    const filePath = path.join(dir.characters, file.name);
                    const cacheKey = await getCacheKeyAsync(filePath);
                    validKeys.add(path.parse(cache.getDatumPath(cacheKey)).base);
                }
            }
            for (const key of this.hashedKeys) {
                if (!validKeys.has(key)) {
                    await cache.removeItem(key);
                }
            }
        } catch (error) {
            console.error('Error while verifying disk cache:', error);
        }
    }

    dispose(): void {
        if (this.#syncInterval) {
            clearInterval(this.#syncInterval);
        }
    }
}

export const diskCache = new DiskCache();

/**
 * Gets the cache key for the specified image file asynchronously.
 */
async function getCacheKeyAsync(inputFile: string, knownStat?: fs.Stats): Promise<string> {
    if (knownStat) {
        return `${inputFile}-${knownStat.mtimeMs}`;
    }
    try {
        const stat = await fsPromises.stat(inputFile);
        return `${inputFile}-${stat.mtimeMs}`;
    } catch {
        return inputFile;
    }
}

/**
 * Reads the character card from the specified image file.
 */
async function readCharacterData(
    inputFile: string,
    inputFormat = 'png',
    knownStat?: fs.Stats,
): Promise<string | undefined> {
    const cacheKey = await getCacheKeyAsync(inputFile, knownStat);
    if (memoryCache.has(cacheKey)) {
        return memoryCache.get(cacheKey);
    }
    if (useDiskCache) {
        try {
            const cache = await diskCache.instance();
            const cachedData = (await cache.getItem(cacheKey)) as string | undefined;
            if (cachedData) {
                return cachedData;
            }
        } catch (error) {
            console.warn('Error while reading from disk cache:', error);
        }
    }

    const result = await parse(inputFile, inputFormat);
    if (!isAndroid) {
        memoryCache.set(cacheKey, result);
    }
    if (useDiskCache) {
        try {
            const cache = await diskCache.instance();
            await cache.setItem(cacheKey, result);
        } catch (error) {
            console.warn('Error while writing to disk cache:', error);
        }
    }
    return result;
}

/**
 * Writes the character card to the specified image file.
 */
async function writeCharacterData(
    inputFile: string | Buffer,
    data: string,
    outputFile: string,
    request: Request,
    crop?: AvatarCrop,
): Promise<boolean> {
    try {
        // Reset the cache
        for (const key of memoryCache.keys()) {
            if (Buffer.isBuffer(inputFile)) {
                break;
            }
            if (key.startsWith(inputFile)) {
                memoryCache.delete(key);
                break;
            }
        }
        if (useDiskCache && !Buffer.isBuffer(inputFile)) {
            diskCache.syncQueue.add(request.user.profile.handle);
        }

        async function getInputImage(): Promise<Buffer> {
            try {
                if (Buffer.isBuffer(inputFile)) {
                    return await parseImageBuffer(inputFile, crop);
                }

                return await tryReadImage(inputFile, crop);
            } catch (error) {
                const message = Buffer.isBuffer(inputFile)
                    ? 'Failed to read image buffer.'
                    : `Failed to read image: ${inputFile}.`;
                console.warn(message, 'Using a fallback image.', error);
                return await fsPromises.readFile(DEFAULT_AVATAR_PATH);
            }
        }

        const inputImage = await getInputImage();

        // Get the chunks
        const outputImage = write(inputImage, data);
        const outputImagePath = path.join(request.user.directories.characters, `${outputFile}.png`);

        writeFileAtomicSync(outputImagePath, outputImage);
        return true;
    } catch (err) {
        console.error(err);
        return false;
    }
}

/**
 * Applies avatar crop and resize operations to an image.
 */
export async function applyAvatarCropResize(jimp: unknown, crop?: AvatarCrop): Promise<Buffer> {
    if (!(jimp instanceof Jimp)) {
        throw new TypeError('Expected a Jimp instance');
    }

    const image = jimp as InstanceType<typeof Jimp>;
    let finalWidth = image.bitmap.width;
    let finalHeight = image.bitmap.height;

    // Apply crop if defined
    if (
        crop &&
        typeof crop === 'object' &&
        [crop.x, crop.y, crop.width, crop.height].every((x) => typeof x === 'number')
    ) {
        image.crop({ x: crop.x, y: crop.y, w: crop.width, h: crop.height });
        // Apply standard resize if requested
        if (crop.want_resize) {
            finalWidth = AVATAR_WIDTH;
            finalHeight = AVATAR_HEIGHT;
        } else {
            finalWidth = crop.width;
            finalHeight = crop.height;
        }
    }

    image.cover({ w: finalWidth, h: finalHeight });
    return await image.getBuffer(JimpMime.png);
}

/**
 * Parses an image buffer and applies crop if defined.
 */
async function parseImageBuffer(buffer: Buffer, crop?: AvatarCrop): Promise<Buffer> {
    const image = await Jimp.fromBuffer(buffer);
    return await applyAvatarCropResize(image, crop);
}

/**
 * Reads an image file and applies crop if defined.
 */
async function tryReadImage(imgPath: string, crop?: AvatarCrop): Promise<Buffer> {
    try {
        const rawImg = await Jimp.read(imgPath);
        return await applyAvatarCropResize(rawImg, crop);
    } catch (error) {
        // If it's an unsupported type of image (APNG) - just read the file as buffer
        console.error(`Failed to read image: ${imgPath}`, error);
        return await fsPromises.readFile(imgPath);
    }
}

/**
 * Calculates the total chat size and latest modification time for a given character directory asynchronously.
 */
const calculateChatSize = async (charDir: string): Promise<{ chatSize: number; dateLastChat: number }> => {
    let chatSize = 0;
    let dateLastChat = 0;

    let chats: string[];
    try {
        chats = await fsPromises.readdir(charDir);
    } catch (err: any) {
        if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') {
            return { chatSize, dateLastChat };
        }
        throw err;
    }

    if (chats.length > 0) {
        const stats = await Promise.all(
            chats.map(async (chat) => {
                try {
                    return await fsPromises.stat(path.join(charDir, chat));
                } catch {
                    return null;
                }
            }),
        );
        for (const chatStat of stats) {
            if (chatStat) {
                chatSize += chatStat.size;
                dateLastChat = Math.max(dateLastChat, chatStat.mtimeMs);
            }
        }
    }

    return { chatSize, dateLastChat };
};

// Calculate the total string length of the data object
const calculateDataSize = (data: unknown): number => {
    return typeof data === 'object' && data !== null
        ? Object.values(data).reduce((acc: number, val) => acc + String(val).length, 0)
        : 0;
};

/**
 * Only get fields that are used to display the character list.
 */
const toShallow = (character: Record<string, any>): { shallow: true; [key: string]: any } => {
    return {
        shallow: true,
        name: character.name,
        avatar: character.avatar,
        chat: character.chat,
        fav: character.fav,
        date_added: character.date_added,
        create_date: character.create_date,
        date_last_chat: character.date_last_chat,
        chat_size: character.chat_size,
        data_size: character.data_size,
        tags: character.tags,
        data: {
            name: _.get(character, 'data.name', ''),
            character_version: _.get(character, 'data.character_version', ''),
            creator: _.get(character, 'data.creator', ''),
            creator_notes: _.get(character, 'data.creator_notes', ''),
            tags: _.get(character, 'data.tags', []),
            extensions: {
                fav: _.get(character, 'data.extensions.fav', false),
                world: _.get(character, 'data.extensions.world', ''),
            },
        },
    };
};

/**
 * Processes a given character, reading its data and calculating its statistics asynchronously.
 */
const processCharacter = async (
    item: string,
    directories: UserDirectoryList,
    { shallow }: { shallow: boolean },
): Promise<Record<string, any>> => {
    try {
        const imgFile = path.join(directories.characters, item);
        const charStat = await fsPromises.stat(imgFile);
        const imgData = await readCharacterData(imgFile, 'png', charStat);
        if (imgData === undefined) {
            throw new Error('Failed to read character file');
        }

        const jsonObject = getCharaCardV2(JSON.parse(imgData), directories, false);
        jsonObject.avatar = item;
        const character = jsonObject;
        character.json_data = imgData;
        character.date_added = charStat.ctimeMs;
        character.create_date = jsonObject.create_date || new Date(Math.round(charStat.ctimeMs)).toISOString();
        const chatsDirectory = path.join(directories.chats, item.replace('.png', ''));

        const { chatSize, dateLastChat } = await calculateChatSize(chatsDirectory);
        character.chat_size = chatSize;
        character.date_last_chat = dateLastChat;
        character.data_size = calculateDataSize(jsonObject?.data);
        return shallow ? toShallow(character) : character;
    } catch (err) {
        console.error(`Could not process character: ${item}`);

        if (err instanceof SyntaxError) {
            console.error(`${item} does not contain a valid JSON object.`);
        } else {
            console.error('An unexpected error occurred: ', err);
        }

        return {
            date_added: 0,
            date_last_chat: 0,
            chat_size: 0,
        };
    }
};

/**
 * Convert a character object to Spec V2 format.
 */
function getCharaCardV2(
    jsonObject: Record<string, any>,
    directories: UserDirectoryList,
    hoistDate = true,
): Record<string, any> {
    if (jsonObject.spec === undefined) {
        const converted = convertToV2(jsonObject, directories);

        if (hoistDate && !converted.create_date) {
            converted.create_date = new Date().toISOString();
        }
        return converted;
    }
    return readFromV2(jsonObject);
}

/**
 * Convert a character object to Spec V2 format.
 */
function convertToV2(char: Record<string, any>, directories: UserDirectoryList): Record<string, any> {
    // Simulate incoming data from frontend form
    const result = charaFormatData(
        {
            json_data: JSON.stringify(char),
            ch_name: char.name,
            description: char.description,
            personality: char.personality,
            scenario: char.scenario,
            first_mes: char.first_mes,
            mes_example: char.mes_example,
            creator_notes: char.creatorcomment,
            talkativeness: char.talkativeness,
            fav: char.fav,
            creator: char.creator,
            tags: char.tags,
            depth_prompt_prompt: char.depth_prompt_prompt,
            depth_prompt_depth: char.depth_prompt_depth,
            depth_prompt_role: char.depth_prompt_role,
        },
        directories,
    );

    result.chat = char.chat ?? `${char.name} - ${humanizedDateTime()}`;
    result.create_date = char.create_date;

    return result;
}

/**
 * Removes fields that are not meant to be shared.
 */
function unsetPrivateFields(char: Record<string, any>): void {
    _.set(char, 'fav', false);
    _.set(char, 'data.extensions.fav', false);
    _.unset(char, 'chat');
}

function readFromV2(char: Record<string, any>): Record<string, any> {
    if (_.isUndefined(char.data)) {
        console.warn(`Char ${char.name} has Spec v2 data missing`);
        return char;
    }

    // If 'json_data' was already saved, don't let it propagate
    _.unset(char, 'json_data');

    const fieldMappings: Record<string, string> = {
        name: 'name',
        description: 'description',
        personality: 'personality',
        scenario: 'scenario',
        first_mes: 'first_mes',
        mes_example: 'mes_example',
        talkativeness: 'extensions.talkativeness',
        fav: 'extensions.fav',
        tags: 'tags',
    };

    for (const [charField, v2Path] of Object.entries(fieldMappings)) {
        const v2Value = _.get(char.data, v2Path);
        if (_.isUndefined(v2Value)) {
            let defaultValue: unknown;

            // Backfill default values for missing ST extension fields
            if (v2Path === 'extensions.talkativeness') {
                defaultValue = 0.5;
            }

            if (v2Path === 'extensions.fav') {
                defaultValue = false;
            }

            if (!_.isUndefined(defaultValue)) {
                char[charField] = defaultValue;
            } else {
                console.warn(`Char ${char.name} has Spec v2 data missing for unknown field: ${charField}`);
                continue;
            }
        }
        if (!_.isUndefined(char[charField]) && !_.isUndefined(v2Value) && String(char[charField]) !== String(v2Value)) {
            console.warn(
                `Char ${char.name} has Spec v2 data mismatch with Spec v1 for field: ${charField}`,
                char[charField],
                v2Value,
            );
        }
        char[charField] = v2Value;
    }

    char.chat = char.chat ?? `${char.name} - ${humanizedDateTime()}`;

    return char;
}

function getAlternateGreetings(input: Record<string, any>): string[] {
    if (Array.isArray(input.alternate_greetings)) return input.alternate_greetings;
    if (typeof input.alternate_greetings === 'string') return [input.alternate_greetings];
    return [];
}

/**
 * Format character data to Spec V2 format.
 */
function charaFormatData(data: Record<string, any>, directories: UserDirectoryList): Record<string, any> {
    // This is supposed to save all the foreign keys that ST doesn't care about
    const char: Record<string, any> = (typeof data.json_data === 'string' ? tryParse(data.json_data) : null) || {};

    // Prevent erroneous 'json_data' recursive saving
    _.unset(char, 'json_data');

    const parsedTags =
        typeof data.tags === 'string'
            ? data.tags
                  .split(',')
                  .map((x) => x.trim())
                  .filter(Boolean)
            : data.tags || [];

    // Spec V1 fields
    _.set(char, 'name', data.ch_name);
    _.set(char, 'description', data.description || '');
    _.set(char, 'personality', data.personality || '');
    _.set(char, 'scenario', data.scenario || '');
    _.set(char, 'first_mes', data.first_mes || '');
    _.set(char, 'mes_example', data.mes_example || '');

    // Old ST extension fields (for backward compatibility, will be deprecated)
    _.set(char, 'creatorcomment', data.creator_notes || '');
    _.set(char, 'avatar', 'none');
    _.set(char, 'chat', `${data.ch_name} - ${humanizedDateTime()}`);
    _.set(char, 'talkativeness', data.talkativeness || 0.5);
    _.set(char, 'fav', data.fav === true || data.fav === 'true');
    _.set(char, 'tags', parsedTags);

    // Spec V2 fields
    _.set(char, 'spec', 'chara_card_v2');
    _.set(char, 'spec_version', '2.0');
    _.set(char, 'data.name', data.ch_name);
    _.set(char, 'data.description', data.description || '');
    _.set(char, 'data.personality', data.personality || '');
    _.set(char, 'data.scenario', data.scenario || '');
    _.set(char, 'data.first_mes', data.first_mes || '');
    _.set(char, 'data.mes_example', data.mes_example || '');

    // New V2 fields
    _.set(char, 'data.creator_notes', data.creator_notes || '');
    _.set(char, 'data.system_prompt', data.system_prompt || '');
    _.set(char, 'data.post_history_instructions', data.post_history_instructions || '');
    _.set(char, 'data.tags', parsedTags);
    _.set(char, 'data.creator', data.creator || '');
    _.set(char, 'data.character_version', data.character_version || '');
    _.set(char, 'data.alternate_greetings', getAlternateGreetings(data));

    // ST extension fields to V2 object
    _.set(char, 'data.extensions.talkativeness', data.talkativeness || 0.5);
    _.set(char, 'data.extensions.fav', data.fav === true || data.fav === 'true');
    _.set(char, 'data.extensions.world', data.world || '');

    // Spec extension: depth prompt
    const depth_default = 4;
    const role_default = 'system';
    const depth_value = !Number.isNaN(Number(data.depth_prompt_depth))
        ? Number(data.depth_prompt_depth)
        : depth_default;
    const role_value = data.depth_prompt_role ?? role_default;
    _.set(char, 'data.extensions.depth_prompt.prompt', data.depth_prompt_prompt ?? '');
    _.set(char, 'data.extensions.depth_prompt.depth', depth_value);
    _.set(char, 'data.extensions.depth_prompt.role', role_value);

    if (data.world) {
        try {
            const file = readWorldInfoFile(directories, data.world, false);

            // File was imported - save it to the character book
            if (file?.originalData) {
                _.set(char, 'data.character_book', file.originalData);
            }

            // File was not imported - convert the world info to the character book
            if (file?.entries) {
                _.set(char, 'data.character_book', convertWorldInfoToCharacterBook(data.world, file.entries));
            }
        } catch {
            console.warn(`Failed to read world info file: ${data.world}. Character book will not be available.`);
        }
    }

    if (data.extensions) {
        try {
            const extensions = JSON.parse(data.extensions);
            // Deep merge the extensions object
            _.set(char, 'data.extensions', deepMerge(char.data.extensions, extensions));
        } catch {
            console.warn(`Failed to parse extensions JSON: ${data.extensions}`);
        }
    }

    return char;
}

function convertWorldInfoToCharacterBook(
    name: string,
    entries: Record<string, any>,
): { entries: Record<string, unknown>[]; name: string } {
    const result: { entries: Record<string, unknown>[]; name: string } = { entries: [], name };

    for (const index in entries) {
        const entry = entries[index];

        const originalEntry = {
            id: entry.uid,
            keys: entry.key,
            secondary_keys: entry.keysecondary,
            comment: entry.comment,
            content: entry.content,
            constant: entry.constant,
            selective: entry.selective,
            insertion_order: entry.order,
            enabled: !entry.disable,
            position: entry.position === 0 ? 'before_char' : 'after_char',
            use_regex: true, // ST keys are always regex
            extensions: {
                ...entry.extensions,
                position: entry.position,
                exclude_recursion: entry.excludeRecursion,
                display_index: entry.displayIndex,
                probability: entry.probability ?? null,
                useProbability: entry.useProbability ?? false,
                depth: entry.depth ?? 4,
                selectiveLogic: entry.selectiveLogic ?? 0,
                outlet_name: entry.outletName ?? '',
                group: entry.group ?? '',
                group_override: entry.groupOverride ?? false,
                group_weight: entry.groupWeight ?? null,
                prevent_recursion: entry.preventRecursion ?? false,
                delay_until_recursion: entry.delayUntilRecursion ?? false,
                scan_depth: entry.scanDepth ?? null,
                match_whole_words: entry.matchWholeWords ?? null,
                use_group_scoring: entry.useGroupScoring ?? false,
                case_sensitive: entry.caseSensitive ?? null,
                automation_id: entry.automationId ?? '',
                role: entry.role ?? 0,
                vectorized: entry.vectorized ?? false,
                sticky: entry.sticky ?? null,
                cooldown: entry.cooldown ?? null,
                delay: entry.delay ?? null,
                match_persona_description: entry.matchPersonaDescription ?? false,
                match_character_description: entry.matchCharacterDescription ?? false,
                match_character_personality: entry.matchCharacterPersonality ?? false,
                match_character_depth_prompt: entry.matchCharacterDepthPrompt ?? false,
                match_scenario: entry.matchScenario ?? false,
                match_creator_notes: entry.matchCreatorNotes ?? false,
                triggers: entry.triggers ?? [],
                ignore_budget: entry.ignoreBudget ?? false,
            },
        };

        result.entries.push(originalEntry);
    }

    return result;
}

interface ImportContext {
    request: Request;
    response: Response;
}

/**
 * Import a character from a YAML file.
 */
async function importFromYaml(uploadPath: string, context: ImportContext, preservedFileName?: string): Promise<string> {
    const fileText = fs.readFileSync(uploadPath, 'utf8');
    const yamlData = yaml.parse(fileText) as Record<string, any>;
    console.info('Importing from YAML');
    yamlData.name = sanitize(String(yamlData.name ?? ''));
    const fileName = preservedFileName || getPngName(yamlData.name, context.request.user.directories);
    const char = convertToV2(
        {
            name: yamlData.name,
            description: yamlData.context ?? '',
            first_mes: yamlData.greeting ?? '',
            create_date: new Date().toISOString(),
            chat: `${yamlData.name} - ${humanizedDateTime()}`,
            personality: '',
            creatorcomment: '',
            avatar: 'none',
            mes_example: '',
            scenario: '',
            talkativeness: 0.5,
            creator: '',
            tags: '',
        },
        context.request.user.directories,
    );
    const result = await writeCharacterData(DEFAULT_AVATAR_PATH, JSON.stringify(char), fileName, context.request);
    return result ? fileName : '';
}

/**
 * Imports a character card from CharX (ZIP) file.
 */
async function importFromCharX(
    uploadPath: string,
    { request }: ImportContext,
    preservedFileName?: string,
): Promise<string> {
    const fileBuffer = fs.readFileSync(uploadPath);
    // Create a properly-sized ArrayBuffer (Node's buffer pool can cause oversized .buffer)
    const data = getArrayBufferSlice(fileBuffer);

    const parser = new CharXParser(data);
    const { card, avatar, auxiliaryAssets, extractedBuffers } = await parser.parse();

    // Apply standard character transformations
    if (card.data?.name) {
        card.data.name = sanitize(card.data.name);
    }
    card.name = sanitize(card.data?.name || card.name);
    const processedCard = readFromV2(card);
    unsetPrivateFields(processedCard);
    processedCard.create_date = new Date().toISOString();

    const fileName = preservedFileName || getPngName(processedCard.name, request.user.directories);
    // Use the actual character name for asset folders, not the unique filename
    // ST's sprite system looks up by character name, not PNG filename
    const characterFolder = processedCard.name;

    if (auxiliaryAssets.length > 0) {
        try {
            const summary = persistCharXAssets(
                auxiliaryAssets,
                extractedBuffers,
                request.user.directories,
                characterFolder,
            );
            if (summary.sprites || summary.backgrounds || summary.misc) {
                console.log(
                    `CharX: Imported ${summary.sprites} sprite(s), ${summary.backgrounds} background(s), ${summary.misc} misc asset(s) for ${characterFolder}`,
                );
            }
        } catch (error) {
            console.warn(`CharX: Failed to persist auxiliary assets for ${characterFolder}`, error);
        }
    }

    const result = await writeCharacterData(avatar, JSON.stringify(processedCard), fileName, request);
    return result ? fileName : '';
}

async function importFromByaf(
    uploadPath: string,
    { request }: ImportContext,
    preservedFileName?: string,
): Promise<string> {
    const data = getArrayBufferSlice(await fsPromises.readFile(uploadPath));
    console.info('Importing from BYAF');

    const byafData = await new ByafParser(data).parse();
    const card = readFromV2(byafData.card);
    const fileName =
        preservedFileName ||
        getPngName(
            sanitize(byafData.character.displayName || card.name, { replacement: sanitizeSafeCharacterReplacements }),
            request.user.directories,
        );

    // Don't import chats and images if the character is being replaced or updated, instead of newly imported.
    if (!preservedFileName) {
        const createChatAsCurrentPersona = (scenario: Partial<ByafScenario>): string => {
            const chatName = sanitize(`${scenario.title || card.name} - ${humanizedDateTime()} imported.jsonl`, {
                replacement: sanitizeSafeCharacterReplacements,
            });
            const filePath = path.join(request.user.directories.chats, path.basename(fileName), chatName);
            const dir = path.dirname(filePath);
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            writeFileAtomicSync(
                filePath,
                ByafParser.getChatFromScenario(scenario, request.body.user_name, card.name, byafData.chatBackgrounds),
                'utf8',
            );
            console.log(`Created ${chatName} chat from BYAF import`);
            return chatName;
        };

        // Upload backgrounds
        for (const bg of byafData.chatBackgrounds) {
            const extension = path.extname(bg.paths?.[0] ?? '') || '.png';
            const baseName = `${path.basename(fileName)}_bg`;
            const filePath = path.join(request.user.directories.userImages, fileName);
            if (!fs.existsSync(filePath)) fs.mkdirSync(filePath, { recursive: true });
            const file = getUniqueName(baseName, (name) => fs.existsSync(path.join(filePath, `${name}${extension}`)));
            if (Buffer.isBuffer(bg.data)) {
                const newFile = `${file}${extension}`;
                writeFileAtomicSync(path.join(filePath, newFile), bg.data);
                bg.name = clientRelativePath(request.user.directories.root, path.join(filePath, newFile));
                console.log(`Created ${newFile} background from BYAF import`);
            }
        }

        const chats: string[] = [];
        // Create chats for each scenario
        if (Array.isArray(byafData.scenarios)) {
            for (const scenario of byafData.scenarios) {
                chats.push(createChatAsCurrentPersona(scenario));
            }
        }

        // Update the default chat if there are any so we open to an existing chat instead of creating a new one and opening that.
        if (chats.length > 0) {
            card.chat = path.basename(chats[0], path.extname(chats[0]));
        }

        // Save alternate icons for the character. They need a folder named after the character.
        const altImagesName = sanitize(card.name);
        for (const icon of altImagesName ? byafData.images.slice(1) : []) {
            const altImagesFolder = path.join(request.user.directories.characters, altImagesName);
            if (!fs.existsSync(altImagesFolder)) fs.mkdirSync(altImagesFolder, { recursive: true });
            const extension = path.extname(icon.filename) || '.png';
            const file = getUniqueName(
                `${sanitize(icon.label, { replacement: sanitizeSafeCharacterReplacements }) || 'alt'}`,
                (name) => fs.existsSync(path.join(altImagesFolder, `${name}${extension}`)),
            );
            if (Buffer.isBuffer(icon.image)) {
                writeFileAtomicSync(path.join(altImagesFolder, `${file}${extension}`), icon.image);
                console.log(`Created ${file}${extension} alternate icon from BYAF import`);
            }
        }
    }

    const result = await writeCharacterData(byafData.images[0].image, JSON.stringify(card), fileName, request);

    return result ? fileName : '';
}

/**
 * Import a character from a JSON file.
 */
async function importFromJson(
    uploadPath: string,
    { request }: ImportContext,
    preservedFileName?: string,
): Promise<string> {
    const data = fs.readFileSync(uploadPath, 'utf8');

    let jsonData = JSON.parse(data) as Record<string, any>;

    if (jsonData.spec !== undefined) {
        console.info(`Importing from ${jsonData.spec} json`);
        importRisuSprites(request.user.directories, jsonData);
        unsetPrivateFields(jsonData);
        if (jsonData.data?.name) {
            jsonData.data.name = sanitize(jsonData.data.name);
        }
        jsonData.name = sanitize(jsonData.data?.name || jsonData.name);
        jsonData = readFromV2(jsonData);
        jsonData.create_date = new Date().toISOString();
        const pngName = preservedFileName || getPngName(jsonData.name, request.user.directories);
        const char = JSON.stringify(jsonData);
        const result = await writeCharacterData(DEFAULT_AVATAR_PATH, char, pngName, request);
        return result ? pngName : '';
    }
    if (jsonData.name !== undefined) {
        console.info('Importing from v1 json');
        jsonData.name = sanitize(jsonData.name);
        if (jsonData.creator_notes) {
            jsonData.creator_notes = jsonData.creator_notes.replace("Creator's notes go here.", '');
        }
        const pngName = preservedFileName || getPngName(jsonData.name, request.user.directories);
        let char: Record<string, any> = {
            name: jsonData.name,
            description: jsonData.description ?? '',
            creatorcomment: jsonData.creatorcomment ?? jsonData.creator_notes ?? '',
            personality: jsonData.personality ?? '',
            first_mes: jsonData.first_mes ?? '',
            avatar: 'none',
            chat: `${jsonData.name} - ${humanizedDateTime()}`,
            mes_example: jsonData.mes_example ?? '',
            scenario: jsonData.scenario ?? '',
            create_date: new Date().toISOString(),
            talkativeness: jsonData.talkativeness ?? 0.5,
            creator: jsonData.creator ?? '',
            tags: jsonData.tags ?? '',
        };
        char = convertToV2(char, request.user.directories);
        const charJSON = JSON.stringify(char);
        const result = await writeCharacterData(DEFAULT_AVATAR_PATH, charJSON, pngName, request);
        return result ? pngName : '';
    }
    if (jsonData.char_name !== undefined) {
        // json Pygmalion notepad / Gradio format
        console.info('Importing from gradio json');
        jsonData.char_name = sanitize(jsonData.char_name);
        if (jsonData.creator_notes) {
            jsonData.creator_notes = jsonData.creator_notes.replace("Creator's notes go here.", '');
        }
        const pngName = preservedFileName || getPngName(jsonData.char_name, request.user.directories);
        let char: Record<string, any> = {
            name: jsonData.char_name,
            description: jsonData.char_persona ?? '',
            creatorcomment: jsonData.creatorcomment ?? jsonData.creator_notes ?? '',
            personality: '',
            first_mes: jsonData.char_greeting ?? '',
            avatar: 'none',
            chat: `${jsonData.char_name} - ${humanizedDateTime()}`,
            mes_example: jsonData.example_dialogue ?? '',
            scenario: jsonData.world_scenario ?? '',
            create_date: new Date().toISOString(),
            talkativeness: jsonData.talkativeness ?? 0.5,
            creator: jsonData.creator ?? '',
            tags: jsonData.tags ?? '',
        };
        char = convertToV2(char, request.user.directories);
        const charJSON = JSON.stringify(char);
        const result = await writeCharacterData(DEFAULT_AVATAR_PATH, charJSON, pngName, request);
        return result ? pngName : '';
    }

    return '';
}

/**
 * Import a character from a PNG file.
 */
async function importFromPng(
    uploadPath: string,
    { request }: ImportContext,
    preservedFileName?: string,
): Promise<string> {
    const imgData = await readCharacterData(uploadPath);
    if (imgData === undefined) {
        throw new Error('Failed to read character data');
    }

    let jsonData = JSON.parse(imgData) as Record<string, any>;

    if (jsonData.data?.name) {
        jsonData.data.name = sanitize(jsonData.data.name);
    }
    jsonData.name = sanitize(jsonData.data?.name || jsonData.name);
    const pngName = preservedFileName || getPngName(jsonData.name, request.user.directories);

    if (jsonData.spec !== undefined) {
        console.info(`Found a ${jsonData.spec} character file.`);
        importRisuSprites(request.user.directories, jsonData);
        unsetPrivateFields(jsonData);
        jsonData = readFromV2(jsonData);
        jsonData.create_date = new Date().toISOString();
        const char = JSON.stringify(jsonData);
        const result = await writeCharacterData(uploadPath, char, pngName, request);
        return result ? pngName : '';
    }
    if (jsonData.name !== undefined) {
        console.info('Found a v1 character file.');

        if (jsonData.creator_notes) {
            jsonData.creator_notes = jsonData.creator_notes.replace("Creator's notes go here.", '');
        }

        let char: Record<string, any> = {
            name: jsonData.name,
            description: jsonData.description ?? '',
            creatorcomment: jsonData.creatorcomment ?? jsonData.creator_notes ?? '',
            personality: jsonData.personality ?? '',
            first_mes: jsonData.first_mes ?? '',
            avatar: 'none',
            chat: `${jsonData.name} - ${humanizedDateTime()}`,
            mes_example: jsonData.mes_example ?? '',
            scenario: jsonData.scenario ?? '',
            create_date: new Date().toISOString(),
            talkativeness: jsonData.talkativeness ?? 0.5,
            creator: jsonData.creator ?? '',
            tags: jsonData.tags ?? '',
        };
        char = convertToV2(char, request.user.directories);
        const charJSON = JSON.stringify(char);
        const result = await writeCharacterData(uploadPath, charJSON, pngName, request);
        return result ? pngName : '';
    }

    return '';
}

export const router = express.Router();

router.post(
    '/create',
    getFileNameValidationFunction('file_name'),
    asyncHandler(async (request: Request, response: Response) => {
        const uploadPath = request.file ? path.join(request.file.destination, request.file.filename) : null;
        try {
            if (!request.body) return response.sendStatus(400);

            request.body.ch_name = sanitize(String(request.body.ch_name ?? ''));

            const char = JSON.stringify(charaFormatData(request.body, request.user.directories));
            const internalName = request.body.file_name || getPngName(request.body.ch_name, request.user.directories);
            const avatarName = `${internalName}.png`;
            const chatsPath = path.join(request.user.directories.chats, internalName);

            if (!fs.existsSync(chatsPath)) fs.mkdirSync(chatsPath, { recursive: true });

            if (!uploadPath) {
                await writeCharacterData(DEFAULT_AVATAR_PATH, char, internalName, request);
                return response.send(avatarName);
            }

            const crop = parseCropQuery(request.query.crop);
            await writeCharacterData(uploadPath, char, internalName, request, crop);
            return response.send(avatarName);
        } catch (err) {
            console.error(err);
            return response.sendStatus(500);
        } finally {
            tryUnlinkSync(uploadPath);
        }
    }),
);

router.post(
    '/rename',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        if (!request.body?.avatar_url || !request.body?.new_name) {
            return response.sendStatus(400);
        }

        const oldAvatarName = String(request.body.avatar_url);
        const newName = sanitize(String(request.body.new_name));
        const oldInternalName = path.parse(oldAvatarName).name;
        const newInternalName = getPngName(newName, request.user.directories);
        const newAvatarName = `${newInternalName}.png`;

        const oldAvatarPath = path.join(request.user.directories.characters, oldAvatarName);

        const oldChatsPath = path.join(request.user.directories.chats, oldInternalName);
        const newChatsPath = path.join(request.user.directories.chats, newInternalName);

        try {
            // Read old file, replace name in it
            const rawOldData = await readCharacterData(oldAvatarPath);
            if (rawOldData === undefined) throw new Error('Failed to read character file');

            const oldData = getCharaCardV2(JSON.parse(rawOldData), request.user.directories);
            _.set(oldData, 'data.name', newName);
            _.set(oldData, 'name', newName);
            const newData = JSON.stringify(oldData);

            // Write data to new location
            await writeCharacterData(oldAvatarPath, newData, newInternalName, request);

            // Rename chats folder
            if (fs.existsSync(oldChatsPath) && !fs.existsSync(newChatsPath)) {
                // Supplying a filter avoids a Node.js Windows copyDir crash while preserving all entries.
                // https://github.com/nodejs/node/issues/63970
                fs.cpSync(oldChatsPath, newChatsPath, { recursive: true, filter: () => true });
                fs.rmSync(oldChatsPath, { recursive: true, force: true });
            }

            // Remove the old character file
            fs.unlinkSync(oldAvatarPath);

            // Return new avatar name to ST
            return response.send({ avatar: newAvatarName });
        } catch (err) {
            console.error(err);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/edit',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        const uploadPath = request.file ? path.join(request.file.destination, request.file.filename) : null;
        try {
            if (!request.body) {
                console.warn('Error: no response body detected');
                return response.status(400).send('Error: no response body detected');
            }

            if (request.body.ch_name === '' || request.body.ch_name === undefined || request.body.ch_name === '.') {
                console.warn('Error: invalid name.');
                return response.status(400).send('Error: invalid name.');
            }

            const charObj = charaFormatData(request.body, request.user.directories);
            charObj.chat = request.body.chat;
            charObj.create_date = request.body.create_date;
            const char = JSON.stringify(charObj);
            const targetFile = String(request.body.avatar_url).replace('.png', '');

            if (!uploadPath) {
                const avatarPath = path.join(request.user.directories.characters, request.body.avatar_url);
                await writeCharacterData(avatarPath, char, targetFile, request);
            } else {
                const crop = parseCropQuery(request.query.crop);
                invalidateThumbnail(request.user.directories, 'avatar', request.body.avatar_url);
                await writeCharacterData(uploadPath, char, targetFile, request, crop);

                // Bust cache to reload the new avatar
                cacheBuster.bust(request, response);
            }

            return response.sendStatus(200);
        } catch (err) {
            console.error('An error occurred, character edit invalidated.', err);
            return response.sendStatus(500);
        } finally {
            tryUnlinkSync(uploadPath);
        }
    }),
);

router.post(
    '/edit-avatar',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        const uploadPath = request.file ? path.join(request.file.destination, request.file.filename) : null;
        try {
            if (!uploadPath) {
                return response.status(400).send('Error: no file uploaded');
            }

            if (!request.body?.avatar_url) {
                return response.status(400).send('Error: no avatar_url in request body');
            }

            if (!fs.existsSync(uploadPath)) {
                return response.status(400).send('Error: uploaded file does not exist');
            }
            const characterPath = path.join(request.user.directories.characters, request.body.avatar_url);
            if (!fs.existsSync(characterPath)) {
                return response.status(400).send('Error: character file does not exist');
            }
            const data = await readCharacterData(characterPath);
            if (!data) {
                return response.status(400).send('Error: failed to read character data');
            }

            const crop = parseCropQuery(request.query.crop);
            const fileName = String(request.body.avatar_url).replace('.png', '');
            await writeCharacterData(uploadPath, data, fileName, request, crop);

            // Reset image caches
            cacheBuster.bust(request, response);
            invalidateThumbnail(request.user.directories, 'avatar', request.body.avatar_url);

            return response.sendStatus(200);
        } catch (err) {
            console.error('An error occurred while editing avatar', err);
            return response.sendStatus(500);
        } finally {
            tryUnlinkSync(uploadPath);
        }
    }),
);

/**
 * Handle a POST request to edit a character attribute.
 */
router.post(
    '/edit-attribute',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        console.debug(request.body);
        if (!request.body) {
            console.warn('Error: no response body detected');
            return response.status(400).send('Error: no response body detected');
        }

        if (request.body.ch_name === '' || request.body.ch_name === undefined || request.body.ch_name === '.') {
            console.warn('Error: invalid name.');
            return response.status(400).send('Error: invalid name.');
        }

        if (request.body.field === 'json_data') {
            console.warn('Error: cannot edit json_data field.');
            return response.status(400).send('Error: cannot edit json_data field.');
        }

        try {
            const avatarPath = path.join(request.user.directories.characters, request.body.avatar_url);
            const charJSON = await readCharacterData(avatarPath);
            if (typeof charJSON !== 'string') throw new Error('Failed to read character file');

            const char = JSON.parse(charJSON) as Record<string, any>;
            // Check if the field exists
            if (char[request.body.field] === undefined && char.data?.[request.body.field] === undefined) {
                console.warn('Error: invalid field.');
                return response.status(400).send('Error: invalid field.');
            }
            char[request.body.field] = request.body.value;
            if (char.data) {
                char.data[request.body.field] = request.body.value;
            }
            const newCharJSON = JSON.stringify(char);
            const targetFile = String(request.body.avatar_url).replace('.png', '');
            await writeCharacterData(avatarPath, newCharJSON, targetFile, request);
            return response.sendStatus(200);
        } catch (err) {
            console.error('An error occurred, character edit invalidated.', err);
            return response.sendStatus(500);
        }
    }),
);

/**
 * Sentinel value that signals a field should be completely removed (unset)
 * from the character card rather than being set to any value.
 */
const UNSET_SENTINEL = '__@@UNSET@@__';

/** Maximum number of characters processed in parallel during bulk merge */
const BULK_MERGE_CONCURRENCY = 10;

const neverSkipCharacter = (): boolean => false;

/**
 * Recursively walks `source` and removes any key from `target` whose
 * corresponding value in `source` equals UNSET_SENTINEL.
 */
function processUnsetSentinels(target: Record<string, any>, source: Record<string, any>): void {
    for (const key of Object.keys(source)) {
        if (source[key] === UNSET_SENTINEL) {
            _.unset(target, key);
        } else if (_.isPlainObject(source[key]) && _.isPlainObject(target[key])) {
            processUnsetSentinels(target[key], source[key]);
        }
    }
}

/**
 * Reads a character card, applies a merge update (with sentinel-based
 * unsetting), validates the result, and writes it back.
 */
async function mergeCharacterUpdate(
    avatarPath: string,
    avatar: string,
    updateData: Record<string, any>,
    request: Request,
    shouldSkip: ((data: any) => boolean) | null = null,
): Promise<{ ok: boolean; error?: string; skipped?: boolean }> {
    const pngStringData = await readCharacterData(avatarPath);
    if (!pngStringData) {
        return { ok: false, error: 'Invalid character file' };
    }

    let character = JSON.parse(pngStringData) as Record<string, any>;

    if (typeof shouldSkip === 'function' && shouldSkip(character)) {
        return { ok: false, skipped: true };
    }

    const update = _.cloneDeep(updateData);
    _.unset(update, 'json_data');
    _.unset(character, 'json_data');

    character = deepMerge(character, update);
    processUnsetSentinels(character, update);

    const validator = new TavernCardValidator(character);
    // Accept either V1, V2, or V3.
    if (!validator.validate()) {
        return { ok: false, error: validator.lastValidationError ?? 'Validation failed' };
    }

    const targetImg = avatar.replace('.png', '');
    await writeCharacterData(avatarPath, JSON.stringify(character), targetImg, request);
    return { ok: true };
}

/**
 * Handle a POST request to edit character properties (single or bulk mode).
 */
router.post(
    '/merge-attributes',
    getFileNameValidationFunction('avatar'),
    asyncHandler(async (request: Request, response: Response) => {
        try {
            // Bulk mode: avatars array is present
            if (Array.isArray(request.body.avatars)) {
                const { avatars, data, filter } = request.body;

                if (!_.isPlainObject(data)) {
                    return response.status(400).send({ message: 'No valid update data provided.' });
                }

                // Determine which avatar files to process
                let targetAvatars: string[];
                if (avatars.length > 0) {
                    for (const avatar of avatars) {
                        if (
                            typeof avatar !== 'string' ||
                            forbiddenRegExp.test(avatar) ||
                            path.extname(avatar).toLowerCase() !== '.png'
                        ) {
                            return response.status(400).send({ message: `Invalid avatar filename: ${String(avatar)}` });
                        }
                    }
                    targetAvatars = avatars;
                } else {
                    // Empty array -> scan all characters in the directory
                    const files = await fsPromises.readdir(request.user.directories.characters);
                    targetAvatars = files.filter((file) => path.extname(file).toLowerCase() === '.png');
                }

                const updated: string[] = [];
                const skipped: string[] = [];
                const failed: string[] = [];

                const processOne = async (avatar: string) => {
                    const avatarPath = path.join(request.user.directories.characters, avatar);

                    try {
                        let shouldSkip: (character: Record<string, any>) => boolean = neverSkipCharacter;

                        // Apply optional server-side filter before updating the card
                        if (filter && typeof filter.path === 'string') {
                            shouldSkip = (character) => {
                                const value = _.get(character, filter.path);
                                return value === undefined;
                            };
                        }

                        const result = await mergeCharacterUpdate(avatarPath, avatar, data, request, shouldSkip);
                        if (result.ok) {
                            updated.push(avatar);
                        } else if (result.skipped) {
                            skipped.push(avatar);
                        } else {
                            console.warn(`Bulk merge failed for ${avatar}:`, result.error);
                            failed.push(avatar);
                        }
                    } catch (error) {
                        console.error(`Bulk merge failed for ${avatar}:`, error);
                        failed.push(avatar);
                    }
                };

                // Process in parallel with a concurrency limit
                for (let i = 0; i < targetAvatars.length; i += BULK_MERGE_CONCURRENCY) {
                    const batch = targetAvatars.slice(i, i + BULK_MERGE_CONCURRENCY);
                    await Promise.allSettled(batch.map(processOne));
                }

                return response.send({ updated, skipped, failed });
            }

            // Single mode (default behavior)
            const update = request.body;
            const avatarPath = path.join(request.user.directories.characters, update.avatar);

            const result = await mergeCharacterUpdate(avatarPath, update.avatar, update, request);
            if (result.ok) {
                return response.sendStatus(200);
            }
            console.warn(result.error);
            return response
                .status(400)
                .send({ message: `Validation failed for ${update.avatar}`, error: result.error });
        } catch (exception) {
            return response
                .status(500)
                .send({ message: 'Unexpected error while saving character.', error: String(exception) });
        }
    }),
);

router.post(
    '/delete',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        if (!request.body?.avatar_url) {
            return response.sendStatus(400);
        }

        if (request.body.avatar_url !== sanitize(request.body.avatar_url)) {
            console.error('Malicious filename prevented');
            return response.sendStatus(403);
        }

        const avatarPath = path.join(request.user.directories.characters, request.body.avatar_url);
        if (!fs.existsSync(avatarPath)) {
            return response.sendStatus(400);
        }

        fs.unlinkSync(avatarPath);
        invalidateThumbnail(request.user.directories, 'avatar', request.body.avatar_url);
        const dir_name = String(request.body.avatar_url).replace('.png', '');

        if (!dir_name.length) {
            console.error('Malicious dirname prevented');
            return response.sendStatus(403);
        }

        if (request.body.delete_chats === true) {
            try {
                await fsPromises.rm(path.join(request.user.directories.chats, sanitize(dir_name)), {
                    recursive: true,
                    force: true,
                });
            } catch (err) {
                console.error(err);
                return response.sendStatus(500);
            }
        }

        return response.sendStatus(200);
    }),
);

/**
 * HTTP POST endpoint for the "/api/characters/all" route.
 */
router.post(
    '/all',
    asyncHandler(async (request: Request, response: Response) => {
        try {
            const files = await fsPromises.readdir(request.user.directories.characters);
            const pngFiles = files.filter((file) => file.endsWith('.png'));

            const results = Array.from<Record<string, any>>({ length: pngFiles.length });
            let nextIndex = 0;

            const workerCount = Math.min(ALL_CHARACTERS_CONCURRENCY, pngFiles.length);
            const workers: Promise<void>[] = [];
            for (let i = 0; i < workerCount; i++) {
                workers.push(
                    (async () => {
                        while (true) {
                            const currentIndex = nextIndex++;
                            if (currentIndex >= pngFiles.length) {
                                break;
                            }
                            results[currentIndex] = await processCharacter(
                                pngFiles[currentIndex],
                                request.user.directories,
                                { shallow: useShallowCharacters },
                            );
                        }
                    })(),
                );
            }
            await Promise.all(workers);

            const data = results.filter((c) => c?.name);
            return response.send(data);
        } catch (err) {
            console.error(err);
            const isRangeError = err instanceof RangeError;
            return response.status(500).send({ overflow: isRangeError, error: true });
        }
    }),
);

router.post(
    '/get',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        try {
            if (!request.body) return response.sendStatus(400);
            const item = String(request.body.avatar_url);
            const filePath = path.join(request.user.directories.characters, item);

            try {
                await fsPromises.access(filePath);
            } catch {
                return response.sendStatus(404);
            }

            const data = await processCharacter(item, request.user.directories, { shallow: false });

            return response.send(data);
        } catch (err) {
            console.error(err);
            return response.sendStatus(500);
        }
    }),
);

router.post(
    '/chats',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        try {
            if (!request.body) return response.sendStatus(400);

            const characterDirectory = String(request.body.avatar_url).replace('.png', '');
            const chatsDirectory = path.join(request.user.directories.chats, characterDirectory);

            let files: fs.Dirent[];
            try {
                files = await fsPromises.readdir(chatsDirectory, { withFileTypes: true });
            } catch (err: any) {
                if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') {
                    return response.send({ error: true });
                }
                throw err;
            }

            const jsonFiles = files
                .filter((file) => file.isFile() && path.extname(file.name) === '.jsonl')
                .map((file) => file.name);

            if (jsonFiles.length === 0) {
                return response.send([]);
            }

            if (request.body.simple) {
                return response.send(jsonFiles.map((file) => ({ file_name: file, file_id: path.parse(file).name })));
            }

            const jsonFilesPromise = jsonFiles.map((file) => {
                const withMetadata = !!request.body.metadata;
                const pathToFile = path.join(request.user.directories.chats, characterDirectory, file);
                return getChatInfo(pathToFile, {}, withMetadata);
            });

            const chatData = (await Promise.allSettled(jsonFilesPromise))
                .filter(
                    (x): x is PromiseFulfilledResult<Awaited<ReturnType<typeof getChatInfo>>> =>
                        x.status === 'fulfilled',
                )
                .map((x) => x.value);
            const validFiles = chatData.filter((i) => i.file_name);

            return response.send(validFiles);
        } catch (error) {
            console.error(error);
            return response.send({ error: true });
        }
    }),
);

/**
 * Gets the name for the uploaded PNG file.
 */
function getPngName(file: string, directories: UserDirectoryList): string {
    const sanitizedFile = sanitize(file);
    return (
        getUniqueName(sanitizedFile, (name) => fs.existsSync(path.join(directories.characters, `${name}.png`)), {
            nameBuilder: (base, i) => (i === 0 ? base : `${base}${i}`),
            startIndex: 0,
            maxTries: 10000,
        }) ?? sanitizedFile
    );
}

/**
 * Gets the preserved name for the uploaded file if the request is valid.
 */
function getPreservedName(request: Request): string | undefined {
    return typeof request.body.preserved_name === 'string' && request.body.preserved_name.length > 0
        ? path.parse(request.body.preserved_name).name
        : undefined;
}

router.post(
    '/import',
    asyncHandler(async (request: Request, response: Response) => {
        if (!request.body || !request.file) return response.sendStatus(400);

        const uploadPath = path.join(request.file.destination, request.file.filename);
        const format = String(request.body.file_type ?? '');
        const preservedFileName = getPreservedName(request);

        const formatImportFunctions: Record<
            string,
            (uploadPath: string, context: ImportContext, preservedFileName?: string) => Promise<string>
        > = {
            yaml: importFromYaml,
            yml: importFromYaml,
            json: importFromJson,
            png: importFromPng,
            charx: importFromCharX,
            byaf: importFromByaf,
        };

        try {
            const importFunction = formatImportFunctions[format];

            if (!importFunction) {
                throw new Error(`Unsupported format: ${format}`);
            }

            const fileName = await importFunction(uploadPath, { request, response }, preservedFileName);

            if (!fileName) {
                console.warn('Failed to import character');
                return response.sendStatus(400);
            }

            if (preservedFileName) {
                invalidateThumbnail(request.user.directories, 'avatar', `${preservedFileName}.png`);
            }

            return response.send({ file_name: fileName });
        } catch (err) {
            console.error(err);
            return response.send({ error: true });
        } finally {
            tryUnlinkSync(uploadPath);
        }
    }),
);

router.post(
    '/duplicate',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        try {
            if (!request.body?.avatar_url) {
                console.warn('avatar URL not found in request body');
                console.debug(request.body);
                return response.sendStatus(400);
            }
            const filename = path.join(request.user.directories.characters, sanitize(String(request.body.avatar_url)));
            if (!fs.existsSync(filename)) {
                console.error('file for dupe not found', filename);
                return response.sendStatus(404);
            }
            let suffix = 1;
            let newFilename = filename;

            // If filename ends with a _number, increment the number
            const nameParts = path.basename(filename, path.extname(filename)).split('_');
            const lastPart = nameParts[nameParts.length - 1];

            let baseName: string;

            if (!Number.isNaN(Number(lastPart)) && nameParts.length > 1) {
                suffix = Number.parseInt(lastPart, 10) + 1;
                baseName = nameParts.slice(0, -1).join('_');
            } else {
                baseName = nameParts.join('_');
            }

            newFilename = path.join(
                request.user.directories.characters,
                `${baseName}_${suffix}${path.extname(filename)}`,
            );

            while (fs.existsSync(newFilename)) {
                const suffixStr = `_${suffix}`;
                newFilename = path.join(
                    request.user.directories.characters,
                    `${baseName}${suffixStr}${path.extname(filename)}`,
                );
                suffix++;
            }

            fs.copyFileSync(filename, newFilename);
            console.info(`${filename} was copied to ${newFilename}`);
            return response.send({ path: path.parse(newFilename).base });
        } catch (error) {
            console.error(error);
            return response.send({ error: true });
        }
    }),
);

router.post(
    '/export',
    validateAvatarUrlMiddleware,
    asyncHandler(async (request: Request, response: Response) => {
        try {
            if (!request.body?.format || !request.body?.avatar_url) {
                return response.sendStatus(400);
            }

            const filename = path.join(request.user.directories.characters, sanitize(String(request.body.avatar_url)));

            if (!fs.existsSync(filename)) {
                return response.sendStatus(404);
            }

            switch (request.body.format) {
                case 'png': {
                    const rawBuffer = await fsPromises.readFile(filename);
                    const rawData = read(rawBuffer);
                    const mutatedData = mutateJsonString(rawData, unsetPrivateFields);
                    const mutatedBuffer = write(rawBuffer, mutatedData);
                    const contentType = mime.lookup(filename) || 'image/png';
                    response.setHeader('Content-Type', contentType);
                    response.setHeader(
                        'Content-Disposition',
                        `attachment; filename="${encodeURI(path.basename(filename))}"`,
                    );
                    return response.send(mutatedBuffer);
                }
                case 'json': {
                    try {
                        const json = await readCharacterData(filename);
                        if (json === undefined) return response.sendStatus(400);
                        const jsonObject = getCharaCardV2(JSON.parse(json), request.user.directories);
                        unsetPrivateFields(jsonObject);
                        return response.type('json').send(JSON.stringify(jsonObject, null, 4));
                    } catch {
                        return response.sendStatus(400);
                    }
                }
            }

            return response.sendStatus(400);
        } catch (err) {
            console.error('Character export failed', err);
            return response.sendStatus(500);
        }
    }),
);
