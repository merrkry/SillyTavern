import type { ChatMessage, WorldInfoBook, WorldInfoEntry } from '../../shared/types.js';
import { useAppStore } from '../stores/useAppStore.js';
import { apiPost } from './api.js';
import { event_types, eventSource } from './events.js';
import { substituteParams } from './macros.js';
import { getRegexedString, regex_placement } from './regex.js';
import { getTokenCountBatchAsync, guesstimate } from './tokenizers.js';

export const DEFAULT_DEPTH = 4;
export const DEFAULT_WEIGHT = 100;
export const METADATA_KEY = 'world_info';
export const SORT_ORDER_KEY = 'world_info_sort_order';
export const MAX_SCAN_DEPTH = 1000;

export const world_info_insertion_strategy = {
    evenly: 0,
    character_first: 1,
    global_first: 2,
} as const;

export const world_info_logic = {
    AND_ANY: 0,
    NOT_ALL: 1,
    NOT_ANY: 2,
    AND_ALL: 3,
} as const;

export const scan_state = {
    NONE: 0,
    INITIAL: 1,
    RECURSION: 2,
    MIN_ACTIVATIONS: 3,
} as const;

export const world_info_position = {
    before: 0,
    after: 1,
    ANTop: 2,
    ANBottom: 3,
    atDepth: 4,
    EMTop: 5,
    EMBottom: 6,
    outlet: 7,
} as const;

export const wi_anchor_position = {
    before: 0,
    after: 1,
} as const;

// Reactive settings state mirrored for compat exports
export let world_info_depth = 2;
export let world_info_min_activations = 0;
export let world_info_min_activations_depth_max = 0;
export let world_info_budget = 25;
export let world_info_include_names = true;
export let world_info_recursive = false;
export let world_info_overflow_alert = false;
export let world_info_case_sensitive = false;
export let world_info_match_whole_words = true;
export let world_info_use_group_scoring = false;
export let world_info_character_strategy: number = world_info_insertion_strategy.character_first;
export let world_info_budget_cap = 0;
export let world_info_max_recursion_steps = 0;

// Bounded compiled regex cache for World Info keyword patterns
const MAX_WI_REGEX_CACHE = 2000;
const wiRegexCache = new Map<string, RegExp | null>();

export function parseRegexFromString(input: string): RegExp | null {
    if (!input || typeof input !== 'string') {
        return null;
    }
    if (wiRegexCache.has(input)) {
        const hit = wiRegexCache.get(input) ?? null;
        wiRegexCache.delete(input);
        wiRegexCache.set(input, hit);
        if (hit && (hit.global || hit.sticky)) {
            hit.lastIndex = 0;
        }
        return hit;
    }

    let compiled: RegExp | null = null;
    const match = input.match(/^\/([\w\W]+?)\/([gimsuy]*)$/);
    if (match) {
        try {
            compiled = new RegExp(match[1], match[2]);
        } catch {
            compiled = null;
        }
    }

    if (wiRegexCache.size >= MAX_WI_REGEX_CACHE) {
        const oldest = wiRegexCache.keys().next().value;
        if (oldest !== undefined) {
            wiRegexCache.delete(oldest);
        }
    }
    wiRegexCache.set(input, compiled);
    return compiled;
}

export function splitKeywordsAndRegexes(str: string): string[] {
    if (!str || typeof str !== 'string') return [];
    const results: string[] = [];
    let current = '';
    let inRegex = false;
    let escaped = false;

    for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (escaped) {
            current += ch;
            escaped = false;
            continue;
        }
        if (ch === '\\') {
            current += ch;
            escaped = true;
            continue;
        }
        if (ch === '/' && !inRegex && current.trim() === '') {
            inRegex = true;
            current += ch;
            continue;
        }
        if (ch === '/' && inRegex) {
            inRegex = false;
            current += ch;
            continue;
        }
        if (ch === ',' && !inRegex) {
            const trimmed = current.trim();
            if (trimmed) results.push(trimmed);
            current = '';
            continue;
        }
        current += ch;
    }
    const last = current.trim();
    if (last) results.push(last);
    return results;
}

