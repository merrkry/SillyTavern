export const DEFAULT_FORMAT_CACHE_LIMIT = 500;
export const MAX_CACHEABLE_MESSAGE_LENGTH = 131_072;

export interface ChatMessageDepthLike {
    is_system?: boolean;
}

export interface RegexScriptLike {
    disabled?: boolean;
    markdownOnly?: boolean;
    findRegex?: string;
    replaceString?: string;
    placement?: number[];
    minDepth?: number | null;
    maxDepth?: number | null;
    substituteRegex?: number | string;
    trimStrings?: string[];
}

export interface RegexSignatureResult {
    cacheable: boolean;
    signature: string;
    usesNames: boolean;
}

export interface FormatCacheKeyParams {
    mes: string;
    characterName: string;
    isSystem: boolean;
    isUser: boolean;
    isReasoning: boolean;
    regexPlacement: number;
    sanitizerKey: string;
    markdownProcessorVersion: number;
    formatCacheVersion: number;
    autoFixMarkdown: boolean;
    encodeTags: boolean;
    allowName2Display: boolean;
    reasoningPrefix: string;
    reasoningSuffix: string;
    markdownEscapeStrings: string;
    externalMediaAllowed: boolean;
    regexSignature: string;
    name1?: string;
    name2?: string;
}

const MACRO_PATTERN = /\{\{([^}]+)\}\}/g;

function inspectMacroUsage(text: string | undefined): { dynamic: boolean; usesNames: boolean } {
    if (!text?.includes('{{')) {
        return { dynamic: false, usesNames: false };
    }

    let usesNames = false;
    MACRO_PATTERN.lastIndex = 0;
    let match = MACRO_PATTERN.exec(text);
    while (match !== null) {
        const macroName = match[1].trim().toLowerCase();
        if (macroName === 'match') {
            match = MACRO_PATTERN.exec(text);
            continue;
        }
        if (macroName === 'user' || macroName === 'char') {
            usesNames = true;
            match = MACRO_PATTERN.exec(text);
            continue;
        }
        return { dynamic: true, usesNames };
    }

    return { dynamic: false, usesNames };
}

/**
 * Computes a deterministic cache signature for active markdown regex scripts at the given
 * placement and message depth. Marks the result non-cacheable when any applicable script
 * references dynamic macros beyond {{match}}, {{user}}, and {{char}}.
 */
export function computeRegexScriptsSignature(
    scripts: readonly RegexScriptLike[] | null | undefined,
    placement: number,
    depth: number | undefined,
    isRegexDisabled: boolean,
): RegexSignatureResult {
    if (isRegexDisabled) {
        return { cacheable: true, signature: 'off', usesNames: false };
    }

    if (!scripts || scripts.length === 0) {
        return { cacheable: true, signature: '', usesNames: false };
    }

    const parts: string[] = [];
    let usesNames = false;

    for (let i = 0; i < scripts.length; i++) {
        const script = scripts[i];
        if (!script || script.disabled || !script.markdownOnly || !script.findRegex) {
            continue;
        }
        if (!Array.isArray(script.placement) || !script.placement.includes(placement)) {
            continue;
        }

        if (typeof depth === 'number') {
            if (
                script.minDepth !== null &&
                script.minDepth !== undefined &&
                !Number.isNaN(script.minDepth) &&
                script.minDepth >= -1 &&
                depth < script.minDepth
            ) {
                continue;
            }
            if (
                script.maxDepth !== null &&
                script.maxDepth !== undefined &&
                !Number.isNaN(script.maxDepth) &&
                script.maxDepth >= 0 &&
                depth > script.maxDepth
            ) {
                continue;
            }
        }

        if (Number(script.substituteRegex) !== 0) {
            const findUsage = inspectMacroUsage(script.findRegex);
            if (findUsage.dynamic) {
                return { cacheable: false, signature: '', usesNames: false };
            }
            if (findUsage.usesNames) {
                usesNames = true;
            }
        }

        const replaceUsage = inspectMacroUsage(script.replaceString);
        if (replaceUsage.dynamic) {
            return { cacheable: false, signature: '', usesNames: false };
        }
        if (replaceUsage.usesNames) {
            usesNames = true;
        }

        const trimStrings = Array.isArray(script.trimStrings) ? script.trimStrings : [];
        for (let t = 0; t < trimStrings.length; t++) {
            const trimUsage = inspectMacroUsage(trimStrings[t]);
            if (trimUsage.dynamic) {
                return { cacheable: false, signature: '', usesNames: false };
            }
            if (trimUsage.usesNames) {
                usesNames = true;
            }
        }

        parts.push(
            `${script.findRegex}\x1f${script.replaceString ?? ''}\x1f${script.substituteRegex ?? 0}\x1f${trimStrings.join('\x1e')}`,
        );
    }

    return {
        cacheable: true,
        signature: parts.join('\x1d'),
        usesNames,
    };
}

