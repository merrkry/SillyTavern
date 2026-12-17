import DOMPurify from 'dompurify';
import showdown from 'showdown';
import { CHAT_COMPLETION_SOURCES } from '../../shared/constants.js';
import { useAppStore } from '../stores/useAppStore.js';
import { substituteParams } from './macros.js';
import { getRegexedString, getRegexVersion, regex_placement } from './regex.js';

const MAX_MARKDOWN_CACHE_SIZE = 500;
const markdownCache = new Map<string, string>();

let markdownVersion = 1;
let converterInstance: showdown.Converter | null = null;

function createConverter(): showdown.Converter {
    const conv = new showdown.Converter({
        emoji: true,
        literalMidWordUnderscores: true,
        parseImgDimensions: true,
        tables: true,
        strikethrough: true,
        tasklists: true,
        simpleLineBreaks: true,
        openLinksInNewWindow: true,
        ghCodeBlocks: true,
        backslashEscapesHTMLTags: false,
    });
    conv.setFlavor('github');
    return conv;
}

function getConverter(): showdown.Converter {
    if (!converterInstance) {
        converterInstance = createConverter();
    }
    return converterInstance;
}

export function clearMarkdownCache(): void {
    markdownCache.clear();
}

export function reloadMarkdownProcessor(): showdown.Converter {
    converterInstance = createConverter();
    markdownVersion += 1;
    markdownCache.clear();
    return converterInstance;
}

function hashKey(str: string): string {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return `${(h2 >>> 0).toString(36)}_${(h1 >>> 0).toString(36)}_${str.length}`;
}

function lruGet(key: string): string | undefined {
    const hit = markdownCache.get(key);
    if (hit !== undefined) {
        markdownCache.delete(key);
        markdownCache.set(key, hit);
    }
    return hit;
}

function lruSet(key: string, value: string): void {
    if (markdownCache.size >= MAX_MARKDOWN_CACHE_SIZE) {
        const oldest = markdownCache.keys().next().value;
        if (oldest !== undefined) {
            markdownCache.delete(oldest);
        }
    }
    markdownCache.set(key, value);
}