export const newWorldInfoEntryDefinition: Record<string, { default: any; type: string }> = {
    uid: { default: 0, type: 'number' },
    key: { default: [], type: 'array' },
    keysecondary: { default: [], type: 'array' },
    comment: { default: '', type: 'string' },
    content: { default: '', type: 'string' },
    constant: { default: false, type: 'boolean' },
    vectorized: { default: false, type: 'boolean' },
    selective: { default: true, type: 'boolean' },
    selectiveLogic: { default: world_info_logic.AND_ANY, type: 'number' },
    addMemo: { default: true, type: 'boolean' },
    order: { default: 100, type: 'number' },
    position: { default: world_info_position.before, type: 'number' },
    disable: { default: false, type: 'boolean' },
    ignoreBudget: { default: false, type: 'boolean' },
    excludeRecursion: { default: false, type: 'boolean' },
    preventRecursion: { default: false, type: 'boolean' },
    delayUntilRecursion: { default: false, type: 'boolean' },
    probability: { default: 100, type: 'number' },
    useProbability: { default: true, type: 'boolean' },
    depth: { default: DEFAULT_DEPTH, type: 'number' },
    group: { default: '', type: 'string' },
    groupOverride: { default: false, type: 'boolean' },
    groupWeight: { default: DEFAULT_WEIGHT, type: 'number' },
    scanDepth: { default: null, type: 'number' },
    caseSensitive: { default: null, type: 'boolean' },
    matchWholeWords: { default: null, type: 'boolean' },
    useGroupScoring: { default: null, type: 'boolean' },
    automationId: { default: '', type: 'string' },
    role: { default: null, type: 'number' },
    sticky: { default: 0, type: 'number' },
    cooldown: { default: 0, type: 'number' },
    delay: { default: 0, type: 'number' },
    triggers: { default: [], type: 'array' },
    displayIndex: { default: 0, type: 'number' },
    outletName: { default: '', type: 'string' },
};

export function newWorldInfoEntryTemplate(): WorldInfoEntry {
    return {
        uid: 0,
        key: [],
        keysecondary: [],
        comment: '',
        content: '',
        constant: false,
        vectorized: false,
        selective: true,
        selectiveLogic: world_info_logic.AND_ANY,
        addMemo: true,
        order: 100,
        position: world_info_position.before,
        disable: false,
        ignoreBudget: false,
        excludeRecursion: false,
        preventRecursion: false,
        delayUntilRecursion: false,
        probability: 100,
        useProbability: true,
        depth: DEFAULT_DEPTH,
        group: '',
        groupOverride: false,
        groupWeight: DEFAULT_WEIGHT,
        scanDepth: null,
        caseSensitive: null,
        matchWholeWords: null,
        useGroupScoring: null,
        automationId: '',
        role: null,
        sticky: 0,
        cooldown: 0,
        delay: 0,
        triggers: [],
        displayIndex: 0,
        outletName: '',
    };
}

export function getFreeWorldEntryUid(data: WorldInfoBook): number {
    if (!data || !data.entries || typeof data.entries !== 'object') {
        return 0;
    }
    const used = new Set(
        Object.values(data.entries)
            .map((e) => Number(e?.uid))
            .filter((n) => Number.isFinite(n)),
    );
    let uid = 0;
    while (used.has(uid)) {
        uid++;
    }
    return uid;
}

export function createWorldInfoEntry(
    _name: string | null,
    data: WorldInfoBook,
    props?: Partial<WorldInfoEntry>,
): WorldInfoEntry {
    if (!data.entries || typeof data.entries !== 'object') {
        data.entries = {};
    }
    const uid = props?.uid !== undefined ? Number(props.uid) : getFreeWorldEntryUid(data);
    const entry: WorldInfoEntry = {
        ...newWorldInfoEntryTemplate(),
        ...props,
        uid,
        displayIndex: props?.displayIndex ?? Object.keys(data.entries).length,
    };
    data.entries[uid] = entry;
    return entry;
}

export async function deleteWorldInfoEntry(
    data: WorldInfoBook,
    uid: number | string,
    _options?: { silent?: boolean },
): Promise<boolean> {
    if (!data?.entries) return false;
    if (uid in data.entries) {
        delete data.entries[uid];
        return true;
    }
    const numKey = Number(uid);
    if (numKey in data.entries) {
        delete data.entries[numKey];
        return true;
    }
    return false;
}

