import type { CharacterCard, ChatMessage, ChatMetadata } from '../../shared/types.js';
import { getRequestHeaders } from '../services/api.js';
import { event_types, eventSource } from '../services/events.js';
import { substituteParams, substituteParamsExtended } from '../services/macros.js';
import { messageFormatting, reloadMarkdownProcessor } from '../services/markdown.js';
import { getChatCompletionModel, sendOpenAIRequest } from '../services/prompt-builder.js';
import {
    addOneMessage,
    createNewChat,
    deleteCharacter,
    deleteChat,
    deleteLastMessage,
    deleteMessage,
    editMessage,
    extractMessageFromData,
    Generate,
    generateQuietPrompt,
    generateRaw,
    getCharacters,
    getOneCharacter,
    getPastCharacterChats,
    openCharacterChat,
    reloadCurrentChat,
    renameChat,
    saveCharacterDebounced,
    saveChat,
    saveChatConditional,
    saveChatDebounced,
    saveMetadata,
    saveSettings,
    saveSettingsDebounced,
    selectCharacterById,
    sendSystemMessage,
    stopGeneration,
    swipe,
    swipeLeft,
    swipeRight,
    testConnection,
    unshallowCharacter,
} from '../services/runtime.js';
import { type ExtensionPromptItem, useAppStore } from '../stores/useAppStore.js';
import { getUserAvatar, getUserAvatars, setUserAvatar } from './scripts/personas.js';
import { callGenericPopup, POPUP_TYPE } from './scripts/popup.js';
import { CONNECT_API_MAP, executeSlashCommandsWithOptions, UNIQUE_APIS } from './scripts/slash-commands.js';
import { renderTemplate } from './scripts/templates.js';

export const extension_prompt_types = {
    NONE: -1,
    IN_PROMPT: 0,
    IN_CHAT: 1,
    BEFORE_PROMPT: 2,
} as const;

export const extension_prompt_roles = {
    SYSTEM: 0,
    USER: 1,
    ASSISTANT: 2,
} as const;

export const system_message_types = {
    HELP: 'help',
    WELCOME: 'welcome',
    EMPTY: 'empty',
    GENERIC: 'generic',
    NARRATOR: 'narrator',
    COMMENT: 'comment',
    SLASH_COMMANDS: 'slash_commands',
    FORMATTING: 'formatting',
    HOTKEYS: 'hotkeys',
    MACROS: 'macros',
    WELCOME_PROMPT: 'welcome_prompt',
    ASSISTANT_NOTE: 'assistant_note',
    ASSISTANT_MESSAGE: 'assistant_message',
} as const;

export const system_messages: Record<string, any> = {};

export const MAX_INJECTION_DEPTH = 9999;
export const DEFAULT_SAVE_EDIT_TIMEOUT = 1000;
export const DEFAULT_PRINT_TIMEOUT = 300;
export const ANIMATION_DURATION_DEFAULT = 200;
export const talkativeness_default = 0.5;
export const depth_prompt_depth_default = 4;
export const depth_prompt_role_default = 'system';
export const systemUserName = 'SillyTavern System';
export const neutralCharacterName = 'Assistant';
export const default_avatar = 'img/ai4.png';
export const system_avatar = 'img/five.png';
export const comment_avatar = 'img/quill.png';
export const default_user_avatar = 'user-default.png';
export const CLIENT_VERSION = '2.0.0';

