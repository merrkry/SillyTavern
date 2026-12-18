/**
 * Strictly typed pure message formatting transforms, media metadata migration,
 * and generation timer formatting extracted from `src/client/script.ts` and `src/client/scripts/power-user.ts`.
 */

import { MEDIA_DISPLAY, MEDIA_TYPE } from '../scripts/constants.js';
import { countOccurrences, escapeHtml, escapeRegex, isOdd } from './text-utils.js';

const MARKDOWN_FORMAT_PAIR_REGEX = /([*_]{1,2})([\s\S]*?)\1/gm;
const MARKDOWN_EDGE_SPACE_REGEX =
    /(\*|_)([\t \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]+)|([\t \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]+)(\*|_)/g;
const HTML_TAG_REGEX = /<([^>]+)>/g;
const QUOTE_WRAP_REGEX =
    /<style>[\s\S]*?<\/style>|```[\s\S]*?```|~~~[\s\S]*?~~~|``[\s\S]*?``|`[\s\S]*?`|(".*?")|(\u201C.*?\u201D)|(\u00AB.*?\u00BB)|(\u300C.*?\u300D)|(\u300E.*?\u300F)|(\uFF02.*?\uFF02)/gim;
const CODE_BLOCK_HTML_REGEX = /<code([^>]*)>[\s\S]*?<\/code>/g;

let cachedNegativeLookbehindGtRegex: RegExp | null = null;

function getNegativeLookbehindGtRegex(): RegExp {
    cachedNegativeLookbehindGtRegex ??= /(?<!^|\n\s*)>/g;
    return cachedNegativeLookbehindGtRegex;
}

/**
 * Fixes malformed markdown emphasis spacing (`* text *` -> `*text*`) in a single linear pass,
 * and when `forDisplay` is true, closes odd unpaired `*` and `"` delimiters per line.
 */
export function fixMarkdown(text: string, forDisplay: boolean): string {
    let newText = text.replace(MARKDOWN_FORMAT_PAIR_REGEX, (matchText) =>
        matchText.replace(MARKDOWN_EDGE_SPACE_REGEX, '$1$4'),
    );

    if (!forDisplay) {
        return newText;
    }

    const lines = newText.split('\n');
    for (let index = 0; index < lines.length; index++) {
        let line = lines[index] ?? '';
        for (const char of ['*', '"'] as const) {
            if (line.includes(char) && isOdd(countOccurrences(line, char))) {
                line = `${line.trimEnd()}${char}`;
            }
        }
        lines[index] = line;
    }

    newText = lines.join('\n');
    return newText;
}

/**
 * Encodes `<` and non-blockquote `>` angle brackets when HTML tag encoding is enabled.
 */
