import type {
    CharacterCard,
    ChatMessage,
    ChatMetadata,
    ExtensionManifest,
    OpenAIPreset,
    UserProfile,
    VersionInfo,
} from '../../shared/types.js';
import {
    type ChatFileSummary,
    DEFAULT_OAI_SETTINGS,
    DEFAULT_POWER_USER,
    type InstalledExtensionInfo,
    type SecretItemView,
    useAppStore,
} from '../stores/useAppStore.js';
import { apiGet, apiPost, ensureCsrfToken } from './api.js';
import { event_types, eventSource } from './events.js';
import { substituteParams } from './macros.js';
import { extractReasoningFromData, extractReasoningSignatureFromData, parseReasoningFromString } from './markdown.js';
import {
    getChatCompletionModel,
    prepareOpenAIMessages,
    sendOpenAIRequest,
    setupChatCompletionPromptManager,
} from './prompt-builder.js';
import { getRegexedString, regex_placement } from './regex.js';
import { bindSlashCommandRuntimeHooks } from './slash-commands.js';
import { getWorldInfoPrompt, getWorldInfoSettings, setWorldInfoSettings } from './world-info.js';

/** Raw settings object loaded from `/api/settings/get` so untouched fields survive round-trip saves. */
let rawSettingsSnapshot: Record<string, any> = {};
let saveSettingsTimer: ReturnType<typeof setTimeout> | null = null;
let saveChatTimer: ReturnType<typeof setTimeout> | null = null;
let saveMetadataTimer: ReturnType<typeof setTimeout> | null = null;
let saveCharacterTimer: ReturnType<typeof setTimeout> | null = null;
const loadedExtensionModules = new Set<string>();
let bootPromise: Promise<void> | null = null;

function padTwo(n: number): string {
    return String(n).padStart(2, '0');
}

function generateChatTimestamp(): string {
    const d = new Date();
    return `${d.getFullYear()}-${padTwo(d.getMonth() + 1)}-${padTwo(d.getDate())}@${padTwo(d.getHours())}h${padTwo(d.getMinutes())}m${padTwo(d.getSeconds())}s`;
}

function makeUuid(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}

function buildSettingsPayload(): Record<string, any> {
    const state = useAppStore.getState();
    const activeChar = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    return {
        ...rawSettingsSnapshot,
        name1: state.name1,
        user_avatar: state.user_avatar,
        main_api: state.main_api,
        active_character: activeChar?.avatar ?? rawSettingsSnapshot.active_character ?? null,
        active_group: state.selected_group ?? null,
        oai_settings: state.oai_settings,
        power_user: state.power_user,
        extension_settings: state.extension_settings,
        world_info: {
            ...state.world_info,
            globalSelect: state.selected_world_info,
        },
        tags: state.tags,
        tag_map: state.tag_map,
        ...getWorldInfoSettings(),
    };
}

export async function saveSettings(): Promise<void> {
    const payload = buildSettingsPayload();
    rawSettingsSnapshot = payload;
    await apiPost('/api/settings/save', payload);
    await eventSource.emit(event_types.SETTINGS_UPDATED);
}

export function saveSettingsDebounced(): void {
    if (saveSettingsTimer) {
        clearTimeout(saveSettingsTimer);
    }
    saveSettingsTimer = setTimeout(() => {
        saveSettingsTimer = null;
        void saveSettings().catch((err) => console.error('Failed to save settings:', err));
    }, 350);
}

export async function saveChat(options: { force?: boolean; chatName?: string } = {}): Promise<void> {
    const state = useAppStore.getState();

    if (state.selected_group) {
        const group = state.groups.find((g) => g.id === state.selected_group);
        const chatId = options.chatName || state.currentChatId || group?.chat_id;
        if (!chatId) return;
        const header = { chat_metadata: state.chat_metadata || {} };
        await apiPost('/api/chats/group/save', {
            id: chatId,
            chat: [header, ...state.chat],
            force: Boolean(options.force),
        });
        return;
    }

    const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    if (!ch || !ch.avatar) return;

    const fileName = (
        options.chatName ||
        state.currentChatId ||
        ch.chat ||
        `${ch.name} - ${generateChatTimestamp()}`
    ).replace(/\.jsonl$/i, '');

    const header = {
        user_name: state.name1 || 'User',
        character_name: ch.name || 'Character',
        create_date: ch.create_date || new Date().toISOString(),
        chat_metadata: state.chat_metadata || {},
    };

    await apiPost('/api/chats/save', {
        ch_name: ch.name,
        file_name: fileName,
        chat: [header, ...state.chat],
        avatar_url: ch.avatar,
        force: Boolean(options.force),
    });

    if (state.currentChatId !== fileName) {
        state.patchState({ currentChatId: fileName });
    }
}

export async function saveChatConditional(): Promise<void> {
    const state = useAppStore.getState();
    if (state.this_chid === undefined && !state.selected_group) {
        return;
    }
    await saveChat();
}

export function saveChatDebounced(): void {
    if (saveChatTimer) {
        clearTimeout(saveChatTimer);
    }
    saveChatTimer = setTimeout(() => {
        saveChatTimer = null;
        void saveChatConditional().catch((err) => console.error('Failed to save chat:', err));
    }, 500);
}

export async function saveMetadata(): Promise<void> {
    await saveChatConditional();
}

export function saveMetadataDebounced(): void {
    if (saveMetadataTimer) {
        clearTimeout(saveMetadataTimer);
    }
    saveMetadataTimer = setTimeout(() => {
        saveMetadataTimer = null;
        void saveMetadata().catch((err) => console.error('Failed to save metadata:', err));
    }, 500);
}

export async function getCharacters(): Promise<CharacterCard[]> {
    const data = await apiPost<CharacterCard[]>('/api/characters/all', {});
    const list = Array.isArray(data) ? data : [];
    useAppStore.getState().patchState({ characters: list });
    return list;
}

export async function getOneCharacter(avatar: string): Promise<CharacterCard | null> {
    if (!avatar) return null;
    try {
        const card = await apiPost<CharacterCard>('/api/characters/get', { avatar_url: avatar });
        if (!card || typeof card !== 'object') return null;
        const state = useAppStore.getState();
        const idx = state.characters.findIndex((c) => c.avatar === avatar);
        if (idx !== -1) {
            const next = [...state.characters];
            next[idx] = { ...next[idx], ...card, shallow: false };
            state.patchState({ characters: next });
            return next[idx];
        }
        return card;
    } catch (err) {
        console.error(`Failed to load character "${avatar}":`, err);
        return null;
    }
}

