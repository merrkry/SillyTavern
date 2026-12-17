import crypto from 'node:crypto';
import type { Request } from 'express';
import { getConfigValue, tryParse } from './util.js';

const REASONING_EFFORT = {
    auto: 'auto',
    low: 'low',
    medium: 'medium',
    high: 'high',
    min: 'min',
    max: 'max',
} as const;

export const PROMPT_PROCESSING_TYPE = {
    NONE: '',
    /** @deprecated Use MERGE instead. */
    CLAUDE: 'claude',
    MERGE: 'merge',
    MERGE_TOOLS: 'merge_tools',
    SEMI: 'semi',
    SEMI_TOOLS: 'semi_tools',
    STRICT: 'strict',
    STRICT_TOOLS: 'strict_tools',
    SINGLE: 'single',
} as const;

export type PromptProcessingType = (typeof PROMPT_PROCESSING_TYPE)[keyof typeof PROMPT_PROCESSING_TYPE];

// 'auto' is intentionally unmapped
const GEMINI_MEDIA_RESOLUTION: Record<string, string> = {
    low: 'media_resolution_low',
    high: 'media_resolution_high',
};

function getPromptPlaceholder(): string {
    return getConfigValue<string>('promptPlaceholder', "Let's get started.");
}

function isThoughtSignaturesEnabled(): boolean {
    return !!getConfigValue('gemini.thoughtSignatures', true, 'boolean');
}

function parseToolArgs(str: unknown): unknown {
    return typeof str === 'string' ? JSON.parse(str) : str;
}

function sanitizeMistralToolId(id: string): string {
    return crypto.createHash('sha512').update(id).digest('hex').slice(0, 9);
}

function createGoogleDataUrlPart(
    url: string | undefined,
    defaultMimeType: string,
    model: string,
    detail: string | null = null,
): Record<string, any> | null {
    if (!url?.startsWith('data:')) {
        return null;
    }
    const [header, base64Data] = url.split(',');
    const mimeType = header.match(/data:([^;]+)/)?.[1] || defaultMimeType;
    const mediaResolution = detail ? GEMINI_MEDIA_RESOLUTION[detail] || null : null;

    const inlinePart: Record<string, any> = {
        inlineData: {
            mimeType,
            data: base64Data,
        },
    };

    if (/gemini-3/.test(model) && mediaResolution) {
        inlinePart.mediaResolution = {
            level: mediaResolution,
        };
    }

    return inlinePart;
}

export interface PromptNames {
    charName: string;
    userName: string;
    groupNames: string[];
    startsWithGroupName(message: string): boolean;
}

export interface PromptMessage {
    role: string;
    content?: any;
    name?: string;
    tool_calls?: any[];
    tool_call_id?: string;
    prefix?: boolean;
    signature?: string;
    reasoning_content?: string;
    reasoning_details?: any[];
    cache_control?: Record<string, unknown>;
    [key: string]: any;
}

export interface MergeMessagesOptions {
    strict?: boolean;
    placeholders?: boolean;
    single?: boolean;
    tools?: boolean;
}

export interface ClaudeConvertedMessages {
    messages: PromptMessage[];
    systemPrompt: Array<{ type: 'text'; text: string; cache_control?: Record<string, unknown> }>;
}

export interface GoogleConvertedPrompt {
    contents: Array<{ role: string; parts: Array<Record<string, any>> }>;
    system_instruction: { parts: Array<{ text: string }> };
}

/**
 * Extracts the character name, user name, and group member names from the request.
 */
export function getPromptNames(request: Pick<Request, 'body'>): PromptNames {
    const body = (request.body ?? {}) as Record<string, unknown>;
    return {
        charName: String(body.char_name || ''),
        userName: String(body.user_name || ''),
        groupNames: Array.isArray(body.group_names) ? body.group_names.map(String) : [],
        startsWithGroupName: function (message: string): boolean {
            return this.groupNames.some((name) => message.startsWith(`${name}: `));
        },
    };
}

/**
 * Adds an assistant prefix property to the last message in-place when no tools are present.
 */
export function addAssistantPrefix(
    prompt: PromptMessage[],
    tools: unknown[] | undefined | null,
    property: string,
): PromptMessage[] {
    if (!prompt.length) {
        return prompt;
    }
    const hasAnyTools = (Array.isArray(tools) && tools.length > 0) || prompt.some((x) => x.role === 'tool');
    if (!hasAnyTools && prompt[prompt.length - 1].role === 'assistant') {
        prompt[prompt.length - 1][property] = true;
    }
    return prompt;
}

/**
 * Applies a post-processing step to the generated messages.
 */
export function postProcessPrompt(messages: PromptMessage[], type: string, names: PromptNames): PromptMessage[] {
    switch (type) {
        case PROMPT_PROCESSING_TYPE.MERGE:
        case PROMPT_PROCESSING_TYPE.CLAUDE:
            return mergeMessages(messages, names, { strict: false, placeholders: false, single: false, tools: false });
        case PROMPT_PROCESSING_TYPE.MERGE_TOOLS:
            return mergeMessages(messages, names, { strict: false, placeholders: false, single: false, tools: true });
        case PROMPT_PROCESSING_TYPE.SEMI:
            return mergeMessages(messages, names, { strict: true, placeholders: false, single: false, tools: false });
        case PROMPT_PROCESSING_TYPE.SEMI_TOOLS:
            return mergeMessages(messages, names, { strict: true, placeholders: false, single: false, tools: true });
        case PROMPT_PROCESSING_TYPE.STRICT:
            return mergeMessages(messages, names, { strict: true, placeholders: true, single: false, tools: false });
        case PROMPT_PROCESSING_TYPE.STRICT_TOOLS:
            return mergeMessages(messages, names, { strict: true, placeholders: true, single: false, tools: true });
        case PROMPT_PROCESSING_TYPE.SINGLE:
            return mergeMessages(messages, names, { strict: true, placeholders: false, single: true, tools: false });
        default:
            return messages;
    }
}