export function duplicateWorldInfoEntry(
    name: string | null,
    data: WorldInfoBook,
    uid: number | string,
): WorldInfoEntry | null {
    const existing = data?.entries?.[uid] ?? data?.entries?.[Number(uid)];
    if (!existing) return null;
    const cloned = structuredClone(existing);
    const nextUid = getFreeWorldEntryUid(data);
    cloned.uid = nextUid;
    cloned.displayIndex = Object.keys(data.entries).length;
    return createWorldInfoEntry(name, data, cloned);
}

const pendingSaves = new Map<string, ReturnType<typeof setTimeout>>();

export async function loadWorldInfo(name: string): Promise<WorldInfoBook | null> {
    if (!name) return null;
    const cache = useAppStore.getState().worldBooksCache;
    if (cache[name]) {
        // Return a live clone preserving all arbitrary properties (including extra & uid 1000001)
        return structuredClone(cache[name]);
    }

    try {
        const data = await apiPost<WorldInfoBook>('/api/worldinfo/get', { name });
        if (!data || typeof data !== 'object') {
            return null;
        }
        if (!data.entries || typeof data.entries !== 'object') {
            data.entries = {};
        }
        const nextCache = { ...useAppStore.getState().worldBooksCache, [name]: structuredClone(data) };
        useAppStore.getState().patchState({ worldBooksCache: nextCache });
        return data;
    } catch (err) {
        console.error(`Failed to load World Info "${name}":`, err);
        return null;
    }
}

async function performSaveWorldInfo(name: string, data: WorldInfoBook): Promise<void> {
    // Preserve every arbitrary property on book and entries (e.g. JS-Slash-Runner extra & uid 1000001)
    const snapshot = structuredClone(data);
    if (!snapshot.entries || typeof snapshot.entries !== 'object') {
        snapshot.entries = {};
    }
    await apiPost('/api/worldinfo/edit', { name, data: snapshot });
    const state = useAppStore.getState();
    const nextCache = { ...state.worldBooksCache, [name]: snapshot };
    const nextNames = state.world_names.includes(name)
        ? state.world_names
        : [...state.world_names, name].toSorted((a, b) => a.localeCompare(b));
    state.patchState({ worldBooksCache: nextCache, world_names: nextNames });
    await eventSource.emit(event_types.WORLDINFO_UPDATED, name, snapshot);
}

export async function saveWorldInfo(name: string, data: WorldInfoBook, immediately = false): Promise<void> {
    if (!name || !data) return;

    const existingTimer = pendingSaves.get(name);
    if (existingTimer) {
        clearTimeout(existingTimer);
        pendingSaves.delete(name);
    }

    // Update local cache immediately so subsequent reads see latest mutations
    const snapshot = structuredClone(data);
    const state = useAppStore.getState();
    state.patchState({
        worldBooksCache: { ...state.worldBooksCache, [name]: snapshot },
    });

    if (immediately) {
        await performSaveWorldInfo(name, snapshot);
        return;
    }

    await new Promise<void>((resolve) => {
        const timer = setTimeout(async () => {
            pendingSaves.delete(name);
            try {
                await performSaveWorldInfo(name, snapshot);
            } catch (err) {
                console.error(`Failed to save World Info "${name}":`, err);
            }
            resolve();
        }, 300);
        pendingSaves.set(name, timer);
    });
}

export async function createNewWorldInfo(name: string, { interactive = false } = {}): Promise<boolean> {
    void interactive;
    const trimmed = name?.trim();
    if (!trimmed) return false;
    const emptyBook: WorldInfoBook = { entries: {} };
    await saveWorldInfo(trimmed, emptyBook, true);
    await updateWorldInfoList();
    return true;
}

export async function deleteWorldInfo(name: string): Promise<boolean> {
    if (!name) return false;
    try {
        await apiPost('/api/worldinfo/delete', { name });
        const state = useAppStore.getState();
        const nextCache = { ...state.worldBooksCache };
        delete nextCache[name];
        const nextNames = state.world_names.filter((n) => n !== name);
        const nextSelected = state.selected_world_info.filter((n) => n !== name);
        state.patchState({
            worldBooksCache: nextCache,
            world_names: nextNames,
            selected_world_info: nextSelected,
        });
        return true;
    } catch (err) {
        console.error(`Failed to delete World Info "${name}":`, err);
        return false;
    }
}

