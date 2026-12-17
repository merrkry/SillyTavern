import { create } from 'zustand';
import { CHAT_COMPLETION_SOURCES } from '../../shared/constants.js';
import type {
    CharacterCard,
    ChatMessage,
    ChatMetadata,
    ExtensionManifest,
    OpenAIPreset,
    UserProfile,
    VersionInfo,
    WorldInfoBook,
} from '../../shared/types.js';

export type LeftDrawerTab = 'presets' | 'connection' | 'worldinfo' | 'extensions' | null;
export type RightDrawerTab = 'characters' | 'chats' | 'personas' | 'settings' | null;

export interface ExtensionPromptItem {
    identifier: string;
    value: string;
    position: number;
    depth: number;
    scan?: boolean;
    role: number;
    filter?: () => boolean;
}

export interface RegexScriptItem {
    id: string;
    scriptName: string;
    findRegex: string;
    replaceString: string;
    trimStrings: string[];
    placement: number[];
    disabled: boolean;
    markdownOnly: boolean;
    promptOnly: boolean;
    runOnEdit: boolean;
    substituteRegex: number;
    minDepth: number | null;
    maxDepth: number | null;
}

export interface SecretItemView {
    id: string;
    value: string;
    label: string;
    active: boolean;
}

export interface InstalledExtensionInfo {
    name: string;
    type: 'system' | 'global' | 'local';
    manifest: ExtensionManifest;
    enabled: boolean;
    loaded: boolean;
    error?: string;
}

export interface ChatFileSummary {
    file_name: string;
    file_size?: string;
    chat_items?: number;
    mes?: string;
    last_mes?: string | number;
}

export const DEFAULT_OAI_SETTINGS: OpenAIPreset & Record<string, any> = {
    preset_settings_openai: 'Default',
    chat_completion_source: CHAT_COMPLETION_SOURCES.OPENAI,
    openai_model: 'gpt-4o-mini',
    claude_model: 'claude-sonnet-4-5',
    makersuite_model: 'gemini-2.5-flash',
    vertexai_model: 'gemini-2.5-flash',
    openrouter_model: 'OR_Website',
    deepseek_model: 'deepseek-chat',
    mistralai_model: 'mistral-large-latest',
    groq_model: 'llama-3.3-70b-versatile',
    xai_model: 'grok-3',
    cohere_model: 'command-a-03-2025',
    perplexity_model: 'sonar-pro',
    custom_model: '',
    custom_url: '',
    temp_openai: 1.0,
    freq_pen_openai: 0,
    pres_pen_openai: 0,
    top_p_openai: 1.0,
    top_k_openai: 0,
    min_p_openai: 0,
    top_a_openai: 0,
    repetition_penalty_openai: 1,
    openai_max_context: 128000,
    openai_max_tokens: 2048,
    max_context_unlocked: true,
    n: 1,
    stream_openai: true,
    seed: -1,
    squash_system_messages: false,
    reasoning_effort: 'medium',
    show_thoughts: true,
    request_images: false,
    function_calling: false,
    enable_web_search: false,
    image_inlining: false,
    inline_image_quality: 'auto',
    video_inlining: false,
    names_behavior: 0,
    wrap_in_quotes: false,
    main_prompt: "Write {{char}}'s next reply in a fictional chat between {{charIfNotGroup}} and {{user}}.",
    nsfw_prompt: '',
    jailbreak_prompt: '',
    impersonation_prompt:
        "[Write your next reply from the point of view of {{user}}, using the chat history so far as a guideline for the writing style of {{user}}. Don't write as {{char}} or system.]",
    new_chat_prompt: '[Start a new Chat]',
    continue_nudge_prompt: '[Continue your last message without repeating its original content.]',
    wi_format: '{0}',
    prompts: [
        {
            identifier: 'main',
            name: 'Main Prompt',
            role: 'system',
            content: "Write {{char}}'s next reply in a fictional chat between {{charIfNotGroup}} and {{user}}.",
            system_prompt: true,
            enabled: true,
        },
        { identifier: 'worldInfoBefore', name: 'World Info (before)', marker: true, enabled: true },
        { identifier: 'personaDescription', name: 'Persona Description', marker: true, enabled: true },
        { identifier: 'charDescription', name: 'Char Description', marker: true, enabled: true },
        { identifier: 'charPersonality', name: 'Char Personality', marker: true, enabled: true },
        { identifier: 'scenario', name: 'Scenario', marker: true, enabled: true },
        { identifier: 'worldInfoAfter', name: 'World Info (after)', marker: true, enabled: true },
        { identifier: 'dialogueExamples', name: 'Chat Examples', marker: true, enabled: true },
        { identifier: 'chatHistory', name: 'Chat History', marker: true, enabled: true },
    ],
    prompt_order: [
        {
            character_id: 100001,
            order: [
                { identifier: 'main', enabled: true },
                { identifier: 'worldInfoBefore', enabled: true },
                { identifier: 'personaDescription', enabled: true },
                { identifier: 'charDescription', enabled: true },
                { identifier: 'charPersonality', enabled: true },
                { identifier: 'scenario', enabled: true },
                { identifier: 'worldInfoAfter', enabled: true },
                { identifier: 'dialogueExamples', enabled: true },
                { identifier: 'chatHistory', enabled: true },
            ],
        },
    ],
    extensions: {},
};

