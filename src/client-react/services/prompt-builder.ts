import { CHAT_COMPLETION_SOURCES } from '../../shared/constants.js';
import type { ChatMessage, PromptEntry, PromptOrderGroup } from '../../shared/types.js';
import { type ExtensionPromptItem, useAppStore } from '../stores/useAppStore.js';
import { apiRequest } from './api.js';
import { event_types, eventSource } from './events.js';
import { substituteParams } from './macros.js';
import { getRegexedString, regex_placement } from './regex.js';
import { countTokensOpenAI, getTokenCount, getTokenCountBatchAsync } from './tokenizers.js';

export const chat_completion_sources = {
    ...CHAT_COMPLETION_SOURCES,
    COMETAPI: 'cometapi',
} as const;

export const custom_prompt_post_processing_types = {
    NONE: '',
    CLAUDE: 'claude',
    MERGE: 'merge',
    MERGE_TOOLS: 'merge_tools',
    SEMI: 'semi',
    SEMI_TOOLS: 'semi_tools',
    STRICT: 'strict',
    STRICT_TOOLS: 'strict_tools',
    SINGLE: 'single',
} as const;

export const reasoning_effort_types = {
    auto: 'auto',
    low: 'low',
    medium: 'medium',
    high: 'high',
    min: 'min',
    max: 'max',
} as const;

export const verbosity_levels = {
    auto: 'auto',
    low: 'low',
    medium: 'medium',
    high: 'high',
} as const;

export const INJECTION_POSITION = {
    RELATIVE: 0,
    ABSOLUTE: 1,
} as const;

export const openai_max_stop_strings = 4;

export const proxies: Array<Record<string, any>> = [];
export const selected_proxy = '';
export let openai_messages_count = 0;

export class IdentifierNotFoundError extends Error {
    constructor(identifier: string) {
        super(`Identifier "${identifier}" not found.`);
        this.name = 'IdentifierNotFoundError';
    }
}

export class TokenHandler {
    counts: Record<string, number> = {};

    constructor(private countFn: (msg: any) => number = (m) => countTokensOpenAI([m])) {}

    resetCounts(): void {
        this.counts = {};
    }

    getCount(message: any): number {
        return this.countFn(message);
    }

    async getCountAsync(message: any): Promise<number> {
        const text = typeof message?.content === 'string' ? message.content : JSON.stringify(message?.content ?? '');
        const [count] = await getTokenCountBatchAsync([text]);
        return (count ?? 0) + 4;
    }

    record(identifier: string, tokens: number): void {
        this.counts[identifier] = (this.counts[identifier] ?? 0) + tokens;
    }
}

export class Prompt {
    identifier: string;
    name: string;
    role: string;
    content: string;
    system_prompt: boolean;
    marker: boolean;
    enabled: boolean;
    injection_position: number;
    injection_depth: number;
    injection_order: number;
    injection_trigger: string[];
    forbid_overrides: boolean;

    constructor(data: Partial<PromptEntry> | Partial<Prompt> = {}) {
        this.identifier = data.identifier ?? '';
        this.name = data.name ?? '';
        this.role = data.role ?? 'system';
        this.content = data.content ?? '';
        this.system_prompt = Boolean(data.system_prompt);
        this.marker = Boolean(data.marker);
        this.enabled = data.enabled !== false;
        this.injection_position = data.injection_position ?? INJECTION_POSITION.RELATIVE;
        this.injection_depth = data.injection_depth ?? 4;
        this.injection_order = data.injection_order ?? 100;
        this.injection_trigger = Array.isArray((data as any).injection_trigger) ? (data as any).injection_trigger : [];
        this.forbid_overrides = Boolean(data.forbid_overrides);
    }
}

export class PromptCollection {
    collection: Prompt[] = [];
    overriddenPrompts: string[] = [];

    constructor(...prompts: Prompt[]) {
        for (const p of prompts) {
            this.add(p);
        }
    }

    add(prompt: Prompt, index?: number): void {
        const instance = prompt instanceof Prompt ? prompt : new Prompt(prompt);
        if (typeof index === 'number' && index >= 0) {
            this.collection.splice(index, 0, instance);
        } else {
            this.collection.push(instance);
        }
    }

    set(prompt: Prompt, identifier: string): void {
        const idx = this.index(identifier);
        if (idx !== -1) {
            this.collection[idx] = prompt instanceof Prompt ? prompt : new Prompt(prompt);
        } else {
            this.add(prompt);
        }
    }

    get(identifier: string): Prompt | undefined {
        return this.collection.find((p) => p.identifier === identifier);
    }

    index(identifier: string): number {
        return this.collection.findIndex((p) => p.identifier === identifier);
    }

    has(identifier: string): boolean {
        return this.index(identifier) !== -1;
    }