export function encodeAngleBrackets(text: string, supportsLookbehind: boolean): string {
    if (supportsLookbehind) {
        return text.replaceAll('<', '&lt;').replace(getNegativeLookbehindGtRegex(), '&gt;');
    }
    return text.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * Escapes `<`/`>` in the first occurrence of reasoning prefix/suffix delimiters so they stay visible.
 */
export function escapeReasoningDelimiters(text: string, prefix?: string, suffix?: string): string {
    let result = text;
    for (const delimiter of [prefix, suffix]) {
        if (!delimiter || delimiter.trim().length === 0) {
            continue;
        }
        if (result.includes(delimiter)) {
            result = result.replace(delimiter, escapeHtml(delimiter));
        }
    }
    return result;
}

/**
 * Wraps quoted dialogue in `<q>...</q>` while skipping HTML tag attributes, `<style>` blocks, and code spans.
 */
export function wrapQuotedText(text: string, encodeTags: boolean): string {
    let result = text;

    if (!encodeTags) {
        result = result.replace(HTML_TAG_REGEX, (_full, contents: string) => `<${contents.replace(/"/g, '\ufffe')}>`);
    }

    result = result.replace(
        QUOTE_WRAP_REGEX,
        (match, p1?: string, p2?: string, p3?: string, p4?: string, p5?: string, p6?: string) => {
            if (p1) {
                return `<q>"${p1.slice(1, -1)}"</q>`;
            }
            if (p2) {
                return `<q>“${p2.slice(1, -1)}”</q>`;
            }
            if (p3) {
                return `<q>«${p3.slice(1, -1)}»</q>`;
            }
            if (p4) {
                return `<q>「${p4.slice(1, -1)}」</q>`;
            }
            if (p5) {
                return `<q>『${p5.slice(1, -1)}』</q>`;
            }
            if (p6) {
                return `<q>＂${p6.slice(1, -1)}＂</q>`;
            }
            return match;
        },
    );

    if (!encodeTags) {
        result = result.replace(/\ufffe/g, '"');
    }

    return result;
}

/**
 * Unescapes double-encoded `&amp;` entities inside rendered `<code>...</code>` blocks without matching across tags.
 */
export function unescapeCodeBlockEntities(html: string): string {
    if (!html.includes('<code')) {
        return html;
    }
    return html.replace(CODE_BLOCK_HTML_REGEX, (match) => match.replace(/&amp;/g, '&'));
}

/**
 * Strips leading `CharacterName:` prefixes at start-of-message or start-of-line.
 */
export function stripCharacterNamePrefix(html: string, characterName: string): string {
    if (!characterName) {
        return html;
    }
    return html.replace(new RegExp(`(^|\n)${escapeRegex(characterName)}:`, 'g'), '$1');
}

export interface MessageMediaItem {
    type: string;
    url: string;
    [key: string]: unknown;
}

export interface MessageExtraLike {
    file?: unknown;
    files?: unknown[];
    image?: unknown;
    video?: unknown;
    image_swipes?: unknown[];
    media?: MessageMediaItem[];
    media_display?: string;
    media_index?: number;
    [key: string]: unknown;
}

export interface ChatMessageMediaHost {
    extra?: MessageExtraLike;
}

function isPlainObjectProperty(obj: object, name: string): boolean {
    if (!Object.hasOwn(obj, name)) {
        return false;
    }
    const descriptor = Object.getOwnPropertyDescriptor(obj, name);
    return Boolean(descriptor?.enumerable && descriptor?.configurable && descriptor?.writable);
}

function isGetterObjectProperty(obj: object, name: string): boolean {
    if (!Object.hasOwn(obj, name)) {
        return false;
    }
    const descriptor = Object.getOwnPropertyDescriptor(obj, name);
    return typeof descriptor?.get === 'function';
}

function addArrayAutoWrapper(
    obj: MessageExtraLike,
    plainProperty: string,
    arrayProperty: 'files' | 'media',
    filterFn: (value: MessageMediaItem) => boolean = () => true,
    mapFn: (value: MessageMediaItem) => unknown = (item) => item,
): void {
    if (isGetterObjectProperty(obj, plainProperty)) {
        return;
    }

    Object.defineProperty(obj, plainProperty, {
        get(this: MessageExtraLike) {
            console.trace(
                `Attempting to GET an array-wrapped property '${plainProperty}'. Use the array property '${arrayProperty}' instead.`,
            );
            const raw = this[arrayProperty];
            const array = Array.isArray(raw) ? (raw as MessageMediaItem[]).filter(filterFn).map(mapFn) : [];
            return array.length > 0 ? array[0] : undefined;
        },
        set() {
            console.trace(
                `Attempting to SET an array-wrapped property '${plainProperty}'. Use the array property '${arrayProperty}' instead.`,
            );
        },
        enumerable: false,
        configurable: false,
    });
}

function migrateMediaToArray(obj: MessageExtraLike): void {
    if (isPlainObjectProperty(obj, 'file')) {
        if (!Array.isArray(obj.files)) {
            obj.files = [];
        }
        const fileValue = obj.file;
        delete obj.file;
        if (fileValue) {
            obj.files.push(fileValue);
        }
    }

    if (Array.isArray(obj.image_swipes)) {
        if (!Array.isArray(obj.media)) {
            obj.media = [];
        }
        for (const swipe of obj.image_swipes) {
            if (swipe && typeof swipe === 'string') {
                obj.media_display = MEDIA_DISPLAY.GALLERY;
                obj.media.push({ type: MEDIA_TYPE.IMAGE, url: swipe });
            }
        }
        delete obj.image_swipes;
    }

    if (isPlainObjectProperty(obj, 'image')) {
        if (!Array.isArray(obj.media)) {
            obj.media = [];
        }
        const imageValue = obj.image;
        delete obj.image;
        if (imageValue && typeof imageValue === 'string') {
            obj.media.push({ type: MEDIA_TYPE.IMAGE, url: imageValue });
        }
        if (obj.media_display === MEDIA_DISPLAY.GALLERY) {
            const selectedIndex = obj.media.findIndex((item) => item.url === imageValue);
            if (selectedIndex > -1) {
                obj.media_index = selectedIndex;
            }
        }
        obj.media = obj.media.filter(
            (item, idx, arr) => idx === arr.findIndex((candidate) => candidate.url === item.url),
        );
    }

    if (isPlainObjectProperty(obj, 'video')) {
        if (!Array.isArray(obj.media)) {
            obj.media = [];
        }
        const videoValue = obj.video;
        delete obj.video;
        if (videoValue && typeof videoValue === 'string') {
            obj.media.push({ type: MEDIA_TYPE.VIDEO, url: videoValue });
        }
    }
}

/**
 * Migrates legacy single-media fields (`file`, `image`, `video`, `image_swipes`) on `mes.extra`
 * to array properties (`files`, `media`) and attaches backwards-compatible non-enumerable getters.
 */
export function ensureMessageMediaArray(mes: ChatMessageMediaHost | null | undefined): void {
    if (!mes?.extra || typeof mes.extra !== 'object') {
        return;
    }

    migrateMediaToArray(mes.extra);
    addArrayAutoWrapper(mes.extra, 'file', 'files');
    addArrayAutoWrapper(
        mes.extra,
        'image',
        'media',
        (item) => item.type === MEDIA_TYPE.IMAGE,
        (item) => item.url,
    );
    addArrayAutoWrapper(
        mes.extra,
        'video',
        'media',
        (item) => item.type === MEDIA_TYPE.VIDEO,
        (item) => item.url,
    );
}

const VALID_MEDIA_DISPLAY_VALUES = new Set<string>(Object.values(MEDIA_DISPLAY));

export function resolveMediaDisplay(mes: ChatMessageMediaHost | null | undefined, defaultDisplay?: string): string {
    const value = mes?.extra?.media_display || defaultDisplay || MEDIA_DISPLAY.LIST;
    return VALID_MEDIA_DISPLAY_VALUES.has(value) ? value : MEDIA_DISPLAY.LIST;
}

export function resolveMediaIndex(mes: ChatMessageMediaHost | null | undefined): number {
    const media = mes?.extra?.media;
    if (!Array.isArray(media)) {
        return 0;
    }
    const value = mes?.extra?.media_index;
    if (typeof value !== 'number' || Number.isNaN(value) || value < 0 || value >= media.length) {
        return 0;
    }
    return value;
}

export interface GenerationTimerDisplay {
    timerValue?: string;
    timerTitle?: string;
}

/**
 * Formats generation duration, TTFT, reasoning duration, and tokens/sec tooltip from timestamps.
 */
export function formatGenerationTimerDisplay(
    seconds: number,
    startedLabel: string,
    finishedLabel: string,
    tokenCount?: number | null,
    reasoningDuration?: number | null,
    timeToFirstToken?: number | null,
): GenerationTimerDisplay {
    const timerValue = `${seconds.toFixed(1)}s`;
    const timerTitle = [
        `Generation queued: ${startedLabel}`,
        `Reply received: ${finishedLabel}`,
        `Time to generate: ${seconds} seconds`,
        timeToFirstToken ? `Time to first token: ${timeToFirstToken / 1000} seconds` : '',
        reasoningDuration && reasoningDuration > 0 ? `Time to think: ${reasoningDuration / 1000} seconds` : '',
        tokenCount && tokenCount > 0 ? `Token rate: ${Number(tokenCount / seconds).toFixed(3)} t/s` : '',
    ]
        .filter(Boolean)
        .join('\n')
        .trim();

    if (Number.isNaN(seconds) || seconds < 0) {
        return { timerValue: '', timerTitle };
    }

    return { timerValue, timerTitle };
}
