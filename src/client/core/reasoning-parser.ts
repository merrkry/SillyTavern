import { LruCache } from './lru-cache.js';
import { escapeRegexPattern } from './world-info-matcher.js';

export interface ReasoningTemplateSpec {
    prefix?: string;
    suffix?: string;
    separator?: string;
}

export interface ParsedReasoningBlock {
    reasoning: string;
    content: string;
}

export interface FormattedReasoningBlock {
    formatted: string;
    contentOnly: string;
}

const reasoningRegexCache = new LruCache<string, RegExp>(128);

function getReasoningRegex(prefix: string, suffix: string, strict: boolean): RegExp {
    const key = `${strict ? '1' : '0'}\0${prefix}\0${suffix}`;
    let regex = reasoningRegexCache.get(key);
    if (!regex) {
        regex = new RegExp(
            `${strict ? '^\\s*?' : ''}${escapeRegexPattern(prefix)}(.*?)${escapeRegexPattern(suffix)}`,
            's',
        );
        reasoningRegexCache.set(key, regex);
    }
    return regex;
}

/**
 * Pure parser for reasoning blocks delimited by `template.prefix` and `template.suffix`.
 * Caches compiled RegExps to avoid recompilation on every streaming chunk or render pass.
 */
export function parseReasoningBlock(
    input: string,
    template: ReasoningTemplateSpec | null | undefined,
    options: { strict?: boolean; trimSpaces?: boolean } = {},
): ParsedReasoningBlock | null {
    if (!template?.prefix || !template.suffix) {
        return null;
    }

    const strict = options.strict ?? true;
    const shouldTrim = options.trimSpaces ?? false;

    try {
        const regex = getReasoningRegex(template.prefix, template.suffix, strict);
        let didReplace = false;
        let reasoning = '';

        let content = String(input).replace(regex, (_match, captureGroup: string) => {
            didReplace = true;
            reasoning = captureGroup;
            return '';
        });

        if (didReplace && shouldTrim) {
            reasoning = reasoning.trim();
            content = content.trim();
        }

        return { reasoning, content };
    } catch {
        return null;
    }
}

/**
 * Pure formatter that wraps reasoning + content using already-substituted template strings.
 */
export function formatReasoningBlock(
    reasoning: string,
    content: string,
    template: { prefix: string; suffix: string; separator: string },
): FormattedReasoningBlock {
    if (!reasoning || !template.prefix || !template.suffix) {
        return { formatted: content, contentOnly: content };
    }

    return {
        formatted: `${template.prefix}${reasoning}${template.suffix}${template.separator}${content}`,
        contentOnly: content,
    };
}

/**
 * Checks whether a reasoning string has visible non-whitespace content.
 */
export function hasVisibleReasoning(reasoning: unknown): boolean {
    return typeof reasoning === 'string' && reasoning.trim().length > 0;
}
