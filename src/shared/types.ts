export interface VersionInfo {
    agent: string;
    pkgVersion: string;
    gitRevision: string | null;
    gitBranch: string | null;
    commitDate: string | null;
    isLatest: boolean;
}

export interface UserProfile {
    handle: string;
    name: string;
    created: number;
    password: string;
    admin: boolean;
    enabled: boolean;
    salt: string;
}

export interface UserDirectoryList {
    root: string;
    thumbnails: string;
    thumbnailsBg: string;
    thumbnailsAvatar: string;
    thumbnailsPersona: string;
    worlds: string;
    user: string;
    avatars: string;
    userImages: string;
    groups: string;
    groupChats: string;
    chats: string;
    characters: string;
    backgrounds: string;
    novelAI_Settings: string;
    openAI_Settings: string;
    themes: string;
    movingUI: string;
    extensions: string;
    instruct: string;
    context: string;
    quickreplies: string;
    assets: string;
    files: string;
    vectors: string;
    backups: string;
    sysprompt: string;
    reasoning: string;
    [key: string]: string;
}

export interface ChatMessageExtra {
    api?: string;
    model?: string;
    token_count?: number;
    reasoning?: string;
    reasoning_duration?: number;
    reasoning_type?: string;
    reasoning_signature?: string;
    time_to_first_token?: number;
    bias?: string;
    type?: string;
    isSmallSys?: boolean;
    bookmark_link?: string;
    media?: Array<Record<string, unknown>>;
    media_index?: number;
    media_display?: string;
    tool_invocations?: Array<Record<string, unknown>>;
    display_text?: string;
    [key: string]: unknown;
}

export interface ChatMessage {
    name: string;
    is_user: boolean;
    is_system?: boolean;
    mes: string;
    send_date?: string | number;
    gen_started?: string | Date | number;
    gen_finished?: string | Date | number;
    swipe_id?: number;
    swipes?: string[];
    swipe_info?: Array<Record<string, unknown>>;
    extra?: ChatMessageExtra;
    variables?: Array<Record<string, unknown>>;
    force_avatar?: string;
    title?: string;
    original_avatar?: string;
    [key: string]: unknown;
}

export interface ChatMetadata {
    chat_metadata?: Record<string, unknown>;
    variables?: Record<string, unknown>;
    tavern_helper?: Record<string, unknown>;
    tainted?: boolean;
    persona?: string;
    world_info?: string;
    note_prompt?: string;
    note_interval?: number;
    note_position?: number;
    note_depth?: number;
    note_role?: number;
    [key: string]: unknown;
}

export interface CharacterDataV2 {
    name: string;
    description: string;
    personality: string;
    scenario: string;
    first_mes: string;
    mes_example: string;
    creator_notes: string;
    system_prompt: string;
    post_history_instructions: string;
    alternate_greetings: string[];
    tags: string[];
    creator: string;
    character_version: string;
    character_book?: Record<string, unknown>;
    extensions: {
        world?: string;
        depth_prompt?: {
            prompt: string;
            depth: number;
            role: string;
        };
        regex_scripts?: Array<Record<string, unknown>>;
        tavern_helper?: Record<string, unknown>;
        talkativeness?: string | number;
        fav?: boolean;
        [key: string]: unknown;
    };
    [key: string]: unknown;
}

export interface CharacterCard {
    name: string;
    avatar: string;
    description: string;
    personality: string;
    scenario: string;
    first_mes: string;
    mes_example: string;
    creatorcomment?: string;
    chat?: string;
    create_date?: string;
    talkativeness?: string | number;
    fav?: boolean;
    tags?: string[];
    spec?: string;
    spec_version?: string;
    data?: CharacterDataV2;
    json_data?: string;
    shallow?: boolean;
    chat_size?: number;
    date_added?: number;
    date_last_chat?: number;
    [key: string]: unknown;
}

export interface WorldInfoEntry {
    uid: number;
    key: string[];
    keysecondary: string[];
    comment: string;
    content: string;
    constant: boolean;
    vectorized: boolean;
    selective: boolean;
    selectiveLogic: number;
    addMemo: boolean;
    order: number;
    position: number;
    disable: boolean;
    ignoreBudget: boolean;
    excludeRecursion: boolean;
    preventRecursion: boolean;
    delayUntilRecursion: boolean | number;
    probability: number;
    useProbability: boolean;
    depth: number;
    group: string;
    groupOverride: boolean;
    groupWeight: number;
    scanDepth: number | null;
    caseSensitive: boolean | null;
    matchWholeWords: boolean | null;
    useGroupScoring: boolean | null;
    automationId: string;
    role: number | null;
    sticky: number | null;
    cooldown: number | null;
    delay: number | null;
    triggers: string[];
    displayIndex?: number;
    outletName?: string;
    extra?: Record<string, unknown>;
    [key: string]: unknown;
}

export interface WorldInfoBook {
    entries: Record<string | number, WorldInfoEntry>;
    [key: string]: unknown;
}

export interface PromptEntry {
    identifier: string;
    name: string;
    enabled?: boolean;
    injection_position?: number;
    injection_depth?: number;
    injection_order?: number;
    role?: string;
    content?: string;
    system_prompt?: boolean;
    marker?: boolean;
    forbid_overrides?: boolean;
    extra?: Record<string, unknown>;
    [key: string]: unknown;
}

export interface PromptOrderEntry {
    identifier: string;
    enabled: boolean;
}

export interface PromptOrderGroup {
    character_id: number;
    order: PromptOrderEntry[];
}

export interface OpenAIPreset {
    chat_completion_source?: string;
    openai_max_context?: number;
    openai_max_tokens?: number;
    max_context_unlocked?: boolean;
    n?: number;
    stream_openai?: boolean;
    temperature?: number;
    temp_openai?: number;
    frequency_penalty?: number;
    freq_pen_openai?: number;
    presence_penalty?: number;
    pres_pen_openai?: number;
    top_p?: number;
    top_p_openai?: number;
    repetition_penalty?: number;
    repetition_penalty_openai?: number;
    min_p?: number;
    min_p_openai?: number;
    top_k?: number;
    top_k_openai?: number;
    top_a?: number;
    top_a_openai?: number;
    seed?: number;
    squash_system_messages?: boolean;
    reasoning_effort?: string;
    show_thoughts?: boolean;
    request_images?: boolean;
    function_calling?: boolean;
    enable_web_search?: boolean;
    image_inlining?: boolean;
    inline_image_quality?: string;
    video_inlining?: boolean;
    names_behavior?: number;
    wrap_in_quotes?: boolean;
    prompts?: PromptEntry[];
    prompt_order?: PromptOrderGroup[];
    extensions?: Record<string, unknown>;
    [key: string]: unknown;
}

export interface ExtensionManifest {
    display_name: string;
    loading_order?: number;
    requires?: string[];
    optional?: string[];
    js?: string;
    css?: string;
    author?: string;
    version?: string;
    homePage?: string;
    auto_update?: boolean;
    generate_interceptor?: string;
    i18n?: Record<string, string>;
    [key: string]: unknown;
}
