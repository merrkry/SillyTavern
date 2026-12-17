import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { promises as dnsPromise } from 'node:dns';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import readline from 'node:readline';
import type { Readable } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import bytes from 'bytes';
import chalk from 'chalk';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import mime from 'mime-types';
import { simpleGit } from 'simple-git';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import yaml from 'yaml';
import yauzl from 'yauzl';
import type { VersionInfo } from '../../shared/types.js';
import { Cache, MemoryLimitedMap } from './cache.js';
import {
    getConfig,
    getConfigFilePath,
    getConfigValue,
    keyToEnv,
    resetConfigCache,
    setConfigFilePath,
    setConfigValue,
    toBoolean,
    tryParseJson,
} from './config.js';
import { CHAT_COMPLETION_SOURCES, LOG_LEVELS, MEDIA_REQUEST_TYPE } from './constants.js';
import { isFirefox } from './express-common.js';
import {
    asyncHandler,
    attachAbortOnClose,
    forwardFetchResponse,
    getBasicAuthHeader,
    isValidUrl,
    joinUrl,
    trimTrailingSlash,
    trimV1,
} from './http.js';
import { serverDirectory } from './server-directory.js';

export {
    asyncHandler,
    attachAbortOnClose,
    Cache,
    forwardFetchResponse,
    getBasicAuthHeader,
    getConfig,
    getConfigFilePath,
    getConfigValue,
    isValidUrl,
    joinUrl,
    keyToEnv,
    MemoryLimitedMap,
    resetConfigCache,
    setConfigFilePath,
    setConfigValue,
    toBoolean,
    trimTrailingSlash,
    trimV1,
};

export const color = chalk;

export function tryParse<T = any>(str: string): T | undefined {
    return tryParseJson<T>(str);
}

let cachedIsDocker: boolean | null = null;
export function isDocker(): boolean {
    if (cachedIsDocker !== null) {
        return cachedIsDocker;
    }
    try {
        if (fs.existsSync('/.dockerenv')) {
            cachedIsDocker = true;
            return true;
        }
        if (fs.existsSync('/proc/self/cgroup')) {
            cachedIsDocker = fs.readFileSync('/proc/self/cgroup', 'utf8').includes('docker');
            return cachedIsDocker;
        }
    } catch {
        // ignore
    }
    cachedIsDocker = false;
    return false;
}

const commandExistsCache = new Map<string, boolean>();
export function commandExistsSync(command: string): boolean {
    const cached = commandExistsCache.get(command);
    if (cached !== undefined) {
        return cached;
    }
    try {
        const checker = process.platform === 'win32' ? 'where' : 'which';
        execFileSync(checker, [command], { stdio: 'ignore' });
        commandExistsCache.set(command, true);
        return true;
    } catch {
        commandExistsCache.set(command, false);
        return false;
    }
}

export async function getVersion(): Promise<VersionInfo> {
    let pkgVersion = 'UNKNOWN';
    let gitRevision: string | null = null;
    let gitBranch: string | null = null;
    let commitDate: string | null = null;
    let isLatest = true;

    try {
        const require = createRequire(import.meta.url);
        const pkgJson = require(path.join(serverDirectory, 'package.json')) as { version?: string };
        pkgVersion = pkgJson.version ?? 'UNKNOWN';
        if (commandExistsSync('git')) {
            const git = simpleGit({ baseDir: serverDirectory });
            gitRevision = (await git.revparse(['--short', 'HEAD'])).trim();
            gitBranch = (await git.revparse(['--abbrev-ref', 'HEAD'])).trim();
            commitDate = (await git.show(['-s', '--format=%ci', gitRevision])).trim();

            try {
                const trackingBranch = (await git.revparse(['--abbrev-ref', '@{u}'])).trim();
                const localLatest = (await git.revparse(['HEAD'])).trim();
                const remoteLatest = (await git.revparse([trackingBranch])).trim();
                isLatest = localLatest === remoteLatest;
            } catch {
                // No upstream tracking branch configured
            }
        }
    } catch {
        // suppress exception
    }

    const agent = `SillyTavern:${pkgVersion}:Cohee#1207`;
    return { agent, pkgVersion, gitRevision, gitBranch, commitDate: commitDate?.trim() ?? null, isLatest };
}

