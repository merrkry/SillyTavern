import { type RegexScriptItem, useAppStore } from '../stores/useAppStore.js';
import { substituteParams, substituteParamsExtended } from './macros.js';

export const SCRIPT_TYPES = {
    GLOBAL: 0,
    PRESET: 2,
    SCOPED: 1,
} as const;

export const SCRIPT_TYPE_UNKNOWN = -1;

export const regex_placement = {
    MD_DISPLAY: 0,
    USER_INPUT: 1,
    AI_OUTPUT: 2,
    SLASH_COMMAND: 3,
    WORLD_INFO: 5,
    REASONING: 6,
} as const;

export const substitute_find_regex = {
    NONE: 0,
    RAW: 1,
    ESCAPED: 2,
} as const;

export interface GetRegexScriptsOptions {
    allowedOnly?: boolean;
}

export interface RegexParams {
    characterOverride?: string;
    isMarkdown?: boolean;
    isPrompt?: boolean;
    isEdit?: boolean;
    depth?: number;
}

let regexVersionCounter = 1;

export function getRegexVersion(): number {
    return regexVersionCounter;
}

export function bumpRegexVersion(): number {
    regexVersionCounter += 1;
    return regexVersionCounter;
}

export function parseRegexLiteral(input: string): RegExp | null {
    if (!input || typeof input !== 'string') {
        return null;
    }
    try {
        const match = input.match(/^\/([\s\S]*)\/([a-z]*)$/);
        if (match) {
            const pattern = match[1];
            const flags = match[2];
            return new RegExp(pattern, flags);
        }
        return new RegExp(input, 'g');
    } catch {
        return null;
    }
}

export class RegexProvider {
    private cache = new Map<string, RegExp>();
    private maxSize = 1000;

    static instance = new RegexProvider();

    get(regexString: string): RegExp | null {
        if (!regexString) return null;
        const cached = this.cache.get(regexString);
        if (cached) {
            this.cache.delete(regexString);
            this.cache.set(regexString, cached);
            if (cached.global || cached.sticky) {
                cached.lastIndex = 0;
            }
            return cached;
        }

        const compiled = parseRegexLiteral(regexString);
        if (!compiled) return null;

        if (this.cache.size >= this.maxSize) {
            const oldestKey = this.cache.keys().next().value;
            if (oldestKey !== undefined) {
                this.cache.delete(oldestKey);
            }
        }
        this.cache.set(regexString, compiled);
        if (compiled.global || compiled.sticky) {
            compiled.lastIndex = 0;
        }
        return compiled;
    }

    clear(): void {
        this.cache.clear();
    }
}

function sanitizeRegexMacro(x: string): string {
    if (!x || typeof x !== 'string') return x;
    return x.replace(/[\n\r\t\v\f\0.^$*+?{}[\]\\/|()]/g, (s) => {
        switch (s) {
            case '\n':
                return '\\n';
            case '\r':
                return '\\r';
            case '\t':
                return '\\t';
            case '\v':
                return '\\v';
            case '\f':
                return '\\f';
            case '\0':
                return '\\0';
            default:
                return `\\${s}`;
        }
    });
}

export function getCurrentPresetAPI(): string | null {
    return useAppStore.getState().main_api || 'openai';
}

export function getCurrentPresetName(): string | null {
    const oai = useAppStore.getState().oai_settings;
    return typeof oai?.preset_settings_openai === 'string' ? oai.preset_settings_openai : null;
}

export function isScopedScriptsAllowed(character?: { avatar?: string }): boolean {
    const avatar = character?.avatar;
    if (!avatar) return false;
    const allowed = useAppStore.getState().extension_settings?.character_allowed_regex;
    return Array.isArray(allowed) && allowed.includes(avatar);
}

export function allowScopedScripts(character?: { avatar?: string }): void {
    const avatar = character?.avatar;
    if (!avatar) return;
    const state = useAppStore.getState();
    const current = Array.isArray(state.extension_settings?.character_allowed_regex)
        ? [...state.extension_settings.character_allowed_regex]
        : [];
    if (!current.includes(avatar)) {
        current.push(avatar);
        state.updateExtensionSettings({ character_allowed_regex: current });
        bumpRegexVersion();
    }
}