    override(prompt: Prompt, position: number): void {
        const instance = prompt instanceof Prompt ? prompt : new Prompt(prompt);
        if (position >= 0 && position < this.collection.length) {
            this.collection[position] = instance;
            this.overriddenPrompts.push(instance.identifier);
        }
    }
}

export class Message {
    role: string;
    content: string | Array<Record<string, any>>;
    identifier?: string;
    name?: string;

    constructor(role: string, content: string | Array<Record<string, any>>, identifier?: string, name?: string) {
        this.role = role;
        this.content = content;
        this.identifier = identifier;
        this.name = name;
    }

    static async fromPromptAsync(prompt: Prompt): Promise<Message> {
        return new Message(prompt.role || 'system', prompt.content || '', prompt.identifier);
    }

    toChatMessage(): Record<string, any> {
        const obj: Record<string, any> = {
            role: this.role,
            content: this.content,
        };
        if (this.name) {
            obj.name = this.name;
        }
        return obj;
    }

    getTokens(): number {
        return countTokensOpenAI([this.toChatMessage()]);
    }
}

export class MessageCollection {
    identifier: string;
    collection: Array<Message | MessageCollection> = [];

    constructor(identifier: string, ...items: Array<Message | MessageCollection>) {
        this.identifier = identifier;
        this.collection.push(...items);
    }

    add(item: Message | MessageCollection): void {
        this.collection.push(item);
    }

    getChat(): Array<Record<string, any>> {
        const out: Array<Record<string, any>> = [];
        for (const item of this.collection) {
            if (item instanceof MessageCollection) {
                out.push(...item.getChat());
            } else if (item instanceof Message) {
                const text = typeof item.content === 'string' ? item.content : '';
                if (typeof item.content === 'string' && !text.trim()) continue;
                out.push(item.toChatMessage());
            }
        }
        return out;
    }

    getTokens(): number {
        return countTokensOpenAI(this.getChat());
    }
}

export class ChatCompletion {
    messages = new MessageCollection('root');
    private tokenBudget = 128000;
    private tokenCount = 0;

    setTokenBudget(budget: number): void {
        this.tokenBudget = budget;
    }

    getTokenBudget(): number {
        return this.tokenBudget;
    }

    getTokenCount(): number {
        return this.tokenCount;
    }

    add(item: Message | MessageCollection): void {
        this.messages.add(item);
        this.tokenCount += item.getTokens();
    }

    getChat(): Array<Record<string, any>> {
        return this.messages.getChat();
    }
}

export class PromptManager {
    serviceSettings: Record<string, any> = {};
    activeCharacter: any = null;
    tokenHandler = new TokenHandler();
    messages = new MessageCollection('prompts');
    chatCompletion = new ChatCompletion();

    init(configuration: { serviceSettings?: Record<string, any>; activeCharacter?: any } = {}): void {
        this.serviceSettings = configuration.serviceSettings ?? useAppStore.getState().oai_settings;
        this.activeCharacter = configuration.activeCharacter ?? null;
    }

    getTokenHandler(): TokenHandler {
        return this.tokenHandler;
    }

    getPromptById(identifier: string): Prompt | undefined {
        const prompts: PromptEntry[] = this.getServicePrompts();
        const found = prompts.find((p) => p.identifier === identifier);
        return found ? new Prompt(found) : undefined;
    }

    getPromptIndexById(identifier: string): number {
        return this.getServicePrompts().findIndex((p) => p.identifier === identifier);
    }

    private getServicePrompts(): PromptEntry[] {
        const oai = useAppStore.getState().oai_settings;
        return Array.isArray(oai?.prompts) ? oai.prompts : [];
    }

    getPromptOrderForCharacter(character?: any): Array<{ identifier: string; enabled: boolean }> {
        const oai = useAppStore.getState().oai_settings;
        const orders: PromptOrderGroup[] = Array.isArray(oai?.prompt_order) ? oai.prompt_order : [];
        const charId = character?.id ?? 100001;
        const match =
            orders.find((g) => g.character_id === charId) ?? orders.find((g) => g.character_id === 100001) ?? orders[0];
        if (match && Array.isArray(match.order)) {
            return match.order;
        }
        return this.getServicePrompts().map((p) => ({ identifier: p.identifier, enabled: p.enabled !== false }));
    }

    getPromptOrderEntry(character: any, identifier: string): { identifier: string; enabled: boolean } | undefined {
        return this.getPromptOrderForCharacter(character).find((e) => e.identifier === identifier);
    }

    getPromptsForCharacter(character?: any): Prompt[] {
        const order = this.getPromptOrderForCharacter(character);
        const prompts = this.getServicePrompts();
        const byId = new Map(prompts.map((p) => [p.identifier, p]));
        const result: Prompt[] = [];
        for (const item of order) {
            const p = byId.get(item.identifier);
            if (p) {
                result.push(new Prompt({ ...p, enabled: item.enabled }));
            }
        }
        return result;
    }