/**
 * Convert a prompt from ChatML objects to the legacy text format used by Claude token counting.
 * @copyright Prompt Conversion script taken from RisuAI by kwaroran (GPLv3).
 */
export function convertClaudePrompt(
    inputMessages: PromptMessage[],
    addAssistantPostfix: boolean,
    addAssistantPrefill: string,
    withSysPromptSupport: boolean,
    useSystemPrompt: boolean,
    addSysHumanMsg: string,
    excludePrefixes: boolean,
): string {
    const messages = structuredClone(inputMessages);

    if (messages.length > 0) {
        for (const m of messages) {
            if (!m.content) {
                m.content = '';
            }
            if (m.tool_calls) {
                m.content += JSON.stringify(m.tool_calls);
            }
        }
        if (excludePrefixes) {
            for (const message of messages.slice(0, -1)) {
                message.role = 'system';
            }
        } else {
            messages[0].role = 'system';
        }
        if (addAssistantPostfix) {
            messages.push({
                role: 'assistant',
                content: addAssistantPrefill || '',
            });
        }
        let hasUser = false;
        const firstAssistantIndex = messages.findIndex((message, i) => {
            if (i >= 0 && (message.role === 'user' || String(message.content).includes('\n\nHuman: '))) {
                hasUser = true;
            }
            return message.role === 'assistant' && i > 0;
        });

        if (withSysPromptSupport && useSystemPrompt) {
            messages[0].role = 'system';
            if (firstAssistantIndex > 0 && addSysHumanMsg && !hasUser) {
                messages.splice(firstAssistantIndex, 0, {
                    role: 'user',
                    content: addSysHumanMsg,
                });
            }
        } else {
            messages[0].role = 'user';
            if (firstAssistantIndex > 0 && !excludePrefixes) {
                messages[firstAssistantIndex - 1].role =
                    firstAssistantIndex - 1 !== 0 && messages[firstAssistantIndex - 1].role === 'user'
                        ? 'FixHumMsg'
                        : messages[firstAssistantIndex - 1].role;
            }
        }
    }

    return messages
        .map((v, i) => {
            const prefixMap: Record<string, string> = {
                assistant: '\n\nAssistant: ',
                user: '\n\nHuman: ',
                system:
                    i === 0
                        ? ''
                        : v.name === 'example_assistant'
                          ? '\n\nA: '
                          : v.name === 'example_user'
                            ? '\n\nH: '
                            : excludePrefixes && v.name
                              ? `\n\n${v.name}: `
                              : '\n\n',
                FixHumMsg: '\n\nFirst message: ',
            };
            const prefix = prefixMap[v.role] ?? '';
            return `${prefix}${v.name && v.role !== 'system' ? `${v.name}: ` : ''}${v.content}`;
        })
        .join('');
}

/**
 * Convert ChatML objects for Anthropic's Messages API.
 */
export function convertClaudeMessages(
    inputMessages: PromptMessage[],
    prefillString: string,
    useSysPrompt: boolean,
    useTools: boolean,
    names: PromptNames,
): ClaudeConvertedMessages {
    const messages = structuredClone(inputMessages);
    const systemPrompt: ClaudeConvertedMessages['systemPrompt'] = [];

    if (useSysPrompt) {
        let i = 0;
        for (i = 0; i < messages.length; i++) {
            if (messages[i].role !== 'system') {
                break;
            }
            if (names.userName && messages[i].name === 'example_user') {
                if (!String(messages[i].content).startsWith(`${names.userName}: `)) {
                    messages[i].content = `${names.userName}: ${messages[i].content}`;
                }
            }
            if (names.charName && messages[i].name === 'example_assistant') {
                if (
                    !String(messages[i].content).startsWith(`${names.charName}: `) &&
                    !names.startsWithGroupName(String(messages[i].content))
                ) {
                    messages[i].content = `${names.charName}: ${messages[i].content}`;
                }
            }
            systemPrompt.push({ type: 'text', text: String(messages[i].content) });
        }

        messages.splice(0, i);

        if (messages.length === 0) {
            messages.unshift({
                role: 'user',
                content: getPromptPlaceholder(),
            });
        }
    }

    for (const message of messages) {
        if (message.role === 'assistant' && message.tool_calls) {
            message.content = message.tool_calls.map((tc: any) => ({
                type: 'tool_use',
                id: tc.id,
                name: tc.function.name,
                input: parseToolArgs(tc.function.arguments),
            }));
        }

        if (message.role === 'tool') {
            message.role = 'user';
            message.content = [
                {
                    type: 'tool_result',
                    tool_use_id: message.tool_call_id,
                    content: message.content,
                },
            ];
        }

        if (message.role === 'system') {
            if (names.userName && message.name === 'example_user') {
                if (!String(message.content).startsWith(`${names.userName}: `)) {
                    message.content = `${names.userName}: ${message.content}`;
                }
            }
            if (names.charName && message.name === 'example_assistant') {
                if (
                    !String(message.content).startsWith(`${names.charName}: `) &&
                    !names.startsWithGroupName(String(message.content))
                ) {
                    message.content = `${names.charName}: ${message.content}`;
                }
            }
            message.role = 'user';
            delete message.name;
        }

        if (typeof message.content === 'string') {
            if (message.name) {
                message.content = `${message.name}: ${message.content}`;
            }

            message.content = [{ type: 'text', text: message.content }];
        } else if (Array.isArray(message.content)) {
            message.content = message.content.map((content: any) => {
                if (content.type === 'image_url') {
                    const imageEntry = content?.image_url;
                    const imageData: string | undefined = imageEntry?.url;
                    const mimeType = imageData?.split(';')?.[0].split(':')?.[1];
                    const base64Data = imageData?.split(',')?.[1];

                    return {
                        type: 'image',
                        source: {
                            type: 'base64',
                            media_type: mimeType,
                            data: base64Data,
                        },
                    };
                }

                if (content.type === 'text') {
                    const text = message.name ? `${message.name}: ${content.text}` : content.text;
                    return { type: 'text', text: text || '\u200b' };
                }

                return content;
            });
        }

        delete message.name;
        delete message.tool_calls;
        delete message.tool_call_id;
    }

    // Images in assistant messages should be moved to the next user message
    for (let i = 0; i < messages.length; i++) {
        if (
            messages[i].role === 'assistant' &&
            Array.isArray(messages[i].content) &&
            messages[i].content.some((c: any) => c.type === 'image')
        ) {
            let j = i + 1;
            while (j < messages.length && messages[j].role !== 'user') {
                j++;
            }

            if (j >= messages.length) {
                messages.splice(i + 1, 0, { role: 'user', content: [] });
                j = i + 1;
            }

            messages[j].content.push(...messages[i].content.filter((c: any) => c.type === 'image'));
            messages[i].content = messages[i].content.filter((c: any) => c.type !== 'image');
        }
    }

    if (prefillString) {
        messages.push({
            role: 'assistant',
            content: [{ type: 'text', text: prefillString.trimEnd() }],
        });
    }

    // Merge consecutive messages with the same role
    const mergedMessages: PromptMessage[] = [];
    for (const message of messages) {
        if (mergedMessages.length > 0 && mergedMessages[mergedMessages.length - 1].role === message.role) {
            mergedMessages[mergedMessages.length - 1].content.push(...message.content);
        } else {
            mergedMessages.push(message);
        }
    }

    if (!useTools) {
        for (const message of mergedMessages) {
            if (!Array.isArray(message.content)) continue;
            for (const content of message.content) {
                if (content.type === 'tool_use') {
                    content.type = 'text';
                    content.text = JSON.stringify(content.input);
                    delete content.id;
                    delete content.name;
                    delete content.input;
                }
                if (content.type === 'tool_result') {
                    content.type = 'text';
                    content.text = content.content;
                    delete content.tool_use_id;
                    delete content.content;
                }
            }
        }
    }

    return { messages: mergedMessages, systemPrompt };
}