export async function updateWorldInfoList(): Promise<string[]> {
    try {
        const list = await apiPost<Array<{ file_id?: string; name?: string }>>('/api/worldinfo/list', {});
        const names = Array.isArray(list)
            ? list
                  .map((item) => item?.file_id || item?.name || '')
                  .filter(Boolean)
                  .toSorted((a, b) => a.localeCompare(b))
            : [];
        useAppStore.getState().patchState({ world_names: names });
        return names;
    } catch (err) {
        console.error('Failed to update World Info list:', err);
        return useAppStore.getState().world_names;
    }
}

export function getWorldInfoSettings(): Record<string, any> {
    return {
        world_info_depth,
        world_info_min_activations,
        world_info_min_activations_depth_max,
        world_info_budget,
        world_info_include_names,
        world_info_recursive,
        world_info_overflow_alert,
        world_info_case_sensitive,
        world_info_match_whole_words,
        world_info_use_group_scoring,
        world_info_character_strategy,
        world_info_budget_cap,
        world_info_max_recursion_steps,
    };
}

export function updateWorldInfoSettings(settings: Record<string, any> = {}): void {
    if (settings.world_info_depth !== undefined) world_info_depth = Number(settings.world_info_depth);
    if (settings.world_info_min_activations !== undefined)
        world_info_min_activations = Number(settings.world_info_min_activations);
    if (settings.world_info_min_activations_depth_max !== undefined)
        world_info_min_activations_depth_max = Number(settings.world_info_min_activations_depth_max);
    if (settings.world_info_budget !== undefined) world_info_budget = Number(settings.world_info_budget);
    if (settings.world_info_include_names !== undefined)
        world_info_include_names = Boolean(settings.world_info_include_names);
    if (settings.world_info_recursive !== undefined) world_info_recursive = Boolean(settings.world_info_recursive);
    if (settings.world_info_overflow_alert !== undefined)
        world_info_overflow_alert = Boolean(settings.world_info_overflow_alert);
    if (settings.world_info_case_sensitive !== undefined)
        world_info_case_sensitive = Boolean(settings.world_info_case_sensitive);
    if (settings.world_info_match_whole_words !== undefined)
        world_info_match_whole_words = Boolean(settings.world_info_match_whole_words);
    if (settings.world_info_use_group_scoring !== undefined)
        world_info_use_group_scoring = Boolean(settings.world_info_use_group_scoring);
    if (settings.world_info_character_strategy !== undefined)
        world_info_character_strategy = Number(settings.world_info_character_strategy);
    if (settings.world_info_budget_cap !== undefined) world_info_budget_cap = Number(settings.world_info_budget_cap);
    if (settings.world_info_max_recursion_steps !== undefined)
        world_info_max_recursion_steps = Number(settings.world_info_max_recursion_steps);
}

export function setWorldInfoSettings(settings: Record<string, any>, data?: Record<string, any>): void {
    updateWorldInfoSettings(settings || {});
    if (data?.world_info && typeof data.world_info === 'object') {
        const selected = Array.isArray(data.world_info.globalSelect) ? [...data.world_info.globalSelect] : [];
        useAppStore.getState().patchState({
            world_info: data.world_info,
            selected_world_info: selected,
        });
    }
}