// Live ESM bindings synced synchronously with `useAppStore` so third-party extensions
// importing from `/script.js` always observe up-to-date React state.
export let chat: ChatMessage[] = useAppStore.getState().chat;
export let characters: CharacterCard[] = useAppStore.getState().characters;
export let this_chid: number | undefined = useAppStore.getState().this_chid;
export let chat_metadata: ChatMetadata = useAppStore.getState().chat_metadata;
export let name1: string = useAppStore.getState().name1;
export let name2 = '';
export let user_avatar: string = useAppStore.getState().user_avatar;
export let main_api: string = useAppStore.getState().main_api;
export let online_status: string = useAppStore.getState().online_status;
export let is_send_press: boolean = useAppStore.getState().isGenerating;
export let isGenerating: boolean = useAppStore.getState().isGenerating;
export let extension_prompts: Record<string, ExtensionPromptItem> = useAppStore.getState().extension_prompts;
export let active_character: string | null = null;
export let active_group: string | null = useAppStore.getState().selected_group;
export let max_context: number = Number(useAppStore.getState().oai_settings?.openai_max_context || 128000);
export let amount_gen: number = Number(useAppStore.getState().oai_settings?.openai_max_tokens || 2048);
export let settingsReady: boolean = useAppStore.getState().initialized;
export let displayVersion = CLIENT_VERSION;
export const streamingProcessor: any = null;
export const swipeState = 'none';
export const isChatSaving = false;
export let menu_type = 'create';
export const selected_button = 'characters';
export const settings: Record<string, any> = {};
export const token = '';
export const swipesHidden = false;
export const lastSwipeInfo: any = null;
export const recentSwipes: any[] = [];
export let animation_duration = ANIMATION_DURATION_DEFAULT;
export const animation_easing = 'ease-in-out';
export let chatElement: HTMLElement | null = null;
export const converter: any = null;
export const mesForShowdownParse = '';
export const characterGroupOverlay: any = null;
export const abortStatusCheck: AbortController | null = null;
export const charDragDropHandler: any = null;
export const chatDragDropHandler: any = null;
export const entitiesFilter: any = null;
export const reloadChatMutex: any = null;
export const nai_settings: Record<string, any> = {};
export const koboldai_settings: any[] = [];
export const koboldai_setting_names: string[] = [];
export const novelai_settings: any[] = [];
export const novelai_setting_names: string[] = [];
export const itemizedPrompts: any[] = [];
export const itemizedParams: Record<string, any> = {};

function syncFromStore(): void {
    const s = useAppStore.getState();
    chat = s.chat;
    characters = s.characters;
    this_chid = s.this_chid;
    chat_metadata = s.chat_metadata;
    name1 = s.name1;
    const activeChar = s.this_chid !== undefined ? s.characters[s.this_chid] : undefined;
    name2 = activeChar?.name || '';
    active_character = activeChar?.avatar ?? null;
    active_group = s.selected_group;
    user_avatar = s.user_avatar;
    main_api = s.main_api;
    online_status = s.online_status;
    is_send_press = s.isGenerating;
    isGenerating = s.isGenerating;
    extension_prompts = s.extension_prompts;
    max_context = Number(s.oai_settings?.openai_max_context || 128000);
    amount_gen = Number(s.oai_settings?.openai_max_tokens || 2048);
    settingsReady = s.initialized;
    if (s.version?.pkgVersion) {
        displayVersion = s.version.pkgVersion;
    }
    if (typeof document !== 'undefined') {
        chatElement = document.getElementById('chat');
    }
}

syncFromStore();
useAppStore.subscribe(syncFromStore);

export function getCurrentChatId(): string | undefined {
    const s = useAppStore.getState();
    if (s.currentChatId) return s.currentChatId;
    if (s.selected_group) {
        return s.groups.find((g) => g.id === s.selected_group)?.chat_id;
    }
    return s.this_chid !== undefined ? s.characters[s.this_chid]?.chat : undefined;
}

export function setExtensionPrompt(
    identifier: string,
    value: string,
    position: number,
    depth: number,
    scan = false,
    role = 0,
    filter?: () => boolean,
): void {
    useAppStore.getState().setExtensionPrompt(identifier, value, position, depth, scan, role, filter);
}

export function getExtensionPromptByName(identifier: string): string {
    return useAppStore.getState().extension_prompts[identifier]?.value ?? '';
}

export function getExtensionPromptRoleByName(identifier: string): number {
    return useAppStore.getState().extension_prompts[identifier]?.role ?? extension_prompt_roles.SYSTEM;
}

export function getExtensionPrompt(position: number, depth?: number, role?: number): string {
    const prompts = Object.values(useAppStore.getState().extension_prompts);
    return prompts
        .filter((p) => {
            if (p.position !== position) return false;
            if (depth !== undefined && p.depth !== depth) return false;
            if (role !== undefined && p.role !== role) return false;
            return Boolean(p.value);
        })
        .map((p) => p.value)
        .join('\n');
}

export function getExtensionPromptMaxDepth(): number {
    let max = 0;
    for (const p of Object.values(useAppStore.getState().extension_prompts)) {
        if (p.position === extension_prompt_types.IN_CHAT && typeof p.depth === 'number' && p.depth > max) {
            max = p.depth;
        }
    }
    return max;
}