    getPromptCollection(type = 'normal'): PromptCollection {
        const prompts = this.getPromptsForCharacter(this.activeCharacter);
        const col = new PromptCollection();
        for (const p of prompts) {
            if (!p.enabled) continue;
            if (p.injection_trigger.length > 0 && !p.injection_trigger.includes(type)) continue;
            col.add(p);
        }
        return col;
    }

    isPromptDisabledForActiveCharacter(identifier: string): boolean {
        const entry = this.getPromptOrderEntry(this.activeCharacter, identifier);
        return entry ? !entry.enabled : false;
    }

    preparePrompt(prompt: Prompt, original?: string): Prompt {
        const copy = new Prompt(prompt);
        if (copy.content) {
            copy.content = substituteParams(copy.content, undefined, undefined, original);
        }
        return copy;
    }

    setMessages(messages: MessageCollection): void {
        this.messages = messages;
    }

    setChatCompletion(chatCompletion: ChatCompletion): void {
        this.chatCompletion = chatCompletion;
    }

    render(): void {
        // React renders prompt order via Zustand state.
    }
}

export const promptManager = new PromptManager();

export function getChatCompletionModel(settings?: Record<string, any> | null): string {
    const oai = settings ?? useAppStore.getState().oai_settings;
    const source = oai?.chat_completion_source;
    switch (source) {
        case chat_completion_sources.CLAUDE:
            return String(oai.claude_model || '');
        case chat_completion_sources.OPENAI:
            return String(oai.openai_model || '');
        case chat_completion_sources.MAKERSUITE:
            return String(oai.google_model || oai.makersuite_model || '');
        case chat_completion_sources.VERTEXAI:
            return String(oai.vertexai_model || '');
        case chat_completion_sources.OPENROUTER:
            return oai.openrouter_model && oai.openrouter_model !== 'OR_Website' ? String(oai.openrouter_model) : '';
        case chat_completion_sources.AI21:
            return String(oai.ai21_model || '');
        case chat_completion_sources.MISTRALAI:
            return String(oai.mistralai_model || '');
        case chat_completion_sources.CUSTOM:
            return String(oai.custom_model || '');
        case chat_completion_sources.COHERE:
            return String(oai.cohere_model || '');
        case chat_completion_sources.PERPLEXITY:
            return String(oai.perplexity_model || '');
        case chat_completion_sources.GROQ:
            return String(oai.groq_model || '');
        case chat_completion_sources.SILICONFLOW:
            return String(oai.siliconflow_model || '');
        case chat_completion_sources.MINIMAX:
            return String(oai.minimax_model || '');
        case chat_completion_sources.ELECTRONHUB:
            return String(oai.electronhub_model || '');
        case chat_completion_sources.CHUTES:
            return String(oai.chutes_model || '');
        case chat_completion_sources.NANOGPT:
            return String(oai.nanogpt_model || '');
        case chat_completion_sources.DEEPSEEK:
            return String(oai.deepseek_model || '');
        case chat_completion_sources.AIMLAPI:
            return String(oai.aimlapi_model || '');
        case chat_completion_sources.XAI:
            return String(oai.xai_model || '');
        case chat_completion_sources.POLLINATIONS:
            return String(oai.pollinations_model || '');
        case chat_completion_sources.COMETAPI:
            return String(oai.cometapi_model || '');
        case chat_completion_sources.MOONSHOT:
            return String(oai.moonshot_model || '');
        case chat_completion_sources.FIREWORKS:
            return String(oai.fireworks_model || '');
        case chat_completion_sources.AZURE_OPENAI:
            return String(oai.azure_openai_model || '');
        case chat_completion_sources.ZAI:
            return String(oai.zai_model || '');
        case chat_completion_sources.WORKERS_AI:
            return String(oai.workers_ai_model || '');
        default:
            return String(oai?.openai_model || '');
    }
}

export function getPromptRole(roleNumber?: number | string | null): string {
    if (roleNumber === 'user' || roleNumber === 'assistant' || roleNumber === 'system') {
        return roleNumber;
    }
    switch (Number(roleNumber)) {
        case 1:
            return 'user';
        case 2:
            return 'assistant';
        default:
            return 'system';
    }
}

export function getPromptPosition(position?: number): number {
    return typeof position === 'number' ? position : 1;
}

export function formatWorldInfo(value: string): string {
    if (!value) return '';
    const format = String(useAppStore.getState().oai_settings?.wi_format || '{0}');
    return format.includes('{0}') ? format.replace('{0}', value) : value;
}