/**
 * Convert a prompt from ChatML objects to the format used by Cohere.
 */
export function convertCohereMessages(
    inputMessages: PromptMessage[],
    names: PromptNames,
): { chatHistory: PromptMessage[] } {
    const messages = structuredClone(inputMessages);

    if (messages.length === 0) {
        messages.unshift({
            role: 'user',
            content: getPromptPlaceholder(),
        });
    }

    for (let index = 0; index < messages.length; index++) {
        const msg = messages[index];

        // Tool calls require an assistant primer
        if (Array.isArray(msg.tool_calls)) {
            if (index > 0 && messages[index - 1].role === 'assistant') {
                msg.content = messages[index - 1].content;
                messages.splice(index - 1, 1);
                index--;
            } else {
                msg.content = `I'm going to call a tool for that: ${msg.tool_calls.map((tc: any) => tc?.function?.name).join(', ')}`;
            }
        }

        if (msg.name) {
            const textContent = String(msg.content ?? '');
            if (msg.role === 'system' && msg.name === 'example_assistant') {
                if (
                    names.charName &&
                    !textContent.startsWith(`${names.charName}: `) &&
                    !names.startsWithGroupName(textContent)
                ) {
                    msg.content = `${names.charName}: ${textContent}`;
                }
            }
            if (msg.role === 'system' && msg.name === 'example_user') {
                if (names.userName && !textContent.startsWith(`${names.userName}: `)) {
                    msg.content = `${names.userName}: ${textContent}`;
                }
            }
            if (msg.role !== 'system' && !textContent.startsWith(`${msg.name}: `)) {
                msg.content = `${msg.name}: ${textContent}`;
            }
            delete msg.name;
        }
    }

    return { chatHistory: messages };
}

/**
 * Convert a prompt from ChatML objects to the format used by Google MakerSuite / Vertex models.
 */