export const DEFAULT_POWER_USER: Record<string, any> = {
    chat_truncation: 50,
    auto_fix_generated_markdown: true,
    trim_sentences: false,
    forbid_external_media: false,
    encode_tags: false,
    allow_name1_display: false,
    allow_name2_display: false,
    message_token_count_enabled: true,
    stream_fade_in: false,
    send_on_enter: 1,
    persona_description: '',
    persona_description_position: 0,
    persona_description_depth: 2,
    persona_description_role: 0,
    persona_description_lorebook: '',
    personas: {} as Record<string, string>,
    persona_descriptions: {} as Record<
        string,
        { description: string; position: number; depth?: number; role?: number; lorebook?: string }
    >,
    default_persona: '',
    instruct: { enabled: false },
    sysprompt: { enabled: false, content: '' },
    context: { example_separator: '***', chat_start: '***' },
    reasoning: {
        auto_parse: true,
        auto_expand: false,
        show_hidden: false,
        prefix: '<think>',
        suffix: '</think>',
        separator: '\n\n',
    },
};

export interface AppState {
    initialized: boolean;
    bootError: string | null;
    version: VersionInfo | null;
    currentUser: UserProfile | null;

    // UI layout
    leftDrawer: LeftDrawerTab;
    rightDrawer: RightDrawerTab;
    setLeftDrawer: (tab: LeftDrawerTab) => void;
    setRightDrawer: (tab: RightDrawerTab) => void;

    // Characters & Groups
    characters: CharacterCard[];
    this_chid: number | undefined;
    groups: any[];
    selected_group: string | null;
    tags: any[];
    tag_map: Record<string, string[]>;

    // Active Chat
    chat: ChatMessage[];
    chat_metadata: ChatMetadata;
    currentChatId: string | undefined;
    pastChats: ChatFileSummary[];

    // Persona / User
    name1: string;
    user_avatar: string;
    userAvatars: string[];

    // Settings & Presets
    main_api: string;
    online_status: string;
    oai_settings: OpenAIPreset & Record<string, any>;
    openai_settings: Array<OpenAIPreset & Record<string, any>>;
    openai_setting_names: Record<string, number>;
    power_user: Record<string, any>;
    extension_settings: Record<string, any>;
    secretsState: Record<string, SecretItemView[] | null>;
    availableModels: Array<{ id: string; name?: string; context_length?: number }>;