export function parseExampleIntoIndividual(messageExampleString: string): Array<{ role: string; content: string }> {
    if (!messageExampleString || !messageExampleString.trim()) return [];
    const blocks = messageExampleString.split(/<START>/i).filter((b) => b.trim());
    const result: Array<{ role: string; content: string }> = [];
    for (const block of blocks) {
        const lines = block.trim().split('\n');
        let currentRole: 'user' | 'assistant' | null = null;
        let currentLines: string[] = [];

        const flush = () => {
            if (currentRole && currentLines.length > 0) {
                result.push({ role: currentRole, content: substituteParams(currentLines.join('\n').trim()) });
            }
            currentLines = [];
        };

        for (const line of lines) {
            if (/^\{\{user\}\}:/i.test(line)) {
                flush();
                currentRole = 'user';
                currentLines.push(line.replace(/^\{\{user\}\}:\s*/i, ''));
            } else if (/^\{\{char\}\}:/i.test(line)) {
                flush();
                currentRole = 'assistant';
                currentLines.push(line.replace(/^\{\{char\}\}:\s*/i, ''));
            } else {
                currentLines.push(line);
            }
        }
        flush();
    }
    return result;
}

export function setOpenAIMessages(): void {
    // React reads chat history directly from useAppStore during prepareOpenAIMessages.
}

export function setOpenAIMessageExamples(): void {
    // React reads character mes_example directly from useAppStore during prepareOpenAIMessages.
}

export function setupChatCompletionPromptManager(): void {
    promptManager.init({ serviceSettings: useAppStore.getState().oai_settings });
}

export function isImageInliningSupported(): boolean {
    const state = useAppStore.getState();
    return (
        state.main_api === 'openai' && Boolean(state.oai_settings?.image_inlining || state.oai_settings?.media_inlining)
    );
}

export function isVideoInliningSupported(): boolean {
    const state = useAppStore.getState();
    return state.main_api === 'openai' && Boolean(state.oai_settings?.video_inlining);
}

export function isAudioInliningSupported(): boolean {
    return false;
}

export function isReasoningSignatureSupported(): boolean {
    const source = useAppStore.getState().oai_settings?.chat_completion_source;
    return (
        source === chat_completion_sources.MAKERSUITE ||
        source === chat_completion_sources.VERTEXAI ||
        source === chat_completion_sources.OPENROUTER
    );
}

export interface PrepareOpenAIMessagesParams {
    name2?: string;
    charDescription?: string;
    charPersonality?: string;
    scenario?: string;
    worldInfoBefore?: string;
    worldInfoAfter?: string;
    bias?: string;
    type?: string;
    quietPrompt?: string;
    quietImage?: string;
    extensionPrompts?: Record<string, ExtensionPromptItem>;
    cyclePrompt?: string;
    systemPromptOverride?: string;
    jailbreakPromptOverride?: string;
    messages?: ChatMessage[];
    dryRun?: boolean;
}

/**
 * Builds the chat completion messages array using O(active) depth-indexed maps
 * for extension_prompts and depth-injected prompts (zero 30,003-iteration loop).
 */
