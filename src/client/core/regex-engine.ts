import { LruCache } from './lru-cache.js';

export const REGEX_PLACEMENT = {
    MD_DISPLAY: 0,
    USER_INPUT: 1,
    AI_OUTPUT: 2,
    SLASH_COMMAND: 3,
    WORLD_INFO: 5,
    REASONING: 6,
} as const;

export const SUBSTITUTE_FIND_REGEX = {
    NONE: 0,
    RAW: 1,
    ESCAPED: 2,
} as const;

export interface RegexScriptRecord {
    scriptName?: string;
    findRegex?: string;
    replaceString?: string;
    trimStrings?: string[];
    placement?: number[];
    disabled?: boolean;
    markdownOnly?: boolean;
    promptOnly?: boolean;
    runOnEdit?: boolean;
    substituteRegex?: number | string;
    minDepth?: number | null;
    maxDepth?: number | null;
}

export interface RegexFilterParams {
    isMarkdown?: boolean;
    isPrompt?: boolean;
    isEdit?: boolean;
    depth?: number;
}

export interface RegexExecutionHooks {
    substituteFind: (pattern: string, mode: number) => string;
    substituteReplace: (value: string) => string;
    substituteTrim: (value: string) => string;
    compileRegex: (pattern: string) => RegExp | null;
}

/**
 * Parses a regex string (`/pattern/flags` or bare `pattern`) into a `RegExp`,
 * returning `null` if flags or syntax are invalid.
 */
export function compileRegexString(input: string): RegExp | null {
    if (typeof input !== 'string' || input.length === 0) {
        return null;
    }

    try {
        const match = input.match(/(\/?)(.+)\1([a-z]*)/i);
        if (!match) {
            return null;
        }
        const [, , pattern, flags] = match;
        if (flags && !/^(?!.*?(.).*?\1)[gmisuy]+$/.test(flags)) {
            return new RegExp(input);
        }
        return new RegExp(pattern, flags);
    } catch {
        return null;
    }
}

/**
 * Bounded LRU cache for compiled regex scripts (also caches invalid patterns as `null`).
 */
export class CompiledRegexCache {
    readonly #cache: LruCache<string, RegExp | null>;

    constructor(maxSize = 1000) {
        this.#cache = new LruCache<string, RegExp | null>(maxSize);
    }

    get(regexString: string): RegExp | null {
        let regex = this.#cache.get(regexString);
        if (regex === undefined) {
            regex = compileRegexString(regexString);
            this.#cache.set(regexString, regex);
        }

        if (!regex) {
            return null;
        }

        if (regex.global || regex.sticky) {
            regex.lastIndex = 0;
        }
        return regex;
    }

    clear(): void {
        this.#cache.clear();
    }
}

/**
 * Escapes regex metacharacters and control characters inside macro values used in `findRegex`.
 */
export function sanitizeRegexMacroValue(value: string): string {
    if (!value || typeof value !== 'string') {
        return value;
    }
    return value.replaceAll(/[\n\r\t\v\f\0.^$*+?{}[\]\\/|()]/gs, (ch) => {
        switch (ch) {
            case '\n':
                return '\\n';
            case '\r':
                return '\\r';
            case '\t':
                return '\\t';
            case '\v':
                return '\\v';
            case '\f':
                return '\\f';
            case '\0':
                return '\\0';
            default:
                return `\\${ch}`;
        }
    });
}

/**
 * Determines whether a regex script should execute for a given placement and render context.
 */
export function shouldRunRegexScript(
    script: RegexScriptRecord | null | undefined,
    placement: number,
    params: RegexFilterParams = {},
): boolean {
    if (!script || script.disabled || !script.findRegex || !Array.isArray(script.placement)) {
        return false;
    }

    const { isMarkdown, isPrompt, isEdit, depth } = params;
    const modeMatches =
        Boolean(script.markdownOnly && isMarkdown) ||
        Boolean(script.promptOnly && isPrompt) ||
        (!script.markdownOnly && !script.promptOnly && !isMarkdown && !isPrompt);

    if (!modeMatches) {
        return false;
    }

    if (isEdit && !script.runOnEdit) {
        return false;
    }

    if (typeof depth === 'number') {
        if (
            script.minDepth !== null &&
            script.minDepth !== undefined &&
            !Number.isNaN(script.minDepth) &&
            script.minDepth >= -1 &&
            depth < script.minDepth
        ) {
            return false;
        }
        if (
            script.maxDepth !== null &&
            script.maxDepth !== undefined &&
            !Number.isNaN(script.maxDepth) &&
            script.maxDepth >= 0 &&
            depth > script.maxDepth
        ) {
            return false;
        }
    }

    return script.placement.includes(placement);
}

/**
 * Executes a single regex script against `rawString` with capture-group & trim-string support.
 */
export function executeRegexScript(
    script: RegexScriptRecord | null | undefined,
    rawString: string,
    hooks: RegexExecutionHooks,
): string {
    if (!script || script.disabled || !script.findRegex || !rawString) {
        return rawString;
    }

    const mode = Number(script.substituteRegex ?? SUBSTITUTE_FIND_REGEX.NONE);
    const regexString = hooks.substituteFind(script.findRegex, mode);
    const findRegex = hooks.compileRegex(regexString);
    if (!findRegex) {
        return rawString;
    }

    const trimStrings = Array.isArray(script.trimStrings) ? script.trimStrings : [];
    const template = String(script.replaceString ?? '').replace(/\{\{match\}\}/gi, '$0');

    return rawString.replace(findRegex, (...args: unknown[]) => {
        const fullMatch = String(args[0] ?? '');
        const replaceWithGroups = template.replaceAll(
            /\$(\d+)|\$<([^>]+)>/g,
            (_token, num?: string, groupName?: string) => {
                let captured: unknown = fullMatch;
                if (num !== undefined) {
                    const idx = Number(num);
                    captured = idx === 0 ? fullMatch : args[idx];
                } else if (groupName !== undefined) {
                    const lastArg = args[args.length - 1];
                    captured =
                        lastArg && typeof lastArg === 'object'
                            ? (lastArg as Record<string, unknown>)[groupName]
                            : undefined;
                }

                if (captured === undefined || captured === null || captured === '') {
                    return '';
                }

                let filtered = String(captured);
                for (const trimEntry of trimStrings) {
                    const subTrim = hooks.substituteTrim(trimEntry);
                    if (subTrim) {
                        filtered = filtered.replaceAll(subTrim, '');
                    }
                }
                return filtered;
            },
        );

        return hooks.substituteReplace(replaceWithGroups);
    });
}