export async function unshallowCharacter(chid: number | string): Promise<CharacterCard | null> {
    const idx = Number(chid);
    const state = useAppStore.getState();
    const ch = state.characters[idx];
    if (!ch) return null;
    if (!ch.shallow) return ch;
    return await getOneCharacter(ch.avatar);
}

export async function deleteCharacter(avatar: string, opts: { deleteChats?: boolean } = {}): Promise<boolean> {
    if (!avatar) return false;
    const state = useAppStore.getState();
    const idx = state.characters.findIndex((c) => c.avatar === avatar);
    const removed = idx !== -1 ? state.characters[idx] : undefined;

    await apiPost('/api/characters/delete', {
        avatar_url: avatar,
        delete_chats: Boolean(opts.deleteChats),
    });

    const nextChars = state.characters.filter((c) => c.avatar !== avatar);
    const wasActive = state.this_chid !== undefined && state.characters[state.this_chid]?.avatar === avatar;
    state.patchState({
        characters: nextChars,
        ...(wasActive
            ? { this_chid: undefined, chat: [], chat_metadata: {}, currentChatId: undefined, pastChats: [] }
            : {}),
    });

    await eventSource.emit(event_types.CHARACTER_DELETED, { id: idx, character: removed });
    return true;
}

export function saveCharacterDebounced(): void {
    if (saveCharacterTimer) {
        clearTimeout(saveCharacterTimer);
    }
    saveCharacterTimer = setTimeout(async () => {
        saveCharacterTimer = null;
        const state = useAppStore.getState();
        const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
        if (!ch || !ch.avatar) return;
        try {
            await apiPost('/api/characters/merge-attributes', {
                avatar: ch.avatar,
                name: ch.name,
                description: ch.description,
                personality: ch.personality,
                scenario: ch.scenario,
                first_mes: ch.first_mes,
                mes_example: ch.mes_example,
                creatorcomment: ch.creatorcomment,
                tags: ch.tags,
                fav: ch.fav,
                talkativeness: ch.talkativeness,
                data: ch.data,
            });
            await eventSource.emit(event_types.CHARACTER_EDITED, { detail: { id: state.this_chid, character: ch } });
        } catch (err) {
            console.error('Failed to save character:', err);
        }
    }, 500);
}

export async function getPastCharacterChats(chid?: number): Promise<ChatFileSummary[]> {
    const state = useAppStore.getState();
    const targetId = chid ?? state.this_chid;
    if (targetId === undefined) return [];
    const ch = state.characters[targetId];
    if (!ch?.avatar) return [];

    try {
        const res = await apiPost<ChatFileSummary[] | Record<string, ChatFileSummary>>('/api/characters/chats', {
            avatar_url: ch.avatar,
        });
        const list = Array.isArray(res) ? res : res && typeof res === 'object' ? Object.values(res) : [];
        if (targetId === useAppStore.getState().this_chid) {
            useAppStore.getState().patchState({ pastChats: list });
        }
        return list;
    } catch (err) {
        console.error('Failed to fetch past chats:', err);
        return [];
    }
}

function buildGreetingMessage(ch: CharacterCard): ChatMessage | null {
    const firstMes = ch.first_mes || ch.data?.first_mes || '';
    const altGreetings = Array.isArray(ch.data?.alternate_greetings) ? ch.data.alternate_greetings : [];
    const allSwipes = [firstMes, ...altGreetings].filter((s) => typeof s === 'string' && s.length > 0);
    if (allSwipes.length === 0) return null;

    const substituted = substituteParams(allSwipes[0], undefined, ch.name);
    const swipes = allSwipes.map((g) => substituteParams(g, undefined, ch.name));
    return {
        name: ch.name,
        is_user: false,
        is_system: false,
        send_date: Date.now(),
        mes: substituted,
        swipe_id: 0,
        swipes,
        swipe_info: swipes.map(() => ({ send_date: Date.now(), extra: {} })),
        extra: {},
    };
}

export async function openCharacterChat(fileName: string): Promise<void> {
    const state = useAppStore.getState();
    const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    if (!ch?.avatar || !fileName) return;

    const cleanName = fileName.replace(/\.jsonl$/i, '');
    const rawLines = await apiPost<any>('/api/chats/get', {
        ch_name: ch.name,
        file_name: cleanName,
        avatar_url: ch.avatar,
    });

    let metadata: ChatMetadata = {};
    let messages: ChatMessage[] = [];

    if (Array.isArray(rawLines) && rawLines.length > 0) {
        const first = rawLines[0];
        const isHeader =
            first &&
            typeof first === 'object' &&
            ('chat_metadata' in first || ('user_name' in first && !('mes' in first)));
        if (isHeader) {
            metadata = (
                first.chat_metadata && typeof first.chat_metadata === 'object' ? first.chat_metadata : {}
            ) as ChatMetadata;
            messages = rawLines.slice(1) as ChatMessage[];
        } else {
            messages = rawLines as ChatMessage[];
        }
    }

    if (!metadata.integrity) {
        metadata = { ...metadata, integrity: makeUuid() };
    }

    // Update character's active chat pointer in local state
    const chars = [...useAppStore.getState().characters];
    if (state.this_chid !== undefined && chars[state.this_chid]) {
        chars[state.this_chid] = { ...chars[state.this_chid], chat: cleanName };
    }

    useAppStore.getState().patchState({
        characters: chars,
        chat: messages,
        chat_metadata: metadata,
        currentChatId: cleanName,
    });

    await eventSource.emit(event_types.CHAT_CHANGED, cleanName);
    await eventSource.emit(event_types.CHAT_LOADED, cleanName);
}

export async function createNewChat(): Promise<string | undefined> {
    const state = useAppStore.getState();
    const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    if (!ch?.avatar) return undefined;

    const newFileName = `${ch.name} - ${generateChatTimestamp()}`;
    const greeting = buildGreetingMessage(ch);
    const messages = greeting ? [greeting] : [];
    const metadata: ChatMetadata = { integrity: makeUuid() };

    const chars = [...state.characters];
    if (state.this_chid !== undefined && chars[state.this_chid]) {
        chars[state.this_chid] = { ...chars[state.this_chid], chat: newFileName };
    }

    state.patchState({
        characters: chars,
        chat: messages,
        chat_metadata: metadata,
        currentChatId: newFileName,
    });

    await saveChat({ force: true, chatName: newFileName });
    await getPastCharacterChats(state.this_chid);
    await eventSource.emit(event_types.CHAT_CREATED, newFileName);
    await eventSource.emit(event_types.CHAT_CHANGED, newFileName);
    return newFileName;
}