export function convertCharacterBook(name: string, book: Record<string, any>): WorldInfoBook {
    const entries: Record<number, WorldInfoEntry> = {};
    const rawEntries: any[] = Array.isArray(book?.entries)
        ? book.entries
        : book?.entries && typeof book.entries === 'object'
          ? Object.values(book.entries)
          : [];

    for (let i = 0; i < rawEntries.length; i++) {
        const item = rawEntries[i];
        if (!item || typeof item !== 'object') continue;
        const ext = (item.extensions && typeof item.extensions === 'object' ? item.extensions : {}) as Record<
            string,
            any
        >;
        const uid = typeof item.id === 'number' ? item.id : typeof item.uid === 'number' ? item.uid : i;

        const mappedPosition =
            typeof ext.position === 'number'
                ? ext.position
                : item.position === 'after_char'
                  ? world_info_position.after
                  : typeof item.position === 'number'
                    ? item.position
                    : world_info_position.before;

        const entry: WorldInfoEntry = {
            ...newWorldInfoEntryTemplate(),
            // Preserve any unknown fields / extra metadata on the entry
            ...(item.extra ? { extra: structuredClone(item.extra) } : {}),
            uid,
            key: Array.isArray(item.keys) ? [...item.keys] : Array.isArray(item.key) ? [...item.key] : [],
            keysecondary: Array.isArray(item.secondary_keys)
                ? [...item.secondary_keys]
                : Array.isArray(item.keysecondary)
                  ? [...item.keysecondary]
                  : [],
            comment: String(item.comment ?? item.name ?? ''),
            content: String(item.content ?? ''),
            constant: Boolean(item.constant),
            vectorized: Boolean(ext.vectorized ?? item.vectorized ?? false),
            selective: item.selective !== undefined ? Boolean(item.selective) : true,
            selectiveLogic: Number(ext.selectiveLogic ?? item.selectiveLogic ?? world_info_logic.AND_ANY),
            addMemo: Boolean(item.comment ?? item.name),
            order: Number(item.insertion_order ?? item.order ?? 100),
            position: mappedPosition,
            disable: item.enabled !== undefined ? !item.enabled : Boolean(item.disable),
            ignoreBudget: Boolean(ext.ignore_budget ?? item.ignoreBudget ?? false),
            excludeRecursion: Boolean(ext.exclude_recursion ?? item.excludeRecursion ?? false),
            preventRecursion: Boolean(ext.prevent_recursion ?? item.preventRecursion ?? false),
            delayUntilRecursion: ext.delay_until_recursion ?? item.delayUntilRecursion ?? false,
            probability: Number(ext.probability ?? item.probability ?? 100),
            useProbability: ext.useProbability !== undefined ? Boolean(ext.useProbability) : true,
            depth: Number(ext.depth ?? item.depth ?? DEFAULT_DEPTH),
            group: String(ext.group ?? item.group ?? ''),
            groupOverride: Boolean(ext.group_override ?? item.groupOverride ?? false),
            groupWeight: Number(ext.group_weight ?? item.groupWeight ?? DEFAULT_WEIGHT),
            scanDepth: ext.scan_depth ?? item.scanDepth ?? null,
            caseSensitive: ext.case_sensitive ?? item.caseSensitive ?? null,
            matchWholeWords: ext.match_whole_words ?? item.matchWholeWords ?? null,
            useGroupScoring: ext.use_group_scoring ?? item.useGroupScoring ?? null,
            automationId: String(ext.automation_id ?? item.automationId ?? ''),
            role: ext.role ?? item.role ?? null,
            sticky: ext.sticky ?? item.sticky ?? 0,
            cooldown: ext.cooldown ?? item.cooldown ?? 0,
            delay: ext.delay ?? item.delay ?? 0,
            triggers: Array.isArray(ext.triggers)
                ? [...ext.triggers]
                : Array.isArray(item.triggers)
                  ? [...item.triggers]
                  : [],
            displayIndex: Number(ext.display_index ?? item.displayIndex ?? i),
            outletName: String(ext.outlet_name ?? item.outletName ?? ''),
        };

        entries[uid] = entry;
    }

    return {
        entries,
        ...(book?.extensions ? { extensions: structuredClone(book.extensions) } : {}),
        ...(name ? { name } : {}),
    };
}

