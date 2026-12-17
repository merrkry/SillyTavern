import moment from 'moment';
import { useAppStore } from '../../stores/useAppStore.js';

export const navigation_option = {
    none: 'none',
    previous: 'previous',
    next: 'next',
} as const;

export const PAGINATION_TEMPLATE = '';

export function shiftUpByOne(index: number): number {
    return index + 1;
}

export function shiftDownByOne(index: number): number {
    return index - 1;
}

export function canUseNegativeLookbehind(): boolean {
    try {
        // eslint-disable-next-line no-new
        /(?<!a)b/;
        return true;
    } catch {
        return false;
    }
}

export function isObject(item: any): item is Record<string, any> {
    return Boolean(item && typeof item === 'object' && !Array.isArray(item));
}

export function ensurePlainObject(value: any): Record<string, any> {
    return isObject(value) ? value : {};
}

export function deepMerge<T extends Record<string, any>>(target: T, ...sources: Array<Record<string, any>>): T {
    if (!sources.length) return target;
    const source = sources.shift();
    if (isObject(target) && isObject(source)) {
        for (const key of Object.keys(source)) {
            if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
            if (isObject(source[key])) {
                if (!target[key] || !isObject(target[key])) {
                    (target as any)[key] = {};
                }
                deepMerge(target[key], source[key]);
            } else {
                (target as any)[key] = source[key];
            }
        }
    }
    return deepMerge(target, ...sources);
}

export function escapeHtml(str: string): string {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

export function sanitizeSelector(selector: string): string {
    return String(selector ?? '').replace(/([^\w-])/g, '\\$1');
}

export function isValidUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return Boolean(parsed.protocol);
    } catch {
        return false;
    }
}

export function isExternalUrl(url: string): boolean {
    if (!url || typeof window === 'undefined') return false;
    try {
        const parsed = new URL(url, window.location.href);
        return parsed.origin !== window.location.origin;
    } catch {
        return false;
    }
}

export function isUuid(str: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(str ?? ''));
}

export function uuidv4(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}

export function convertValueType(value: any, type: string): any {
    switch (type) {
        case 'number':
            return Number(value);
        case 'boolean':
            return isTrueBoolean(String(value));
        case 'string':
            return String(value ?? '');
        default:
            return value;
    }
}

export function stringToRange(
    str: string,
    min = 0,
    max = Number.MAX_SAFE_INTEGER,
): { start: number; end: number } | null {
    const m = String(str ?? '')
        .trim()
        .match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) return null;
    const start = clamp(Number(m[1]), min, max);
    const end = clamp(Number(m[2] ?? m[1]), min, max);
    return { start: Math.min(start, end), end: Math.max(start, end) };
}

export function onlyUnique<T>(value: T, index: number, array: T[]): boolean {
    return array.indexOf(value) === index;
}

export function onlyUniqueJson<T>(value: T, index: number, array: T[]): boolean {
    const s = JSON.stringify(value);
    return array.findIndex((x) => JSON.stringify(x) === s) === index;
}

export function removeFromArray<T>(array: T[], item: T): boolean {
    const idx = array.indexOf(item);
    if (idx !== -1) {
        array.splice(idx, 1);
        return true;
    }
    return false;
}

export function normalizeArray<T>(input: T | T[] | null | undefined): T[] {
    if (input === null || input === undefined) return [];
    return Array.isArray(input) ? input : [input];
}

export function isDigitsOnly(str: string): boolean {
    return /^\d+$/.test(String(str ?? ''));
}

export function getSortableDelay(): number {
    return 50;
}

export function bufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