export async function reloadCurrentChat(): Promise<void> {
    const state = useAppStore.getState();
    if (state.currentChatId && state.this_chid !== undefined) {
        await openCharacterChat(state.currentChatId);
    }
}

export async function deleteChat(fileName: string): Promise<boolean> {
    const state = useAppStore.getState();
    const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    if (!ch?.avatar || !fileName) return false;

    const cleanName = fileName.replace(/\.jsonl$/i, '');
    await apiPost('/api/chats/delete', {
        chatfile: `${cleanName}.jsonl`,
        avatar_url: ch.avatar,
    });

    await eventSource.emit(event_types.CHAT_DELETED, cleanName);
    const past = await getPastCharacterChats(state.this_chid);

    if (state.currentChatId === cleanName) {
        if (past.length > 0 && past[0].file_name) {
            await openCharacterChat(past[0].file_name);
        } else {
            await createNewChat();
        }
    }
    return true;
}

export async function renameChat(oldName: string, newName: string): Promise<string | null> {
    const state = useAppStore.getState();
    const isGroup = Boolean(state.selected_group);
    const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    if (!isGroup && !ch?.avatar) return null;

    const origFile = oldName.endsWith('.jsonl') ? oldName : `${oldName}.jsonl`;
    const renamedFile = newName.endsWith('.jsonl') ? newName : `${newName}.jsonl`;

    const res = await apiPost<{ ok?: boolean; sanitizedFileName?: string }>('/api/chats/rename', {
        is_group: isGroup,
        avatar_url: ch?.avatar,
        original_file: origFile,
        renamed_file: renamedFile,
    });

    const sanitized = res?.sanitizedFileName || newName.replace(/\.jsonl$/i, '');
    if (state.currentChatId === oldName.replace(/\.jsonl$/i, '')) {
        state.patchState({ currentChatId: sanitized });
    }
    if (!isGroup && state.this_chid !== undefined) {
        await getPastCharacterChats(state.this_chid);
    }
    await eventSource.emit(event_types.CHAT_RENAMED, oldName, sanitized);
    return sanitized;
}

export async function selectCharacterById(
    id: number | string | undefined,
    _opts: { switchMenu?: boolean } = {},
): Promise<void> {
    if (id === undefined || id === null || id === '') {
        useAppStore.getState().patchState({
            this_chid: undefined,
            selected_group: null,
            chat: [],
            chat_metadata: {},
            currentChatId: undefined,
            pastChats: [],
        });
        return;
    }

    const numericId = Number(id);
    const state = useAppStore.getState();
    if (!Number.isInteger(numericId) || numericId < 0 || numericId >= state.characters.length) {
        return;
    }

    const ch = (await unshallowCharacter(numericId)) ?? state.characters[numericId];
    useAppStore.getState().patchState({
        this_chid: numericId,
        selected_group: null,
    });

    saveSettingsDebounced();
    const past = await getPastCharacterChats(numericId);

    const targetChat =
        (ch.chat && past.some((p) => p.file_name?.replace(/\.jsonl$/i, '') === ch.chat?.replace(/\.jsonl$/i, ''))
            ? ch.chat
            : past[0]?.file_name) || '';

    if (targetChat) {
        await openCharacterChat(targetChat);
    } else {
        await createNewChat();
    }
}

export async function addOneMessage(
    mes: ChatMessage,
    opts: { insertAfter?: number; forceId?: number; scroll?: boolean } = {},
): Promise<number> {
    const state = useAppStore.getState();
    const nextChat = [...state.chat];
    let index: number;

    if (typeof opts.forceId === 'number' && opts.forceId >= 0 && opts.forceId < nextChat.length) {
        nextChat[opts.forceId] = mes;
        index = opts.forceId;
    } else if (typeof opts.insertAfter === 'number' && opts.insertAfter >= 0 && opts.insertAfter < nextChat.length) {
        index = opts.insertAfter + 1;
        nextChat.splice(index, 0, mes);
    } else {
        index = nextChat.length;
        nextChat.push(mes);
    }

    state.setChat(nextChat);
    await eventSource.emit(
        mes.is_user ? event_types.USER_MESSAGE_RENDERED : event_types.CHARACTER_MESSAGE_RENDERED,
        index,
    );
    return index;
}

export async function deleteMessage(index: number): Promise<void> {
    const state = useAppStore.getState();
    if (index < 0 || index >= state.chat.length) return;
    const nextChat = state.chat.filter((_, i) => i !== index);
    state.setChat(nextChat);
    await saveChatConditional();
    await eventSource.emit(event_types.MESSAGE_DELETED, nextChat.length);
}

export async function deleteLastMessage(): Promise<void> {
    const len = useAppStore.getState().chat.length;
    if (len === 0) return;
    await deleteMessage(len - 1);
}

export async function editMessage(index: number, text: string): Promise<void> {
    const state = useAppStore.getState();
    if (index < 0 || index >= state.chat.length) return;
    const nextChat = [...state.chat];
    const target = { ...nextChat[index], mes: text };
    if (Array.isArray(target.swipes)) {
        const swipeId = target.swipe_id ?? 0;
        const nextSwipes = [...target.swipes];
        nextSwipes[swipeId] = text;
        target.swipes = nextSwipes;
    }
    nextChat[index] = target;
    state.setChat(nextChat);
    await saveChatConditional();
    await eventSource.emit(event_types.MESSAGE_EDITED, index);
    await eventSource.emit(event_types.MESSAGE_UPDATED, index);
}

export async function swipe(target: 'left' | 'right' | number, messageIndex?: number): Promise<void> {
    const state = useAppStore.getState();
    const idx = messageIndex ?? state.chat.length - 1;
    if (idx < 0 || idx >= state.chat.length) return;
    const msg = state.chat[idx];
    if (!msg) return;

    const swipes = Array.isArray(msg.swipes) && msg.swipes.length > 0 ? [...msg.swipes] : [msg.mes || ''];
    const swipeInfo = Array.isArray(msg.swipe_info) ? [...msg.swipe_info] : swipes.map(() => ({}));
    const currentId = msg.swipe_id ?? 0;

    let nextId: number;
    if (target === 'left') {
        nextId = Math.max(0, currentId - 1);
    } else if (target === 'right') {
        if (currentId + 1 >= swipes.length) {
            if (!msg.is_user && idx === state.chat.length - 1 && !state.isGenerating) {
                await Generate('swipe');
            }
            return;
        }
        nextId = currentId + 1;
    } else {
        nextId = Math.max(0, Math.min(swipes.length - 1, Number(target)));
    }

    if (nextId === currentId && msg.swipes) return;

    const info = swipeInfo[nextId] as Record<string, any> | undefined;
    const updated: ChatMessage = {
        ...msg,
        swipes,
        swipe_info: swipeInfo,
        swipe_id: nextId,
        mes: swipes[nextId] ?? msg.mes,
        extra: info?.extra ? structuredClone(info.extra) : msg.extra,
    };

    const nextChat = [...state.chat];
    nextChat[idx] = updated;
    state.setChat(nextChat);
    await saveChatConditional();
    await eventSource.emit(event_types.MESSAGE_SWIPED, idx);
}