export function removeDepthPrompts(): void {
    const next: Record<string, ExtensionPromptItem> = {};
    for (const [k, v] of Object.entries(useAppStore.getState().extension_prompts)) {
        if (v.position !== extension_prompt_types.IN_CHAT) {
            next[k] = v;
        }
    }
    useAppStore.getState().patchState({ extension_prompts: next });
}

export function updateChatMetadata(newValues: Record<string, any>, reset = false): void {
    const state = useAppStore.getState();
    const next = reset ? { ...newValues } : { ...state.chat_metadata, ...newValues };
    state.patchState({ chat_metadata: next });
}

export function setUserName(newName: string): void {
    useAppStore.getState().patchState({ name1: newName });
    saveSettingsDebounced();
}

export function setCharacterId(id: number | undefined): void {
    useAppStore.getState().patchState({ this_chid: id });
}

export function setCharacterName(name: string): void {
    name2 = name;
}

export function setOnlineStatus(status: string): void {
    useAppStore.getState().patchState({ online_status: status });
}

export function setActiveCharacter(avatar: string | null): void {
    active_character = avatar;
}

export function setActiveGroup(groupId: string | null): void {
    useAppStore.getState().patchState({ selected_group: groupId });
}

export function setMenuType(type: string): void {
    menu_type = type;
}

export function setSendButtonState(sending: boolean): void {
    useAppStore.getState().patchState({ isGenerating: sending });
}

export function activateSendButtons(): void {
    setSendButtonState(false);
}

export function deactivateSendButtons(): void {
    setSendButtonState(true);
}

export function setGenerationProgress(progress: number): void {
    useAppStore.getState().patchState({ generationProgress: progress });
}

export function setScenarioOverride(scenario: string): void {
    updateChatMetadata({ scenario });
    saveMetadata();
}

export function changeMainAPI(api: string): void {
    useAppStore.getState().patchState({ main_api: api });
    saveSettingsDebounced();
    void eventSource.emit(event_types.MAIN_API_CHANGED, api);
}

export function getMaxContextTokens(): number {
    return Number(useAppStore.getState().oai_settings?.openai_max_context || 128000);
}

export function getMaxContextSize(): number {
    return getMaxContextTokens();
}

export function getMaxResponseTokens(): number {
    return Number(useAppStore.getState().oai_settings?.openai_max_tokens || 2048);
}

export function getMaxPromptTokens(): number {
    return Math.max(512, getMaxContextTokens() - getMaxResponseTokens());
}

export function getGeneratingApi(): string {
    return useAppStore.getState().main_api || 'openai';
}

export function getGeneratingModel(): string {
    return getChatCompletionModel();
}

export function isStreamingEnabled(): boolean {
    return Boolean(useAppStore.getState().oai_settings?.stream_openai);
}

export function getThumbnailUrl(type: 'avatar' | 'bg' | 'persona', file: string): string {
    if (!file) return '';
    return `/thumbnail?type=${encodeURIComponent(type)}&file=${encodeURIComponent(file)}`;
}

export function getCharacterAvatar(chid?: number): string {
    const state = useAppStore.getState();
    const idx = chid ?? state.this_chid;
    const ch = idx !== undefined ? state.characters[idx] : undefined;
    return ch?.avatar ? `/characters/${encodeURIComponent(ch.avatar)}` : default_avatar;
}

export function formatCharacterAvatar(avatar: string): string {
    return avatar ? `/characters/${encodeURIComponent(avatar)}` : default_avatar;
}

export function getCharacterCardFields(opts: { chid?: number } = {}): Record<string, string> {
    const state = useAppStore.getState();
    const idx = opts.chid ?? state.this_chid;
    const ch = idx !== undefined ? state.characters[idx] : undefined;
    return {
        description: ch?.description ?? ch?.data?.description ?? '',
        personality: ch?.personality ?? ch?.data?.personality ?? '',
        scenario: String(state.chat_metadata?.scenario ?? ch?.scenario ?? ch?.data?.scenario ?? ''),
        mesExamples: ch?.mes_example ?? ch?.data?.mes_example ?? '',
        persona: String(state.power_user?.persona_description || ''),
        system: ch?.data?.system_prompt ?? '',
        jailbreak: ch?.data?.post_history_instructions ?? '',
    };
}

export function getCharacterCardFieldsLazy(opts: { chid?: number } = {}): () => Record<string, string> {
    return () => getCharacterCardFields(opts);
}