export function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getHexString(length: number): string {
    return crypto
        .randomBytes(Math.ceil(length / 2))
        .toString('hex')
        .slice(0, length);
}

export function formatBytes(numBytes: number): string {
    return bytes.format(numBytes) ?? '';
}

export function normalizeZipEntryPath(entryName: string): string | null {
    if (typeof entryName !== 'string') {
        return null;
    }

    let normalized = entryName.replace(/\\/g, '/').trim();
    if (!normalized) {
        return null;
    }

    normalized = normalized.replace(/^\.\/+/g, '');
    normalized = path.posix.normalize(normalized);

    if (!normalized || normalized === '.' || normalized.startsWith('..')) {
        return null;
    }

    if (normalized.startsWith('/')) {
        normalized = normalized.slice(1);
    }

    return normalized;
}

export async function extractFileFromZipBuffer(
    archiveBuffer: ArrayBufferLike | Uint8Array | Buffer,
    fileExtension: string,
): Promise<Buffer | null> {
    return await new Promise((resolve) => {
        try {
            const buf = Buffer.isBuffer(archiveBuffer)
                ? archiveBuffer
                : archiveBuffer instanceof Uint8Array
                  ? Buffer.from(archiveBuffer.buffer, archiveBuffer.byteOffset, archiveBuffer.byteLength)
                  : Buffer.from(archiveBuffer);

            yauzl.fromBuffer(buf, { lazyEntries: true }, (err, zipfile) => {
                if (err || !zipfile) {
                    console.warn(`Error opening ZIP file: ${err?.message ?? 'unknown error'}`);
                    return resolve(null);
                }

                zipfile.readEntry();

                zipfile.on('entry', (entry) => {
                    if (entry.fileName.endsWith(fileExtension) && !entry.fileName.startsWith('__MACOSX')) {
                        zipfile.openReadStream(entry, (streamErr, readStream) => {
                            if (streamErr || !readStream) {
                                console.warn(`Error opening read stream: ${streamErr?.message ?? 'unknown'}`);
                                return zipfile.readEntry();
                            }
                            const chunks: Buffer[] = [];
                            readStream.on('data', (chunk: Buffer) => chunks.push(chunk));
                            readStream.on('end', () => {
                                resolve(Buffer.concat(chunks));
                                zipfile.readEntry();
                            });
                            readStream.on('error', (readErr) => {
                                console.warn(`Error reading stream: ${readErr.message}`);
                                zipfile.readEntry();
                            });
                        });
                    } else {
                        zipfile.readEntry();
                    }
                });

                zipfile.on('error', (zipErr) => {
                    console.warn('ZIP processing error', zipErr);
                    resolve(null);
                });

                zipfile.on('end', () => resolve(null));
            });
        } catch (error) {
            console.warn('Failed to process ZIP buffer', error);
            resolve(null);
        }
    });
}