export async function swipeLeft(): Promise<void> {
    await swipe('left');
}

export async function swipeRight(): Promise<void> {
    await swipe('right');
}

export async function sendSystemMessage(type: string, text: string): Promise<void> {
    const msg: ChatMessage = {
        name: 'System',
        is_user: false,
        is_system: true,
        send_date: Date.now(),
        mes: text,
        extra: { type, isSmallSys: true },
    };
    await addOneMessage(msg);
    await saveChatConditional();
}

export function extractMessageFromData(data: any): string {
    if (!data) return '';
    if (typeof data === 'string') return data;
    if (typeof data?.choices?.[0]?.message?.content === 'string') {
        return data.choices[0].message.content;
    }
    if (Array.isArray(data?.choices?.[0]?.message?.content)) {
        return data.choices[0].message.content
            .filter((p: any) => typeof p?.text === 'string')
            .map((p: any) => p.text)
            .join('');
    }
    if (typeof data?.choices?.[0]?.text === 'string') {
        return data.choices[0].text;
    }
    if (Array.isArray(data?.content)) {
        return data.content
            .filter((p: any) => p?.type === 'text' && typeof p?.text === 'string')
            .map((p: any) => p.text)
            .join('');
    }
    if (Array.isArray(data?.candidates?.[0]?.content?.parts)) {
        return data.candidates[0].content.parts
            .filter((p: any) => !p?.thought && typeof p?.text === 'string')
            .map((p: any) => p.text)
            .join('');
    }
    if (typeof data?.text === 'string') {
        return data.text;
    }
    return '';
}

async function runGenerationInterceptors(
    chat: ChatMessage[],
    contextSize: number,
    abort: (stop: boolean) => void,
    type: string,
): Promise<void> {
    const installed = useAppStore.getState().installedExtensions;
    const win = typeof window !== 'undefined' ? (window as unknown as Record<string, any>) : {};
    for (const ext of installed) {
        if (!ext.enabled || !ext.loaded) continue;
        const interceptorName = ext.manifest?.generate_interceptor;
        if (typeof interceptorName === 'string' && typeof win[interceptorName] === 'function') {
            try {
                await win[interceptorName](chat, contextSize, abort, type);
            } catch (err) {
                console.error(`Error in generate_interceptor "${interceptorName}":`, err);
            }
        }
    }
}

export function stopGeneration(): boolean {
    const state = useAppStore.getState();
    if (state.abortController) {
        state.abortController.abort();
    }
    if (state.isGenerating) {
        state.patchState({
            isGenerating: false,
            streamingMessageId: null,
            abortController: null,
            generationProgress: 0,
        });
        void eventSource.emit(event_types.GENERATION_STOPPED);
        return true;
    }
    return false;
}