export function disallowScopedScripts(character?: { avatar?: string }): void {
    const avatar = character?.avatar;
    if (!avatar) return;
    const state = useAppStore.getState();
    const current = Array.isArray(state.extension_settings?.character_allowed_regex)
        ? state.extension_settings.character_allowed_regex.filter((a: string) => a !== avatar)
        : [];
    state.updateExtensionSettings({ character_allowed_regex: current });
    bumpRegexVersion();
}

export function isPresetScriptsAllowed(apiId?: string | null, presetName?: string | null): boolean {
    if (!apiId || !presetName) return false;
    const allowed = useAppStore.getState().extension_settings?.preset_allowed_regex?.[apiId];
    return Array.isArray(allowed) && allowed.includes(presetName);
}

export function allowPresetScripts(apiId?: string | null, presetName?: string | null): void {
    if (!apiId || !presetName) return;
    const state = useAppStore.getState();
    const map = { ...state.extension_settings?.preset_allowed_regex };
    const list = Array.isArray(map[apiId]) ? [...map[apiId]] : [];
    if (!list.includes(presetName)) {
        list.push(presetName);
        map[apiId] = list;
        state.updateExtensionSettings({ preset_allowed_regex: map });
        bumpRegexVersion();
    }
}

export function disallowPresetScripts(apiId?: string | null, presetName?: string | null): void {
    if (!apiId || !presetName) return;
    const state = useAppStore.getState();
    const map = { ...state.extension_settings?.preset_allowed_regex };
    if (!Array.isArray(map[apiId])) return;
    map[apiId] = map[apiId].filter((p: string) => p !== presetName);
    state.updateExtensionSettings({ preset_allowed_regex: map });
    bumpRegexVersion();
}

export function getScriptsByType(
    scriptType: number,
    { allowedOnly = false }: GetRegexScriptsOptions = {},
): RegexScriptItem[] {
    const state = useAppStore.getState();
    switch (scriptType) {
        case SCRIPT_TYPE_UNKNOWN:
            return [];
        case SCRIPT_TYPES.GLOBAL: {
            const list = state.extension_settings?.regex;
            return Array.isArray(list) ? list : [];
        }
        case SCRIPT_TYPES.SCOPED: {
            const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
            if (!ch) return [];
            if (allowedOnly && !isScopedScriptsAllowed(ch)) {
                return [];
            }
            const scoped = ch.data?.extensions?.regex_scripts;
            return Array.isArray(scoped) ? (scoped as unknown as RegexScriptItem[]) : [];
        }
        case SCRIPT_TYPES.PRESET: {
            const apiId = getCurrentPresetAPI();
            const presetName = getCurrentPresetName();
            if (allowedOnly && !isPresetScriptsAllowed(apiId, presetName)) {
                return [];
            }
            const presetScripts = state.oai_settings?.extensions?.regex_scripts;
            return Array.isArray(presetScripts) ? (presetScripts as unknown as RegexScriptItem[]) : [];
        }
        default:
            return [];
    }
}

export function getRegexScripts(options: GetRegexScriptsOptions = { allowedOnly: false }): RegexScriptItem[] {
    return [
        ...getScriptsByType(SCRIPT_TYPES.GLOBAL, options),
        ...getScriptsByType(SCRIPT_TYPES.PRESET, options),
        ...getScriptsByType(SCRIPT_TYPES.SCOPED, options),
    ];
}

export async function saveScriptsByType(scripts: RegexScriptItem[], scriptType: number): Promise<void> {
    const state = useAppStore.getState();
    switch (scriptType) {
        case SCRIPT_TYPES.GLOBAL:
            state.updateExtensionSettings({ regex: scripts });
            bumpRegexVersion();
            break;
        case SCRIPT_TYPES.SCOPED: {
            if (state.this_chid !== undefined && state.characters[state.this_chid]) {
                const chars = [...state.characters];
                const ch = structuredClone(chars[state.this_chid]);
                if (!ch.data) {
                    ch.data = {
                        name: ch.name,
                        description: ch.description,
                        personality: ch.personality,
                        scenario: ch.scenario,
                        first_mes: ch.first_mes,
                        mes_example: ch.mes_example,
                        creator_notes: ch.creatorcomment || '',
                        system_prompt: '',
                        post_history_instructions: '',
                        alternate_greetings: [],
                        tags: ch.tags || [],
                        creator: '',
                        character_version: '',
                        extensions: {},
                    };
                }
                ch.data.extensions = { ...ch.data.extensions, regex_scripts: scripts as any };
                chars[state.this_chid] = ch;
                state.patchState({ characters: chars });
                bumpRegexVersion();
            }
            break;
        }
        case SCRIPT_TYPES.PRESET: {
            const ext = { ...state.oai_settings?.extensions, regex_scripts: scripts };
            state.updateOaiSettings({ extensions: ext });
            bumpRegexVersion();
            break;
        }
    }
}