export async function extractFilesFromZipBuffer(
    archiveBuffer: ArrayBufferLike | Uint8Array | Buffer,
    fileNames: string[],
): Promise<Map<string, Buffer>> {
    const targets = new Set<string>();
    if (Array.isArray(fileNames)) {
        for (const fileName of fileNames) {
            const normalized = normalizeZipEntryPath(fileName);
            if (normalized) {
                targets.add(normalized);
            }
        }
    }

    if (targets.size === 0) {
        return new Map();
    }

    return await new Promise((resolve) => {
        const results = new Map<string, Buffer>();
        try {
            const buf = Buffer.isBuffer(archiveBuffer)
                ? archiveBuffer
                : archiveBuffer instanceof Uint8Array
                  ? Buffer.from(archiveBuffer.buffer, archiveBuffer.byteOffset, archiveBuffer.byteLength)
                  : Buffer.from(archiveBuffer);

            yauzl.fromBuffer(buf, { lazyEntries: true }, (err, zipfile) => {
                if (err || !zipfile) {
                    console.warn(`Error opening ZIP file: ${err?.message ?? 'unknown error'}`);
                    return resolve(results);
                }

                let finished = false;
                const finalize = () => {
                    if (finished) return;
                    finished = true;
                    resolve(results);
                };

                zipfile.readEntry();

                zipfile.on('entry', (entry) => {
                    const normalizedEntry = normalizeZipEntryPath(entry.fileName);
                    if (!normalizedEntry || !targets.has(normalizedEntry)) {
                        return zipfile.readEntry();
                    }

                    zipfile.openReadStream(entry, (streamErr, readStream) => {
                        if (streamErr || !readStream) {
                            console.warn(`Error opening read stream: ${streamErr?.message ?? 'unknown'}`);
                            return zipfile.readEntry();
                        }

                        const chunks: Buffer[] = [];
                        readStream.on('data', (chunk: Buffer) => chunks.push(chunk));
                        readStream.on('end', () => {
                            results.set(normalizedEntry, Buffer.concat(chunks));
                            targets.delete(normalizedEntry);
                            if (targets.size === 0) {
                                finalize();
                            } else {
                                zipfile.readEntry();
                            }
                        });
                        readStream.on('error', (streamError) => {
                            console.warn(`Error reading stream: ${streamError.message}`);
                            zipfile.readEntry();
                        });
                    });
                });

                zipfile.on('error', (zipError) => {
                    console.warn('ZIP processing error', zipError);
                    finalize();
                });
                zipfile.on('close', finalize);
                zipfile.on('end', finalize);
            });
        } catch (error) {
            console.warn('Failed to process ZIP buffer', error);
            resolve(results);
        }
    });
}

export function ensureDirectory(dirPath: string): boolean {
    try {
        if (!fs.existsSync(dirPath)) {
            fs.mkdirSync(dirPath, { recursive: true });
        } else if (!fs.statSync(dirPath).isDirectory()) {
            console.warn(`ensureDirectory: Path ${dirPath} exists and is not a directory.`);
            return false;
        }
        return true;
    } catch (error) {
        console.error(`ensureDirectory: Failed to prepare directory ${dirPath}`, error);
        return false;
    }
}

export async function getImageBuffers(zipFilePath: string): Promise<[string, Buffer][]> {
    return new Promise((resolve, reject) => {
        if (!fs.existsSync(zipFilePath)) {
            reject(new Error('File not found'));
            return;
        }

        const imageBuffers: [string, Buffer][] = [];

        yauzl.open(zipFilePath, { lazyEntries: true }, (err, zipfile) => {
            if (err || !zipfile) {
                reject(err ?? new Error('Failed to open zip file'));
                return;
            }
            zipfile.readEntry();
            zipfile.on('entry', (entry) => {
                const mimeType = mime.lookup(entry.fileName);
                if (
                    typeof mimeType === 'string' &&
                    mimeType.startsWith('image/') &&
                    !entry.fileName.startsWith('__MACOSX')
                ) {
                    zipfile.openReadStream(entry, (streamErr, readStream) => {
                        if (streamErr || !readStream) {
                            reject(streamErr ?? new Error('Failed to open zip stream'));
                            return;
                        }
                        const chunks: Buffer[] = [];
                        readStream.on('data', (chunk: Buffer) => chunks.push(chunk));
                        readStream.on('end', () => {
                            imageBuffers.push([path.parse(entry.fileName).base, Buffer.concat(chunks)]);
                            zipfile.readEntry();
                        });
                    });
                } else {
                    zipfile.readEntry();
                }
            });

            zipfile.on('end', () => resolve(imageBuffers));
            zipfile.on('error', reject);
        });
    });
}