export async function prepareOpenAIMessages(
    params: PrepareOpenAIMessagesParams = {},
): Promise<[Array<Record<string, any>>, Record<string, number>]> {
    const state = useAppStore.getState();
    const oai = state.oai_settings;
    const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    const type = params.type || 'normal';
    const dryRun = Boolean(params.dryRun);

    const charDescription = params.charDescription ?? ch?.description ?? ch?.data?.description ?? '';
    const charPersonality = params.charPersonality ?? ch?.personality ?? ch?.data?.personality ?? '';
    const scenario =
        params.scenario ?? String(state.chat_metadata?.scenario ?? ch?.scenario ?? ch?.data?.scenario ?? '');
    const personaDescription = String(state.power_user?.persona_description || '');
    const worldInfoBefore = params.worldInfoBefore ? formatWorldInfo(params.worldInfoBefore) : '';
    const worldInfoAfter = params.worldInfoAfter ? formatWorldInfo(params.worldInfoAfter) : '';
    const extPrompts = params.extensionPrompts ?? state.extension_prompts ?? {};

    // Index active extension prompts by position and depth in O(active) time
    const beforePromptInjects: Array<{ role: string; content: string }> = [];
    const inPromptInjects: Array<{ role: string; content: string }> = [];
    const depthInjectMap = new Map<number, Array<{ role: string; content: string; order: number }>>();

    const pushDepthInject = (depth: number, role: string, content: string, order = 100) => {
        if (!content || !content.trim()) return;
        const d = Math.max(0, Math.floor(depth));
        let bucket = depthInjectMap.get(d);
        if (!bucket) {
            bucket = [];
            depthInjectMap.set(d, bucket);
        }
        bucket.push({ role, content, order });
    };

    for (const item of Object.values(extPrompts)) {
        if (!item || !item.value) continue;
        if (typeof item.filter === 'function') {
            try {
                if (!item.filter()) continue;
            } catch {
                continue;
            }
        }
        const resolved = substituteParams(item.value);
        if (!resolved.trim()) continue;
        const role = getPromptRole(item.role);
        if (item.position === 2) {
            // BEFORE_PROMPT
            beforePromptInjects.push({ role, content: resolved });
        } else if (item.position === 0) {
            // IN_PROMPT
            inPromptInjects.push({ role, content: resolved });
        } else if (item.position === 1) {
            // IN_CHAT at depth
            pushDepthInject(item.depth ?? 4, role, resolved, 100);
        }
    }

    // Character card depth prompt
    const charDepthPrompt = ch?.data?.extensions?.depth_prompt;
    if (charDepthPrompt?.prompt) {
        pushDepthInject(
            charDepthPrompt.depth ?? 4,
            getPromptRole(charDepthPrompt.role ?? 'system'),
            substituteParams(charDepthPrompt.prompt),
            100,
        );
    }

    // Separate prompt-manager prompts into relative order and absolute depth injections
    promptManager.init({ serviceSettings: oai, activeCharacter: ch });
    promptManager.tokenHandler.resetCounts();

    const orderedPrompts = promptManager.getPromptCollection(type).collection;
    const relativePrompts: Prompt[] = [];
    for (const p of orderedPrompts) {
        if (p.injection_position === INJECTION_POSITION.ABSOLUTE && !p.marker) {
            const content = substituteParams(p.content || '');
            pushDepthInject(p.injection_depth ?? 4, p.role || 'system', content, p.injection_order ?? 100);
        } else {
            relativePrompts.push(p);
        }
    }

    // Build chat history messages (respecting context budget)
    const rawChat = (params.messages ?? state.chat).filter((m) => m && !m.is_system);
    const maxContext = Number(oai.openai_max_context || 128000);
    const maxResponse = Number(oai.openai_max_tokens || 2048);
    const availableBudget = Math.max(1024, maxContext - maxResponse);

    const historyMessages: Array<{ role: string; content: string; name?: string }> = [];
    for (let i = 0; i < rawChat.length; i++) {
        const m = rawChat[i];
        const depthFromEnd = rawChat.length - 1 - i;
        const placement = m.is_user ? regex_placement.USER_INPUT : regex_placement.AI_OUTPUT;
        const mesText = getRegexedString(m.mes || '', placement, {
            isPrompt: true,
            depth: depthFromEnd,
            characterOverride: m.name,
        });
        if (!mesText && !m.extra?.media?.length) continue;
        const msgObj: { role: string; content: string; name?: string } = {
            role: m.is_user ? 'user' : 'assistant',
            content: mesText,
        };
        if (oai.names_behavior === 1 && m.name) {
            msgObj.content = `${m.name}: ${msgObj.content}`;
        }
        historyMessages.push(msgObj);
    }

    // Inject depth entries at exact active depths in O(history + activeDepths)
    const injectDepthMessages = (
        msgs: Array<{ role: string; content: string; name?: string }>,
    ): Array<{ role: string; content: string; name?: string }> => {
        if (depthInjectMap.size === 0) return msgs;

        // Sort distinct depths descending so higher depths insert earlier in history
        const len = msgs.length;
        const byInsertIdx = new Map<number, Array<{ role: string; content: string; order: number }>>();
        for (const [depth, entries] of depthInjectMap.entries()) {
            const insertIdx = Math.max(0, len - depth);
            let slot = byInsertIdx.get(insertIdx);
            if (!slot) {
                slot = [];
                byInsertIdx.set(insertIdx, slot);
            }
            slot.push(...entries);
        }

        const out: Array<{ role: string; content: string; name?: string }> = [];
        for (let idx = 0; idx <= len; idx++) {
            const injects = byInsertIdx.get(idx);
            if (injects) {
                injects.sort((a, b) => a.order - b.order);
                for (const inj of injects) {
                    out.push({ role: inj.role, content: inj.content });
                }
            }
            if (idx < len) {
                out.push(msgs[idx]);
            }
        }
        return out;
    };

    // Assemble non-history prompts first to compute remaining budget for chat history
    const preHistory: Array<{ id: string; role: string; content: string }> = [];
    const postHistory: Array<{ id: string; role: string; content: string }> = [];
    let seenHistoryMarker = false;

    for (const inj of beforePromptInjects) {
        preHistory.push({ id: 'beforePromptInject', role: inj.role, content: inj.content });
    }

    for (const p of relativePrompts) {
        const target = seenHistoryMarker ? postHistory : preHistory;
        switch (p.identifier) {
            case 'chatHistory':
                seenHistoryMarker = true;
                break;
            case 'main': {
                const rawMain =
                    params.systemPromptOverride ||
                    (!p.forbid_overrides && ch?.data?.system_prompt) ||
                    p.content ||
                    oai.main_prompt ||
                    '';
                const resolved = substituteParams(rawMain, undefined, undefined, p.content || oai.main_prompt || '');
                if (resolved.trim()) target.push({ id: p.identifier, role: p.role || 'system', content: resolved });
                break;
            }
            case 'worldInfoBefore':
                if (worldInfoBefore.trim()) target.push({ id: p.identifier, role: 'system', content: worldInfoBefore });
                break;
            case 'worldInfoAfter':
                if (worldInfoAfter.trim()) target.push({ id: p.identifier, role: 'system', content: worldInfoAfter });
                break;
            case 'personaDescription':
                if (personaDescription.trim())
                    target.push({ id: p.identifier, role: 'system', content: substituteParams(personaDescription) });
                break;
            case 'charDescription':
                if (charDescription.trim())
                    target.push({ id: p.identifier, role: 'system', content: substituteParams(charDescription) });
                break;
            case 'charPersonality':
                if (charPersonality.trim())
                    target.push({ id: p.identifier, role: 'system', content: substituteParams(charPersonality) });
                break;
            case 'scenario':
                if (scenario.trim())
                    target.push({ id: p.identifier, role: 'system', content: substituteParams(scenario) });
                break;
            case 'dialogueExamples': {
                const exStr = ch?.mes_example ?? ch?.data?.mes_example ?? '';
                const examples = parseExampleIntoIndividual(exStr);
                for (const ex of examples) {
                    if (ex.content.trim()) target.push({ id: p.identifier, role: ex.role, content: ex.content });
                }
                break;
            }
            case 'jailbreak': {
                const rawJb =
                    params.jailbreakPromptOverride ||
                    (!p.forbid_overrides && ch?.data?.post_history_instructions) ||
                    p.content ||
                    oai.jailbreak_prompt ||
                    '';
                const resolved = substituteParams(rawJb);
                if (resolved.trim()) target.push({ id: p.identifier, role: p.role || 'system', content: resolved });
                break;
            }
            default: {
                if (!p.marker && p.content) {
                    const resolved = substituteParams(p.content);
                    if (resolved.trim()) {
                        target.push({ id: p.identifier, role: p.role || 'system', content: resolved });
                    }
                }
                break;
            }
        }
    }

    for (const inj of inPromptInjects) {
        preHistory.push({ id: 'inPromptInject', role: inj.role, content: inj.content });
    }

    // Reserve tokens for fixed system prompts + post prompts, then trim oldest history messages
    let fixedTokens = 0;
    for (const m of [...preHistory, ...postHistory]) {
        const t = getTokenCount(m.content, 4);
        fixedTokens += t;
        promptManager.tokenHandler.record(m.id, t);
    }

    const historyBudget = Math.max(512, availableBudget - fixedTokens);
    const trimmedHistory: Array<{ role: string; content: string; name?: string }> = [];
    let historyTokens = 0;
    for (let i = historyMessages.length - 1; i >= 0; i--) {
        const msg = historyMessages[i];
        const cost = getTokenCount(msg.content, 4);
        if (historyTokens + cost > historyBudget && trimmedHistory.length > 0) {
            break;
        }
        historyTokens += cost;
        trimmedHistory.unshift(msg);
    }
    promptManager.tokenHandler.record('chatHistory', historyTokens);

    const historyWithDepth = injectDepthMessages(trimmedHistory);

    const finalMessages: Array<Record<string, any>> = [
        ...preHistory.map(({ role, content }) => ({ role, content })),
        ...historyWithDepth,
        ...postHistory.map(({ role, content }) => ({ role, content })),
    ];

    if (params.quietPrompt) {
        finalMessages.push({ role: 'system', content: substituteParams(params.quietPrompt) });
    } else if (type === 'impersonate' && oai.impersonation_prompt) {
        finalMessages.push({ role: 'system', content: substituteParams(oai.impersonation_prompt) });
    } else if (type === 'continue' && oai.continue_nudge_prompt) {
        finalMessages.push({ role: 'system', content: substituteParams(oai.continue_nudge_prompt) });
    }

    // Optionally squash consecutive system messages
    let outputMessages = finalMessages;
    if (oai.squash_system_messages) {
        const squashed: Array<Record<string, any>> = [];
        for (const msg of finalMessages) {
            const prev = squashed[squashed.length - 1];
            if (
                prev &&
                prev.role === 'system' &&
                msg.role === 'system' &&
                typeof prev.content === 'string' &&
                typeof msg.content === 'string'
            ) {
                prev.content = `${prev.content}\n\n${msg.content}`;
            } else {
                squashed.push({ ...msg });
            }
        }
        outputMessages = squashed;
    }

    const eventData = { chat: outputMessages, dryRun };
    await eventSource.emit(event_types.CHAT_COMPLETION_PROMPT_READY, eventData);

    openai_messages_count = eventData.chat.filter(
        (x) => !x?.tool_calls && ['user', 'assistant', 'tool'].includes(x?.role),
    ).length;

    return [eventData.chat, promptManager.tokenHandler.counts];
}