export async function Generate(type = 'normal', params: Record<string, any> = {}, dryRun = false): Promise<any> {
    const state = useAppStore.getState();
    if (!dryRun && state.isGenerating) {
        return null;
    }

    const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    const oai = state.oai_settings;
    const maxContext = Number(oai.openai_max_context || 128000);

    // Prepare working copy of chat for interceptors & generation type handling
    let workingChat = [...state.chat];
    let targetMsgIndex: number | null = null;
    const isContinue = type === 'continue';
    let continuePrefix = '';

    if (!dryRun) {
        let shouldAbort = false;
        await runGenerationInterceptors(
            workingChat,
            maxContext,
            (stop) => {
                if (stop) shouldAbort = true;
            },
            type,
        );
        if (shouldAbort) return null;
    }

    if (type === 'regenerate' && workingChat.length > 0 && !workingChat[workingChat.length - 1].is_user) {
        workingChat = workingChat.slice(0, -1);
    } else if (type === 'swipe' && workingChat.length > 0 && !workingChat[workingChat.length - 1].is_user) {
        targetMsgIndex = workingChat.length - 1;
        workingChat = workingChat.slice(0, -1);
    } else if (isContinue && workingChat.length > 0) {
        targetMsgIndex = workingChat.length - 1;
        continuePrefix = workingChat[targetMsgIndex].mes || '';
    }

    // Activate World Info entries
    const wiResult = await getWorldInfoPrompt(workingChat, maxContext, dryRun, {
        personaDescription: state.power_user?.persona_description || '',
        characterDescription: ch?.description ?? ch?.data?.description ?? '',
        characterPersonality: ch?.personality ?? ch?.data?.personality ?? '',
        scenario: String(state.chat_metadata?.scenario ?? ch?.scenario ?? ch?.data?.scenario ?? ''),
    });

    // Merge WI depth entries into temporary extensionPrompts map for this generation
    const mergedExtPrompts = { ...state.extension_prompts };
    for (const depthEntry of wiResult.worldInfoDepth) {
        const key = `customDepthWI_${depthEntry.depth}_${depthEntry.role}`;
        mergedExtPrompts[key] = {
            identifier: key,
            value: depthEntry.entries.join('\n'),
            position: 1,
            depth: depthEntry.depth,
            role: depthEntry.role,
        };
    }

    const [promptMessages] = await prepareOpenAIMessages({
        name2: ch?.name,
        worldInfoBefore: wiResult.worldInfoBefore,
        worldInfoAfter: wiResult.worldInfoAfter,
        type,
        quietPrompt: params.quiet_prompt,
        extensionPrompts: mergedExtPrompts,
        messages: workingChat,
        dryRun,
    });

    if (dryRun) {
        return promptMessages;
    }

    const abortController = new AbortController();
    const genStarted = Date.now();
    state.patchState({
        isGenerating: true,
        abortController,
        generationProgress: 0,
    });

    await eventSource.emit(event_types.GENERATION_STARTED, type, params, dryRun);

    const charName = type === 'impersonate' ? state.name1 : ch?.name || 'Assistant';
    const modelName = getChatCompletionModel(oai);

    try {
        if (type === 'regenerate' && state.chat.length > 0 && !state.chat[state.chat.length - 1].is_user) {
            state.setChat(state.chat.slice(0, -1));
        }

        // Prepare or create the target chat message slot
        let msgIdx: number;
        if (type === 'impersonate') {
            msgIdx = -1;
        } else if (type === 'swipe' && targetMsgIndex !== null) {
            msgIdx = targetMsgIndex;
            const existing = useAppStore.getState().chat[msgIdx];
            const prevSwipes =
                Array.isArray(existing.swipes) && existing.swipes.length > 0
                    ? [...existing.swipes]
                    : [existing.mes || ''];
            const prevInfo = Array.isArray(existing.swipe_info) ? [...existing.swipe_info] : prevSwipes.map(() => ({}));
            const newSwipeId = prevSwipes.length;
            prevSwipes.push('');
            prevInfo.push({
                send_date: Date.now(),
                gen_started: genStarted,
                extra: { api: state.main_api, model: modelName },
            });
            const nextChat = [...useAppStore.getState().chat];
            nextChat[msgIdx] = {
                ...existing,
                mes: '',
                swipes: prevSwipes,
                swipe_info: prevInfo,
                swipe_id: newSwipeId,
                extra: { ...existing.extra, api: state.main_api, model: modelName, reasoning: '' },
            };
            useAppStore.getState().setChat(nextChat);
        } else if (isContinue && targetMsgIndex !== null) {
            msgIdx = targetMsgIndex;
        } else {
            const newMsg: ChatMessage = {
                name: charName,
                is_user: false,
                is_system: false,
                send_date: Date.now(),
                gen_started: genStarted,
                mes: '',
                swipe_id: 0,
                swipes: [''],
                swipe_info: [
                    {
                        send_date: Date.now(),
                        gen_started: genStarted,
                        extra: { api: state.main_api, model: modelName },
                    },
                ],
                extra: { api: state.main_api, model: modelName },
            };
            const nextChat = [...useAppStore.getState().chat, newMsg];
            msgIdx = nextChat.length - 1;
            useAppStore.getState().setChat(nextChat);
        }

        useAppStore.getState().patchState({ streamingMessageId: msgIdx >= 0 ? msgIdx : null });

        const responseOrStream = await sendOpenAIRequest(type, promptMessages, abortController.signal, {
            jsonSchema: params.jsonSchema,
        });

        let finalText = '';
        let finalReasoning = '';
        let reasoningSignature: string | null = null;
        let firstTokenTime: number | undefined;

        if (typeof responseOrStream === 'function') {
            // Streaming response generator
            for await (const chunk of responseOrStream()) {
                if (abortController.signal.aborted) break;
                if (firstTokenTime === undefined && (chunk.delta || chunk.state?.reasoning)) {
                    firstTokenTime = Date.now() - genStarted;
                }
                finalText = chunk.text || '';
                finalReasoning = chunk.state?.reasoning || '';
                if (chunk.state?.signature) {
                    reasoningSignature = chunk.state.signature;
                }

                const combined = isContinue ? `${continuePrefix}${finalText}` : finalText;
                if (msgIdx >= 0) {
                    const currentChat = [...useAppStore.getState().chat];
                    const cur = currentChat[msgIdx];
                    if (cur) {
                        const updatedSwipes = Array.isArray(cur.swipes) ? [...cur.swipes] : [combined];
                        const sid = cur.swipe_id ?? 0;
                        updatedSwipes[sid] = combined;
                        currentChat[msgIdx] = {
                            ...cur,
                            mes: combined,
                            swipes: updatedSwipes,
                            extra: {
                                ...cur.extra,
                                reasoning: finalReasoning || cur.extra?.reasoning,
                                time_to_first_token: firstTokenTime,
                            },
                        };
                        useAppStore.getState().setChat(currentChat);
                    }
                }
                await eventSource.emit(event_types.STREAM_TOKEN_RECEIVED, combined);
            }
        } else {
            // Non-streaming JSON response
            finalText = extractMessageFromData(responseOrStream);
            finalReasoning = extractReasoningFromData(responseOrStream);
            reasoningSignature = extractReasoningSignatureFromData(responseOrStream);
        }

        // Auto-parse <think>...</think> if model didn't return structured reasoning
        if (!finalReasoning && useAppStore.getState().power_user?.reasoning?.auto_parse && finalText) {
            const parsed = parseReasoningFromString(finalText, { strict: true });
            if (parsed) {
                finalReasoning = parsed.reasoning;
                finalText = parsed.content;
            }
        }

        // Apply non-display/non-prompt regex scripts to saved AI output
        const regexedFinal = getRegexedString(finalText, regex_placement.AI_OUTPUT, {
            characterOverride: charName,
        });
        const combinedFinal = isContinue ? `${continuePrefix}${regexedFinal}` : regexedFinal;

        if (type === 'impersonate') {
            await eventSource.emit(event_types.IMPERSONATE_READY, combinedFinal);
            return combinedFinal;
        }

        if (msgIdx >= 0) {
            const genFinished = Date.now();
            const currentChat = [...useAppStore.getState().chat];
            const cur = currentChat[msgIdx];
            if (cur) {
                const updatedSwipes = Array.isArray(cur.swipes) ? [...cur.swipes] : [combinedFinal];
                const updatedSwipeInfo = Array.isArray(cur.swipe_info)
                    ? [...cur.swipe_info]
                    : updatedSwipes.map(() => ({}));
                const sid = cur.swipe_id ?? 0;
                updatedSwipes[sid] = combinedFinal;
                const extra: Record<string, any> = {
                    ...cur.extra,
                    api: state.main_api,
                    model: modelName,
                    time_to_first_token: firstTokenTime,
                };
                if (finalReasoning) {
                    extra.reasoning = finalReasoning;
                    extra.reasoning_type = 'model';
                }
                if (reasoningSignature) {
                    extra.reasoning_signature = reasoningSignature;
                }
                updatedSwipeInfo[sid] = {
                    ...updatedSwipeInfo[sid],
                    send_date: cur.send_date ?? genFinished,
                    gen_started: genStarted,
                    gen_finished: genFinished,
                    extra: structuredClone(extra),
                };
                currentChat[msgIdx] = {
                    ...cur,
                    mes: combinedFinal,
                    gen_started: genStarted,
                    gen_finished: genFinished,
                    swipes: updatedSwipes,
                    swipe_info: updatedSwipeInfo,
                    extra,
                };
                useAppStore.getState().setChat(currentChat);
            }

            await saveChatConditional();
            await eventSource.emit(event_types.MESSAGE_RECEIVED, msgIdx, type);
            await eventSource.emit(event_types.CHARACTER_MESSAGE_RENDERED, msgIdx, type);
        }

        return combinedFinal;
    } catch (err: any) {
        if (err?.name === 'AbortError' || abortController.signal.aborted) {
            return null;
        }
        console.error('Generation failed:', err);
        throw err;
    } finally {
        const finalLen = useAppStore.getState().chat.length;
        useAppStore.getState().patchState({
            isGenerating: false,
            streamingMessageId: null,
            abortController: null,
            generationProgress: 0,
        });
        await eventSource.emit(event_types.GENERATION_ENDED, finalLen);
    }
}