export async function readAllChunks(readableStream: Readable | ReadableStream<Uint8Array>): Promise<Buffer[]> {
    if ('getReader' in readableStream && typeof readableStream.getReader === 'function') {
        const reader = readableStream.getReader();
        const chunks: Buffer[] = [];
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) chunks.push(Buffer.from(value));
        }
        return chunks;
    }

    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        const nodeStream = readableStream as Readable;
        nodeStream.on('data', (chunk: Buffer | Uint8Array) => {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        nodeStream.on('end', () => resolve(chunks));
        nodeStream.on('error', (error) => {
            console.error('Error while reading the stream:', error);
            reject(error);
        });
    });
}

export function getArrayBufferSlice(view: Uint8Array): ArrayBuffer {
    if (!(view instanceof Uint8Array)) {
        throw new TypeError('Expected Uint8Array');
    }
    const sliced = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
    if (sliced instanceof ArrayBuffer) {
        return sliced;
    }
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    return copy.buffer;
}

function isPlainObject(item: unknown): item is Record<string, unknown> {
    return Boolean(item && typeof item === 'object' && !Array.isArray(item));
}

export function deepMerge<T extends Record<string, any>>(target: T, source: Record<string, any>): T {
    const output: Record<string, any> = Object.assign({}, target);
    if (isPlainObject(target) && isPlainObject(source)) {
        for (const key of Object.keys(source)) {
            if (isPlainObject(source[key])) {
                if (!(key in target)) {
                    output[key] = source[key];
                } else {
                    output[key] = deepMerge(target[key], source[key]);
                }
            } else {
                output[key] = source[key];
            }
        }
    }
    return output as T;
}

export function uuidv4(): string {
    return crypto.randomUUID();
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const pad3 = (n: number) => String(n).padStart(3, '0');
const noop = () => {};

function appendWritablePermission(filePath: string, stats: fs.Stats): void {
    const currentMode = stats.mode;
    const newMode = currentMode | 0o200;
    if (newMode !== currentMode) {
        fs.chmodSync(filePath, newMode);
    }
}

export function humanizedDateTime(timestamp = Date.now()): string {
    const date = new Date(timestamp);
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}@${pad2(date.getHours())}h${pad2(date.getMinutes())}m${pad2(date.getSeconds())}s${pad3(date.getMilliseconds())}ms`;
}

export function clientRelativePath(root: string, inputPath: string): string {
    if (!inputPath.startsWith(root)) {
        throw new Error('Input path does not start with the root directory');
    }
    return inputPath.slice(root.length).split(path.sep).join('/');
}

export interface UniqueNameOptions {
    nameBuilder?: ((baseName: string, i: number) => string) | null;
    maxTries?: number;
    startIndex?: number;
}

export function getUniqueName(
    baseName: string,
    exists: (name: string) => boolean,
    { nameBuilder = null, maxTries = 1000, startIndex = 1 }: UniqueNameOptions = {},
): string | null {
    const builder = nameBuilder ?? ((base: string, i: number) => (i === 0 ? base : `${base} (${i})`));
    for (let i = startIndex; i < maxTries + startIndex; i++) {
        const name = builder(baseName, i);
        if (!exists(name)) {
            return name;
        }
    }
    return null;
}

export function sanitizeSafeCharacterReplacements(_char: string): string {
    return '_';
}

export function removeFileExtension(filename: string): string {
    return filename.replace(/\.[^.]+$/, '');
}

export function generateTimestamp(): string {
    const now = new Date();
    return `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
}

/**
 * Removes oldest backup files exceeding limit. Pre-stats each file once (O(N))
 * instead of issuing O(N log N) stat calls inside the sort comparator.
 */