function escapeRegexLiteral(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchSingleKeyword(
    haystack: string,
    rawKey: string,
    caseSensitive: boolean,
    matchWholeWords: boolean,
): boolean {
    if (!rawKey) return false;
    const substituted = substituteParams(rawKey).trim();
    if (!substituted) return false;

    const regex = parseRegexFromString(substituted);
    if (regex) {
        return regex.test(haystack);
    }

    if (matchWholeWords) {
        const escaped = escapeRegexLiteral(substituted);
        const flags = caseSensitive ? '' : 'i';
        const wordRe = new RegExp(`(?:^|\\W)${escaped}(?:$|\\W)`, flags);
        return wordRe.test(haystack);
    }

    if (caseSensitive) {
        return haystack.includes(substituted);
    }
    return haystack.toLowerCase().includes(substituted.toLowerCase());
}

function entryMatchesBuffer(entry: WorldInfoEntry, haystack: string): boolean {
    const keys = Array.isArray(entry.key) ? entry.key.filter(Boolean) : [];
    if (keys.length === 0) return false;

    const caseSensitive = entry.caseSensitive ?? world_info_case_sensitive;
    const matchWholeWords = entry.matchWholeWords ?? world_info_match_whole_words;

    const primaryHit = keys.some((k) => matchSingleKeyword(haystack, k, caseSensitive, matchWholeWords));
    if (!primaryHit) return false;

    const secondary = Array.isArray(entry.keysecondary) ? entry.keysecondary.filter(Boolean) : [];
    if (!entry.selective || secondary.length === 0) {
        return true;
    }

    const secMatches = secondary.map((k) => matchSingleKeyword(haystack, k, caseSensitive, matchWholeWords));
    switch (entry.selectiveLogic) {
        case world_info_logic.AND_ANY:
            return secMatches.some(Boolean);
        case world_info_logic.AND_ALL:
            return secMatches.every(Boolean);
        case world_info_logic.NOT_ALL:
            return !secMatches.every(Boolean);
        case world_info_logic.NOT_ANY:
            return !secMatches.some(Boolean);
        default:
            return secMatches.some(Boolean);
    }
}

export async function getSortedEntries(): Promise<Array<WorldInfoEntry & { world: string }>> {
    const state = useAppStore.getState();
    const bookNames = new Set<string>();

    // Global books
    const globalNames = Array.isArray(state.selected_world_info) ? state.selected_world_info : [];
    for (const n of globalNames) {
        if (n) bookNames.add(n);
    }

    // Character primary + auxiliary books
    const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    const primaryWorld = ch?.data?.extensions?.world;
    if (typeof primaryWorld === 'string' && primaryWorld) {
        bookNames.add(primaryWorld);
    }

    const charLore: Array<{ name?: string; extraBooks?: string[] }> = Array.isArray(state.world_info?.charLore)
        ? state.world_info.charLore
        : [];
    if (ch?.avatar) {
        const keyName = ch.avatar.replace(/\.png$/i, '');
        const found = charLore.find((x) => x?.name === keyName || x?.name === ch.avatar);
        if (found && Array.isArray(found.extraBooks)) {
            for (const b of found.extraBooks) {
                if (b) bookNames.add(b);
            }
        }
    }

    // Chat-bound book
    const chatBook = state.chat_metadata?.[METADATA_KEY];
    if (typeof chatBook === 'string' && chatBook) {
        bookNames.add(chatBook);
    }

    // Persona-bound book
    const personaBook = state.power_user?.persona_description_lorebook;
    if (typeof personaBook === 'string' && personaBook) {
        bookNames.add(personaBook);
    }

    const namesList = Array.from(bookNames);
    if (namesList.length === 0) return [];

    const books = await Promise.all(namesList.map(async (name) => ({ name, data: await loadWorldInfo(name) })));
    const allEntries: Array<WorldInfoEntry & { world: string }> = [];

    for (const { name, data } of books) {
        if (!data?.entries) continue;
        for (const entry of Object.values(data.entries)) {
            if (!entry || entry.disable) continue;
            // Skip reserved non-prompt script storage entries (e.g., JS-Slash-Runner uid 1000001) if disabled/empty
            if (!entry.content && !entry.constant && (!entry.key || entry.key.length === 0)) continue;
            allEntries.push({ ...entry, world: name });
        }
    }

    allEntries.sort((a, b) => (Number(b.order) || 0) - (Number(a.order) || 0));
    return allEntries;
}

export interface WorldInfoDepthEntry {
    depth: number;
    entries: string[];
    role: number;
}

export interface WorldInfoEMEntry {
    position: number;
    content: string;
}

export interface CheckWorldInfoResult {
    worldInfoBefore: string;
    worldInfoAfter: string;
    EMEntries: WorldInfoEMEntry[];
    WIDepthEntries: WorldInfoDepthEntry[];
    ANBeforeEntries: string[];
    ANAfterEntries: string[];
    outletEntries: Record<string, string>;
    allActivatedEntries: Set<WorldInfoEntry>;
}

export async function checkWorldInfo(
    chat: Array<ChatMessage | string>,
    maxContext: number,
    isDryRun = false,
    globalScanData?: Record<string, any>,
): Promise<CheckWorldInfoResult> {
    const empty: CheckWorldInfoResult = {
        worldInfoBefore: '',
        worldInfoAfter: '',
        EMEntries: [],
        WIDepthEntries: [],
        ANBeforeEntries: [],
        ANAfterEntries: [],
        outletEntries: {},
        allActivatedEntries: new Set<WorldInfoEntry>(),
    };

    const entries = await getSortedEntries();
    if (entries.length === 0) {
        return empty;
    }

    const messageStrings = (Array.isArray(chat) ? chat : []).map((m) => {
        if (typeof m === 'string') return m;
        const text = m?.mes ?? '';
        return world_info_include_names && m?.name ? `${m.name}: ${text}` : text;
    });

    const extraScanText = [
        globalScanData?.personaDescription,
        globalScanData?.characterDescription,
        globalScanData?.characterPersonality,
        globalScanData?.scenario,
    ]
        .filter((s) => typeof s === 'string' && s.length > 0)
        .join('\n');

    const getScanBuffer = (depth: number): string => {
        const clamped = Math.max(0, Math.min(depth, MAX_SCAN_DEPTH));
        const slice = clamped === 0 ? [] : messageStrings.slice(-clamped);
        return extraScanText ? `${extraScanText}\n${slice.join('\n')}` : slice.join('\n');
    };

    const defaultBuffer = getScanBuffer(world_info_depth);
    const activatedMap = new Map<string, WorldInfoEntry & { world: string; resolvedContent: string }>();

    const tryActivate = (entry: WorldInfoEntry & { world: string }, buffer: string, isRecursion: boolean) => {
        const entryKey = `${entry.world}:${entry.uid}`;
        if (activatedMap.has(entryKey)) return false;
        if (isRecursion && entry.excludeRecursion) return false;
        if (!isRecursion && entry.delayUntilRecursion) return false;

        let matched = false;
        if (entry.constant && !isRecursion) {
            matched = true;
        } else {
            const scanBuf =
                !isRecursion && typeof entry.scanDepth === 'number' && entry.scanDepth >= 0
                    ? getScanBuffer(entry.scanDepth)
                    : buffer;
            matched = entryMatchesBuffer(entry, scanBuf);
        }

        if (!matched) return false;

        // Probability check (skipped on dry runs? ST still respects probability unless 100)
        if (entry.useProbability && typeof entry.probability === 'number' && entry.probability < 100) {
            if (!isDryRun && Math.random() * 100 >= entry.probability) {
                return false;
            }
        }

        const rawContent = substituteParams(entry.content || '');
        const resolvedContent = getRegexedString(rawContent, regex_placement.WORLD_INFO, { isPrompt: true });
        activatedMap.set(entryKey, { ...entry, resolvedContent });
        return true;
    };

    // Pass 1: initial scan
    for (const entry of entries) {
        tryActivate(entry, defaultBuffer, false);
    }

    // Pass 2..N: recursion scan
    if (world_info_recursive && activatedMap.size > 0) {
        const maxSteps = world_info_max_recursion_steps > 0 ? world_info_max_recursion_steps : 3;
        let newlyAdded = Array.from(activatedMap.values()).filter((e) => !e.preventRecursion);
        for (let step = 0; step < maxSteps && newlyAdded.length > 0; step++) {
            const recursionBuffer = newlyAdded.map((e) => e.resolvedContent).join('\n');
            const nextAdded: Array<WorldInfoEntry & { world: string; resolvedContent: string }> = [];
            for (const entry of entries) {
                if (tryActivate(entry, recursionBuffer, true)) {
                    const added = activatedMap.get(`${entry.world}:${entry.uid}`);
                    if (added && !added.preventRecursion) {
                        nextAdded.push(added);
                    }
                }
            }
            newlyAdded = nextAdded;
        }
    }

    const activatedList = Array.from(activatedMap.values());
    if (activatedList.length === 0) {
        return empty;
    }

    // Apply token budget via single batch count call
    const percentBudget = Math.floor((Math.max(1024, maxContext || 8192) * (world_info_budget || 25)) / 100);
    const tokenBudget = world_info_budget_cap > 0 ? Math.min(percentBudget, world_info_budget_cap) : percentBudget;

    const tokenCounts = await getTokenCountBatchAsync(activatedList.map((e) => e.resolvedContent));

    let usedTokens = 0;
    const kept: Array<WorldInfoEntry & { world: string; resolvedContent: string }> = [];
    for (let i = 0; i < activatedList.length; i++) {
        const entry = activatedList[i];
        const cost = tokenCounts[i] ?? guesstimate(entry.resolvedContent);
        if (!entry.ignoreBudget && tokenBudget > 0 && usedTokens + cost > tokenBudget) {
            continue;
        }
        usedTokens += cost;
        kept.push(entry);
    }

    // Bucket into positions (sorted ascending by order for deterministic output)
    kept.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));

    const beforeParts: string[] = [];
    const afterParts: string[] = [];
    const EMEntries: WorldInfoEMEntry[] = [];
    const ANBeforeEntries: string[] = [];
    const ANAfterEntries: string[] = [];
    const depthBuckets = new Map<string, WorldInfoDepthEntry>();
    const outletEntries: Record<string, string> = {};

    for (const entry of kept) {
        const text = entry.resolvedContent;
        if (!text) continue;
        switch (entry.position) {
            case world_info_position.before:
                beforeParts.push(text);
                break;
            case world_info_position.after:
                afterParts.push(text);
                break;
            case world_info_position.ANTop:
                ANBeforeEntries.push(text);
                break;
            case world_info_position.ANBottom:
                ANAfterEntries.push(text);
                break;
            case world_info_position.EMTop:
                EMEntries.push({ position: wi_anchor_position.before, content: text });
                break;
            case world_info_position.EMBottom:
                EMEntries.push({ position: wi_anchor_position.after, content: text });
                break;
            case world_info_position.atDepth: {
                const depth = typeof entry.depth === 'number' ? entry.depth : DEFAULT_DEPTH;
                const role = typeof entry.role === 'number' ? entry.role : 0;
                const key = `${depth}:${role}`;
                let bucket = depthBuckets.get(key);
                if (!bucket) {
                    bucket = { depth, role, entries: [] };
                    depthBuckets.set(key, bucket);
                }
                bucket.entries.push(text);
                break;
            }
            case world_info_position.outlet: {
                const outletName = entry.outletName || '';
                if (outletName) {
                    outletEntries[outletName] = outletEntries[outletName]
                        ? `${outletEntries[outletName]}\n${text}`
                        : text;
                }
                break;
            }
            default:
                beforeParts.push(text);
                break;
        }
    }

    const allActivatedEntries = new Set<WorldInfoEntry>(kept);
    if (!isDryRun) {
        await eventSource.emit(event_types.WORLDINFO_SCAN_DONE, Array.from(allActivatedEntries));
    }

    return {
        worldInfoBefore: beforeParts.join('\n'),
        worldInfoAfter: afterParts.join('\n'),
        EMEntries,
        WIDepthEntries: Array.from(depthBuckets.values()),
        ANBeforeEntries,
        ANAfterEntries,
        outletEntries,
        allActivatedEntries,
    };
}

