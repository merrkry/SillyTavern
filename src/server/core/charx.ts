import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import _ from 'lodash';
import sanitize from 'sanitize-filename';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import type { UserDirectoryList } from '../../shared/types.js';
import { DEFAULT_AVATAR_PATH } from './constants.js';
import { ensureDirectory, extractFileFromZipBuffer, extractFilesFromZipBuffer, normalizeZipEntryPath } from './util.js';

// 'embeded://' is intentional - RisuAI exports use this misspelling
const CHARX_EMBEDDED_URI_PREFIXES = ['embeded://', 'embedded://', '__asset:'] as const;
const CHARX_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'apng', 'avif', 'bmp', 'jfif']);
const CHARX_SPRITE_TYPES = new Set(['emotion', 'expression']);
const CHARX_BACKGROUND_TYPES = new Set(['background']);

// ZIP local file header signature: PK\x03\x04
const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

export type CharXStorageCategory = 'sprite' | 'background' | 'misc';

export interface CharXAsset {
    type: string;
    name: string;
    ext: string;
    zipPath: string;
    order?: number;
    storageCategory?: CharXStorageCategory;
    baseName?: string;
}

export interface CharXMappedAsset extends CharXAsset {
    order: number;
    storageCategory: CharXStorageCategory;
    baseName: string;
}

export interface CharXParseResult {
    card: Record<string, any>;
    avatar: string | Buffer;
    auxiliaryAssets: CharXMappedAsset[];
    extractedBuffers: Map<string, Buffer>;
}

export interface CharXPersistSummary {
    sprites: number;
    backgrounds: number;
    misc: number;
}

interface RawCharXAsset {
    uri?: unknown;
    ext?: unknown;
    type?: unknown;
    name?: unknown;
}

/**
 * Find ZIP data start in buffer (handles SFX/self-extracting archives).
 */
function findZipStart(buffer: Buffer | Uint8Array | ArrayBufferLike): Buffer {
    const buf = Buffer.isBuffer(buffer)
        ? buffer
        : buffer instanceof Uint8Array
          ? Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength)
          : Buffer.from(buffer);
    const index = buf.indexOf(ZIP_SIGNATURE);
    if (index > 0) {
        return buf.subarray(index);
    }
    return buf;
}

export class CharXParser {
    #data: Buffer;

    constructor(data: ArrayBufferLike | Uint8Array | Buffer) {
        // Handle SFX (self-extracting) ZIP archives by finding the actual ZIP start
        this.#data = findZipStart(data);
    }

