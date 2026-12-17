import droll from 'droll';
import moment from 'moment';
import seedrandom from 'seedrandom';
import { useAppStore } from '../stores/useAppStore.js';

export const MacroCategory = Object.freeze({
    UTILITY: 'utility',
    RANDOM: 'random',
    NAMES: 'names',
    CHARACTER: 'character',
    CHAT: 'chat',
    TIME: 'time',
    VARIABLE: 'variable',
    PROMPTS: 'prompts',
    STATE: 'state',
    MISC: 'misc',
    UNCATEGORIZED: 'uncategorized',
} as const);

export const MacroValueType = Object.freeze({
    STRING: 'string',
    INTEGER: 'integer',
    NUMBER: 'number',
    BOOLEAN: 'boolean',
} as const);

export interface MacroExecutionContext {
    name: string;
    args: string[];
    unnamedArgs: string[];
    list: string[] | null;
    namedArgs: Record<string, string> | null;
    flags: Record<string, any>;
    isScoped: boolean;
    raw: string;
    rawOriginal: string;
    rawArgs: string[];
    env: Record<string, any>;
    range: { startOffset: number; endOffset: number };
    globalOffset: number;
    normalize: (value: any) => string;
    trimContent: (content: string) => string;
    resolve: (text: string) => string;
    warn: (message: string, error?: any) => void;
}

export type MacroHandlerFn = (ctx: MacroExecutionContext) => any;

export interface MacroDefinition {
    name: string;
    aliases: Array<{ alias: string; visible: boolean }>;
    category: string;
    minArgs: number;
    maxArgs: number;
    unnamedArgDefs: any[];
    list: { min: number; max: number | null } | null;
    strictArgs: boolean;
    description: string;
    returns: string | null;
    returnType: string | string[];
    displayOverride: string | null;
    exampleUsage: string[];
    delayArgResolution: boolean;
    handler: MacroHandlerFn;
    source: { name: string; isExtension: boolean; isThirdParty: boolean };
    aliasOf: string | null;
    aliasVisible: boolean | null;
}

export interface MacroDefinitionOptions {
    aliases?: Array<{ alias: string; visible?: boolean }>;
    category?: string;
    unnamedArgs?: number | any[];
    list?: boolean | { min?: number; max?: number };
    strictArgs?: boolean;
    description?: string;
    returns?: string | null;
    returnType?: string | string[];
    displayOverride?: string | null;
    exampleUsage?: string | string[] | null;
    delayArgResolution?: boolean;
    handler: MacroHandlerFn;
}

export class MacroRegistryClass {
    private static singleton: MacroRegistryClass | null = null;
    private macros = new Map<string, MacroDefinition>();

    static get instance(): MacroRegistryClass {
        if (!MacroRegistryClass.singleton) {
            MacroRegistryClass.singleton = new MacroRegistryClass();
        }
        return MacroRegistryClass.singleton;
    }

    registerMacro(name: string, optionsOrHandler: MacroDefinitionOptions | (() => any)): MacroDefinition | null {
        const trimmed = typeof name === 'string' ? name.trim() : String(name);
        if (!trimmed) return null;

        const options: MacroDefinitionOptions =
            typeof optionsOrHandler === 'function'
                ? { handler: () => optionsOrHandler(), description: '' }
                : optionsOrHandler;

        if (!options || typeof options.handler !== 'function') {
            return null;
        }

        const aliases = Array.isArray(options.aliases)
            ? options.aliases
                  .filter((a) => a && typeof a.alias === 'string' && a.alias.trim())
                  .map((a) => ({ alias: a.alias.trim(), visible: a.visible !== false }))
            : [];

        let minArgs = 0;
        let maxArgs = 0;
        let unnamedArgDefs: any[] = [];
        if (Array.isArray(options.unnamedArgs)) {
            unnamedArgDefs = options.unnamedArgs;
            maxArgs = unnamedArgDefs.length;
            const firstOpt = unnamedArgDefs.findIndex((d) => d?.optional);
            minArgs = firstOpt === -1 ? maxArgs : firstOpt;
        } else if (typeof options.unnamedArgs === 'number' && options.unnamedArgs >= 0) {
            minArgs = options.unnamedArgs;
            maxArgs = options.unnamedArgs;
        }

        let list: { min: number; max: number | null } | null = null;
        if (options.list === true) {
            list = { min: 0, max: null };
        } else if (options.list && typeof options.list === 'object') {
            list = { min: options.list.min ?? 0, max: options.list.max ?? null };
        }

        const def: MacroDefinition = {
            name: trimmed,
            aliases,
            category: options.category || MacroCategory.UNCATEGORIZED,
            minArgs,
            maxArgs,
            unnamedArgDefs,
            list,
            strictArgs: options.strictArgs ?? false,
            description: options.description ?? '',
            returns: options.returns ?? null,
            returnType: options.returnType ?? MacroValueType.STRING,
            displayOverride: options.displayOverride ?? null,
            exampleUsage: Array.isArray(options.exampleUsage)
                ? options.exampleUsage
                : options.exampleUsage
                  ? [options.exampleUsage]
                  : [],
            delayArgResolution: Boolean(options.delayArgResolution),
            handler: options.handler,
            source: { name: 'dynamic', isExtension: false, isThirdParty: false },
            aliasOf: null,
            aliasVisible: null,
        };

        this.macros.set(trimmed.toLowerCase(), def);
        for (const { alias, visible } of aliases) {
            this.macros.set(alias.toLowerCase(), {
                ...def,
                name: alias,
                aliasOf: trimmed,
                aliasVisible: visible,
            });
        }
        return def;
    }

