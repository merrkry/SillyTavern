import * as css from '@adobe/css-tools';
import { LruCache } from './lru-cache.js';

const STYLE_DECODE_CACHE_MAX_SIZE = 500;
const PSEUDO_SELECTOR_REGEX = /:(has|not|where|is|matches|any)\(([^)]+)\)/g;

const decodedStyleCache = new LruCache<string, string>(STYLE_DECODE_CACHE_MAX_SIZE);

interface CssDeclarationLike {
    value?: string;
}

interface CssRuleNodeLike {
    type?: string;
    selectors?: string[];
    declarations?: CssDeclarationLike[];
    rules?: CssRuleNodeLike[];
}

function sanitizeSimpleSelector(selector: string): string {
    return selector
        .split(/\s+/)
        .map((part) =>
            part.replace(/\.([\w-]+)/g, (match, className: string) => {
                if (className.startsWith('custom-')) {
                    return match;
                }
                return `.custom-${className}`;
            }),
        )
        .join(' ');
}

function sanitizeSelector(selector: string): string {
    const withPseudos = selector.replace(PSEUDO_SELECTOR_REGEX, (_match, pseudoClass: string, content: string) => {
        const sanitizedContent = sanitizeSimpleSelector(content);
        return `:${pseudoClass}(${sanitizedContent})`;
    });
    return sanitizeSimpleSelector(withPseudos);
}

function sanitizeRule(rule: CssRuleNodeLike, prefix: string, mediaAllowed: boolean): void {
    if (Array.isArray(rule.selectors)) {
        for (let i = 0; i < rule.selectors.length; i++) {
            const selector = rule.selectors[i];
            if (selector) {
                rule.selectors[i] = prefix + sanitizeSelector(selector);
            }
        }
    }
    if (!mediaAllowed && Array.isArray(rule.declarations) && rule.declarations.length > 0) {
        rule.declarations = rule.declarations.filter((declaration) => !String(declaration.value ?? '').includes('://'));
    }
}

function sanitizeRuleSet(ruleSet: CssRuleNodeLike, prefix: string, mediaAllowed: boolean): void {
    if (Array.isArray(ruleSet.selectors) || Array.isArray(ruleSet.declarations)) {
        sanitizeRule(ruleSet, prefix, mediaAllowed);
    }
    if (Array.isArray(ruleSet.rules)) {
        ruleSet.rules = ruleSet.rules.filter((rule) => rule.type !== 'import');
        for (const nestedRule of ruleSet.rules) {
            sanitizeRuleSet(nestedRule, prefix, mediaAllowed);
        }
    }
}

/**
 * Replaces `<style>...</style>` tags with URL-encoded `<custom-style>` tags before HTML sanitization.
 */
export function encodeCustomStyleTags(text: string): string {
    if (!text) {
        return text;
    }
    const styleRegex = /<style>(.+?)<\/style>/gims;
    return text.replaceAll(
        styleRegex,
        (_full, match: string) => `<custom-style>${encodeURIComponent(match)}</custom-style>`,
    );
}

/**
 * Decodes and sanitizes `<custom-style>` blocks into scoped `<style>` blocks with LRU caching.
 * Strips `@import` rules, blocks `://` URLs when external media is disallowed, prefixes class names
 * with `custom-`, scopes selectors with `prefix`, and escapes `</` sequences.
 */
export function decodeCustomStyleTags(text: string, options: { prefix?: string; mediaAllowed?: boolean } = {}): string {
    if (!text?.includes('<custom-style>')) {
        return text;
    }

    const prefix = options.prefix ?? '.mes_text ';
    const mediaAllowed = options.mediaAllowed ?? false;
    const styleDecodeRegex = /<custom-style>(.+?)<\/custom-style>/gms;

    return text.replaceAll(styleDecodeRegex, (_full, style: string) => {
        const cacheKey = `${prefix}\0${mediaAllowed ? '1' : '0'}\0${style}`;
        const cached = decodedStyleCache.get(cacheKey);
        if (cached !== undefined) {
            return cached;
        }

        try {
            const styleCleaned = decodeURIComponent(style).replaceAll(/<br\/>/g, '');
            const ast = css.parse(styleCleaned);
            const sheet = ast?.stylesheet as CssRuleNodeLike | undefined;
            if (sheet) {
                sanitizeRuleSet(sheet, prefix, mediaAllowed);
            }
            const styleText = css.stringify(ast).replace(/<\//g, '<\\/');
            const rendered = `<style>${styleText}</style>`;
            decodedStyleCache.set(cacheKey, rendered);
            return rendered;
        } catch (error) {
            return `CSS ERROR: ${error}`;
        }
    });
}