export async function generateQuietPrompt(
    optionsOrPrompt:
        | string
        | {
              quietPrompt?: string;
              quietToLoud?: boolean;
              skipWIAN?: boolean;
              quietImage?: string;
              quietName?: string;
              responseLength?: number;
              removeReasoning?: boolean;
              jsonSchema?: any;
          },
): Promise<string> {
    const opts = typeof optionsOrPrompt === 'string' ? { quietPrompt: optionsOrPrompt } : optionsOrPrompt || {};
    const state = useAppStore.getState();
    const oai = {
        ...state.oai_settings,
        stream_openai: false,
        ...(opts.responseLength ? { openai_max_tokens: opts.responseLength } : {}),
    };

    const [messages] = await prepareOpenAIMessages({
        type: 'quiet',
        quietPrompt: opts.quietPrompt || '',
        quietImage: opts.quietImage,
        messages: state.chat,
    });

    const data = await sendOpenAIRequest('quiet', messages, undefined, {
        jsonSchema: opts.jsonSchema,
        settingsOverride: oai,
    });
    let text = extractMessageFromData(data);
    if (opts.removeReasoning !== false) {
        const parsed = parseReasoningFromString(text, { strict: true });
        if (parsed) text = parsed.content;
    }
    return text;
}

export async function generateRaw(
    optionsOrPrompt:
        | string
        | {
              prompt?: string;
              systemPrompt?: string;
              prefill?: string;
              responseLength?: number;
              jsonSchema?: any;
              api?: string;
          },
): Promise<string> {
    const opts = typeof optionsOrPrompt === 'string' ? { prompt: optionsOrPrompt } : optionsOrPrompt || {};
    const state = useAppStore.getState();
    const oai = {
        ...state.oai_settings,
        stream_openai: false,
        ...(opts.responseLength ? { openai_max_tokens: opts.responseLength } : {}),
    };

    const messages: Array<{ role: string; content: string }> = [];
    if (opts.systemPrompt) {
        messages.push({ role: 'system', content: substituteParams(opts.systemPrompt) });
    }
    if (opts.prompt) {
        messages.push({ role: 'user', content: substituteParams(opts.prompt) });
    }
    if (opts.prefill) {
        messages.push({ role: 'assistant', content: substituteParams(opts.prefill) });
    }

    const data = await sendOpenAIRequest('quiet', messages, undefined, {
        jsonSchema: opts.jsonSchema,
        settingsOverride: oai,
    });
    return extractMessageFromData(data);
}

export async function readSecretState(): Promise<Record<string, SecretItemView[] | null>> {
    try {
        const data = await apiPost<Record<string, SecretItemView[] | null>>('/api/secrets/read', {});
        const stateObj = data && typeof data === 'object' ? data : {};
        useAppStore.getState().patchState({ secretsState: stateObj });
        return stateObj;
    } catch (err) {
        console.error('Failed to read secrets state:', err);
        return useAppStore.getState().secretsState;
    }
}

export async function writeSecret(
    key: string,
    value: string,
    label?: string,
    { allowEmpty = false } = {},
): Promise<string | null> {
    if (!value && !allowEmpty) {
        await deleteSecret(key);
        return null;
    }
    const res = await apiPost<{ id?: string }>('/api/secrets/write', {
        key,
        value,
        label: label || new Date().toLocaleString(),
    });
    await readSecretState();
    await eventSource.emit(event_types.SECRET_WRITTEN, key);
    return res?.id ?? null;
}

export async function deleteSecret(key: string, id?: string): Promise<void> {
    await apiPost('/api/secrets/delete', { key, id });
    await readSecretState();
    await eventSource.emit(event_types.SECRET_DELETED, key);
}

export async function testConnection(): Promise<{
    ok: boolean;
    models: Array<{ id: string; name?: string; context_length?: number }>;
    error?: string;
}> {
    const state = useAppStore.getState();
    const oai = state.oai_settings;
    try {
        const res = await apiPost<any>('/api/backends/chat-completions/status', {
            chat_completion_source: oai.chat_completion_source,
            reverse_proxy: oai.reverse_proxy || '',
            proxy_password: oai.proxy_password || '',
            custom_url: oai.custom_url || '',
            custom_include_headers: oai.custom_include_headers || '',
            pollinations_endpoint: oai.pollinations_endpoint,
            siliconflow_endpoint: oai.siliconflow_endpoint,
        });

        const rawModels: any[] = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
        const models = rawModels
            .map((m) =>
                typeof m === 'string'
                    ? { id: m, name: m }
                    : {
                          id: String(m?.id ?? m?.name ?? ''),
                          name: m?.name ? String(m.name) : undefined,
                          context_length: typeof m?.context_length === 'number' ? m.context_length : undefined,
                      },
            )
            .filter((m) => m.id);

        const activeModel = getChatCompletionModel(oai) || models[0]?.id || 'connected';
        useAppStore.getState().patchState({
            availableModels: models,
            online_status: activeModel,
        });
        await eventSource.emit(event_types.ONLINE_STATUS_CHANGED, activeModel);
        return { ok: true, models };
    } catch (err: any) {
        useAppStore.getState().patchState({ online_status: 'no_connection' });
        await eventSource.emit(event_types.ONLINE_STATUS_CHANGED, 'no_connection');
        return { ok: false, models: [], error: err?.message || String(err) };
    }
}

function injectExtensionStylesheet(url: string): void {
    if (typeof document === 'undefined') return;
    const existing = document.querySelector(`link[rel="stylesheet"][href="${url}"]`);
    if (existing) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.type = 'text/css';
    link.href = url;
    document.head.appendChild(link);
}