    registerMacroAlias(targetMacroName: string, aliasName: string, { visible = true } = {}): boolean {
        const target = this.getPrimaryMacro(targetMacroName);
        if (!target || !aliasName?.trim()) return false;
        const trimmed = aliasName.trim();
        this.macros.set(trimmed.toLowerCase(), {
            ...target,
            name: trimmed,
            aliasOf: target.name,
            aliasVisible: visible,
        });
        return true;
    }

    unregisterMacro(name: string): boolean {
        if (typeof name !== 'string' || !name.trim()) return false;
        return this.macros.delete(name.trim().toLowerCase());
    }

    hasMacro(name: string): boolean {
        if (typeof name !== 'string' || !name.trim()) return false;
        return this.macros.has(name.trim().toLowerCase());
    }

    getMacro(name: string): MacroDefinition | undefined {
        if (typeof name !== 'string' || !name.trim()) return undefined;
        return this.macros.get(name.trim().toLowerCase());
    }

    getPrimaryMacro(name: string): MacroDefinition | undefined {
        const def = this.getMacro(name);
        if (!def) return undefined;
        return def.aliasOf ? this.getMacro(def.aliasOf) : def;
    }

    getAllMacros({ excludeAliases = false, excludeHiddenAliases = false } = {}): MacroDefinition[] {
        let list = Array.from(this.macros.values());
        if (excludeAliases) {
            list = list.filter((m) => !m.aliasOf);
        } else if (excludeHiddenAliases) {
            list = list.filter((m) => !m.aliasOf || m.aliasVisible !== false);
        }
        return list;
    }

    listMacros(): MacroDefinition[] {
        return this.getAllMacros();
    }
}

export const MacroRegistry = MacroRegistryClass.instance;

const legacyMacros = new Map<string, { value: string | ((nonce?: string) => any); description?: string }>();

export const MacrosParser = {
    registerMacro(key: string, value: string | ((nonce?: string) => any), description = ''): void {
        if (!key) return;
        const normalizedKey = key.trim();
        legacyMacros.set(normalizedKey.toLowerCase(), { value, description });
        MacroRegistry.registerMacro(normalizedKey, {
            description,
            category: MacroCategory.MISC,
            handler: () => {
                const raw = typeof value === 'function' ? value() : value;
                return raw === undefined || raw === null ? '' : String(raw);
            },
        });
    },

    unregisterMacro(key: string): void {
        if (!key) return;
        const normalizedKey = key.trim().toLowerCase();
        legacyMacros.delete(normalizedKey);
        MacroRegistry.unregisterMacro(normalizedKey);
    },

    populateEnv(env: Record<string, any> = {}): Record<string, any> {
        const state = useAppStore.getState();
        const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
        const group = state.selected_group ? state.groups.find((g) => g.id === state.selected_group) : undefined;
        const charName = ch?.name ?? '';
        const userName = state.name1 || 'User';

        return {
            user: userName,
            char: charName,
            group: group ? (group.members || []).join(', ') : charName,
            persona: state.power_user?.persona_description || '',
            description: ch?.description ?? ch?.data?.description ?? '',
            personality: ch?.personality ?? ch?.data?.personality ?? '',
            scenario: state.chat_metadata?.scenario ?? ch?.scenario ?? ch?.data?.scenario ?? '',
            mesExamples: ch?.mes_example ?? ch?.data?.mes_example ?? '',
            ...env,
        };
    },
};

