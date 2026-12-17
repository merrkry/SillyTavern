import { addOneMessage, generateQuietPrompt, saveChatConditional, sendSystemMessage } from '../../services/runtime.js';
import {
    ARGUMENT_TYPE,
    executeSlashCommands,
    executeSlashCommandsWithOptions,
    parser,
    registerSlashCommand,
    SlashCommand,
    SlashCommandArgument,
    SlashCommandEnumValue,
    SlashCommandNamedArgument,
    SlashCommandParser,
} from '../../services/slash-commands.js';
import { useAppStore } from '../../stores/useAppStore.js';

export const CONNECT_API_MAP: Record<string, any> = {
    openai: { selected: 'openai', button: '#api_button_openai', type: 'openai' },
    claude: { selected: 'openai', source: 'claude', type: 'openai' },
    makersuite: { selected: 'openai', source: 'makersuite', type: 'openai' },
    vertexai: { selected: 'openai', source: 'vertexai', type: 'openai' },
    openrouter: { selected: 'openai', source: 'openrouter', type: 'openai' },
    deepseek: { selected: 'openai', source: 'deepseek', type: 'openai' },
    mistralai: { selected: 'openai', source: 'mistralai', type: 'openai' },
    groq: { selected: 'openai', source: 'groq', type: 'openai' },
    xai: { selected: 'openai', source: 'xai', type: 'openai' },
    custom: { selected: 'openai', source: 'custom', type: 'openai' },
};

export const UNIQUE_APIS = Object.keys(CONNECT_API_MAP);
export const COMMENT_NAME_DEFAULT = 'System';

export let isExecutingCommandsFromChatInput = false;
export let commandsFromChatInputAbortController: AbortController | null = null;

export function initDefaultSlashCommands(): void {
    // Built-in slash commands are registered on import of services/slash-commands.ts.
}

export async function processChatSlashCommands(text: string): Promise<string> {
    const res = await executeSlashCommandsWithOptions(text);
    return String(res?.pipe ?? '');
}

export async function generateSystemMessage(type: string, text: string): Promise<void> {
    await sendSystemMessage(type, text);
}

export function validateArrayArgString(value: string): boolean {
    try {
        return Array.isArray(JSON.parse(value));
    } catch {
        return false;
    }
}

export function validateArrayArg(value: any): any[] {
    if (Array.isArray(value)) return value;
    try {
        const parsed = JSON.parse(String(value));
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function getNameAndAvatarForMessage(name?: string): { name: string; avatar?: string } {
    const chars = useAppStore.getState().characters;
    const found = name ? chars.find((c) => c.name === name) : undefined;
    return { name: name || found?.name || COMMENT_NAME_DEFAULT, avatar: found?.avatar };
}

export async function sendMessageAs(name: string, text: string, opts: { isUser?: boolean } = {}): Promise<void> {
    await addOneMessage({
        name,
        is_user: Boolean(opts.isUser),
        is_system: false,
        send_date: Date.now(),
        mes: text,
        extra: {},
    });
    await saveChatConditional();
}

export async function sendNarratorMessage(text: string): Promise<void> {
    await sendSystemMessage('narrator', text);
}

export async function promptQuietForLoudResponse(prompt: string): Promise<string> {
    return await generateQuietPrompt(prompt);
}

export function activateScriptButtons(): void {}
export function deactivateScriptButtons(): void {}
export function pauseScriptExecution(): void {}
export function stopScriptExecution(): void {
    commandsFromChatInputAbortController?.abort();
    commandsFromChatInputAbortController = null;
    isExecutingCommandsFromChatInput = false;
}

export async function executeSlashCommandsOnChatInput(text: string): Promise<any> {
    isExecutingCommandsFromChatInput = true;
    commandsFromChatInputAbortController = new AbortController();
    try {
        return await executeSlashCommandsWithOptions(text, {
            abortController: commandsFromChatInputAbortController,
        });
    } finally {
        isExecutingCommandsFromChatInput = false;
        commandsFromChatInputAbortController = null;
    }
}

export function setSlashCommandAutoComplete(): void {}
export function initSlashCommandAutoComplete(): void {}

export function getSlashCommandsHelp(): string {
    return Object.values(SlashCommandParser.commands)
        .map((c) => `/${c.name}${c.helpString ? ` - ${c.helpString}` : ''}`)
        .join('\n');
}

export {
    ARGUMENT_TYPE,
    executeSlashCommands,
    executeSlashCommandsWithOptions,
    parser,
    registerSlashCommand,
    SlashCommand,
    SlashCommandArgument,
    SlashCommandEnumValue,
    SlashCommandNamedArgument,
    SlashCommandParser,
};