function filterTrimStrings(rawString: string, trimStrings: string[] | undefined, characterOverride?: string): string {
    if (!Array.isArray(trimStrings) || trimStrings.length === 0) {
        return rawString;
    }
    let result = rawString;
    for (const trimStr of trimStrings) {
        if (!trimStr) continue;
        const sub = substituteParams(trimStr, { name2Override: characterOverride });
        if (sub) {
            result = result.replaceAll(sub, '');
        }
    }
    return result;
}

export function runRegexScript(
    regexScript: RegexScriptItem,
    rawString: string,
    { characterOverride }: { characterOverride?: string } = {},
): string {
    if (!regexScript || regexScript.disabled || !regexScript.findRegex || !rawString) {
        return rawString;
    }

    let regexSource: string;
    switch (Number(regexScript.substituteRegex ?? 0)) {
        case substitute_find_regex.RAW:
            regexSource = substituteParamsExtended(regexScript.findRegex);
            break;
        case substitute_find_regex.ESCAPED:
            regexSource = substituteParamsExtended(regexScript.findRegex, {}, sanitizeRegexMacro);
            break;
        default:
            regexSource = regexScript.findRegex;
            break;
    }

    const compiled = RegexProvider.instance.get(regexSource);
    if (!compiled) {
        return rawString;
    }

    return rawString.replace(compiled, (...args: any[]) => {
        const template = (regexScript.replaceString ?? '').replace(/\{\{match\}\}/gi, '$0');
        const replaced = template.replace(/\$(\d+)|\$<([^>]+)>/g, (_, num?: string, groupName?: string) => {
            let matched: string | undefined;
            if (num !== undefined) {
                matched = args[Number(num)];
            } else if (groupName) {
                const groups = args[args.length - 1];
                if (groups && typeof groups === 'object') {
                    matched = groups[groupName];
                }
            }
            if (!matched) return '';
            return filterTrimStrings(matched, regexScript.trimStrings, characterOverride);
        });
        return substituteParams(replaced);
    });
}

export function getRegexedString(
    rawString: string,
    placement: number,
    { characterOverride, isMarkdown, isPrompt, isEdit, depth }: RegexParams = {},
): string {
    if (typeof rawString !== 'string') {
        return '';
    }
    const disabled = useAppStore.getState().extension_settings?.disabledExtensions;
    if ((Array.isArray(disabled) && disabled.includes('regex')) || !rawString || placement === undefined) {
        return rawString;
    }

    const scripts = getRegexScripts({ allowedOnly: true });
    if (scripts.length === 0) {
        return rawString;
    }

    let finalString = rawString;
    for (const script of scripts) {
        if (!script || script.disabled) continue;

        const matchesMode =
            (script.markdownOnly && isMarkdown) ||
            (script.promptOnly && isPrompt) ||
            (!script.markdownOnly && !script.promptOnly && !isMarkdown && !isPrompt);

        if (!matchesMode) continue;
        if (isEdit && !script.runOnEdit) continue;

        if (typeof depth === 'number') {
            if (script.minDepth !== null && script.minDepth !== undefined && !Number.isNaN(script.minDepth)) {
                if (script.minDepth >= -1 && depth < script.minDepth) continue;
            }
            if (script.maxDepth !== null && script.maxDepth !== undefined && !Number.isNaN(script.maxDepth)) {
                if (script.maxDepth >= 0 && depth > script.maxDepth) continue;
            }
        }

        if (Array.isArray(script.placement) && script.placement.includes(placement)) {
            finalString = runRegexScript(script, finalString, { characterOverride });
        }
    }

    return finalString;
}