export function getLastMessageId(): number {
    const chat = useAppStore.getState().chat;
    for (let i = chat.length - 1; i >= 0; i--) {
        if (!chat[i]?.is_system) {
            return i;
        }
    }
    return chat.length > 0 ? chat.length - 1 : -1;
}

function getLastMessageText(filter?: (mes: any) => boolean): string {
    const chat = useAppStore.getState().chat;
    for (let i = chat.length - 1; i >= 0; i--) {
        const msg = chat[i];
        if (!msg || msg.is_system) continue;
        if (!filter || filter(msg)) {
            return msg.mes ?? '';
        }
    }
    return '';
}

function getCurrentModelName(): string {
    const oai = useAppStore.getState().oai_settings;
    const source = oai?.chat_completion_source || 'openai';
    const key = `${source}_model`;
    if (source === 'makersuite') {
        return String(oai?.google_model || oai?.makersuite_model || '');
    }
    return String(oai?.[key] || oai?.openai_model || '');
}

function getLocalVar(key: string): string {
    const vars = useAppStore.getState().chat_metadata?.variables;
    if (!vars || !(key in vars)) return '';
    const v = vars[key];
    return v === undefined || v === null ? '' : String(v);
}

function setLocalVar(key: string, value: string): void {
    const state = useAppStore.getState();
    const prevMeta = state.chat_metadata || {};
    const prevVars = (prevMeta.variables && typeof prevMeta.variables === 'object' ? prevMeta.variables : {}) as Record<
        string,
        any
    >;
    const nextVars = { ...prevVars, [key]: value };
    useAppStore.getState().patchState({
        chat_metadata: { ...prevMeta, variables: nextVars },
    });
}

function getGlobalVar(key: string): string {
    const vars = useAppStore.getState().extension_settings?.variables?.global;
    if (!vars || !(key in vars)) return '';
    const v = vars[key];
    return v === undefined || v === null ? '' : String(v);
}

function setGlobalVar(key: string, value: string): void {
    const state = useAppStore.getState();
    const ext = state.extension_settings || {};
    const vars = ext.variables || { global: {} };
    const globalVars = { ...vars.global, [key]: value };
    state.updateExtensionSettings({
        variables: { ...vars, global: globalVars },
    });
}

function addVarValue(current: string, delta: string): string {
    const numCur = Number(current);
    const numDelta = Number(delta);
    if (current !== '' && !Number.isNaN(numCur) && !Number.isNaN(numDelta)) {
        return String(numCur + numDelta);
    }
    return `${current}${delta}`;
}

function pickFromList(items: string[], deterministicSeed?: string): string {
    if (items.length === 0) return '';
    const rng = deterministicSeed ? seedrandom(deterministicSeed) : Math.random;
    const idx = Math.floor(rng() * items.length);
    return items[idx] ?? '';
}

function splitMacroArgs(raw: string): string[] {
    if (raw.includes('::')) {
        return raw.split('::');
    }
    return raw.split(',').map((s) => s.trim());
}

function normalizeMacroOutput(value: any): string {
    if (value === undefined || value === null) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'object') {
        try {
            return JSON.stringify(value);
        } catch {
            return String(value);
        }
    }
    return String(value);
}

export interface SubstituteParamsOptions {
    name1Override?: string;
    name2Override?: string;
    original?: string;
    groupOverride?: string;
    replaceCharacterCard?: boolean;
    dynamicMacros?: Record<string, any>;
    postProcessFn?: (x: string) => string;
}