export function removeOldBackups(directory: string, prefix: string, limit: number | null = null): void {
    const maxBackups = limit ?? Number(getConfigValue('backups.common.numberOfBackups', 50, 'number'));
    if (!fs.existsSync(directory)) {
        return;
    }

    const matching = fs.readdirSync(directory).filter((f) => f.startsWith(prefix));
    if (matching.length <= maxBackups) {
        return;
    }

    const withMtime: Array<{ filePath: string; mtimeMs: number }> = [];
    for (const file of matching) {
        const filePath = path.join(directory, file);
        try {
            withMtime.push({ filePath, mtimeMs: fs.statSync(filePath).mtimeMs });
        } catch {
            // File disappeared concurrently; skip
        }
    }

    withMtime.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const excess = withMtime.length - maxBackups;
    for (let i = 0; i < excess; i++) {
        try {
            fs.unlinkSync(withMtime[i].filePath);
        } catch {
            // Ignore already-deleted files
        }
    }
}

export function getImages(
    directoryPath: string,
    sortBy: 'name' | 'date' = 'name',
    type: number = MEDIA_REQUEST_TYPE.IMAGE,
): string[] {
    if (!fs.existsSync(directoryPath)) {
        return [];
    }

    const files = fs
        .readdirSync(directoryPath, { withFileTypes: true })
        .filter((dirent) => dirent.isFile())
        .map((dirent) => dirent.name)
        .filter((file) => {
            const fileType = mime.lookup(file);
            if (!fileType) return false;
            if (type & MEDIA_REQUEST_TYPE.IMAGE && fileType.startsWith('image/')) return true;
            if (type & MEDIA_REQUEST_TYPE.VIDEO && fileType.startsWith('video/')) return true;
            if (type & MEDIA_REQUEST_TYPE.AUDIO && fileType.startsWith('audio/')) return true;
            return false;
        });

    switch (sortBy) {
        case 'name':
            return files.toSorted(Intl.Collator().compare);
        case 'date': {
            const mtimes = new Map<string, number>();
            for (const file of files) {
                try {
                    mtimes.set(file, fs.statSync(path.join(directoryPath, file)).mtimeMs);
                } catch (err: any) {
                    if (err?.code !== 'ENOENT') throw err;
                    mtimes.set(file, 0);
                }
            }
            return files.toSorted((a, b) => (mtimes.get(a) ?? 0) - (mtimes.get(b) ?? 0));
        }
        default:
            return files;
    }
}

export function mergeObjectWithYaml(obj: Record<string, any>, yamlString: string): void {
    if (!yamlString) return;
    try {
        const parsedObject = yaml.parse(yamlString);
        if (Array.isArray(parsedObject)) {
            for (const item of parsedObject) {
                if (item && typeof item === 'object' && !Array.isArray(item)) {
                    Object.assign(obj, item);
                }
            }
        } else if (parsedObject && typeof parsedObject === 'object') {
            Object.assign(obj, parsedObject);
        }
    } catch {
        // ignore invalid yaml
    }
}

export function excludeKeysByYaml(obj: Record<string, any>, yamlString: string): void {
    if (!yamlString) return;
    try {
        const parsedObject = yaml.parse(yamlString);
        if (Array.isArray(parsedObject)) {
            for (const key of parsedObject) {
                delete obj[String(key)];
            }
        } else if (parsedObject && typeof parsedObject === 'object') {
            for (const key of Object.keys(parsedObject)) {
                delete obj[key];
            }
        } else if (typeof parsedObject === 'string') {
            delete obj[parsedObject];
        }
    } catch {
        // ignore invalid yaml
    }
}

export function removeColorFormatting(text: string): string {
    return stripVTControlCharacters(text);
}

export function getSeparator(n: number): string {
    return '='.repeat(n);
}

export function urlHostnameToIPv6(hostname: string): string {
    let result = hostname;
    if (result.startsWith('[')) result = result.slice(1);
    if (result.endsWith(']')) result = result.slice(0, -1);
    return result;
}