export async function createGenerationParameters(
    settings: Record<string, any> | null,
    model: string | null,
    type: string,
    messages: Array<Record<string, any>>,
    { jsonSchema = null }: { jsonSchema?: any } = {},
): Promise<{ generate_data: Record<string, any>; stream: boolean; canMultiSwipe: boolean }> {
    const oai = settings ?? useAppStore.getState().oai_settings;
    const resolvedModel = model || getChatCompletionModel(oai);
    const source = oai.chat_completion_source || chat_completion_sources.OPENAI;
    const stream = Boolean(oai.stream_openai) && type !== 'quiet';

    const cleanMessages = (Array.isArray(messages) ? messages : []).filter((m) => m && typeof m === 'object');

    const generate_data: Record<string, any> = {
        messages: cleanMessages,
        model: resolvedModel,
        temperature: Number(oai.temp_openai ?? oai.temperature ?? 1.0),
        frequency_penalty: Number(oai.freq_pen_openai ?? oai.frequency_penalty ?? 0),
        presence_penalty: Number(oai.pres_pen_openai ?? oai.presence_penalty ?? 0),
        top_p: Number(oai.top_p_openai ?? oai.top_p ?? 1.0),
        max_tokens: Number(oai.openai_max_tokens ?? 2048),
        stream,
        chat_completion_source: source,
        group_names: [],
        include_reasoning: Boolean(oai.show_thoughts),
        reasoning_effort: oai.reasoning_effort || 'medium',
        enable_web_search: Boolean(oai.enable_web_search),
        request_images: Boolean(oai.request_images),
    };

    if (typeof oai.top_k_openai === 'number' && oai.top_k_openai > 0) {
        generate_data.top_k = oai.top_k_openai;
    }
    if (typeof oai.min_p_openai === 'number' && oai.min_p_openai > 0) {
        generate_data.min_p = oai.min_p_openai;
    }
    if (typeof oai.top_a_openai === 'number' && oai.top_a_openai > 0) {
        generate_data.top_a = oai.top_a_openai;
    }
    if (typeof oai.repetition_penalty_openai === 'number' && oai.repetition_penalty_openai !== 1) {
        generate_data.repetition_penalty = oai.repetition_penalty_openai;
    }
    if (typeof oai.seed === 'number' && oai.seed >= 0) {
        generate_data.seed = oai.seed;
    }
    if (oai.custom_url) {
        generate_data.custom_url = oai.custom_url;
    }
    if (oai.reverse_proxy) {
        generate_data.reverse_proxy = oai.reverse_proxy;
        generate_data.proxy_password = oai.proxy_password || '';
    }
    if (oai.custom_prompt_post_processing) {
        generate_data.custom_prompt_post_processing = oai.custom_prompt_post_processing;
    }
    if (jsonSchema) {
        generate_data.json_schema = jsonSchema;
    }

    return {
        generate_data,
        stream,
        canMultiSwipe: Number(oai.n ?? 1) > 1,
    };
}