function resolveSingleMacro(
    inner: string,
    offset: number,
    ctx: {
        name1: string;
        name2: string;
        original: string;
        group: string;
        replaceCharacterCard: boolean;
        additionalMacro: Record<string, any>;
        postProcessFn?: (x: string) => string;
        chatId: string;
    },
): string | null {
    const trimmed = inner.trim();
    if (!trimmed) return null;

    // Comments: {{// ...}} or {{comment:...}}
    if (trimmed.startsWith('//')) {
        return '';
    }

    const post = (val: string) => (ctx.postProcessFn ? ctx.postProcessFn(val) : val);
    const state = useAppStore.getState();
    const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    const isGroup = Boolean(state.selected_group);

    // Split macro name and argument tail on first `::` or `:`
    let macroName = trimmed;
    let argPart: string | null = null;
    let argDelimiter: '::' | ':' | null = null;

    const doubleColonIdx = trimmed.indexOf('::');
    const singleColonIdx = trimmed.indexOf(':');
    if (doubleColonIdx !== -1 && (singleColonIdx === -1 || doubleColonIdx <= singleColonIdx)) {
        macroName = trimmed.slice(0, doubleColonIdx).trim();
        argPart = trimmed.slice(doubleColonIdx + 2);
        argDelimiter = '::';
    } else if (singleColonIdx !== -1) {
        macroName = trimmed.slice(0, singleColonIdx).trim();
        argPart = trimmed.slice(singleColonIdx + 1);
        argDelimiter = ':';
    }

    const lower = macroName.toLowerCase();

    if (lower === 'comment') {
        return '';
    }

    // Dynamic / additional macros passed directly to substituteParams
    if (ctx.additionalMacro) {
        for (const [k, v] of Object.entries(ctx.additionalMacro)) {
            if (k.toLowerCase() === lower || k.toLowerCase() === trimmed.toLowerCase()) {
                const res = typeof v === 'function' ? v(argPart ?? '') : v;
                return post(normalizeMacroOutput(res));
            }
        }
    }

    // Built-in core macros
    switch (lower) {
        case 'user':
            return post(ctx.name1);
        case 'char':
            return post(ctx.name2);
        case 'charifnotgroup':
            return post(isGroup ? ctx.group : ctx.name2);
        case 'group':
        case 'groupnotmuted':
            return post(ctx.group || ctx.name2);
        case 'notchar': {
            if (!isGroup) return post(ctx.name1);
            const activeGroup = state.groups.find((g) => g.id === state.selected_group);
            const members: string[] = Array.isArray(activeGroup?.members) ? activeGroup.members : [];
            const names = members
                .map((av) => state.characters.find((c) => c.avatar === av)?.name)
                .filter((n): n is string => Boolean(n && n !== ctx.name2));
            return post([ctx.name1, ...names].join(', '));
        }
        case 'persona':
            return post(String(state.power_user?.persona_description || ''));
        case 'original':
            return post(ctx.original);
        case 'description':
            return ctx.replaceCharacterCard ? post(ch?.description ?? ch?.data?.description ?? '') : null;
        case 'personality':
            return ctx.replaceCharacterCard ? post(ch?.personality ?? ch?.data?.personality ?? '') : null;
        case 'scenario':
            return ctx.replaceCharacterCard
                ? post(String(state.chat_metadata?.scenario ?? ch?.scenario ?? ch?.data?.scenario ?? ''))
                : null;
        case 'mesexamples':
        case 'mesexamplesraw':
            return ctx.replaceCharacterCard ? post(ch?.mes_example ?? ch?.data?.mes_example ?? '') : null;
        case 'charprompt':
            return ctx.replaceCharacterCard ? post(ch?.data?.system_prompt ?? '') : null;
        case 'charinstruction':
            return ctx.replaceCharacterCard ? post(ch?.data?.post_history_instructions ?? '') : null;
        case 'char_version':
            return post(ch?.data?.character_version ?? '');
        case 'model':
            return post(getCurrentModelName());
        case 'maxprompt':
            return post(String(state.oai_settings?.openai_max_context ?? 128000));
        case 'lastmessage':
            return post(getLastMessageText());
        case 'lastmessageid':
            return post(String(getLastMessageId()));
        case 'lastusermessage':
            return post(getLastMessageText((m) => Boolean(m.is_user)));
        case 'lastcharmessage':
            return post(getLastMessageText((m) => !m.is_user));
        case 'lastswipeid':
        case 'currentswipeid': {
            const idx = getLastMessageId();
            const msg = idx >= 0 ? state.chat[idx] : undefined;
            return post(String((msg?.swipe_id ?? 0) + 1));
        }
        case 'input': {
            if (typeof document !== 'undefined') {
                const el = document.getElementById('send_textarea') as HTMLTextAreaElement | null;
                if (el && typeof el.value === 'string') {
                    return post(el.value);
                }
            }
            return '';
        }
        case 'time':
            return post(moment().format('LT'));
        case 'date':
            return post(moment().format('LL'));
        case 'weekday':
            return post(moment().format('dddd'));
        case 'isotime':
            return post(moment().format('HH:mm'));
        case 'isodate':
            return post(moment().format('YYYY-MM-DD'));
        case 'newline':
            return '\n';
        case 'noop':
            return '';
        case 'trim':
            return '';
        case 'random': {
            if (argPart === null) return '';
            const choices = splitMacroArgs(argPart);
            return post(pickFromList(choices));
        }
        case 'pick': {
            if (argPart === null) return '';
            const choices = splitMacroArgs(argPart);
            return post(pickFromList(choices, `${ctx.chatId}:${offset}:${trimmed}`));
        }
        case 'roll': {
            if (!argPart) return '';
            const formula = argPart.trim();
            const rolled = droll.roll(formula);
            return rolled ? post(String(rolled.total)) : '';
        }
        case 'getvar': {
            if (!argPart) return '';
            return post(getLocalVar(argPart.trim()));
        }
        case 'setvar': {
            if (!argPart) return '';
            const parts = argDelimiter === '::' ? argPart.split('::') : [argPart];
            const key = (parts[0] ?? '').trim();
            const value = parts.slice(1).join('::');
            if (key) setLocalVar(key, value);
            return '';
        }
        case 'addvar': {
            if (!argPart) return '';
            const parts = argPart.split('::');
            const key = (parts[0] ?? '').trim();
            const value = parts.slice(1).join('::');
            if (key) setLocalVar(key, addVarValue(getLocalVar(key), value));
            return '';
        }
        case 'incvar': {
            if (!argPart) return '';
            const key = argPart.trim();
            const next = addVarValue(getLocalVar(key) || '0', '1');
            setLocalVar(key, next);
            return post(next);
        }
        case 'decvar': {
            if (!argPart) return '';
            const key = argPart.trim();
            const next = addVarValue(getLocalVar(key) || '0', '-1');
            setLocalVar(key, next);
            return post(next);
        }
        case 'getglobalvar': {
            if (!argPart) return '';
            return post(getGlobalVar(argPart.trim()));
        }
        case 'setglobalvar': {
            if (!argPart) return '';
            const parts = argDelimiter === '::' ? argPart.split('::') : [argPart];
            const key = (parts[0] ?? '').trim();
            const value = parts.slice(1).join('::');
            if (key) setGlobalVar(key, value);
            return '';
        }
        case 'addglobalvar': {
            if (!argPart) return '';
            const parts = argPart.split('::');
            const key = (parts[0] ?? '').trim();
            const value = parts.slice(1).join('::');
            if (key) setGlobalVar(key, addVarValue(getGlobalVar(key), value));
            return '';
        }
        case 'incglobalvar': {
            if (!argPart) return '';
            const key = argPart.trim();
            const next = addVarValue(getGlobalVar(key) || '0', '1');
            setGlobalVar(key, next);
            return post(next);
        }
        case 'decglobalvar': {
            if (!argPart) return '';
            const key = argPart.trim();
            const next = addVarValue(getGlobalVar(key) || '0', '-1');
            setGlobalVar(key, next);
            return post(next);
        }
    }

    // Custom registered macros via MacroRegistry or legacy MacrosParser
    const customDef = MacroRegistry.getMacro(macroName) ?? MacroRegistry.getMacro(trimmed);
    if (customDef) {
        const args = argPart !== null ? (argDelimiter === '::' ? argPart.split('::') : [argPart]) : [];
        const execCtx: MacroExecutionContext = {
            name: customDef.name,
            args,
            unnamedArgs: args.slice(0, customDef.maxArgs || args.length),
            list: customDef.list ? args.slice(customDef.maxArgs) : null,
            namedArgs: null,
            flags: {},
            isScoped: false,
            raw: inner,
            rawOriginal: `{{${inner}}}`,
            rawArgs: args,
            env: MacrosParser.populateEnv({ user: ctx.name1, char: ctx.name2 }),
            range: { startOffset: offset, endOffset: offset + inner.length + 4 },
            globalOffset: offset,
            normalize: normalizeMacroOutput,
            trimContent: (s: string) => s.trim(),
            resolve: (text: string) =>
                substituteParams(
                    text,
                    ctx.name1,
                    ctx.name2,
                    ctx.original,
                    ctx.group,
                    ctx.replaceCharacterCard,
                    ctx.additionalMacro,
                    ctx.postProcessFn,
                ),
            warn: (msg: string, err?: any) => console.warn(`[Macro ${customDef.name}] ${msg}`, err ?? ''),
        };
        try {
            return post(normalizeMacroOutput(customDef.handler(execCtx)));
        } catch (err) {
            console.warn(`Macro "${customDef.name}" execution error:`, err);
            return '';
        }
    }

    const legacy = legacyMacros.get(lower);
    if (legacy) {
        const res = typeof legacy.value === 'function' ? legacy.value() : legacy.value;
        return post(normalizeMacroOutput(res));
    }

    return null;
}