export function createLazyFields(opts: { chid?: number } = {}): Record<string, () => string> {
    const get = () => getCharacterCardFields(opts);
    return {
        description: () => get().description,
        personality: () => get().personality,
        scenario: () => get().scenario,
        mesExamples: () => get().mesExamples,
        persona: () => get().persona,
    };
}

export function getCharacterSource(character: CharacterCard): string {
    return String(character?.data?.extensions?.source_url || '');
}

export function clearChat(): void {
    useAppStore.getState().setChat([], {});
}

export function resetChatState(): void {
    clearChat();
}

export function replaceCurrentChat(newChat: ChatMessage[]): void {
    useAppStore.getState().setChat([...newChat]);
}

export async function doNewChat(_opts: { deleteCurrentChat?: boolean } = {}): Promise<void> {
    await createNewChat();
}

export async function newAssistantChat(): Promise<void> {
    await createNewChat();
}

export async function deleteCharacterChatByName(fileName: string): Promise<void> {
    await deleteChat(fileName);
}

export async function renameGroupOrCharacterChat(oldName: string, newName: string): Promise<void> {
    await renameChat(oldName, newName);
}

export function closeCurrentChat(): void {
    useAppStore.getState().patchState({
        this_chid: undefined,
        selected_group: null,
        chat: [],
        chat_metadata: {},
        currentChatId: undefined,
    });
}

export async function sendMessageAsUser(text: string, bias?: string): Promise<void> {
    const state = useAppStore.getState();
    await addOneMessage({
        name: state.name1 || 'User',
        is_user: true,
        is_system: false,
        send_date: Date.now(),
        mes: text,
        extra: bias ? { bias } : {},
    });
    await saveChatConditional();
    await eventSource.emit(event_types.MESSAGE_SENT, useAppStore.getState().chat.length - 1);
}

export async function sendTextareaMessage(): Promise<void> {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('send_textarea') as HTMLTextAreaElement | null;
    const text = el?.value?.trim() || '';
    if (el) el.value = '';
    if (!text) return;
    if (text.startsWith('/')) {
        await executeSlashCommandsWithOptions(text);
        return;
    }
    await sendMessageAsUser(text);
    await Generate('normal');
}

export async function processCommands(text: string): Promise<any> {
    return await executeSlashCommandsWithOptions(text);
}

export async function sendGenerationRequest(type: string, params: Record<string, any> = {}): Promise<any> {
    return await sendOpenAIRequest(type, params.messages || [], params.signal);
}

export async function sendStreamingRequest(type: string, params: Record<string, any> = {}): Promise<any> {
    return await sendOpenAIRequest(type, params.messages || [], params.signal);
}

export function getGenerateUrl(): string {
    return '/api/backends/chat-completions/generate';
}

export async function generateRawData(opts: any): Promise<any> {
    const text = await generateRaw(opts);
    return { choices: [{ message: { content: text } }] };
}

export function createRawPrompt(prompt: string): string {
    return substituteParams(prompt);
}

export function ensureSwipes(message: ChatMessage): void {
    if (!Array.isArray(message.swipes) || message.swipes.length === 0) {
        message.swipes = [message.mes || ''];
        message.swipe_id = 0;
    }
}

export function syncMesToSwipe(message: ChatMessage): void {
    ensureSwipes(message);
    const sid = message.swipe_id ?? 0;
    if (message.swipes) {
        message.swipes[sid] = message.mes;
    }
}

export function syncSwipeToMes(message: ChatMessage): void {
    ensureSwipes(message);
    const sid = message.swipe_id ?? 0;
    if (message.swipes && message.swipes[sid] !== undefined) {
        message.mes = message.swipes[sid];
    }
}

export function isSwipingAllowed(): boolean {
    return !useAppStore.getState().isGenerating;
}

export function isMessageSwipeable(messageId: number): boolean {
    const state = useAppStore.getState();
    const msg = state.chat[messageId];
    return Boolean(msg && !msg.is_user && !msg.is_system);
}

export function getOverswipeBehavior(): string {
    return 'regenerate';
}