    /**
     * Parse the CharX archive and extract card data and assets.
     */
    async parse(): Promise<CharXParseResult> {
        console.info('Importing from CharX');
        const cardBuffer = await extractFileFromZipBuffer(this.#data, 'card.json');

        if (!cardBuffer) {
            throw new Error('Failed to extract card.json from CharX file');
        }

        const card = JSON.parse(cardBuffer.toString()) as Record<string, any>;

        if (card.spec === undefined) {
            throw new Error('Invalid CharX card file: missing spec field');
        }

        const embeddedAssets = this.collectCharXAssets(card);
        const iconAsset = this.pickCharXIconAsset(embeddedAssets);
        const auxiliaryAssets = this.mapCharXAssetsForStorage(embeddedAssets);

        const archivePaths = new Set<string>();

        if (iconAsset?.zipPath) {
            archivePaths.add(iconAsset.zipPath);
        }
        for (const asset of auxiliaryAssets) {
            if (asset?.zipPath) {
                archivePaths.add(asset.zipPath);
            }
        }

        let extractedBuffers = new Map<string, Buffer>();
        if (archivePaths.size > 0) {
            extractedBuffers = await extractFilesFromZipBuffer(this.#data, [...archivePaths]);
        }

        let avatar: string | Buffer = DEFAULT_AVATAR_PATH;
        if (iconAsset?.zipPath) {
            const iconBuffer = extractedBuffers.get(iconAsset.zipPath);
            if (iconBuffer) {
                avatar = iconBuffer;
            }
        }

        return { card, avatar, auxiliaryAssets, extractedBuffers };
    }

    getEmbeddedZipPathFromUri(uri: unknown): string | null {
        if (typeof uri !== 'string') {
            return null;
        }

        const trimmed = uri.trim();
        if (!trimmed) {
            return null;
        }

        const lower = trimmed.toLowerCase();
        for (const prefix of CHARX_EMBEDDED_URI_PREFIXES) {
            if (lower.startsWith(prefix)) {
                const rawPath = trimmed.slice(prefix.length);
                return normalizeZipEntryPath(rawPath);
            }
        }

        return null;
    }

    /**
     * Normalize extension string: lowercase, strip leading dot.
     */
    normalizeExtString(ext: unknown): string {
        if (typeof ext !== 'string') return '';
        return ext.trim().toLowerCase().replace(/^\./, '');
    }

    /**
     * Strip trailing image extension from asset name if present.
     * Handles cases like "image.png" with ext "png" -> "image" (avoids "image.png.png")
     */
    stripTrailingImageExtension(name: string, expectedExt: string): string {
        if (!name || !expectedExt) return name;
        const lower = name.toLowerCase();
        if (lower.endsWith(`.${expectedExt}`)) {
            return name.slice(0, -(expectedExt.length + 1));
        }
        for (const ext of CHARX_IMAGE_EXTENSIONS) {
            if (lower.endsWith(`.${ext}`)) {
                return name.slice(0, -(ext.length + 1));
            }
        }
        return name;
    }

    deriveCharXAssetExtension(assetExt: unknown, zipPath: string): string {
        const metaExt = this.normalizeExtString(assetExt);
        const pathExt = this.normalizeExtString(path.extname(zipPath || ''));
        return metaExt || pathExt;
    }

    collectCharXAssets(card: Record<string, unknown>): CharXAsset[] {
        const assets: unknown = _.get(card, 'data.assets');
        if (!Array.isArray(assets)) {
            return [];
        }

        const collected: CharXAsset[] = [];
        for (let index = 0; index < assets.length; index++) {
            const asset = assets[index] as RawCharXAsset | null | undefined;
            if (!asset) {
                continue;
            }

            const zipPath = this.getEmbeddedZipPathFromUri(asset.uri);
            if (!zipPath) {
                continue;
            }

            const ext = this.deriveCharXAssetExtension(asset.ext, zipPath);
            const type = typeof asset.type === 'string' ? asset.type.toLowerCase() : '';
            const name = typeof asset.name === 'string' ? asset.name : '';

            collected.push({
                type,
                name,
                ext,
                zipPath,
                order: index,
            });
        }

        return collected;
    }

    pickCharXIconAsset(assets: ReadonlyArray<CharXAsset>): CharXAsset | null {
        const iconAssets = assets.filter(
            (asset) => asset.type === 'icon' && CHARX_IMAGE_EXTENSIONS.has(asset.ext) && Boolean(asset.zipPath),
        );
        if (iconAssets.length === 0) {
            return null;
        }

        const mainIcon = iconAssets.find((asset) => asset.name?.toLowerCase() === 'main');
        return mainIcon ?? iconAssets[0];
    }

    /**
     * Normalize asset name for filesystem storage.
     */
    getCharXAssetBaseName(name: string, fallback: string, useHyphens = false): string {
        const cleaned = String(name ?? '').trim();
        if (!cleaned) {
            return fallback.toLowerCase();
        }

        const separator = useHyphens ? '-' : '_';
        const base = cleaned
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, separator)
            .replace(new RegExp(`^${separator}|${separator}$`, 'g'), '');

        if (!base) {
            return fallback.toLowerCase();
        }

        const sanitized = sanitize(base);
        return (sanitized || fallback).toLowerCase();
    }

    mapCharXAssetsForStorage(assets: ReadonlyArray<CharXAsset>): CharXMappedAsset[] {
        const mapped: CharXMappedAsset[] = [];
        for (const asset of assets) {
            if (!asset?.zipPath) {
                continue;
            }

            const ext = (asset.ext || '').toLowerCase();
            if (!CHARX_IMAGE_EXTENSIONS.has(ext)) {
                continue;
            }

            if (asset.type === 'icon' || asset.type === 'user_icon') {
                continue;
            }

            let storageCategory: CharXStorageCategory;
            if (CHARX_SPRITE_TYPES.has(asset.type)) {
                storageCategory = 'sprite';
            } else if (CHARX_BACKGROUND_TYPES.has(asset.type)) {
                storageCategory = 'background';
            } else {
                storageCategory = 'misc';
            }

            // Use hyphens for sprites so ST's expression label extraction works correctly
            // (sprites.js extracts label via regex that splits on dash or dot)
            const useHyphens = storageCategory === 'sprite';
            const nameWithoutExt = this.stripTrailingImageExtension(asset.name, ext);
            const order = asset.order ?? 0;

            mapped.push({
                ...asset,
                order,
                ext,
                storageCategory,
                baseName: this.getCharXAssetBaseName(nameWithoutExt, `${storageCategory}-${order}`, useHyphens),
            });
        }
        return mapped;
    }
}

/**
 * Delete existing file with same base name (any extension) before overwriting.
 * Matches ST's sprite upload behavior in sprites.js.
 */
function deleteExistingByBaseName(dirPath: string, baseName: string): void {
    try {
        const files = fs
            .readdirSync(dirPath, { withFileTypes: true })
            .filter((f) => f.isFile())
            .map((f) => f.name);
        for (const file of files) {
            if (path.parse(file).name === baseName) {
                fs.unlinkSync(path.join(dirPath, file));
            }
        }
    } catch {
        // Directory doesn't exist yet or other error, that's fine
    }
}

/**
 * Persist extracted CharX assets to appropriate ST directories.
 * Note: Uses sync writes consistent with ST's existing file handling.
 */
export function persistCharXAssets(
    assets: ReadonlyArray<CharXAsset>,
    bufferMap: Map<string, Buffer>,
    directories: Pick<UserDirectoryList, 'characters' | 'userImages'>,
    characterFolder: string | null | undefined,
): CharXPersistSummary {
    const summary: CharXPersistSummary = { sprites: 0, backgrounds: 0, misc: 0 };
    if (!Array.isArray(assets) || assets.length === 0) {
        return summary;
    }

    // Assets live in a folder named after the character, so the name must be usable as a folder name
    if (typeof characterFolder !== 'string' || !characterFolder || sanitize(characterFolder) !== characterFolder) {
        console.warn('CharX: Character name cannot be used as a folder name, skipping auxiliary assets.');
        return summary;
    }

    let spritesPath: string | null = null;
    let miscPath: string | null = null;

    const ensureSpritesPath = (): string | null => {
        if (spritesPath) {
            return spritesPath;
        }
        const candidate = path.join(directories.characters, characterFolder);
        if (!ensureDirectory(candidate)) {
            return null;
        }
        spritesPath = candidate;
        return spritesPath;
    };

    const ensureMiscPath = (): string | null => {
        if (miscPath) {
            return miscPath;
        }
        // Use the image gallery path: user/images/{characterName}/
        const candidate = path.join(directories.userImages, characterFolder);
        if (!ensureDirectory(candidate)) {
            return null;
        }
        miscPath = candidate;
        return miscPath;
    };

    for (const asset of assets) {
        if (!asset?.zipPath || !asset.baseName) {
            continue;
        }
        const buffer = bufferMap.get(asset.zipPath);
        if (!buffer) {
            console.warn(`CharX: Asset ${asset.zipPath} missing or unsupported, skipping.`);
            continue;
        }

        try {
            if (asset.storageCategory === 'sprite') {
                const targetDir = ensureSpritesPath();
                if (!targetDir) {
                    continue;
                }
                // Delete existing sprite with same base name (any extension) - matches sprites.js behavior
                deleteExistingByBaseName(targetDir, asset.baseName);
                const filePath = path.join(targetDir, `${asset.baseName}.${asset.ext || 'png'}`);
                writeFileAtomicSync(filePath, buffer);
                summary.sprites += 1;
                continue;
            }

            if (asset.storageCategory === 'background') {
                // Store in character-specific backgrounds folder: characters/{charName}/backgrounds/
                const backgroundDir = path.join(directories.characters, characterFolder, 'backgrounds');
                if (!ensureDirectory(backgroundDir)) {
                    continue;
                }
                deleteExistingByBaseName(backgroundDir, asset.baseName);
                const fileName = `${asset.baseName}.${asset.ext || 'png'}`;
                const filePath = path.join(backgroundDir, fileName);
                writeFileAtomicSync(filePath, buffer);
                summary.backgrounds += 1;
                continue;
            }

            if (asset.storageCategory === 'misc') {
                const miscDir = ensureMiscPath();
                if (!miscDir) {
                    continue;
                }
                const filePath = path.join(miscDir, `${asset.baseName}.${asset.ext || 'png'}`);
                writeFileAtomicSync(filePath, buffer);
                summary.misc += 1;
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.warn(`CharX: Failed to save asset "${asset.name}": ${message}`);
        }
    }

    return summary;
}