/**
 * Serializes plain DOMPurify sanitizer override objects into a stable cache key fragment.
 * Returns null if overrides contain non-primitive/non-serializable values.
 */
export function serializeSanitizerOverrides(overrides: Record<string, unknown> | null | undefined): string | null {
    if (!overrides) {
        return '';
    }

    const keys = Object.keys(overrides);
    if (keys.length === 0) {
        return '';
    }

    keys.sort();
    const parts: string[] = [];
    for (const key of keys) {
        const value = overrides[key];
        if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
            parts.push(`${key}=${String(value)}`);
        } else if (
            Array.isArray(value) &&
            value.every(
                (item) =>
                    item === null || typeof item === 'boolean' || typeof item === 'number' || typeof item === 'string',
            )
        ) {
            parts.push(`${key}=[${value.map(String).join(',')}]`);
        } else {
            return null;
        }
    }

    return parts.join(';');
}

export function buildFormatCacheKey(params: FormatCacheKeyParams): string {
    const flags =
        (params.isSystem ? 1 : 0) |
        (params.isUser ? 2 : 0) |
        (params.isReasoning ? 4 : 0) |
        (params.autoFixMarkdown ? 8 : 0) |
        (params.encodeTags ? 16 : 0) |
        (params.allowName2Display ? 32 : 0) |
        (params.externalMediaAllowed ? 64 : 0);

    return [
        params.formatCacheVersion,
        params.markdownProcessorVersion,
        flags,
        params.regexPlacement,
        params.characterName,
        params.sanitizerKey,
        params.reasoningPrefix,
        params.reasoningSuffix,
        params.markdownEscapeStrings,
        params.regexSignature,
        params.name1 ?? '',
        params.name2 ?? '',
        params.mes,
    ].join('\x00');
}

/**
 * Bounded LRU cache backed by Map insertion order (O(1) get/set/eviction).
 */
export class FormatCache {
    readonly #maxEntries: number;
    readonly #entries = new Map<string, string>();

    constructor(maxEntries = DEFAULT_FORMAT_CACHE_LIMIT) {
        this.#maxEntries = Math.max(1, Math.floor(maxEntries));
    }

    get size(): number {
        return this.#entries.size;
    }

    get(key: string): string | undefined {
        const value = this.#entries.get(key);
        if (value === undefined) {
            return undefined;
        }
        // Promote entry to most-recently-used position.
        this.#entries.delete(key);
        this.#entries.set(key, value);
        return value;
    }

    set(key: string, value: string): void {
        if (this.#entries.has(key)) {
            this.#entries.delete(key);
        } else if (this.#entries.size >= this.#maxEntries) {
            const oldestKey = this.#entries.keys().next().value;
            if (oldestKey !== undefined) {
                this.#entries.delete(oldestKey);
            }
        }
        this.#entries.set(key, value);
    }

    delete(key: string): boolean {
        return this.#entries.delete(key);
    }

    clear(): void {
        this.#entries.clear();
    }
}