async function loadSingleExtensionModule(ext: InstalledExtensionInfo): Promise<InstalledExtensionInfo> {
    if (loadedExtensionModules.has(ext.name)) {
        return { ...ext, loaded: true };
    }
    if (ext.type === 'system') {
        // System built-ins (regex, world-info, etc.) are implemented natively in React services.
        return { ...ext, loaded: true };
    }
    try {
        if (ext.manifest.css) {
            injectExtensionStylesheet(`/scripts/extensions/${ext.name}/${ext.manifest.css}`);
        }
        if (ext.manifest.js) {
            const jsUrl = `/scripts/extensions/${ext.name}/${ext.manifest.js}`;
            const mod = await import(/* @vite-ignore */ jsUrl);
            const activateHook = (ext.manifest as { hooks?: { activate?: string } }).hooks?.activate;
            if (typeof activateHook === 'string' && typeof mod?.[activateHook] === 'function') {
                await mod[activateHook]();
            }
        }
        loadedExtensionModules.add(ext.name);
        return { ...ext, loaded: true, error: undefined };
    } catch (err: any) {
        console.error(`Failed to load extension "${ext.name}":`, err);
        return { ...ext, loaded: false, error: err?.message || String(err) };
    }
}

export async function loadInstalledExtensions(): Promise<InstalledExtensionInfo[]> {
    let discovered: Array<{ name: string; type: 'system' | 'global' | 'local' }> = [];
    try {
        const res =
            await apiGet<Array<{ name: string; type: 'system' | 'global' | 'local' }>>('/api/extensions/discover');
        if (Array.isArray(res)) {
            discovered = res;
        }
    } catch (err) {
        console.error('Failed to discover extensions:', err);
        return [];
    }

    const disabledSet = new Set<string>(useAppStore.getState().extension_settings?.disabledExtensions || []);

    // Fetch manifests in parallel
    const manifestResults = await Promise.all(
        discovered.map(async (item): Promise<InstalledExtensionInfo | null> => {
            try {
                const res = await fetch(`/scripts/extensions/${item.name}/manifest.json`, {
                    credentials: 'same-origin',
                });
                if (!res.ok) return null;
                const manifest = (await res.json()) as ExtensionManifest;
                const enabled = !disabledSet.has(item.name);
                return {
                    name: item.name,
                    type: item.type,
                    manifest,
                    enabled,
                    loaded: loadedExtensionModules.has(item.name) || item.type === 'system',
                };
            } catch {
                return null;
            }
        }),
    );

    const list = manifestResults
        .filter((x): x is InstalledExtensionInfo => x !== null)
        .toSorted((a, b) => {
            const orderA = Number(a.manifest.loading_order ?? 100);
            const orderB = Number(b.manifest.loading_order ?? 100);
            if (orderA !== orderB) return orderA - orderB;
            return String(a.manifest.display_name || a.name).localeCompare(String(b.manifest.display_name || b.name));
        });

    useAppStore.getState().patchState({ installedExtensions: list });

    // Load enabled third-party extensions sequentially in loading_order
    const finalList: InstalledExtensionInfo[] = [];
    for (const ext of list) {
        if (ext.enabled && ext.type !== 'system') {
            finalList.push(await loadSingleExtensionModule(ext));
        } else {
            finalList.push(ext);
        }
    }

    useAppStore.getState().patchState({ installedExtensions: finalList });
    await eventSource.emit(event_types.EXTENSIONS_FIRST_LOAD);
    return finalList;
}

export async function installExtension(
    url: string,
    isGlobal = false,
    branch?: string,
): Promise<{ version?: string; author?: string; display_name?: string; folderName?: string }> {
    const res = await apiPost<{ version?: string; author?: string; display_name?: string; folderName?: string }>(
        '/api/extensions/install',
        { url, global: isGlobal, branch },
    );
    await loadInstalledExtensions();
    return res;
}