function highlightQuotesOutsideHtml(html: string): string {
    // Wrap quoted dialogue in <q> tags while skipping HTML tags and code/pre blocks
    const parts = html.split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>|<[^>]+>)/gi);
    for (let i = 0; i < parts.length; i++) {
        const segment = parts[i];
        if (!segment || segment.startsWith('<')) continue;
        parts[i] = segment.replace(/(^|[\s(>])(&quot;|"|“)(.+?)(\2|”)(?=[\s<.,!?;:)]|$)/g, '$1<q>$2$3$4</q>');
    }
    return parts.join('');
}

export function messageFormatting(
    mes: string,
    ch_name?: string,
    isSystem?: boolean,
    isUser?: boolean,
    messageId?: number,
    sanitizerOverrides?: Record<string, any>,
    isReasoning = false,
): string {
    if (mes === undefined || mes === null || mes === '') {
        return '';
    }

    const rawText = String(mes);
    const state = useAppStore.getState();
    const powerUser = state.power_user || {};
    const forbidExternal = Boolean(powerUser.forbid_external_media);
    const encodeTags = Boolean(powerUser.encode_tags);
    const hasCustomSanitizer = Boolean(sanitizerOverrides && Object.keys(sanitizerOverrides).length > 0);

    let cacheKey: string | null = null;
    if (!hasCustomSanitizer) {
        const rawKey = `${rawText}\0${ch_name ?? ''}\0${isSystem ? 1 : 0}\0${isUser ? 1 : 0}\0${messageId ?? -1}\0${isReasoning ? 1 : 0}\0${getRegexVersion()}\0${markdownVersion}\0${forbidExternal ? 1 : 0}\0${encodeTags ? 1 : 0}`;
        cacheKey = hashKey(rawKey);
        const cached = lruGet(cacheKey);
        if (cached !== undefined) {
            return cached;
        }
    }

    let formatted = rawText;

    // Apply display-only regex scripts
    const depth =
        typeof messageId === 'number' && messageId >= 0 ? Math.max(0, state.chat.length - 1 - messageId) : undefined;
    const placement = isReasoning
        ? regex_placement.REASONING
        : isUser
          ? regex_placement.USER_INPUT
          : regex_placement.AI_OUTPUT;

    formatted = getRegexedString(formatted, placement, {
        characterOverride: ch_name,
        isMarkdown: true,
        depth,
    });

    if (encodeTags) {
        formatted = formatted.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    // Substitute display macros for system messages if needed
    if (isSystem && formatted.includes('{{')) {
        formatted = substituteParams(formatted);
    }

    // Convert Markdown to HTML
    let html = getConverter().makeHtml(formatted);

    // Highlight quoted dialogue
    html = highlightQuotesOutsideHtml(html);

    // Sanitize HTML via DOMPurify
    const purifyConfig: Record<string, any> = {
        ADD_TAGS: ['details', 'summary', 'q', 'audio', 'video', 'source', 'style'],
        ADD_ATTR: ['target', 'rel', 'open', 'controls', 'src', 'class', 'style', 'data-mesid'],
        FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
        ...sanitizerOverrides,
    };

    if (forbidExternal) {
        purifyConfig.ALLOWED_URI_REGEXP = /^(?:(?:\/|\.|data:image\/)|#)/i;
    }

    const sanitized = String(DOMPurify.sanitize(html, purifyConfig));

    if (cacheKey) {
        lruSet(cacheKey, sanitized);
    }

    return sanitized;
}

function escapeRegExp(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface ParsedReasoningResult {
    reasoning: string;
    content: string;
}

export function parseReasoningFromString(
    str: string,
    options: { strict?: boolean; prefix?: string; suffix?: string } = {},
): ParsedReasoningResult | null {
    if (!str || typeof str !== 'string') {
        return null;
    }
    const reasoningCfg = useAppStore.getState().power_user?.reasoning || {};
    const prefix = options.prefix ?? reasoningCfg.prefix ?? '<think>';
    const suffix = options.suffix ?? reasoningCfg.suffix ?? '</think>';

    if (!prefix || !suffix) {
        return null;
    }

    const startRe = new RegExp(`^\\s*${escapeRegExp(prefix)}([\\s\\S]*?)${escapeRegExp(suffix)}\\s*([\\s\\S]*)$`, 'i');
    const fullMatch = str.match(startRe);
    if (fullMatch) {
        return {
            reasoning: fullMatch[1].trim(),
            content: fullMatch[2].trimStart(),
        };
    }

    if (!options.strict) {
        // Handle unclosed reasoning block while streaming
        const openRe = new RegExp(`^\\s*${escapeRegExp(prefix)}([\\s\\S]*)$`, 'i');
        const openMatch = str.match(openRe);
        if (openMatch) {
            return {
                reasoning: openMatch[1].trim(),
                content: '',
            };
        }
    }

    return null;
}

export function removeReasoningFromString(str: string): string {
    const parsed = parseReasoningFromString(str, { strict: true });
    return parsed ? parsed.content : str;
}

export function formatReasoning(
    reasoning: string,
    { prefix, suffix, separator }: { prefix?: string; suffix?: string; separator?: string } = {},
): { formatted: string; contentOnly: string } {
    const cfg = useAppStore.getState().power_user?.reasoning || {};
    const p = prefix ?? cfg.prefix ?? '<think>';
    const s = suffix ?? cfg.suffix ?? '</think>';
    const sep = separator ?? cfg.separator ?? '\n\n';
    const trimmed = (reasoning || '').trim();
    if (!trimmed) {
        return { formatted: '', contentOnly: '' };
    }
    return {
        formatted: `${p}${trimmed}${s}${sep}`,
        contentOnly: trimmed,
    };
}

export function extractReasoningFromData(
    data: any,
    options: {
        mainApi?: string | null;
        ignoreShowThoughts?: boolean;
        textGenType?: string | null;
        chatCompletionSource?: string | null;
    } = {},
): string {
    const state = useAppStore.getState();
    const api = options.mainApi ?? state.main_api;
    if (api !== 'openai') {
        return '';
    }
    if (!options.ignoreShowThoughts && !state.oai_settings?.show_thoughts) {
        return '';
    }

    const source = options.chatCompletionSource ?? state.oai_settings?.chat_completion_source;
    switch (source) {
        case CHAT_COMPLETION_SOURCES.DEEPSEEK:
        case CHAT_COMPLETION_SOURCES.XAI:
            return data?.choices?.[0]?.message?.reasoning_content ?? '';
        case CHAT_COMPLETION_SOURCES.OPENROUTER:
            return data?.choices?.[0]?.message?.reasoning ?? data?.choices?.[0]?.message?.reasoning_content ?? '';
        case CHAT_COMPLETION_SOURCES.MAKERSUITE:
        case CHAT_COMPLETION_SOURCES.VERTEXAI:
            return (
                data?.responseContent?.parts
                    ?.filter((part: any) => part?.thought)
                    ?.map((part: any) => part?.text ?? '')
                    ?.join('\n\n') ?? ''
            );
        case CHAT_COMPLETION_SOURCES.CLAUDE:
            return (
                data?.content
                    ?.filter((part: any) => part?.type === 'thinking')
                    ?.map((part: any) => part?.thinking ?? '')
                    ?.join('\n\n') ?? ''
            );
        case CHAT_COMPLETION_SOURCES.MISTRALAI:
            return (
                data?.choices?.[0]?.message?.content?.[0]?.thinking
                    ?.map((part: any) => part?.text)
                    ?.filter(Boolean)
                    ?.join('\n\n') ?? ''
            );
        default:
            return data?.choices?.[0]?.message?.reasoning_content ?? data?.choices?.[0]?.message?.reasoning ?? '';
    }
}

export function extractReasoningSignatureFromData(
    data: any,
    options: { mainApi?: string | null; chatCompletionSource?: string | null } = {},
): string | null {
    const state = useAppStore.getState();
    if ((options.mainApi ?? state.main_api) !== 'openai') {
        return null;
    }
    const source = options.chatCompletionSource ?? state.oai_settings?.chat_completion_source;
    if (source === CHAT_COMPLETION_SOURCES.OPENROUTER) {
        const details = data?.choices?.[0]?.message?.reasoning_details;
        if (Array.isArray(details)) {
            for (const detail of details) {
                if (
                    detail?.type === 'reasoning.encrypted' &&
                    detail?.data &&
                    !String(detail.id ?? '').startsWith('tool_')
                ) {
                    return String(detail.data);
                }
            }
        }
    }
    if (source === CHAT_COMPLETION_SOURCES.MAKERSUITE || source === CHAT_COMPLETION_SOURCES.VERTEXAI) {
        const parts = data?.responseContent?.parts;
        if (Array.isArray(parts)) {
            for (const part of parts) {
                if (part?.thoughtSignature && typeof part?.text === 'string') {
                    return String(part.thoughtSignature);
                }
            }
        }
    }
    return null;
}