/**
 * Revision-cached O(1) lookup index mapping chat message indices to their non-system depth
 * (count of non-system messages strictly after `messageId`, or `undefined` if system / out-of-range).
 *
 * Rebuilds its compact Int32Array only when chat length, system-message state, or explicit
 * revision changes, eliminating O(N^2) scans during batch renders.
 */
export class MessageDepthIndex {
    #chatRef: readonly ChatMessageDepthLike[] | null = null;
    #length = -1;
    #systemCount = -1;
    #revision = 0;
    #cachedRevision = -1;
    #firstRef: ChatMessageDepthLike | undefined = undefined;
    #lastRef: ChatMessageDepthLike | undefined = undefined;
    #depths = new Int32Array(0);
    #needsSystemVerify = false;
    #verifyScheduled = false;

    get systemCount(): number {
        return this.#systemCount;
    }

    invalidate(): void {
        this.#revision++;
    }

    #scheduleSystemVerify(): void {
        if (this.#verifyScheduled) {
            return;
        }
        this.#verifyScheduled = true;
        queueMicrotask(() => {
            this.#verifyScheduled = false;
            this.#needsSystemVerify = true;
        });
    }

    #rebuild(chat: readonly ChatMessageDepthLike[]): void {
        const len = chat.length;
        const nextDepths = this.#depths.length === len ? this.#depths : new Int32Array(len);
        let nonSystemAfter = 0;
        let systemCount = 0;

        for (let i = len - 1; i >= 0; i--) {
            if (chat[i]?.is_system) {
                nextDepths[i] = -1;
                systemCount++;
            } else {
                nextDepths[i] = nonSystemAfter;
                nonSystemAfter++;
            }
        }

        this.#chatRef = chat;
        this.#length = len;
        this.#systemCount = systemCount;
        this.#cachedRevision = this.#revision;
        this.#firstRef = len > 0 ? chat[0] : undefined;
        this.#lastRef = len > 0 ? chat[len - 1] : undefined;
        this.#depths = nextDepths;
        this.#needsSystemVerify = false;
        this.#scheduleSystemVerify();
    }

    #verifySystemFlags(chat: readonly ChatMessageDepthLike[]): boolean {
        const len = chat.length;
        let systemCount = 0;
        for (let i = 0; i < len; i++) {
            const isSys = Boolean(chat[i]?.is_system);
            if (isSys) {
                systemCount++;
            }
            if ((this.#depths[i] === -1) !== isSys) {
                return false;
            }
        }
        return systemCount === this.#systemCount;
    }

    getDepth(chat: readonly ChatMessageDepthLike[], messageId: number | string): number | undefined {
        const id = Number(messageId);
        if (!Number.isInteger(id) || id < 0 || id >= chat.length) {
            return undefined;
        }

        const len = chat.length;
        const needsRebuild =
            this.#chatRef !== chat ||
            this.#length !== len ||
            this.#cachedRevision !== this.#revision ||
            (len > 0 && (chat[0] !== this.#firstRef || chat[len - 1] !== this.#lastRef)) ||
            (this.#depths[id] === -1) !== Boolean(chat[id]?.is_system);

        if (needsRebuild) {
            this.#rebuild(chat);
        } else if (this.#needsSystemVerify) {
            if (!this.#verifySystemFlags(chat)) {
                this.#rebuild(chat);
            } else {
                this.#needsSystemVerify = false;
                this.#scheduleSystemVerify();
            }
        }

        const depth = this.#depths[id];
        return depth >= 0 ? depth : undefined;
    }
}

export const formatCache = new FormatCache(DEFAULT_FORMAT_CACHE_LIMIT);
export const messageDepthIndex = new MessageDepthIndex();

let formatCacheVersion = 0;

export function getFormatCacheVersion(): number {
    return formatCacheVersion;
}

export function invalidateFormatCache(): void {
    formatCacheVersion++;
    formatCache.clear();
}

export function getMessageDepth(chat: readonly ChatMessageDepthLike[], messageId: number | string): number | undefined {
    return messageDepthIndex.getDepth(chat, messageId);
}

export function invalidateDepthIndex(): void {
    messageDepthIndex.invalidate();
}