export async function canResolve(name: string, useIPv6 = true, useIPv4 = true): Promise<boolean> {
    try {
        let v6Resolved = false;
        let v4Resolved = false;

        if (useIPv6) {
            try {
                await dnsPromise.resolve6(name);
                v6Resolved = true;
            } catch {
                v6Resolved = false;
            }
        }
        if (useIPv4) {
            try {
                await dnsPromise.resolve(name);
                v4Resolved = true;
            } catch {
                v4Resolved = false;
            }
        }
        return v6Resolved || v4Resolved;
    } catch {
        return false;
    }
}

export interface IPQueryResult {
    hasIPv6Any: boolean;
    hasIPv4Any: boolean;
    hasIPv6Local: boolean;
    hasIPv4Local: boolean;
}

export async function getHasIP(): Promise<IPQueryResult> {
    let hasIPv6Any = false;
    let hasIPv6Local = false;
    let hasIPv4Any = false;
    let hasIPv4Local = false;

    const interfaces = os.networkInterfaces();
    for (const iface of Object.values(interfaces)) {
        if (!iface) continue;
        for (const info of iface) {
            if (info.family === 'IPv6') {
                hasIPv6Any = true;
                if (info.address === '::1') hasIPv6Local = true;
            }
            if (info.family === 'IPv4') {
                hasIPv4Any = true;
                if (info.address === '127.0.0.1') hasIPv4Local = true;
            }
            if (hasIPv6Any && hasIPv4Any && hasIPv6Local && hasIPv4Local) break;
        }
        if (hasIPv6Any && hasIPv4Any && hasIPv6Local && hasIPv4Local) break;
    }
    return { hasIPv6Any, hasIPv4Any, hasIPv6Local, hasIPv4Local };
}

export function stringToBool(str: string | null): boolean | string | null {
    if (str === null) return null;
    const lowered = String(str).trim().toLowerCase();
    if (lowered === 'true') return true;
    if (lowered === 'false') return false;
    return str;
}

export function setupLogLevel(): void {
    const logLevel = getConfigValue('logging.minLogLevel', LOG_LEVELS.DEBUG, 'number');
    globalThis.console.debug = logLevel <= LOG_LEVELS.DEBUG ? console.debug : noop;
    globalThis.console.info = logLevel <= LOG_LEVELS.INFO ? console.info : noop;
    globalThis.console.warn = logLevel <= LOG_LEVELS.WARN ? console.warn : noop;
    globalThis.console.error = logLevel <= LOG_LEVELS.ERROR ? console.error : noop;
}

export function safeReadFileSync(filePath: string, encoding: BufferEncoding = 'utf-8'): string | null {
    if (fs.existsSync(filePath)) {
        return fs.readFileSync(filePath, { encoding });
    }
    return null;
}

export function setWindowTitle(title: string): void {
    if (process.platform === 'win32') {
        process.title = title;
    } else {
        process.stdout.write(`\x1b]2;${title}\x1b\x5c`);
    }
}

export function mutateJsonString(jsonString: string, mutation: (json: any) => void): string {
    try {
        const json = JSON.parse(jsonString);
        mutation(json);
        return JSON.stringify(json);
    } catch (error) {
        console.error('Error parsing or mutating JSON:', error);
        return jsonString;
    }
}

export function setPermissionsSync(targetPath: string): void {
    try {
        const stats = fs.statSync(targetPath);
        if (stats.isDirectory()) {
            appendWritablePermission(targetPath, stats);
            for (const file of fs.readdirSync(targetPath)) {
                setPermissionsSync(path.join(targetPath, file));
            }
        } else {
            appendWritablePermission(targetPath, stats);
        }
    } catch (error) {
        console.error(`Error setting write permissions for ${targetPath}:`, error);
    }
}

export function isPathUnderParent(parentPath: string, childPath: string): boolean {
    const normalizedParent = path.normalize(parentPath);
    const normalizedChild = path.normalize(childPath);
    const relativePath = path.relative(normalizedParent, normalizedChild);
    return relativePath !== '..' && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath);
}