export async function updateExtension(
    name: string,
    isGlobal?: boolean,
): Promise<{ shortCommitHash?: string; isUpToDate?: boolean; remoteUrl?: string }> {
    const ext = useAppStore
        .getState()
        .installedExtensions.find((e) => e.name === name || e.name === `third-party/${name}`);
    const resolvedGlobal = isGlobal ?? ext?.type === 'global';
    const cleanName = name.replace(/^third-party\//, '');
    return await apiPost('/api/extensions/update', {
        extensionName: cleanName,
        global: resolvedGlobal,
    });
}

export async function deleteExtension(name: string, isGlobal?: boolean): Promise<void> {
    const state = useAppStore.getState();
    const ext = state.installedExtensions.find((e) => e.name === name || e.name === `third-party/${name}`);
    const resolvedGlobal = isGlobal ?? ext?.type === 'global';
    const cleanName = name.replace(/^third-party\//, '');
    await apiPost('/api/extensions/delete', {
        extensionName: cleanName,
        global: resolvedGlobal,
    });
    loadedExtensionModules.delete(name);
    loadedExtensionModules.delete(`third-party/${cleanName}`);
    state.patchState({
        installedExtensions: state.installedExtensions.filter(
            (e) => e.name !== name && e.name !== `third-party/${cleanName}`,
        ),
    });
}

export async function toggleExtension(name: string, enabled: boolean): Promise<void> {
    const state = useAppStore.getState();
    const currentDisabled = new Set<string>(state.extension_settings?.disabledExtensions || []);
    if (enabled) {
        currentDisabled.delete(name);
    } else {
        currentDisabled.add(name);
    }
    state.updateExtensionSettings({ disabledExtensions: Array.from(currentDisabled) });
    saveSettingsDebounced();

    const updatedList: InstalledExtensionInfo[] = [];
    for (const ext of state.installedExtensions) {
        if (ext.name === name) {
            const nextExt = { ...ext, enabled };
            updatedList.push(enabled && !ext.loaded ? await loadSingleExtensionModule(nextExt) : nextExt);
        } else {
            updatedList.push(ext);
        }
    }
    useAppStore.getState().patchState({ installedExtensions: updatedList });
}

export async function bootApp(): Promise<void> {
    if (bootPromise) {
        return bootPromise;
    }

    bootPromise = (async () => {
        try {
            await ensureCsrfToken();

            // Parallelize all initial boot requests
            const [versionRes, settingsRes, charsRes, secretsRes, avatarsRes, groupsRes, userRes] =
                await Promise.allSettled([
                    apiGet<VersionInfo>('/version'),
                    apiPost<any>('/api/settings/get', {}),
                    apiPost<CharacterCard[]>('/api/characters/all', {}),
                    apiPost<Record<string, SecretItemView[] | null>>('/api/secrets/read', {}),
                    apiPost<string[]>('/api/avatars/get', {}),
                    apiPost<any[]>('/api/groups/all', {}),
                    apiGet<UserProfile>('/api/users/me'),
                ]);

            const version = versionRes.status === 'fulfilled' ? versionRes.value : null;
            const settingsBundle = settingsRes.status === 'fulfilled' ? settingsRes.value : {};
            const characters = charsRes.status === 'fulfilled' && Array.isArray(charsRes.value) ? charsRes.value : [];
            const secretsState =
                secretsRes.status === 'fulfilled' && secretsRes.value && typeof secretsRes.value === 'object'
                    ? secretsRes.value
                    : {};
            const userAvatars =
                avatarsRes.status === 'fulfilled' && Array.isArray(avatarsRes.value) ? avatarsRes.value : [];
            const groups = groupsRes.status === 'fulfilled' && Array.isArray(groupsRes.value) ? groupsRes.value : [];
            const currentUser = userRes.status === 'fulfilled' ? userRes.value : null;

            let parsedSettings: Record<string, any> = {};
            if (typeof settingsBundle?.settings === 'string') {
                try {
                    parsedSettings = JSON.parse(settingsBundle.settings);
                } catch {
                    parsedSettings = {};
                }
            } else if (settingsBundle?.settings && typeof settingsBundle.settings === 'object') {
                parsedSettings = settingsBundle.settings;
            }
            rawSettingsSnapshot = parsedSettings;

            // Parse OpenAI presets list
            const rawOaiPresets: string[] = Array.isArray(settingsBundle?.openai_settings)
                ? settingsBundle.openai_settings
                : [];
            const rawOaiNames: string[] = Array.isArray(settingsBundle?.openai_setting_names)
                ? settingsBundle.openai_setting_names
                : [];
            const openai_settings: Array<OpenAIPreset & Record<string, any>> = [];
            const openai_setting_names: Record<string, number> = {};
            for (let i = 0; i < rawOaiPresets.length; i++) {
                try {
                    const obj = typeof rawOaiPresets[i] === 'string' ? JSON.parse(rawOaiPresets[i]) : rawOaiPresets[i];
                    const name = rawOaiNames[i] || `Preset ${i + 1}`;
                    openai_setting_names[name] = openai_settings.length;
                    openai_settings.push(obj);
                } catch {
                    // skip malformed preset file
                }
            }
            if (openai_settings.length === 0) {
                openai_settings.push(structuredClone(DEFAULT_OAI_SETTINGS));
                openai_setting_names.Default = 0;
            }

            const prevState = useAppStore.getState();
            const mergedOai = {
                ...structuredClone(DEFAULT_OAI_SETTINGS),
                ...parsedSettings.oai_settings,
            };
            const mergedPowerUser = {
                ...structuredClone(DEFAULT_POWER_USER),
                ...parsedSettings.power_user,
                reasoning: {
                    ...DEFAULT_POWER_USER.reasoning,
                    ...parsedSettings.power_user?.reasoning,
                },
            };
            const mergedExtSettings = {
                ...prevState.extension_settings,
                ...parsedSettings.extension_settings,
                disabledExtensions: Array.isArray(parsedSettings.extension_settings?.disabledExtensions)
                    ? parsedSettings.extension_settings.disabledExtensions
                    : [],
                regex: Array.isArray(parsedSettings.extension_settings?.regex)
                    ? parsedSettings.extension_settings.regex
                    : [],
                variables: {
                    global: {
                        ...parsedSettings.extension_settings?.variables?.global,
                    },
                },
            };

            const world_names = Array.isArray(settingsBundle?.world_names) ? settingsBundle.world_names : [];
            const world_info =
                parsedSettings.world_info && typeof parsedSettings.world_info === 'object'
                    ? parsedSettings.world_info
                    : { globalSelect: [], charLore: [] };
            const selected_world_info = Array.isArray(world_info.globalSelect) ? [...world_info.globalSelect] : [];

            await eventSource.emit(event_types.SETTINGS_LOADED_BEFORE, parsedSettings);

            useAppStore.getState().patchState({
                version,
                currentUser,
                characters,
                groups,
                userAvatars,
                secretsState,
                world_names,
                world_info,
                selected_world_info,
                oai_settings: mergedOai,
                openai_settings,
                openai_setting_names,
                power_user: mergedPowerUser,
                extension_settings: mergedExtSettings,
                name1: parsedSettings.name1 || prevState.name1,
                user_avatar: parsedSettings.user_avatar || prevState.user_avatar,
                main_api: parsedSettings.main_api || 'openai',
                tags: Array.isArray(parsedSettings.tags) ? parsedSettings.tags : [],
                tag_map:
                    parsedSettings.tag_map && typeof parsedSettings.tag_map === 'object' ? parsedSettings.tag_map : {},
                initialized: true,
                bootError: null,
            });

            setWorldInfoSettings(parsedSettings, { world_info });
            setupChatCompletionPromptManager();

            // Bind slash commands to runtime actions
            bindSlashCommandRuntimeHooks({
                sendUserMessage: async (text) => {
                    await addOneMessage({
                        name: useAppStore.getState().name1,
                        is_user: true,
                        is_system: false,
                        send_date: Date.now(),
                        mes: text,
                        extra: {},
                    });
                    await saveChatConditional();
                },
                sendSystemMessage,
                triggerGeneration: (genType, genParams) => Generate(genType, genParams),
                deleteMessage,
                deleteLastMessage,
                saveMetadata,
                saveSettings,
            });

            // Initialize compat globals (`window.SillyTavern` + library shims) BEFORE emitting APP_READY or loading extensions
            const [{ initLibraryShims, libs }, { getContext }] = await Promise.all([
                import('../compat/lib.js'),
                import('../compat/scripts/st-context.js'),
            ]);
            initLibraryShims();
            if (typeof window !== 'undefined') {
                window.SillyTavern = {
                    getContext,
                    libs,
                };
            }

            // Restore previously active character if present
            if (typeof parsedSettings.active_character === 'string' && parsedSettings.active_character) {
                const activeIdx = characters.findIndex((c) => c.avatar === parsedSettings.active_character);
                if (activeIdx !== -1) {
                    await selectCharacterById(activeIdx).catch((err) =>
                        console.warn('Could not restore last active character:', err),
                    );
                }
            }

            await eventSource.emit(event_types.EXTENSION_SETTINGS_LOADED);
            await eventSource.emit(event_types.SETTINGS_LOADED);
            await eventSource.emit(event_types.SETTINGS_LOADED_AFTER, parsedSettings);
            await eventSource.emit(event_types.APP_INITIALIZED);
            await eventSource.emit(event_types.APP_READY);

            // Discover and load enabled third-party extensions after APP_READY
            await loadInstalledExtensions();
        } catch (err: any) {
            console.error('Failed to boot SillyTavern React frontend:', err);
            useAppStore.getState().patchState({
                bootError: err?.message || String(err),
                initialized: true,
            });
            throw err;
        }
    })();

    return bootPromise;
}