export function convertGooglePrompt(
    inputMessages: PromptMessage[],
    model: string,
    useSysPrompt: boolean,
    names: PromptNames,
): GoogleConvertedPrompt {
    const messages = structuredClone(inputMessages);
    const sysPrompt: string[] = [];

    if (useSysPrompt) {
        while (messages.length > 1 && messages[0].role === 'system') {
            if (names.userName && messages[0].name === 'example_user') {
                if (!String(messages[0].content).startsWith(`${names.userName}: `)) {
                    messages[0].content = `${names.userName}: ${messages[0].content}`;
                }
            }
            if (names.charName && messages[0].name === 'example_assistant') {
                if (
                    !String(messages[0].content).startsWith(`${names.charName}: `) &&
                    !names.startsWithGroupName(String(messages[0].content))
                ) {
                    messages[0].content = `${names.charName}: ${messages[0].content}`;
                }
            }
            sysPrompt.push(String(messages[0].content));
            messages.shift();
        }
    }

    const system_instruction = { parts: sysPrompt.map((text) => ({ text })) };
    const toolNameMap: Record<string, string> = {};
    const enableThoughtSignatures = isThoughtSignaturesEnabled();

    // https://ai.google.dev/gemini-api/docs/latest-model#prefilled-model-turn-validation
    const noPrefillModel = /gemini-3\.[67]-flash|gemini-3\.5-flash-lite/.test(model);

    const contents: GoogleConvertedPrompt['contents'] = [];
    messages.forEach((message, index) => {
        if (message.role === 'system' || message.role === 'tool') {
            message.role = 'user';
        } else if (message.role === 'assistant') {
            message.role = noPrefillModel && index === messages.length - 1 ? 'user' : 'model';
        }

        if (!Array.isArray(message.content)) {
            const content = (() => {
                const hasToolCalls = Array.isArray(message.tool_calls) && message.tool_calls.length > 0;
                const hasToolCallId = typeof message.tool_call_id === 'string' && message.tool_call_id.length > 0;

                if (hasToolCalls) {
                    return { type: 'tool_calls', tool_calls: message.tool_calls };
                }

                if (hasToolCallId) {
                    return {
                        type: 'tool_call_id',
                        tool_call_id: message.tool_call_id,
                        content: String(message.content ?? ''),
                    };
                }

                return { type: 'text', text: String(message.content ?? '') };
            })();
            message.content = [content];
        }

        if (message.name) {
            message.content.forEach((part: any) => {
                if (part.type !== 'text') {
                    return;
                }
                if (message.name === 'example_user') {
                    if (names.userName && !part.text.startsWith(`${names.userName}: `)) {
                        part.text = `${names.userName}: ${part.text}`;
                    }
                } else if (message.name === 'example_assistant') {
                    if (
                        names.charName &&
                        !part.text.startsWith(`${names.charName}: `) &&
                        !names.startsWithGroupName(part.text)
                    ) {
                        part.text = `${names.charName}: ${part.text}`;
                    }
                } else if (!part.text.startsWith(`${message.name}: `)) {
                    part.text = `${message.name}: ${part.text}`;
                }
            });

            delete message.name;
        }

        const parts: Array<Record<string, any>> = [];
        message.content.forEach((part: any) => {
            if (part.type === 'text') {
                parts.push({ text: part.text });
            } else if (part.type === 'tool_call_id') {
                const name = toolNameMap[part.tool_call_id] ?? 'unknown';
                parts.push({
                    functionResponse: {
                        name,
                        response: { name, content: part.content },
                    },
                });
            } else if (part.type === 'tool_calls') {
                part.tool_calls.forEach((toolCall: any) => {
                    parts.push({
                        functionCall: {
                            name: toolCall.function.name,
                            args: tryParse(toolCall.function.arguments) ?? toolCall.function.arguments,
                        },
                        ...(toolCall.signature ? { thoughtSignature: toolCall.signature } : {}),
                    });

                    toolNameMap[toolCall.id] = toolCall.function.name;
                });
            } else if (part.type === 'image_url') {
                const inlinePart = createGoogleDataUrlPart(
                    part.image_url?.url,
                    'image/png',
                    model,
                    part.image_url?.detail ?? null,
                );
                if (inlinePart) parts.push(inlinePart);
            } else if (part.type === 'video_url') {
                const inlinePart = createGoogleDataUrlPart(
                    part.video_url?.url,
                    'video/mp4',
                    model,
                    part.video_url?.detail ?? null,
                );
                if (inlinePart) parts.push(inlinePart);
            } else if (part.type === 'audio_url') {
                const inlinePart = createGoogleDataUrlPart(part.audio_url?.url, 'audio/mpeg', model);
                if (inlinePart) parts.push(inlinePart);
            }
        });

        // Inject stored thought signatures, or fall back to bypass magic for Gemini 3
        if (/gemini-3/.test(model) || /gemini-2\.5/.test(model)) {
            const skipSignatureMagic = 'skip_thought_signature_validator';
            const textSignature = message.signature;

            parts.forEach((part) => {
                if (enableThoughtSignatures && textSignature && typeof part.text === 'string') {
                    part.thoughtSignature = textSignature;
                } else if (/gemini-3/.test(model)) {
                    if (part.functionCall && !part.thoughtSignature) {
                        part.thoughtSignature = skipSignatureMagic;
                    }
                    if (/-image/.test(model) && message.role === 'model') {
                        if (typeof part.text === 'string' || part.inlineData) {
                            part.thoughtSignature = skipSignatureMagic;
                        }
                    }
                }
            });
        }

        // Merge consecutive messages with the same role
        if (index > 0 && contents.length > 0 && message.role === contents[contents.length - 1].role) {
            parts.forEach((part) => {
                if (part.text) {
                    const textPart = contents[contents.length - 1].parts.find((p) => typeof p.text === 'string');
                    if (textPart) {
                        textPart.text += `\n\n${part.text}`;
                    } else {
                        contents[contents.length - 1].parts.push(part);
                    }
                }
                if (
                    part.inlineData ||
                    part.functionCall ||
                    part.functionResponse ||
                    part.thoughtSignature ||
                    part.mediaResolution
                ) {
                    contents[contents.length - 1].parts.push(part);
                }
            });
        } else {
            contents.push({
                role: message.role,
                parts,
            });
        }
    });

    return { contents, system_instruction };
}

/**
 * Convert AI21 prompt: system message squash and user/assistant message merge.
 */