export function shuffle<T>(array: T[]): T[] {
    for (let i = array.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
}

export function download(content: Blob | string, fileName: string, contentType = 'application/json'): void {
    if (typeof document === 'undefined') return;
    const blob = content instanceof Blob ? content : new Blob([content], { type: contentType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function urlContentToDataUri(url: string): Promise<string> {
    const response = await fetch(url);
    const blob = await response.blob();
    return await getBase64Async(blob);
}

export function isSameFile(file1: File, file2: File): boolean {
    return file1.name === file2.name && file1.size === file2.size && file1.lastModified === file2.lastModified;
}

export async function getFileText(file: Blob): Promise<string> {
    return await file.text();
}

export async function getFileBuffer(file: Blob): Promise<ArrayBuffer> {
    return await file.arrayBuffer();
}

export function getBase64Async(file: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener('load', () => resolve(String(reader.result ?? '')));
        reader.addEventListener('error', (err) => reject(err));
        reader.readAsDataURL(file);
    });
}

export async function parseJsonFile(file: Blob): Promise<any> {
    const text = await getFileText(file);
    return JSON.parse(text);
}

export function getStringHash(str: string, seed = 0): number {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

export async function copyText(text: string): Promise<boolean> {
    try {
        if (typeof navigator !== 'undefined' && navigator.clipboard) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        // fallback below
    }
    return false;
}

const debounceMap = new WeakMap<(...args: any[]) => any, ReturnType<typeof setTimeout>>();

export function debounce<T extends (...args: any[]) => any>(func: T, timeout = 300): T & { cancel?: () => void } {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wrapped = function (this: any, ...args: any[]) {
        if (timer !== undefined) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = undefined;
            func.apply(this, args);
        }, timeout);
        debounceMap.set(wrapped, timer);
    } as T & { cancel?: () => void };
    wrapped.cancel = () => {
        if (timer !== undefined) {
            clearTimeout(timer);
            timer = undefined;
        }
    };
    return wrapped;
}

export function debounceAsync<T extends (...args: any[]) => Promise<any>>(func: T, timeout = 300): T {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pendingResolvers: Array<(v: any) => void> = [];
    let pendingRejecters: Array<(e: any) => void> = [];

    return function (this: any, ...args: any[]) {
        return new Promise((resolve, reject) => {
            pendingResolvers.push(resolve);
            pendingRejecters.push(reject);
            if (timer !== undefined) clearTimeout(timer);
            timer = setTimeout(async () => {
                const res = pendingResolvers;
                const rej = pendingRejecters;
                pendingResolvers = [];
                pendingRejecters = [];
                timer = undefined;
                try {
                    const out = await func.apply(this, args);
                    for (const r of res) r(out);
                } catch (err) {
                    for (const r of rej) r(err);
                }
            }, timeout);
        });
    } as T;
}

export function cancelDebounce(fn: any): void {
    if (typeof fn?.cancel === 'function') {
        fn.cancel();
        return;
    }
    const timer = debounceMap.get(fn);
    if (timer !== undefined) {
        clearTimeout(timer);
        debounceMap.delete(fn);
    }
}

export function throttle<T extends (...args: any[]) => any>(func: T, limit = 300): T {
    let inThrottle = false;
    return function (this: any, ...args: any[]) {
        if (!inThrottle) {
            func.apply(this, args);
            inThrottle = true;
            setTimeout(() => {
                inThrottle = false;
            }, limit);
        }
    } as T;
}

export function debouncedThrottle<T extends (...args: any[]) => any>(func: T, delayMs = 300): T {
    return debounce(func, delayMs);
}

export function isElementInViewport(el: Element | null): boolean {
    if (!el || typeof window === 'undefined') return false;
    const rect = el.getBoundingClientRect();
    return (
        rect.top >= 0 &&
        rect.left >= 0 &&
        rect.bottom <= (window.innerHeight || document.documentElement.clientHeight) &&
        rect.right <= (window.innerWidth || document.documentElement.clientWidth)
    );
}

export function getUniqueName(baseName: string, exists: (name: string) => boolean): string {
    if (!exists(baseName)) return baseName;
    let i = 1;
    while (exists(`${baseName} (${i})`)) {
        i++;
    }
    return `${baseName} (${i})`;
}

export function getFreeName(baseName: string, existingNames: string[]): string {
    const set = new Set(existingNames);
    return getUniqueName(baseName, (n) => set.has(n));
}

export function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isSubsetOf<T>(subset: T[], superset: T[]): boolean {
    const set = new Set(superset);
    return subset.every((x) => set.has(x));
}

export function incrementString(str: string): string {
    const m = str.match(/^(.*?)(\d+)$/);
    if (!m) return `${str}1`;
    return `${m[1]}${Number(m[2]) + 1}`;
}

export function stringFormat(format: string, ...args: any[]): string {
    return String(format ?? '').replace(/\{(\d+)\}/g, (match, index) => {
        const idx = Number(index);
        return args[idx] !== undefined ? String(args[idx]) : match;
    });
}

export function trimSpaces(str: string): string {
    return String(str ?? '').trim();
}

export function trimToEndSentence(input: string): string {
    const match = String(input ?? '').match(/^[\s\S]*[.!?…]["'”’)\]]*/);
    return match ? match[0] : input;
}

export function trimToStartSentence(input: string): string {
    return String(input ?? '').trimStart();
}

export function humanFileSize(bytes: number, si = false, dp = 1): string {
    const thresh = si ? 1000 : 1024;
    if (Math.abs(bytes) < thresh) return `${bytes} B`;
    const units = si
        ? ['kB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB']
        : ['KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB', 'ZiB', 'YiB'];
    let u = -1;
    let val = bytes;
    const r = 10 ** dp;
    do {
        val /= thresh;
        ++u;
    } while (Math.round(Math.abs(val) * r) / r >= thresh && u < units.length - 1);
    return `${val.toFixed(dp)} ${units[u]}`;
}

export function formatTime(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function countOccurrences(str: string, sub: string): number {
    if (!sub) return 0;
    return String(str ?? '').split(sub).length - 1;
}

export function isTrueBoolean(arg?: string | boolean | null): boolean {
    if (typeof arg === 'boolean') return arg;
    const norm = String(arg ?? '')
        .trim()
        .toLowerCase();
    return ['true', 'on', '1', 'yes'].includes(norm);
}

export function isFalseBoolean(arg?: string | boolean | null): boolean {
    if (typeof arg === 'boolean') return !arg;
    const norm = String(arg ?? '')
        .trim()
        .toLowerCase();
    return ['false', 'off', '0', 'no'].includes(norm);
}

export function parseStringArray(str: string): string[] {
    if (!str) return [];
    try {
        const parsed = JSON.parse(str);
        if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
        // fallback to comma split
    }
    return str
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
}

export function isOdd(num: number): boolean {
    return num % 2 !== 0;
}

export function timestampToMoment(timestamp: any): moment.Moment {
    if (moment.isMoment(timestamp)) return timestamp;
    if (typeof timestamp === 'number') return moment(timestamp);
    if (typeof timestamp === 'string') {
        const parsed = moment(timestamp);
        if (parsed.isValid()) return parsed;
    }
    return moment();
}

export function sortMoments(a: moment.Moment, b: moment.Moment): number {
    return a.valueOf() - b.valueOf();
}

export function splitRecursive(text: string, maxLength: number, separators = ['\n\n', '\n', ' ']): string[] {
    if (!text || text.length <= maxLength) return text ? [text] : [];
    const sep = separators[0] ?? '';
    const parts = sep ? text.split(sep) : [text];
    const chunks: string[] = [];
    let current = '';
    for (const part of parts) {
        const candidate = current ? `${current}${sep}${part}` : part;
        if (candidate.length <= maxLength) {
            current = candidate;
        } else {
            if (current) chunks.push(current);
            if (part.length > maxLength && separators.length > 1) {
                chunks.push(...splitRecursive(part, maxLength, separators.slice(1)));
                current = '';
            } else {
                current = part;
            }
        }
    }
    if (current) chunks.push(current);
    return chunks;
}

export function isDataURL(s: string): boolean {
    return typeof s === 'string' && /^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,/i.test(s);
}

export function getCharaFilename(chid?: number, options: { manualAvatarKey?: string } = {}): string | null {
    const avatar =
        options.manualAvatarKey ?? (chid !== undefined ? useAppStore.getState().characters[chid]?.avatar : undefined);
    if (!avatar) return null;
    return avatar.replace(/\.png$/i, '');
}

export function extractAllWords(str: string): string[] {
    return String(str ?? '').match(/\b\w+\b/g) ?? [];
}

export function escapeRegex(str: string): string {
    return String(str ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function regexFromString(input: string): RegExp | null {
    if (!input || typeof input !== 'string') return null;
    try {
        const match = input.match(/^\/([\s\S]*)\/([a-z]*)$/);
        if (match) {
            return new RegExp(match[1], match[2]);
        }
        return new RegExp(input);
    } catch {
        return null;
    }
}

export class Stopwatch {
    private startTime = performance.now();
    elapsed(): number {
        return performance.now() - this.startTime;
    }
    reset(): void {
        this.startTime = performance.now();
    }
}

export class RateLimiter {
    private timestamps: number[] = [];
    constructor(
        private limit: number,
        private intervalMs: number,
    ) {}
    canProceed(): boolean {
        const now = Date.now();
        this.timestamps = this.timestamps.filter((t) => now - t < this.intervalMs);
        if (this.timestamps.length < this.limit) {
            this.timestamps.push(now);
            return true;
        }
        return false;
    }
}

export function getSanitizedFilename(name: string): string {
    return Array.from(String(name ?? ''))
        .map((ch) => (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch) ? '_' : ch))
        .join('')
        .trim();
}

export function getFileExtension(fileName: string): string {
    const idx = String(fileName ?? '').lastIndexOf('.');
    return idx > 0 ? fileName.slice(idx + 1).toLowerCase() : '';
}

export function convertTextToBase64(text: string): string {
    return btoa(unescape(encodeURIComponent(text)));
}

export const supportedImageMimeTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'];

export async function waitUntilCondition(
    condition: () => boolean | Promise<boolean>,
    timeout = 5000,
    interval = 50,
): Promise<boolean> {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        if (await condition()) return true;
        await delay(interval);
    }
    return false;
}

export function collapseSpaces(str: string): string {
    return String(str ?? '')
        .replace(/\s+/g, ' ')
        .trim();
}

export function setValueByPath(obj: Record<string, any>, pathStr: string, value: any): void {
    const keys = pathStr.split('.');
    let cur = obj;
    for (let i = 0; i < keys.length - 1; i++) {
        const k = keys[i];
        if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
        cur = cur[k];
    }
    cur[keys[keys.length - 1]] = value;
}

export function deleteValueByPath(obj: Record<string, any>, pathStr: string): boolean {
    const keys = pathStr.split('.');
    let cur = obj;
    for (let i = 0; i < keys.length - 1; i++) {
        const k = keys[i];
        if (!cur[k] || typeof cur[k] !== 'object') return false;
        cur = cur[k];
    }
    const last = keys[keys.length - 1];
    if (last in cur) {
        delete cur[last];
        return true;
    }
    return false;
}

export function compareIgnoreCaseAndAccents(a: string, b: string): number {
    return String(a ?? '').localeCompare(String(b ?? ''), undefined, { sensitivity: 'base' });
}

export function equalsIgnoreCaseAndAccents(a: string, b: string): boolean {
    return compareIgnoreCaseAndAccents(a, b) === 0;
}

function normalizeAccents(s: string): string {
    return String(s ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

export function includesIgnoreCaseAndAccents(haystack: string, needle: string): boolean {
    return normalizeAccents(haystack).includes(normalizeAccents(needle));
}

export function sortIgnoreCaseAndAccents(a: string, b: string): number {
    return compareIgnoreCaseAndAccents(a, b);
}

export function findChar(params: { name?: string; avatar?: string } = {}): any {
    const chars = useAppStore.getState().characters;
    if (params.avatar) return chars.find((c) => c.avatar === params.avatar);
    if (params.name) return chars.find((c) => equalsIgnoreCaseAndAccents(c.name, params.name!));
    return undefined;
}

export function getCharIndex(character: any): number {
    if (!character) return -1;
    return useAppStore.getState().characters.findIndex((c) => c.avatar === character.avatar);
}

export function findPersona(name: string): string | undefined {
    const personas = useAppStore.getState().power_user?.personas || {};
    const entry = Object.entries(personas).find(
        ([avatar, displayName]) => equalsIgnoreCaseAndAccents(String(displayName), name) || avatar === name,
    );
    return entry?.[0];
}

export function arraysEqual<T>(a: T[], b: T[]): boolean {
    if (a.length !== b.length) return false;
    return a.every((v, i) => v === b[i]);
}

export function versionCompare(v1: string, v2: string): number {
    const p1 = String(v1 ?? '')
        .split('.')
        .map(Number);
    const p2 = String(v2 ?? '')
        .split('.')
        .map(Number);
    const len = Math.max(p1.length, p2.length);
    for (let i = 0; i < len; i++) {
        const a = p1[i] || 0;
        const b = p2[i] || 0;
        if (a !== b) return a > b ? 1 : -1;
    }
    return 0;
}

export function clamp(val: number, min: number, max: number): number {
    return Math.min(Math.max(val, min), max);
}

export function createTimeout(ms: number): { promise: Promise<void>; cancel: () => void } {
    let id: ReturnType<typeof setTimeout>;
    const promise = new Promise<void>((resolve) => {
        id = setTimeout(resolve, ms);
    });
    return { promise, cancel: () => clearTimeout(id) };
}

export function setDatasetProperty(el: HTMLElement | null, key: string, value: string): void {
    if (el) el.dataset[key] = value;
}

export function highlightRegex(text: string, regex: RegExp): string {
    return text.replace(regex, '<mark>$&</mark>');
}

export function logSlashCommandWarn(msg: string): void {
    console.warn('[SlashCommand]', msg);
}

export function textValueMatcher(params: any, data: any): any {
    if (!params?.term) return data;
    return includesIgnoreCaseAndAccents(String(data?.text ?? ''), String(params.term)) ? data : null;
}

// Lightweight DOM compat no-ops for legacy UI helpers
export function localizePagination(): void {}
export function renderPaginationDropdown(): void {}
export function paginationDropdownChangeHandler(): void {}
export function saveCaretPosition(): any {
    return null;
}
export function restoreCaretPosition(): void {}
export function resetScrollHeight(): void {}
export function initScrollHeight(): void {}
export function sortByCssOrder(): void {}
export function flashHighlight(): void {}
export function hasAnimation(): boolean {
    return false;
}
export function runAfterAnimation(_el: any, cb: () => void): void {
    cb?.();
}
export function getSelect2OptionId(x: any): string {
    return String(x?.id ?? '');
}
export function select2ModifyOptions(): void {}
export function dynamicSelect2DataViaAjax(): any {
    return {};
}
export function isSelect2ChoiceElement(): boolean {
    return false;
}
export function select2ChoiceClickSubscribe(): void {}
export function checkOverwriteExistingData(): Promise<boolean> {
    return Promise.resolve(true);
}
export function toggleDrawer(): void {}
export async function fetchFaFile(): Promise<string> {
    return '';
}
export async function fetchFa(): Promise<string[]> {
    return [];
}
export async function showFontAwesomePicker(): Promise<string | null> {
    return null;
}
export function setInfoBlock(): void {}
export function clearInfoBlock(): void {}
export function setupScrollToTop(): void {}
export function shakeElement(): void {}
export function addLongPressEvent(): void {}
export async function importFromExternalUrl(_url: string): Promise<void> {}
export async function getImageSizeFromDataURL(): Promise<{ width: number; height: number }> {
    return { width: 0, height: 0 };
}
export async function getVideoDurationFromDataURL(): Promise<number> {
    return 0;
}
export async function getVideoThumbnail(): Promise<string> {
    return '';
}
export function calculateThumbnailSize(w: number, h: number): { width: number; height: number } {
    return { width: w, height: h };
}
export async function getAudioDurationFromDataURL(): Promise<number> {
    return 0;
}
export async function extractDataFromPng(): Promise<string> {
    return '';
}
export async function saveBase64AsFile(): Promise<any> {
    return {};
}
export function loadFileToDocument(): void {}
export async function promptForAvatarFile(): Promise<File | null> {
    return null;
}
export async function resolveAvatarData(): Promise<string> {
    return '';
}
export async function ensureImageFormatSupported(f: File): Promise<File> {
    return f;
}
export async function convertImageFile(f: File): Promise<File> {
    return f;
}
export async function createThumbnail(url: string): Promise<string> {
    return url;
}
export function getReadableText(html: string): string {
    return html.replace(/<[^>]+>/g, '');
}
export async function extractTextFromPDF(): Promise<string> {
    return '';
}
export async function extractTextFromHTML(html: string): Promise<string> {
    return getReadableText(html);
}
export async function extractTextFromMarkdown(md: string): Promise<string> {
    return md;
}
export async function extractTextFromEpub(): Promise<string> {
    return '';
}
export async function extractTextFromOffice(): Promise<string> {
    return '';
}
