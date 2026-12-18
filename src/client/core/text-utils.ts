/**
 * Strictly typed, pure DOM-free text, object, array, hashing, and formatting utilities.
 * Extracted from `src/client/scripts/utils.ts` and re-exported there for 100% plugin compatibility.
 */

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DIGITS_ONLY_REGEX = /^\d+$/;
const EMOJI_REGEX = /(\p{Emoji_Presentation}|\p{Extended_Pictographic})/u;
const SENTENCE_END_PUNCTUATION = new Set([
    '.',
    '!',
    '?',
    '*',
    '"',
    ')',
    '}',
    '`',
    ']',
    '$',
    '。',
    '！',
    '？',
    '”',
    '）',
    '】',
    '’',
    '」',
    '_',
]);
const DATA_URL_REGEX =
    /^data:([a-z]+\/[a-z0-9-+.]+(;[a-z-]+=[a-z0-9-]+)*;?)?(base64)?,([a-z0-9!$&',()*+;=\-_%.~:@/?#]+)?$/i;
const ESCAPE_REGEX_PATTERN = /[/\-\\^$*+?.()|[\]{}]/g;

export function isObject(item: unknown): item is Record<string, unknown> {
    return Boolean(item) && typeof item === 'object' && !Array.isArray(item);
}

export function deepMerge<T extends Record<string, unknown>, S extends Record<string, unknown>>(
    target: T,
    source: S,
): T & S {
    const output: Record<string, unknown> = { ...target };
    if (isObject(target) && isObject(source)) {
        for (const key of Object.keys(source)) {
            const sourceVal = source[key];
            if (isObject(sourceVal)) {
                const targetVal = target[key];
                if (!(key in target) || !isObject(targetVal)) {
                    output[key] = sourceVal;
                } else {
                    output[key] = deepMerge(targetVal, sourceVal);
                }
            } else {
                output[key] = sourceVal;
            }
        }
    }
    return output as T & S;
}

export function ensurePlainObject(obj: unknown): Record<string, unknown> {
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
        return {};
    }
    return obj as Record<string, unknown>;
}

export function escapeHtml(str: unknown): string {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function sanitizeSelector(str: unknown, replacement = '_'): string {
    return String(str).replace(/[^a-z0-9_-]/gi, replacement);
}

export function isValidUrl(value: string): boolean {
    try {
        return Boolean(new URL(value));
    } catch {
        return false;
    }
}

export function isUuid(value: string): boolean {
    return UUID_REGEX.test(value);
}

export function stringToRange(input: unknown, min: number, max: number): { start: number; end: number } | null {
    const text = typeof input === 'string' ? input : String(input);
    let start: number;
    let end: number;

    if (text.includes('-')) {
        const parts = text.split('-');
        start = parts[0] ? Number.parseInt(parts[0], 10) : Number.NaN;
        end = parts[1] ? Number.parseInt(parts[1], 10) : Number.NaN;
    } else {
        start = Number.parseInt(text, 10);
        end = start;
    }

    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start < min || end > max) {
        return null;
    }

    return { start, end };
}

export function onlyUnique<T>(value: T, index: number, array: readonly T[]): boolean {
    return array.indexOf(value) === index;
}

export function onlyUniqueJson<T>(value: T, index: number, array: readonly T[]): boolean {
    const target = JSON.stringify(value);
    for (let i = 0; i < index; i++) {
        if (JSON.stringify(array[i]) === target) {
            return false;
        }
    }
    return true;
}

export function removeFromArray<T>(array: T[], item: T): boolean {
    const index = array.indexOf(item);
    if (index === -1) {
        return false;
    }
    array.splice(index, 1);
    return true;
}

export function normalizeArray<T>(arr: readonly T[] | null | undefined): T[] {
    const normalized: T[] = [];
    const seen = new Set<unknown>();
    for (const entry of arr ?? []) {
        const value = typeof entry === 'string' ? (entry.trim() as unknown as T) : entry;
        if (value && !seen.has(value)) {
            seen.add(value);
            normalized.push(value);
        }
    }
    return normalized;
}

export function isDigitsOnly(str: string): boolean {
    return DIGITS_ONLY_REGEX.test(str);
}

export function shuffle<T>(array: T[]): T[] {
    let currentIndex = array.length;
    while (currentIndex !== 0) {
        const randomIndex = Math.floor(Math.random() * currentIndex);
        currentIndex--;
        const tmp = array[currentIndex] as T;
        array[currentIndex] = array[randomIndex] as T;
        array[randomIndex] = tmp;
    }
    return array;
}

/**
 * 53-bit cyrb53 string hash matching SillyTavern's persisted entry hash format.
 */
export function getStringHash(str: unknown, seed = 0): number {
    if (typeof str !== 'string') {
        return 0;
    }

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

export interface UniqueNameOptions {
    nameBuilder?: ((baseName: string, index: number) => string) | null;
    maxTries?: number;
    startIndex?: number;
}

export function getUniqueName(
    baseName: string,
    exists: (name: string) => boolean,
    { nameBuilder = null, maxTries = 1000, startIndex = 0 }: UniqueNameOptions = {},
): string | null {
    const buildName = nameBuilder ?? ((base: string, idx: number) => (idx === 0 ? base : `${base} (${idx})`));
    for (let i = startIndex; i < maxTries + startIndex; i++) {
        const candidate = buildName(baseName, i);
        if (!exists(candidate)) {
            return candidate;
        }
    }
    return null;
}

export function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isSubsetOf<T>(a: unknown, b: unknown): boolean {
    if (!Array.isArray(a) || !Array.isArray(b)) {
        return false;
    }
    if (a.length >= 16 && b.length >= 4) {
        const set = new Set<T>(a);
        return b.every((val) => set.has(val));
    }
    return b.every((val) => a.includes(val));
}

export function incrementString(str: string): string {
    const match = /\d*$/.exec(str);
    const index = match?.index ?? str.length;
    const num = Number(match?.[0] ?? 0);
    return str.substring(0, index) + String(num + 1);
}

export function stringFormat(format: string, ...args: unknown[]): string {
    return format.replace(/{(\d+)}/g, (match, indexStr: string) => {
        const idx = Number(indexStr);
        return args[idx] !== undefined ? String(args[idx]) : match;
    });
}

export function trimToEndSentence(input: string): string {
    if (!input) {
        return '';
    }

    let last = -1;
    const characters = Array.from(input);
    for (let i = characters.length - 1; i >= 0; i--) {
        const char = characters[i] ?? '';
        const isEmoji = EMOJI_REGEX.test(char);

        if (SENTENCE_END_PUNCTUATION.has(char) || isEmoji) {
            if (!isEmoji && i > 0 && /[\s\n]/.test(characters[i - 1] ?? '')) {
                last = i - 1;
            } else {
                last = i;
            }
            break;
        }
    }

    if (last === -1) {
        return input.trimEnd();
    }

    return characters
        .slice(0, last + 1)
        .join('')
        .trimEnd();
}

export function trimToStartSentence(input: string): string {
    if (!input) {
        return '';
    }

    const p1 = input.indexOf('.');
    const p2 = input.indexOf('!');
    const p3 = input.indexOf('?');
    const p4 = input.indexOf('\n');

    let first = p1;
    let skip1 = false;

    if (p2 > 0 && (first <= 0 || p2 < first)) {
        first = p2;
    }
    if (p3 > 0 && (first <= 0 || p3 < first)) {
        first = p3;
    }
    if (p4 > 0 && (first <= 0 || p4 < first)) {
        first = p4;
        skip1 = true;
    }

    if (first > 0) {
        return skip1 ? input.substring(first + 1) : input.substring(first + 2);
    }
    return input;
}

export function humanFileSize(bytes: number, si = false, dp = 1): string {
    const thresh = si ? 1000 : 1024;
    if (Math.abs(bytes) < thresh) {
        return `${bytes} B`;
    }

    const units = si
        ? ['kB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB']
        : ['KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB', 'ZiB', 'YiB'];
    let u = -1;
    const r = 10 ** dp;
    let value = bytes;

    do {
        value /= thresh;
        ++u;
    } while (Math.round(Math.abs(value) * r) / r >= thresh && u < units.length - 1);

    return `${value.toFixed(dp)} ${units[u] ?? ''}`;
}

export function formatTime(seconds: number): string {
    if (!Number.isFinite(seconds) || Number.isNaN(seconds)) {
        return '0:00';
    }

    const minutes = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${minutes}:${secs.toString().padStart(2, '0')}`;
}

export function countOccurrences(str: string, needle: string): number {
    if (!needle) {
        return str.length;
    }
    let count = 0;
    let pos = 0;
    while (pos <= str.length - needle.length) {
        const found = str.indexOf(needle, pos);
        if (found === -1) {
            break;
        }
        count++;
        pos = found + 1;
    }
    return count;
}

export function parseStringArray(value: unknown): string[] {
    if (!value || typeof value !== 'string') {
        return [];
    }

    try {
        const parsedValue: unknown = JSON.parse(value);
        if (!Array.isArray(parsedValue)) {
            throw new Error('Not an array');
        }
        return parsedValue.map((x) => String(x));
    } catch {
        return value
            .split(',')
            .map((x) => x.trim())
            .filter((x) => x.length > 0);
    }
}

export function isOdd(number: number): boolean {
    return number % 2 !== 0;
}

export function splitRecursive(
    input: string,
    length: number,
    delimiters: readonly string[] = ['\n\n', '\n', ' ', ''],
): string[] {
    if (length <= 0) {
        return [input];
    }

    const delim = delimiters[0] ?? '';
    const parts = input.split(delim);

    const flatParts = parts.flatMap((part) => {
        if (part.length < length) {
            return part;
        }
        if (delimiters.length <= 1 && delim === '') {
            return part;
        }
        return splitRecursive(part, length, delimiters.slice(1));
    });

    const result: string[] = [];
    for (let i = 0; i < flatParts.length; ) {
        let currentChunk = flatParts[i] ?? '';
        let j = i + 1;
        while (j < flatParts.length) {
            const nextChunk = flatParts[j] ?? '';
            if (currentChunk.length + nextChunk.length + delim.length <= length) {
                currentChunk += delim + nextChunk;
            } else {
                break;
            }
            j++;
        }
        i = j;
        result.push(currentChunk);
    }
    return result;
}

export function isDataURL(str: unknown): boolean {
    return typeof str === 'string' && DATA_URL_REGEX.test(str);
}

export function extractAllWords(value: string | null | undefined): string[] {
    const words: string[] = [];
    if (!value) {
        return words;
    }
    for (const match of value.matchAll(/\b\w+\b/gim)) {
        words.push(match[0].toLowerCase());
    }
    return words;
}

export function escapeRegex(str: string): string {
    return str.replace(ESCAPE_REGEX_PATTERN, '\\$&');
}

export function regexFromString(input: string): RegExp | undefined {
    try {
        const match = /(\/?)(.+)\1([a-z]*)/i.exec(input);
        if (!match) {
            return undefined;
        }
        const pattern = match[2] ?? '';
        const flags = match[3] ?? '';
        if (flags && !/^(?!.*?(.).*?\1)[gmixXsuUAJ]+$/.test(flags)) {
            return new RegExp(input);
        }
        return new RegExp(pattern, flags);
    } catch {
        return undefined;
    }
}