export function convertAI21Messages(inputMessages: unknown, names: PromptNames): PromptMessage[] {
    if (!Array.isArray(inputMessages)) {
        return [];
    }

    const messages = structuredClone(inputMessages) as PromptMessage[];
    let i = 0;
    let systemPrompt = '';

    for (i = 0; i < messages.length; i++) {
        if (messages[i].role !== 'system') {
            break;
        }
        if (names.userName && messages[i].name === 'example_user') {
            if (!String(messages[i].content).startsWith(`${names.userName}: `)) {
                messages[i].content = `${names.userName}: ${messages[i].content}`;
            }
        }
        if (names.charName && messages[i].name === 'example_assistant') {
            if (
                !String(messages[i].content).startsWith(`${names.charName}: `) &&
                !names.startsWithGroupName(String(messages[i].content))
            ) {
                messages[i].content = `${names.charName}: ${messages[i].content}`;
            }
        }
        systemPrompt += `${messages[i].content}\n\n`;
    }

    messages.splice(0, i);

    if (messages.length === 0) {
        messages.unshift({
            role: 'user',
            content: getPromptPlaceholder(),
        });
    }

    if (systemPrompt) {
        messages.unshift({
            role: 'system',
            content: systemPrompt.trim(),
        });
    }

    for (const msg of messages) {
        if ('name' in msg) {
            if (msg.role !== 'system' && msg.name && !String(msg.content).startsWith(`${msg.name}: `)) {
                msg.content = `${msg.name}: ${msg.content}`;
            }
            delete msg.name;
        }
    }

    const mergedMessages: PromptMessage[] = [];
    for (const message of messages) {
        if (mergedMessages.length > 0 && mergedMessages[mergedMessages.length - 1].role === message.role) {
            mergedMessages[mergedMessages.length - 1].content += `\n\n${message.content}`;
        } else {
            mergedMessages.push(message);
        }
    }

    return mergedMessages;
}

/**
 * Convert a prompt from ChatML objects to the format used by MistralAI.
 */
export function convertMistralMessages(inputMessages: unknown, names: PromptNames): PromptMessage[] {
    if (!Array.isArray(inputMessages)) {
        return [];
    }

    const messages = structuredClone(inputMessages) as PromptMessage[];

    // Make the last assistant message a prefill when enabled
    const prefixEnabled = getConfigValue('mistral.enablePrefix', false, 'boolean');
    const lastMsg = messages[messages.length - 1];
    if (prefixEnabled && messages.length > 0 && lastMsg?.role === 'assistant') {
        lastMsg.prefix = true;
    }

    for (const msg of messages) {
        if ('tool_calls' in msg && Array.isArray(msg.tool_calls)) {
            for (const tool of msg.tool_calls) {
                tool.id = sanitizeMistralToolId(tool.id);
            }
        }
        if ('tool_call_id' in msg && msg.role === 'tool' && typeof msg.tool_call_id === 'string') {
            msg.tool_call_id = sanitizeMistralToolId(msg.tool_call_id);
        }
        if (msg.role === 'system' && msg.name === 'example_assistant') {
            if (
                names.charName &&
                !String(msg.content).startsWith(`${names.charName}: `) &&
                !names.startsWithGroupName(String(msg.content))
            ) {
                msg.content = `${names.charName}: ${msg.content}`;
            }
            delete msg.name;
        }

        if (msg.role === 'system' && msg.name === 'example_user') {
            if (names.userName && !String(msg.content).startsWith(`${names.userName}: `)) {
                msg.content = `${names.userName}: ${msg.content}`;
            }
            delete msg.name;
        }

        if (msg.name && msg.role !== 'system' && !String(msg.content).startsWith(`${msg.name}: `)) {
            msg.content = `${msg.name}: ${msg.content}`;
            delete msg.name;
        }
    }

    // If user role message immediately follows a tool message, append it to the last user message
    const fixToolMessages = (): void => {
        let rerun = true;
        while (rerun) {
            rerun = false;
            for (let i = 0; i < messages.length - 1; i++) {
                if (messages[i].role === 'tool' && messages[i + 1].role === 'user') {
                    const lastUserMessage = messages.slice(0, i).findLastIndex((m) => m.role === 'user' && m.content);
                    if (lastUserMessage !== -1) {
                        messages[lastUserMessage].content += `\n\n${messages[i + 1].content}`;
                        messages.splice(i + 1, 1);
                        rerun = true;
                        break;
                    }
                }
            }
        }
    };
    fixToolMessages();

    // If system role message immediately follows an assistant message, change its role to user
    for (let i = 0; i < messages.length - 1; i++) {
        if (messages[i].role === 'assistant' && messages[i + 1].role === 'system') {
            messages[i + 1].role = 'user';
        }
    }

    return messages;
}

/**
 * Convert a prompt from ChatML objects to the format used by xAI.
 */
export function convertXAIMessages(inputMessages: unknown, names: PromptNames): PromptMessage[] {
    if (!Array.isArray(inputMessages)) {
        return [];
    }

    const messages = structuredClone(inputMessages) as PromptMessage[];

    for (const msg of messages) {
        if (!msg.name || msg.role === 'user') {
            continue;
        }

        const contentStr = String(msg.content ?? '');
        const needsCharNamePrefix = [
            {
                role: 'assistant',
                condition: Boolean(
                    names.charName &&
                        !contentStr.startsWith(`${names.charName}: `) &&
                        !names.startsWithGroupName(contentStr),
                ),
            },
            {
                role: 'system',
                name: 'example_assistant',
                condition: Boolean(
                    names.charName &&
                        !contentStr.startsWith(`${names.charName}: `) &&
                        !names.startsWithGroupName(contentStr),
                ),
            },
            {
                role: 'system',
                name: 'example_user',
                condition: Boolean(names.userName && !contentStr.startsWith(`${names.userName}: `)),
            },
        ];

        const matchingRule = needsCharNamePrefix.find(
            (rule) => msg.role === rule.role && (!rule.name || msg.name === rule.name) && rule.condition,
        );

        if (matchingRule) {
            const prefix = msg.role === 'system' && msg.name === 'example_user' ? names.userName : names.charName;
            msg.content = `${prefix}: ${contentStr}`;
        }

        delete msg.name;
    }

    return messages;
}

/**
 * Merge messages with the same consecutive role, removing names if they exist.
 */