export interface StreamingReplyState {
    reasoning: string;
    images: string[];
    signature?: string;
    toolSignatures: Record<string, string>;
}

export function getStreamingReply(
    data: any,
    state: StreamingReplyState = { reasoning: '', images: [], toolSignatures: {} },
    options: { chatCompletionSource?: string | null; overrideShowThoughts?: boolean | null } = {},
): string {
    const oai = useAppStore.getState().oai_settings;
    const source = options.chatCompletionSource ?? oai?.chat_completion_source ?? chat_completion_sources.OPENAI;
    const showThoughts = options.overrideShowThoughts ?? Boolean(oai?.show_thoughts);

    if (!data || typeof data !== 'object') {
        return '';
    }

    if (source === chat_completion_sources.CLAUDE) {
        if (showThoughts && data?.delta?.thinking) {
            state.reasoning += String(data.delta.thinking);
        }
        return String(data?.delta?.text ?? '');
    }

    if (source === chat_completion_sources.MAKERSUITE || source === chat_completion_sources.VERTEXAI) {
        const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
            if (part?.inlineData && !part.thought && part.inlineData.mimeType && part.inlineData.data) {
                state.images.push(`data:${part.inlineData.mimeType};base64,${part.inlineData.data}`);
            }
            if (part?.thoughtSignature && typeof part.text === 'string') {
                state.signature = String(part.thoughtSignature);
            }
        }
        if (showThoughts) {
            const thoughtText = parts.find((p) => p?.thought)?.text;
            if (thoughtText) state.reasoning += String(thoughtText);
        }
        return String(parts.find((p) => !p?.thought && typeof p?.text === 'string')?.text ?? '');
    }

    if (source === chat_completion_sources.COHERE) {
        return String(data?.delta?.message?.content?.text ?? data?.delta?.message?.tool_plan ?? '');
    }

    if (source === chat_completion_sources.MISTRALAI) {
        if (showThoughts) {
            const thinkingText = data?.choices?.[0]?.delta?.content?.[0]?.thinking?.[0]?.text;
            if (thinkingText) state.reasoning += String(thinkingText);
        }
        const content =
            data?.choices?.[0]?.delta?.content ??
            data?.choices?.[0]?.message?.content ??
            data?.choices?.[0]?.text ??
            '';
        return Array.isArray(content) ? content.map((x: any) => x?.text || '').join('') : String(content);
    }

    // OpenAI / OpenRouter / DeepSeek / xAI / Groq / Custom / etc.
    if (showThoughts) {
        const choice = data?.choices?.[0];
        const reasoningDelta =
            choice?.delta?.reasoning_content ??
            choice?.delta?.reasoning ??
            choice?.message?.reasoning_content ??
            choice?.message?.reasoning ??
            '';
        if (reasoningDelta) {
            state.reasoning += String(reasoningDelta);
        }
    }

    const deltaContent = data?.choices?.[0]?.delta?.content;
    if (typeof deltaContent === 'string') return deltaContent;
    const msgContent = data?.choices?.[0]?.message?.content;
    if (typeof msgContent === 'string') return msgContent;
    const textContent = data?.choices?.[0]?.text;
    if (typeof textContent === 'string') return textContent;

    return '';
}