export function isFileURL(request: string | URL | Request): boolean {
    if (typeof request === 'string') return request.startsWith('file://');
    if (request instanceof URL) return request.protocol === 'file:';
    if (request instanceof Request) return request.url.startsWith('file://');
    return false;
}

export function getRequestURL(request: string | URL | Request): string {
    if (typeof request === 'string') return request;
    if (request instanceof URL) return request.href;
    if (request instanceof Request) return request.url;
    throw new TypeError('Invalid request type');
}

export function flattenSchema<T>(schema: T, api: string): T {
    if (!schema || typeof schema !== 'object') {
        return schema;
    }

    const schemaCopy = structuredClone(schema) as Record<string, any>;
    const isGoogleApi = ([CHAT_COMPLETION_SOURCES.VERTEXAI, CHAT_COMPLETION_SOURCES.MAKERSUITE] as string[]).includes(
        api,
    );

    const definitions: Record<string, any> = schemaCopy.$defs || {};
    delete schemaCopy.$defs;

    const resolve = (obj: any, parents: string[] = []): any => {
        if (!obj || typeof obj !== 'object') return obj;
        if (Array.isArray(obj)) return obj.map((item) => resolve(item, parents));

        if (typeof obj.$ref === 'string' && obj.$ref.startsWith('#/$defs/')) {
            const defName = obj.$ref.split('/').pop() as string;
            if (parents.includes(defName)) return {};
            if (definitions[defName]) {
                return resolve(structuredClone(definitions[defName]), [...parents, defName]);
            }
            return {};
        }

        const result: Record<string, any> = {};
        for (const key of Object.keys(obj)) {
            if (isGoogleApi && ['default', 'additionalProperties', 'exclusiveMinimum', 'propertyNames'].includes(key)) {
                continue;
            }
            result[key] = resolve(obj[key], parents);
        }
        return result;
    };

    const flattenedSchema = resolve(schemaCopy);
    delete flattenedSchema.$schema;
    return flattenedSchema as T;
}

export function tryWriteFileSync(filePath: string, data: string | Buffer): void {
    const directory = path.dirname(filePath);
    if (!fs.existsSync(directory)) {
        fs.mkdirSync(directory, { recursive: true });
    }
    writeFileAtomicSync(filePath, data, typeof data === 'string' ? 'utf8' : undefined);
}

export function tryReadFileSync(filePath: string): string | null {
    try {
        if (fs.existsSync(filePath)) {
            return fs.readFileSync(filePath, 'utf8');
        }
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error reading ${filePath}: ${message}`);
    }
    return null;
}

export function tryDeleteFile(filePath: string): boolean {
    if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        console.info(`Deleted file: ${filePath}`);
        return true;
    }
    console.error(`File not found '${filePath}'`);
    return false;
}

export function readFirstLine(filePath: string): Promise<string> {
    const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
    const rl = readline.createInterface({ input: stream });
    return new Promise((resolve, reject) => {
        let resolved = false;
        rl.on('line', (line) => {
            resolved = true;
            rl.close();
            stream.close();
            resolve(line);
        });
        rl.on('error', (error) => {
            resolved = true;
            reject(error);
        });
        stream.on('end', () => {
            if (!resolved) {
                resolved = true;
                resolve('');
            }
        });
    });
}

export function invalidateFirefoxCache(file: string, request: ExpressRequest, response: ExpressResponse): void {
    const mimeType = isFirefox(request) ? mime.lookup(file) : false;
    if (typeof mimeType === 'string' && mimeType.startsWith('image/')) {
        response.setHeader('Cache-Control', 'must-understand, no-store');
    }
}

export function timingSafeStringEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) {
        // Perform dummy comparison to keep timing uniform
        crypto.timingSafeEqual(bufA, bufA);
        return false;
    }
    return crypto.timingSafeEqual(bufA, bufB);
}