export function mergeMessages(
    inputMessages: PromptMessage[],
    names: PromptNames,
    { strict = false, placeholders = false, single = false, tools = false }: MergeMessagesOptions = {},
): PromptMessage[] {
    const messages = structuredClone(inputMessages);
    const mergedMessages: PromptMessage[] = [];
    const contentTokens = new Map<string, Record<string, any>>();

    // Remove names from the messages
    for (const message of messages) {
        if (!message.content) {
            message.content = '';
        }
        // Flatten contents and replace media URLs with random tokens
        if (Array.isArray(message.content)) {
            const text = message.content
                .map((content: any) => {
                    if (content.type === 'text') {
                        return content.text;
                    }
                    if (['image_url', 'video_url', 'audio_url'].includes(content.type)) {
                        const token = crypto.randomBytes(32).toString('base64');
                        contentTokens.set(token, content);
                        return token;
                    }
                    return '';
                })
                .join('\n\n');
            message.content = text;
        }
        if (message.role === 'system' && message.name === 'example_assistant') {
            if (
                names.charName &&
                !String(message.content).startsWith(`${names.charName}: `) &&
                !names.startsWithGroupName(String(message.content))
            ) {
                message.content = `${names.charName}: ${message.content}`;
            }
        }
        if (message.role === 'system' && message.name === 'example_user') {
            if (names.userName && !String(message.content).startsWith(`${names.userName}: `)) {
                message.content = `${names.userName}: ${message.content}`;
            }
        }
        if (message.name && message.role !== 'system') {
            if (!String(message.content).startsWith(`${message.name}: `)) {
                message.content = `${message.name}: ${message.content}`;
            }
        }
        if (message.role === 'tool' && !tools) {
            message.role = 'user';
        }
        if (single) {
            if (message.role === 'assistant') {
                if (
                    names.charName &&
                    !String(message.content).startsWith(`${names.charName}: `) &&
                    !names.startsWithGroupName(String(message.content))
                ) {
                    message.content = `${names.charName}: ${message.content}`;
                }
            }
            if (message.role === 'user') {
                if (names.userName && !String(message.content).startsWith(`${names.userName}: `)) {
                    message.content = `${names.userName}: ${message.content}`;
                }
            }

            message.role = 'user';
        }
        delete message.name;
        if (!tools) {
            delete message.tool_calls;
            delete message.tool_call_id;
        }
    }

    // Squash consecutive messages with the same role
    for (const message of messages) {
        if (
            mergedMessages.length > 0 &&
            mergedMessages[mergedMessages.length - 1].role === message.role &&
            message.content &&
            message.role !== 'tool'
        ) {
            mergedMessages[mergedMessages.length - 1].content += `\n\n${message.content}`;
        } else {
            mergedMessages.push(message);
        }
    }

    if (mergedMessages.length === 0) {
        mergedMessages.unshift({
            role: 'user',
            content: getPromptPlaceholder(),
        });
    }

    // Restore media content tokens back into structured content arrays
    if (contentTokens.size > 0) {
        for (const message of mergedMessages) {
            const hasValidToken = Array.from(contentTokens.keys()).some((token) =>
                String(message.content).includes(token),
            );

            if (hasValidToken) {
                const splitContent = String(message.content).split('\n\n');
                const mergedContent: Array<Record<string, any>> = [];

                for (const content of splitContent) {
                    const tokenValue = contentTokens.get(content);
                    if (tokenValue) {
                        mergedContent.push(tokenValue);
                    } else if (mergedContent.length > 0 && mergedContent[mergedContent.length - 1].type === 'text') {
                        mergedContent[mergedContent.length - 1].text += `\n\n${content}`;
                    } else {
                        mergedContent.push({ type: 'text', text: content });
                    }
                }

                message.content = mergedContent;
            }
        }
    }

    if (strict) {
        for (let i = 0; i < mergedMessages.length; i++) {
            if (i > 0 && mergedMessages[i].role === 'system') {
                mergedMessages[i].role = 'user';
            }
        }
        if (mergedMessages.length && placeholders) {
            if (
                mergedMessages[0].role === 'system' &&
                (mergedMessages.length === 1 || mergedMessages[1].role !== 'user')
            ) {
                mergedMessages.splice(1, 0, { role: 'user', content: getPromptPlaceholder() });
            } else if (mergedMessages[0].role !== 'system' && mergedMessages[0].role !== 'user') {
                mergedMessages.unshift({ role: 'user', content: getPromptPlaceholder() });
            }
        }
        return mergeMessages(mergedMessages, names, { strict: false, placeholders, single: false, tools });
    }

    return mergedMessages;
}

/**
 * Convert a prompt from ChatML objects to a plain text completion prompt.
 */
export function convertTextCompletionPrompt(messages: string | PromptMessage[]): string {
    if (typeof messages === 'string') {
        return messages;
    }

    const messageStrings: string[] = [];
    for (const m of messages) {
        if (m.role === 'system' && m.name === undefined) {
            messageStrings.push(`System: ${m.content}`);
        } else if (m.role === 'system' && m.name !== undefined) {
            messageStrings.push(`${m.name}: ${m.content}`);
        } else {
            messageStrings.push(`${m.role}: ${m.content}`);
        }
    }
    return `${messageStrings.join('\n')}\nassistant:`;
}

/**
 * Append cache_control object to Claude messages at depth. Directly modifies the messages array.
 */
export function cachingAtDepthForClaude(messages: PromptMessage[], cachingAtDepth: number, ttl: string): void {
    let passedThePrefill = false;
    let depth = 0;
    let previousRoleName = '';

    for (let i = messages.length - 1; i >= 0; i--) {
        if (!passedThePrefill && messages[i].role === 'assistant') {
            continue;
        }

        passedThePrefill = true;

        if (messages[i].role !== previousRoleName) {
            if (depth === cachingAtDepth || depth === cachingAtDepth + 2) {
                const content = messages[i].content;
                if (Array.isArray(content) && content.length > 0) {
                    content[content.length - 1].cache_control = { type: 'ephemeral', ttl };
                }
            }

            if (depth === cachingAtDepth + 2) {
                break;
            }

            depth += 1;
            previousRoleName = messages[i].role;
        }
    }
}