export async function deleteSwipe(swipeId?: number): Promise<void> {
    const state = useAppStore.getState();
    const lastIdx = state.chat.length - 1;
    if (lastIdx < 0) return;
    const msg = structuredClone(state.chat[lastIdx]);
    if (!Array.isArray(msg.swipes) || msg.swipes.length <= 1) return;
    const target = swipeId ?? msg.swipe_id ?? 0;
    msg.swipes.splice(target, 1);
    if (Array.isArray(msg.swipe_info)) msg.swipe_info.splice(target, 1);
    msg.swipe_id = Math.min(target, msg.swipes.length - 1);
    msg.mes = msg.swipes[msg.swipe_id];
    const nextChat = [...state.chat];
    nextChat[lastIdx] = msg;
    state.setChat(nextChat);
    await saveChatConditional();
    await eventSource.emit(event_types.MESSAGE_SWIPE_DELETED, lastIdx, target);
}

export function ensureMessageMediaIsArray(message: ChatMessage): Array<Record<string, unknown>> {
    if (!message.extra) message.extra = {};
    if (!Array.isArray(message.extra.media)) message.extra.media = [];
    return message.extra.media;
}

export function getMediaDisplay(message: ChatMessage): string {
    return message?.extra?.media_display || 'gallery';
}

export function getMediaIndex(message: ChatMessage): number {
    return Number(message?.extra?.media_index ?? 0);
}

export function appendMediaToMessage(message: ChatMessage, media: Record<string, unknown>): void {
    const arr = ensureMessageMediaIsArray(message);
    arr.push(media);
}

export function appendImageToMessage(message: ChatMessage, url: string): void {
    appendMediaToMessage(message, { url, type: 'image' });
}

export async function callPopup(
    text: any,
    type: 'text' | 'confirm' | 'input' = 'text',
    inputValue = '',
    options: any = {},
): Promise<any> {
    const map = { text: POPUP_TYPE.TEXT, confirm: POPUP_TYPE.CONFIRM, input: POPUP_TYPE.INPUT };
    return await callGenericPopup(text, map[type] ?? POPUP_TYPE.TEXT, inputValue, options);
}

export function updateMessageBlock(messageId: number, message?: ChatMessage): void {
    if (message) {
        const state = useAppStore.getState();
        if (messageId >= 0 && messageId < state.chat.length) {
            const nextChat = [...state.chat];
            nextChat[messageId] = { ...message };
            state.setChat(nextChat);
        }
    }
    void eventSource.emit(event_types.MESSAGE_UPDATED, messageId);
}

export async function saveReply({
    type = 'normal',
    getMessage = '',
}: {
    type?: string;
    getMessage?: string;
} = {}): Promise<void> {
    void type;
    if (getMessage) {
        await addOneMessage({
            name: name2 || neutralCharacterName,
            is_user: false,
            is_system: false,
            send_date: Date.now(),
            mes: getMessage,
            extra: {},
        });
        await saveChatConditional();
    }
}

export function scrollChatToBottom(): void {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('chat');
    if (el) el.scrollTop = el.scrollHeight;
}

export function getNextMessageId(): number {
    return useAppStore.getState().chat.length;
}

export function getFirstDisplayedMessageId(): number {
    return 0;
}

export function getSystemMessageByType(type: string): any {
    return system_messages[type] ?? null;
}

export function cleanUpMessage(str: string): string {
    return String(str ?? '').trim();
}

export function extractJsonFromData(data: any): any {
    return data;
}

export function extractMessageBias(): string {
    return '';
}

export function getBiasStrings(): string[] {
    return [];
}

export function getStoppingStrings(): string[] {
    return [];
}

export function removeMacros(str: string): string {
    return String(str ?? '').replace(/\{\{[\s\S]*?\}\}/g, '');
}

export function substituteParamsLegacy(content: string, _name1?: string, _name2?: string): string {
    return substituteParams(content, _name1, _name2);
}

export function baseChatReplace(value: string, n1?: string, n2?: string): string {
    return substituteParams(value, n1, n2);
}

export function parseMesExamples(str: string): string[] {
    return String(str ?? '')
        .split(/<START>/i)
        .filter((x) => x.trim());
}

export function isOdd(n: number): boolean {
    return n % 2 !== 0;
}

export function countOccurrences(str: string, sub: string): number {
    if (!sub) return 0;
    return str.split(sub).length - 1;
}

export async function pingServer(): Promise<boolean> {
    try {
        const res = await fetch('/api/ping', { method: 'POST', headers: getRequestHeaders() });
        return res.ok;
    } catch {
        return false;
    }
}

export async function resultCheckStatus(): Promise<any> {
    return await testConnection();
}