export function tryParseStreamingError(
    response: Response | null,
    decoded?: string,
    { quiet = false }: { quiet?: boolean } = {},
): string | null {
    if (!decoded) {
        if (response && !response.ok) {
            const msg = `HTTP ${response.status} ${response.statusText}`;
            if (!quiet) console.error(msg);
            return msg;
        }
        return null;
    }

    try {
        const parsed = JSON.parse(decoded);
        const errMsg =
            parsed?.error?.message ??
            (typeof parsed?.error === 'string' ? parsed.error : null) ??
            parsed?.message ??
            null;
        if (errMsg) {
            if (!quiet) console.error('Streaming error:', errMsg);
            return String(errMsg);
        }
    } catch {
        // Not JSON; ignore unless response status failed
    }

    if (response && !response.ok) {
        return decoded.slice(0, 500);
    }
    return null;
}

export async function sendOpenAIRequest(
    type: string,
    messages: Array<Record<string, any>>,
    signal?: AbortSignal,
    options: { jsonSchema?: any; settingsOverride?: Record<string, any> } = {},
): Promise<any> {
    const oai = options.settingsOverride ?? useAppStore.getState().oai_settings;
    const model = getChatCompletionModel(oai);
    const { generate_data, stream } = await createGenerationParameters(oai, model, type, messages, {
        jsonSchema: options.jsonSchema,
    });

    await eventSource.emit(event_types.CHAT_COMPLETION_SETTINGS_READY, generate_data);

    const response = await apiRequest<Response>('/api/backends/chat-completions/generate', {
        method: 'POST',
        body: JSON.stringify(generate_data),
        signal,
        rawResponse: true,
    });

    if (!response.ok) {
        const errorText = await response.text().catch(() => response.statusText);
        const parsedErr = tryParseStreamingError(response, errorText) || `HTTP ${response.status}: ${errorText}`;
        throw new Error(parsedErr);
    }

    if (stream && response.body) {
        return async function* streamGenerator() {
            const reader = response.body!.getReader();
            const decoder = new TextDecoder('utf-8');
            const state: StreamingReplyState = { reasoning: '', images: [], toolSignatures: {} };
            let buffer = '';
            let fullText = '';

            try {
                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });

                    const chunks = buffer.split(/\r\n\r\n|\n\n/);
                    buffer = chunks.pop() ?? '';

                    for (const chunk of chunks) {
                        const lines = chunk.split(/\r?\n/);
                        let dataPayload = '';
                        for (const line of lines) {
                            if (line.startsWith('data:')) {
                                dataPayload += (dataPayload ? '\n' : '') + line.slice(5).trimStart();
                            }
                        }
                        if (!dataPayload || dataPayload === '[DONE]') continue;

                        try {
                            const json = JSON.parse(dataPayload);
                            if (json?.error) {
                                const errText = json.error?.message || JSON.stringify(json.error);
                                throw new Error(errText);
                            }
                            const delta = getStreamingReply(json, state);
                            if (delta) {
                                fullText += delta;
                            }
                            yield {
                                text: fullText,
                                delta,
                                swipes: [fullText],
                                state: { ...state },
                            };
                        } catch (parseErr) {
                            if (parseErr instanceof Error && !parseErr.message.includes('JSON')) {
                                throw parseErr;
                            }
                        }
                    }
                }
            } finally {
                reader.releaseLock();
            }
        };
    }

    return await response.json();
}