/**
 * Append cache_control headers to an OpenRouter request at depth. Directly modifies the messages array.
 */
export function cachingAtDepthForOpenRouterClaude(
    messages: PromptMessage[],
    cachingAtDepth: number,
    ttl: string,
): void {
    let passedThePrefill = false;
    let depth = 0;
    let previousRoleName = '';

    for (let i = messages.length - 1; i >= 0; i--) {
        if (!passedThePrefill && messages[i].role === 'assistant') {
            continue;
        }

        passedThePrefill = true;

        // Skip system messages so they don't affect depth counting or receive cache breakpoints
        if (messages[i].role === 'system') {
            continue;
        }

        if (messages[i].role !== previousRoleName) {
            if (depth === cachingAtDepth || depth === cachingAtDepth + 2) {
                const content = messages[i].content;
                if (typeof content === 'string') {
                    messages[i].content = [
                        {
                            type: 'text',
                            text: content,
                            cache_control: { type: 'ephemeral', ttl },
                        },
                    ];
                } else if (Array.isArray(content) && content.length > 0) {
                    content[content.length - 1].cache_control = {
                        type: 'ephemeral',
                        ttl,
                    };
                }
            }

            if (depth === cachingAtDepth + 2) {
                break;
            }

            depth += 1;
            previousRoleName = messages[i].role;
        }
    }
}

/**
 * Adds cache_control to the system prompt for OpenRouter requests. Directly modifies the messages array.
 */
export function cachingSystemPromptForOpenRouter(messages: PromptMessage[], ttl?: string): void {
    if (!Array.isArray(messages) || messages.length === 0) {
        return;
    }

    const systemMessage = messages.find((msg) => msg.role === 'system');
    if (!systemMessage) {
        return;
    }

    if (systemMessage.cache_control) {
        return;
    }

    const cacheControl = ttl ? { type: 'ephemeral', ttl } : { type: 'ephemeral' };

    if (Array.isArray(systemMessage.content)) {
        const hasExistingCacheControl = systemMessage.content.some((part: any) => part?.cache_control);
        if (hasExistingCacheControl) {
            return;
        }

        for (let i = systemMessage.content.length - 1; i >= 0; i--) {
            if (systemMessage.content[i]?.type === 'text') {
                systemMessage.content[i].cache_control = cacheControl;
                return;
            }
        }
    } else if (typeof systemMessage.content === 'string') {
        systemMessage.content = [
            {
                type: 'text',
                text: systemMessage.content,
                cache_control: cacheControl,
            },
        ];
    }
}

/**
 * Calculate the Claude budget tokens for a given reasoning effort.
 * Returns a string effort level for adaptive thinking (Opus 4.6+), a number for traditional thinking, or null for auto.
 */
export function calculateClaudeBudgetTokens(
    maxTokens: number,
    reasoningEffort: string,
    stream: boolean,
    isAdaptiveModel: boolean,
): number | string | null {
    if (isAdaptiveModel) {
        switch (reasoningEffort) {
            case REASONING_EFFORT.auto:
                return null;
            case REASONING_EFFORT.min:
                return 'low';
            case REASONING_EFFORT.low:
                return 'low';
            case REASONING_EFFORT.medium:
                return 'medium';
            case REASONING_EFFORT.high:
                return 'high';
            case REASONING_EFFORT.max:
                return 'max';
        }
        return null;
    }

    let budgetTokens = 0;

    switch (reasoningEffort) {
        case REASONING_EFFORT.auto:
            return null;
        case REASONING_EFFORT.min:
            budgetTokens = 1024;
            break;
        case REASONING_EFFORT.low:
            budgetTokens = Math.floor(maxTokens * 0.1);
            break;
        case REASONING_EFFORT.medium:
            budgetTokens = Math.floor(maxTokens * 0.25);
            break;
        case REASONING_EFFORT.high:
            budgetTokens = Math.floor(maxTokens * 0.5);
            break;
        case REASONING_EFFORT.max:
            budgetTokens = Math.floor(maxTokens * 0.95);
            break;
    }

    budgetTokens = Math.max(budgetTokens, 1024);

    if (!stream) {
        budgetTokens = Math.min(budgetTokens, 21333);
    }

    return budgetTokens;
}

/**
 * Calculate the Google budget tokens or thinking level for a given reasoning effort.
 */