export interface WIPromptResult {
    worldInfoString: string;
    worldInfoBefore: string;
    worldInfoAfter: string;
    worldInfoExamples: WorldInfoEMEntry[];
    worldInfoDepth: WorldInfoDepthEntry[];
    anBefore: string[];
    anAfter: string[];
    outletEntries: Record<string, string>;
    allActivatedEntries: Set<WorldInfoEntry>;
}

export async function getWorldInfoPrompt(
    chat: Array<ChatMessage | string>,
    maxContext: number,
    isDryRun = false,
    globalScanData?: Record<string, any>,
): Promise<WIPromptResult> {
    const activated = await checkWorldInfo(chat, maxContext, isDryRun, globalScanData);
    const worldInfoBefore = activated.worldInfoBefore;
    const worldInfoAfter = activated.worldInfoAfter;
    const worldInfoString =
        worldInfoBefore && worldInfoAfter ? `${worldInfoBefore}\n${worldInfoAfter}` : worldInfoBefore || worldInfoAfter;

    if (!isDryRun && activated.allActivatedEntries.size > 0) {
        await eventSource.emit(event_types.WORLD_INFO_ACTIVATED, Array.from(activated.allActivatedEntries));
    }

    return {
        worldInfoString,
        worldInfoBefore,
        worldInfoAfter,
        worldInfoExamples: activated.EMEntries,
        worldInfoDepth: activated.WIDepthEntries,
        anBefore: activated.ANBeforeEntries,
        anAfter: activated.ANAfterEntries,
        outletEntries: activated.outletEntries,
        allActivatedEntries: activated.allActivatedEntries,
    };
}

export function setWorldInfoButtonClass(): void {
    // React derives active World Info badge styling directly from Zustand state.
}

export function reloadEditor(_name?: string, _loadIfNotSelected?: boolean): void {
    // React World Info drawer automatically re-renders from Zustand cache updates.
}
