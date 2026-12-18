import { LruCache } from './lru-cache.js';

export const WI_REGEX_CACHE_MAX_SIZE = 2000;

export const WORLD_INFO_LOGIC = {
    AND_ANY: 0,
    NOT_ALL: 1,
    NOT_ANY: 2,
    AND_ALL: 3,
} as const;

export type WorldInfoLogic = (typeof WORLD_INFO_LOGIC)[keyof typeof WORLD_INFO_LOGIC];

export interface WorldInfoKeyMatchOptions {
    caseSensitive: boolean;
    matchWholeWords: boolean;
}

const parsedRegexCache = new LruCache<string, RegExp | null>(WI_REGEX_CACHE_MAX_SIZE);
const wholeWordRegexCache = new LruCache<string, RegExp>(WI_REGEX_CACHE_MAX_SIZE);

/**
 * Escapes all RegExp metacharacters in a plaintext string.
 */
export function escapeRegexPattern(input: string): string {
    return input.replace(/[/\-\\^$*+?.()|[\]{}]/g, '\\$&');
}

/**
 * Internal cached parser for slash-delimited regex strings (`/pattern/flags`).
 * Callers MUST reset `lastIndex = 0` before `.test()`/`.exec()` on the returned RegExp.
 */
export function parseRegexCached(input: string): RegExp | null {
    // Fast-path plaintext keys that cannot match `/pattern/flags`
    if (typeof input !== 'string' || input.length < 3 || input.charCodeAt(0) !== 47) {
        return null;
    }

    const cached = parsedRegexCache.get(input);
    if (cached !== undefined) {
        return cached;
    }

    const match = input.match(/^\/([\w\W]+?)\/([gimsuy]*)$/);
    if (!match) {
        parsedRegexCache.set(input, null);
        return null;
    }

    let [, pattern, flags] = match;

    // Reject unescaped `/` delimiters inside the pattern for cross-engine validity.
    if (/(^|[^\\])\//.test(pattern)) {
        parsedRegexCache.set(input, null);
        return null;
    }

    pattern = pattern.replace('\\/', '/');

    try {
        const regex = new RegExp(pattern, flags);
        parsedRegexCache.set(input, regex);
        return regex;
    } catch {
        parsedRegexCache.set(input, null);
        return null;
    }
}

/**
 * Returns whether a string is a valid slash-delimited regex.
 */
export function isValidDelimitedRegex(input: string): boolean {
    return parseRegexCached(input) !== null;
}

/**
 * Returns a fresh RegExp instance parsed from a slash-delimited regex string,
 * or `null` if the string is not a valid delimited regex.
 */
export function parseDelimitedRegex(input: string): RegExp | null {
    const cached = parseRegexCached(input);
    return cached ? new RegExp(cached) : null;
}

/**
 * Gets a cached whole-word boundary RegExp for a transformed single-word key.
 */
export function getWholeWordRegexCached(transformedKey: string): RegExp {
    let regex = wholeWordRegexCache.get(transformedKey);
    if (!regex) {
        // Custom boundaries to handle punctuation and non-alphanumeric characters.
        regex = new RegExp(`(?:^|\\W)(${escapeRegexPattern(transformedKey)})(?:$|\\W)`);
        wholeWordRegexCache.set(transformedKey, regex);
    }
    return regex;
}

/**
 * Matches a single World Info key (delimited regex or plaintext) against `haystack`.
 */
export function matchWorldInfoKey(
    haystack: string,
    needle: string,
    options: WorldInfoKeyMatchOptions,
    getLowerHaystack?: (text: string) => string,
): boolean {
    const keyRegex = parseRegexCached(needle);
    if (keyRegex) {
        keyRegex.lastIndex = 0;
        return keyRegex.test(haystack);
    }

    const searchHaystack = options.caseSensitive
        ? haystack
        : getLowerHaystack
          ? getLowerHaystack(haystack)
          : haystack.toLowerCase();
    const transformedString = options.caseSensitive ? needle : needle.toLowerCase();

    if (options.matchWholeWords) {
        if (/\s/.test(transformedString)) {
            return searchHaystack.includes(transformedString);
        }
        const regex = getWholeWordRegexCached(transformedString);
        regex.lastIndex = 0;
        return regex.test(searchHaystack);
    }

    return searchHaystack.includes(transformedString);
}

/**
 * Evaluates World Info selective logic over a list of secondary keys.
 */
export function evaluateSelectiveLogic(
    logic: number,
    secondaryKeys: readonly string[],
    matchSecondary: (key: string) => boolean,
): boolean {
    if (secondaryKeys.length === 0) {
        return true;
    }

    let hasAnyMatch = false;
    let hasAllMatch = true;

    for (const key of secondaryKeys) {
        const matched = matchSecondary(key);
        if (matched) {
            hasAnyMatch = true;
            if (logic === WORLD_INFO_LOGIC.AND_ANY) {
                return true;
            }
            if (logic === WORLD_INFO_LOGIC.NOT_ANY) {
                return false;
            }
        } else {
            hasAllMatch = false;
            if (logic === WORLD_INFO_LOGIC.NOT_ALL) {
                return true;
            }
            if (logic === WORLD_INFO_LOGIC.AND_ALL) {
                return false;
            }
        }
    }

    switch (logic) {
        case WORLD_INFO_LOGIC.AND_ANY:
            return hasAnyMatch;
        case WORLD_INFO_LOGIC.NOT_ALL:
            return !hasAllMatch;
        case WORLD_INFO_LOGIC.NOT_ANY:
            return !hasAnyMatch;
        case WORLD_INFO_LOGIC.AND_ALL:
            return hasAllMatch;
        default:
            return false;
    }
}