export function calculateGoogleBudgetTokens(
    maxTokens: number,
    reasoningEffort: string,
    model: string,
): number | string | null {
    function getFlashBudget(): number {
        let budgetTokens = 0;

        switch (reasoningEffort) {
            case REASONING_EFFORT.auto:
                return -1;
            case REASONING_EFFORT.min:
                return 0;
            case REASONING_EFFORT.low:
                budgetTokens = Math.floor(maxTokens * 0.1);
                break;
            case REASONING_EFFORT.medium:
                budgetTokens = Math.floor(maxTokens * 0.25);
                break;
            case REASONING_EFFORT.high:
                budgetTokens = Math.floor(maxTokens * 0.5);
                break;
            case REASONING_EFFORT.max:
                budgetTokens = maxTokens;
                break;
        }

        return Math.min(budgetTokens, 24576);
    }

    function getFlashLiteBudget(): number {
        let budgetTokens = 0;

        switch (reasoningEffort) {
            case REASONING_EFFORT.auto:
                return -1;
            case REASONING_EFFORT.min:
                return 0;
            case REASONING_EFFORT.low:
                budgetTokens = Math.floor(maxTokens * 0.1);
                break;
            case REASONING_EFFORT.medium:
                budgetTokens = Math.floor(maxTokens * 0.25);
                break;
            case REASONING_EFFORT.high:
                budgetTokens = Math.floor(maxTokens * 0.5);
                break;
            case REASONING_EFFORT.max:
                budgetTokens = maxTokens;
                break;
        }

        return Math.max(Math.min(budgetTokens, 24576), 512);
    }

    function getProBudget(): number {
        let budgetTokens = 0;

        switch (reasoningEffort) {
            case REASONING_EFFORT.auto:
                return -1;
            case REASONING_EFFORT.min:
                budgetTokens = 128;
                break;
            case REASONING_EFFORT.low:
                budgetTokens = Math.floor(maxTokens * 0.1);
                break;
            case REASONING_EFFORT.medium:
                budgetTokens = Math.floor(maxTokens * 0.25);
                break;
            case REASONING_EFFORT.high:
                budgetTokens = Math.floor(maxTokens * 0.5);
                break;
            case REASONING_EFFORT.max:
                budgetTokens = maxTokens;
                break;
        }

        return Math.max(Math.min(budgetTokens, 32768), 128);
    }

    function getGemini3FlashBudget(): string | null {
        const noMinimalThinking = /gemini-3\.7-flash/.test(model);
        switch (reasoningEffort) {
            case REASONING_EFFORT.auto:
                return null;
            case REASONING_EFFORT.min:
                return noMinimalThinking ? 'low' : 'minimal';
            case REASONING_EFFORT.low:
                return 'low';
            case REASONING_EFFORT.medium:
                return 'medium';
            case REASONING_EFFORT.high:
                return 'high';
            case REASONING_EFFORT.max:
                return 'high';
        }

        return null;
    }

    function getGemini3ProBudget(): string | null {
        switch (reasoningEffort) {
            case REASONING_EFFORT.auto:
                return null;
            case REASONING_EFFORT.min:
                return 'low';
            case REASONING_EFFORT.low:
                return 'low';
            case REASONING_EFFORT.medium:
                return 'low';
            case REASONING_EFFORT.high:
                return 'high';
            case REASONING_EFFORT.max:
                return 'high';
        }

        return null;
    }

    if (/gemini-3[.\d]*-pro/.test(model)) {
        return getGemini3ProBudget();
    }

    if (/gemini-3[.\d]*-flash/.test(model)) {
        return getGemini3FlashBudget();
    }

    if (/flash-lite/.test(model)) {
        return getFlashLiteBudget();
    }

    if (/flash/.test(model)) {
        return getFlashBudget();
    }

    if (/pro/.test(model)) {
        return getProBudget();
    }

    return null;
}

/**
 * Embed media content in OpenRouter messages (OpenAI-compatible). Directly modifies the messages array.
 */
export function embedOpenRouterMedia(
    messages: unknown,
    { audio = true, video = true }: { audio?: boolean; video?: boolean } = { audio: true, video: true },
): void {
    if (!Array.isArray(messages)) {
        return;
    }

    const formatMap: Record<string, string> = {
        'audio/mpeg': 'mp3',
        'audio/wav': 'wav',
    };

    for (const message of messages as PromptMessage[]) {
        if (!Array.isArray(message.content)) {
            continue;
        }

        for (const contentPart of message.content) {
            if (video && contentPart?.type === 'video_url' && contentPart.video_url?.url?.startsWith('data:')) {
                contentPart.type = 'video_url';
            }

            if (audio && contentPart?.type === 'audio_url' && contentPart.audio_url?.url?.startsWith('data:')) {
                const [header, base64Data] = String(contentPart.audio_url.url).split(',');
                const mimeType = header.match(/data:([^;]+)/)?.[1] || 'audio/mpeg';

                contentPart.type = 'input_audio';
                contentPart.input_audio = {
                    format: formatMap[mimeType] || 'mp3',
                    data: base64Data,
                };

                delete contentPart.audio_url;
            }
        }
    }
}

/**
 * Adds a dummy reasoning_content field to messages with tool calls for DeepSeek reasoner. Directly modifies the messages array.
 */
export function addReasoningContentToToolCalls(messages: unknown): void {
    if (!Array.isArray(messages)) {
        return;
    }

    for (const message of messages as PromptMessage[]) {
        if (!Array.isArray(message.tool_calls) || 'reasoning_content' in message) {
            continue;
        }

        message.reasoning_content = '';
    }
}

/**
 * Converts reasoning signatures to OpenRouter format. Directly modifies the messages array.
 */
export function addOpenRouterSignatures(messages: unknown, model: string): void {
    const getFormatForModel = (): string => {
        if (/google\/gemini/.test(model)) {
            return 'google-gemini-v1';
        }
        if (/anthropic\/claude/.test(model)) {
            return 'anthropic-claude-v1';
        }
        if (/openai\/gpt/.test(model)) {
            return 'openai-responses-v1';
        }
        if (/x-ai\/grok/.test(model)) {
            return 'xai-responses-v1';
        }
        return 'unknown';
    };

    if (!Array.isArray(messages)) {
        return;
    }

    const enableThoughtSignatures = isThoughtSignaturesEnabled();

    for (const message of messages as PromptMessage[]) {
        const details: Array<Record<string, unknown>> = [];
        const addDetail = (data: unknown, id?: string): void => {
            if (typeof data !== 'string' || data.length === 0) {
                return;
            }
            details.push({
                index: details.length,
                id: id || `signature-${details.length}`,
                type: 'reasoning.encrypted',
                data,
                format: getFormatForModel(),
            });
        };

        if (typeof message.signature === 'string') {
            if (enableThoughtSignatures) {
                addDetail(message.signature);
            }
            delete message.signature;
        }
        if (Array.isArray(message.tool_calls)) {
            for (const toolCall of message.tool_calls) {
                if (typeof toolCall.signature === 'string') {
                    addDetail(toolCall.signature, toolCall.id);
                    delete toolCall.signature;
                }
            }
        }
        if (details.length > 0) {
            message.reasoning_details = details;
        }
    }
}