// Compat no-ops for legacy DOM manipulation methods (React renders declaratively from store)
export function printCharacters(): void {}
export function printCharactersDebounced(): void {}
export function printMessages(): void {}
export function redisplayChat(): void {}
export function showMoreMessages(): void {}
export function scrollOnMediaLoad(): void {}
export function cancelDebouncedChatSave(): void {}
export function reloadCurrentChatUnsafe(): Promise<void> {
    return reloadCurrentChat();
}
export function createModelIcon(): HTMLElement | null {
    return null;
}
export function addCopyToCodeBlocks(): void {}
export function updateMessageElement(): void {}
export function cancelStatusCheck(): void {}
export function displayOnlineStatus(): void {}
export function setAnimationDuration(ms: number): void {
    animation_duration = ms;
}
export function startStatusLoading(): void {}
export function stopStatusLoading(): void {}
export function getSlideToggleOptions(): Record<string, any> {
    return { miliseconds: animation_duration };
}
export function characterToEntity(c: CharacterCard): any {
    return { item: c, type: 'character' };
}
export function groupToEntity(g: any): any {
    return { item: g, type: 'group' };
}
export function tagToEntity(t: any): any {
    return { item: t, type: 'tag' };
}
export function getEntitiesList(): any[] {
    return characters.map(characterToEntity);
}
export function shouldAutoContinue(): boolean {
    return false;
}
export async function triggerAutoContinue(): Promise<void> {}
export async function duplicateCharacter(): Promise<void> {}
export function setExternalAbortController(): void {}
export function setEditedMessageId(): void {}
export async function renameCharacter(): Promise<void> {}
export function buildAvatarList(): void {}
export async function getChat(): Promise<void> {}
export async function getSettings(): Promise<void> {}
export function setGenerationParamsFromPreset(): void {}
export async function messageEdit(index: number, text: string): Promise<void> {
    await editMessage(index, text);
}
export async function getChatsFromFiles(): Promise<any[]> {
    return await getPastCharacterChats();
}
export function getCurrentChatDetails(): Record<string, any> {
    return { chatId: getCurrentChatId() };
}
export function displayPastChats(): void {}
export function selectRightMenuWithAnimation(): void {}
export function select_rm_info(): void {}
export function select_selected_character(): void {}
export function setCharacterSettingsOverrides(): void {}
export function updateSwipeCounter(): void {}
export function refreshSwipeButtons(): void {}
export function showSwipeButtons(): void {}
export function hideSwipeButtons(): void {}
export async function importCharacterChat(): Promise<void> {}
export function updateViewMessageIds(): void {}
export function updateEditArrowClasses(): void {}
export function closeMessageEditor(): void {}
export function cancelTtsPlay(): void {}
export async function createOrEditCharacter(): Promise<void> {}
export async function processDroppedFiles(): Promise<void> {}
export async function updateRemoteChatName(): Promise<void> {}
export async function handleDeleteCharacter(): Promise<void> {}
export function doNavbarIconClick(): void {}
export function create_save(): FormData {
    return new FormData();
}
export function promptItemize(): void {}
export function saveItemizedPrompts(): void {}
export function loadItemizedPrompts(): void {}
export function clearItemizedPrompts(): void {}
export function replaceItemizedPromptText(): void {}
export function deleteItemizedPrompts(): void {}
export function findItemizedPromptSet(): any {
    return null;
}

export {
    addOneMessage,
    CONNECT_API_MAP,
    deleteCharacter,
    deleteLastMessage,
    deleteMessage,
    event_types,
    eventSource,
    extractMessageFromData,
    Generate,
    generateQuietPrompt,
    generateRaw,
    getCharacters,
    getOneCharacter,
    getPastCharacterChats,
    getRequestHeaders,
    getUserAvatar,
    getUserAvatars,
    messageFormatting,
    openCharacterChat,
    reloadCurrentChat,
    reloadMarkdownProcessor,
    renameChat,
    renderTemplate,
    saveCharacterDebounced,
    saveChat,
    saveChatConditional,
    saveChatDebounced,
    saveMetadata,
    saveSettings,
    saveSettingsDebounced,
    selectCharacterById,
    sendSystemMessage,
    setUserAvatar,
    stopGeneration,
    substituteParams,
    substituteParamsExtended,
    swipe,
    swipeLeft as swipe_left,
    swipeRight as swipe_right,
    UNIQUE_APIS,
    unshallowCharacter,
};