export function substituteParams(
    content: string,
    _name1?: string | SubstituteParamsOptions,
    _name2?: string,
    _original?: string,
    _group?: string,
    _replaceCharacterCard = true,
    additionalMacro?: Record<string, any>,
    postProcessFn?: (x: string) => string,
): string {
    if (!content || typeof content !== 'string') {
        return content ?? '';
    }

    const state = useAppStore.getState();
    const activeChar = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    const activeGroup = state.selected_group ? state.groups.find((g) => g.id === state.selected_group) : undefined;
    const defaultGroupNames = activeGroup
        ? (activeGroup.members || [])
              .map((av: string) => state.characters.find((c) => c.avatar === av)?.name)
              .filter(Boolean)
              .join(', ')
        : activeChar?.name || '';

    let opts: SubstituteParamsOptions;
    if (_name1 && typeof _name1 === 'object') {
        opts = _name1;
    } else {
        opts = {
            name1Override: _name1,
            name2Override: _name2,
            original: _original,
            groupOverride: _group,
            replaceCharacterCard: _replaceCharacterCard,
            dynamicMacros: additionalMacro,
            postProcessFn,
        };
    }

    const resolvedName1 = opts.name1Override ?? state.name1 ?? 'User';
    const resolvedName2 = opts.name2Override ?? activeChar?.name ?? '';
    const resolvedGroup = opts.groupOverride ?? defaultGroupNames;
    const resolvedOriginal = opts.original ?? '';
    const replaceCard = opts.replaceCharacterCard ?? true;
    const extraMacros = opts.dynamicMacros ?? {};
    const postFn = opts.postProcessFn;

    // Fast path: no macro tokens and no legacy angle-bracket tokens
    if (!content.includes('{{') && !content.includes('<')) {
        return content;
    }

    const post = (s: string) => (postFn ? postFn(s) : s);

    let result = content;

    // Legacy angle-bracket tags
    if (result.includes('<')) {
        result = result
            .replace(/<USER>/gi, () => post(resolvedName1))
            .replace(/<BOT>/gi, () => post(resolvedName2))
            .replace(/<CHAR>/gi, () => post(resolvedName2));
    }

    if (!result.includes('{{')) {
        return result;
    }

    // Handle {{trim}} whitespace collapsing before/after
    const ctx = {
        name1: resolvedName1,
        name2: resolvedName2,
        original: resolvedOriginal,
        group: resolvedGroup,
        replaceCharacterCard: replaceCard,
        additionalMacro: extraMacros,
        postProcessFn: postFn,
        chatId: state.currentChatId || 'default',
    };

    // Resolve innermost {{...}} iteratively up to 8 passes for nested macros
    const innermostRegex = /\{\{([^{}]+)\}\}/g;
    for (let pass = 0; pass < 8; pass++) {
        let changed = false;
        result = result.replace(innermostRegex, (fullMatch, inner: string, offset: number) => {
            const replacement = resolveSingleMacro(inner, offset, ctx);
            if (replacement === null) {
                return fullMatch;
            }
            changed = true;
            return replacement;
        });
        if (!changed || !result.includes('{{')) {
            break;
        }
    }

    return result;
}

export function substituteParamsExtended(
    content: string,
    additionalMacro?: Record<string, any>,
    postProcessFn?: (x: string) => string,
): string {
    return substituteParams(content, undefined, undefined, undefined, undefined, true, additionalMacro, postProcessFn);
}

export function evaluateMacros(content: string, env?: Record<string, any>): string {
    return substituteParamsExtended(content, env);
}