    // World Info
    world_names: string[];
    world_info: Record<string, any>;
    selected_world_info: string[];
    worldBooksCache: Record<string, WorldInfoBook>;

    // Extensions & Prompts
    installedExtensions: InstalledExtensionInfo[];
    extension_prompts: Record<string, ExtensionPromptItem>;

    // Generation / Streaming
    isGenerating: boolean;
    streamingMessageId: number | null;
    abortController: AbortController | null;
    generationProgress: number;

    // Actions (setters)
    patchState: (partial: Partial<AppState>) => void;
    setChat: (chat: ChatMessage[], metadata?: ChatMetadata, chatId?: string) => void;
    setExtensionPrompt: (
        identifier: string,
        value: string,
        position: number,
        depth: number,
        scan?: boolean,
        role?: number,
        filter?: () => boolean,
    ) => void;
    updateOaiSettings: (patch: Record<string, any>) => void;
    updatePowerUser: (patch: Record<string, any>) => void;
    updateExtensionSettings: (patch: Record<string, any>) => void;
}

export const useAppStore = create<AppState>((set) => ({
    initialized: false,
    bootError: null,
    version: null,
    currentUser: null,

    leftDrawer: null,
    rightDrawer: 'characters',
    setLeftDrawer: (tab) => set((s) => ({ leftDrawer: s.leftDrawer === tab ? null : tab })),
    setRightDrawer: (tab) => set((s) => ({ rightDrawer: s.rightDrawer === tab ? null : tab })),

    characters: [],
    this_chid: undefined,
    groups: [],
    selected_group: null,
    tags: [],
    tag_map: {},

    chat: [],
    chat_metadata: {},
    currentChatId: undefined,
    pastChats: [],

    name1: 'User',
    user_avatar: 'user-default.png',
    userAvatars: [],

    main_api: 'openai',
    online_status: 'no_connection',
    oai_settings: structuredClone(DEFAULT_OAI_SETTINGS),
    openai_settings: [structuredClone(DEFAULT_OAI_SETTINGS)],
    openai_setting_names: { Default: 0 },
    power_user: structuredClone(DEFAULT_POWER_USER),
    extension_settings: {
        disabledExtensions: [],
        regex: [] as RegexScriptItem[],
        character_allowed_regex: [] as string[],
        preset_allowed_regex: {} as Record<string, string[]>,
        variables: { global: {} as Record<string, any> },
        note: { default: '', chara: [], wiAddition: [], allowWIScan: false },
        quickReplyV2: { isCombined: false },
        connectionManager: { selectedProfile: '', profiles: [] },
    },
    secretsState: {},
    availableModels: [],

    world_names: [],
    world_info: { globalSelect: [], charLore: [] },
    selected_world_info: [],
    worldBooksCache: {},

    installedExtensions: [],
    extension_prompts: {},

    isGenerating: false,
    streamingMessageId: null,
    abortController: null,
    generationProgress: 0,

    patchState: (partial) => set(partial),

    setChat: (chat, metadata, chatId) =>
        set((state) => ({
            chat,
            chat_metadata: metadata ?? state.chat_metadata,
            currentChatId: chatId !== undefined ? chatId : state.currentChatId,
        })),

    setExtensionPrompt: (identifier, value, position, depth, scan = false, role = 0, filter) =>
        set((state) => {
            const next = { ...state.extension_prompts };
            if (!value) {
                delete next[identifier];
            } else {
                next[identifier] = { identifier, value, position, depth, scan, role, filter };
            }
            return { extension_prompts: next };
        }),

    updateOaiSettings: (patch) =>
        set((state) => ({
            oai_settings: { ...state.oai_settings, ...patch },
        })),

    updatePowerUser: (patch) =>
        set((state) => ({
            power_user: { ...state.power_user, ...patch },
        })),

    updateExtensionSettings: (patch) =>
        set((state) => ({
            extension_settings: { ...state.extension_settings, ...patch },
        })),
}));
