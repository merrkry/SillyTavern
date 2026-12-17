import type { WorldInfoBook, WorldInfoEntry } from '../../../shared/types.js';
import { saveCharacterDebounced, saveMetadataDebounced, saveSettingsDebounced } from '../../services/runtime.js';
import {
    checkWorldInfo,
    convertCharacterBook,
    createNewWorldInfo,
    createWorldInfoEntry,
    DEFAULT_DEPTH,
    DEFAULT_WEIGHT,
    deleteWorldInfo,
    deleteWorldInfoEntry,
    duplicateWorldInfoEntry,
    getFreeWorldEntryUid,
    getSortedEntries,
    getWorldInfoPrompt,
    getWorldInfoSettings,
    loadWorldInfo,
    MAX_SCAN_DEPTH,
    METADATA_KEY,
    newWorldInfoEntryDefinition,
    newWorldInfoEntryTemplate,
    parseRegexFromString,
    reloadEditor,
    SORT_ORDER_KEY,
    saveWorldInfo,
    scan_state,
    setWorldInfoButtonClass,
    setWorldInfoSettings,
    splitKeywordsAndRegexes,
    updateWorldInfoList,
    updateWorldInfoSettings,
    wi_anchor_position,
    world_info_budget,
    world_info_budget_cap,
    world_info_case_sensitive,
    world_info_character_strategy,
    world_info_depth,
    world_info_include_names,
    world_info_insertion_strategy,
    world_info_logic,
    world_info_match_whole_words,
    world_info_max_recursion_steps,
    world_info_min_activations,
    world_info_min_activations_depth_max,
    world_info_overflow_alert,
    world_info_position,
    world_info_recursive,
    world_info_use_group_scoring,
} from '../../services/world-info.js';
import { useAppStore } from '../../stores/useAppStore.js';

export let world_names: string[] = useAppStore.getState().world_names;
export let world_info: Record<string, any> = useAppStore.getState().world_info;
export let selected_world_info: string[] = useAppStore.getState().selected_world_info;
export const worldInfoCache = new Map<string, WorldInfoBook>();
export const worldInfoFilter: Record<string, any> = {};
export const originalWIDataKeyMap: Record<string, string> = {};

useAppStore.subscribe((state) => {
    world_names = state.world_names;
    world_info = state.world_info;
    selected_world_info = state.selected_world_info;
    worldInfoCache.clear();
    for (const [k, v] of Object.entries(state.worldBooksCache)) {
        worldInfoCache.set(k, v);
    }
});

export function setWIOriginalDataValue(data: Record<string, any>, key: string, value: any): void {
    if (!data) return;
    if (!data.originalData) data.originalData = {};
    data.originalData[key] = value;
}

export function deleteWIOriginalDataValue(data: Record<string, any>, key: string): void {
    if (data?.originalData) {
        delete data.originalData[key];
    }
}

export function sortWorldInfoEntries(entries: WorldInfoEntry[]): WorldInfoEntry[] {
    return [...entries].toSorted(
        (a, b) => (Number(a.displayIndex ?? a.uid) || 0) - (Number(b.displayIndex ?? b.uid) || 0),
    );
}

export function getWorldEntry(data: WorldInfoBook, uid: number | string): WorldInfoEntry | undefined {
    return data?.entries?.[uid] ?? data?.entries?.[Number(uid)];
}

export function getFreeWorldName(baseName: string): string {
    const existing = new Set(useAppStore.getState().world_names);
    if (!existing.has(baseName)) return baseName;
    for (let i = 1; i < 100000; i++) {
        const candidate = `${baseName} (${i})`;
        if (!existing.has(candidate)) return candidate;
    }
    return `${baseName}_${Date.now()}`;
}

export function assignLorebookToChat(name: string | null): void {
    const state = useAppStore.getState();
    const meta = { ...state.chat_metadata };
    if (name) {
        meta[METADATA_KEY] = name;
    } else {
        delete meta[METADATA_KEY];
    }
    state.patchState({ chat_metadata: meta });
    saveMetadataDebounced();
}

export async function charUpdatePrimaryWorld(worldName: string | null): Promise<void> {
    const state = useAppStore.getState();
    if (state.this_chid === undefined) return;
    const chars = [...state.characters];
    const ch = structuredClone(chars[state.this_chid]);
    if (!ch) return;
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
    ch.data.extensions = { ...ch.data.extensions, world: worldName || '' };
    chars[state.this_chid] = ch;
    state.patchState({ characters: chars });
    saveCharacterDebounced();
}

export async function charUpdateAddAuxWorld(worldName: string): Promise<void> {
    const state = useAppStore.getState();
    const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    if (!ch?.avatar || !worldName) return;
    const keyName = ch.avatar.replace(/\.png$/i, '');
    const wi = structuredClone(state.world_info || { globalSelect: [], charLore: [] });
    if (!Array.isArray(wi.charLore)) wi.charLore = [];
    let entry = wi.charLore.find((x: any) => x?.name === keyName);
    if (!entry) {
        entry = { name: keyName, extraBooks: [] };
        wi.charLore.push(entry);
    }
    if (!entry.extraBooks.includes(worldName)) {
        entry.extraBooks.push(worldName);
    }
    state.patchState({ world_info: wi });
    saveSettingsDebounced();
}

export async function charSetAuxWorlds(worldNames: string[]): Promise<void> {
    const state = useAppStore.getState();
    const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    if (!ch?.avatar) return;
    const keyName = ch.avatar.replace(/\.png$/i, '');
    const wi = structuredClone(state.world_info || { globalSelect: [], charLore: [] });
    if (!Array.isArray(wi.charLore)) wi.charLore = [];
    const idx = wi.charLore.findIndex((x: any) => x?.name === keyName);
    const nextEntry = { name: keyName, extraBooks: [...worldNames] };
    if (idx !== -1) {
        wi.charLore[idx] = nextEntry;
    } else {
        wi.charLore.push(nextEntry);
    }
    state.patchState({ world_info: wi });
    saveSettingsDebounced();
}

export function showWorldEditor(): void {
    useAppStore.getState().setLeftDrawer('worldinfo');
}
export function openWorldInfoEditor(): void {
    useAppStore.getState().setLeftDrawer('worldinfo');
}
export async function checkEmbeddedWorld(): Promise<void> {}
export async function importEmbeddedWorldInfo(): Promise<void> {}
export async function onWorldInfoChange(): Promise<void> {}
export async function importWorldInfo(): Promise<void> {}
export async function moveWorldInfoEntry(): Promise<void> {}
export function initWorldInfo(): void {}

export {
    checkWorldInfo,
    convertCharacterBook,
    createNewWorldInfo,
    createWorldInfoEntry,
    DEFAULT_DEPTH,
    DEFAULT_WEIGHT,
    deleteWorldInfo,
    deleteWorldInfoEntry,
    duplicateWorldInfoEntry,
    getFreeWorldEntryUid,
    getSortedEntries,
    getWorldInfoPrompt,
    getWorldInfoSettings,
    loadWorldInfo,
    MAX_SCAN_DEPTH,
    METADATA_KEY,
    newWorldInfoEntryDefinition,
    newWorldInfoEntryTemplate,
    parseRegexFromString,
    reloadEditor,
    SORT_ORDER_KEY,
    saveWorldInfo,
    scan_state,
    setWorldInfoButtonClass,
    setWorldInfoSettings,
    splitKeywordsAndRegexes,
    updateWorldInfoList,
    updateWorldInfoSettings,
    wi_anchor_position,
    world_info_budget,
    world_info_budget_cap,
    world_info_case_sensitive,
    world_info_character_strategy,
    world_info_depth,
    world_info_include_names,
    world_info_insertion_strategy,
    world_info_logic,
    world_info_match_whole_words,
    world_info_max_recursion_steps,
    world_info_min_activations,
    world_info_min_activations_depth_max,
    world_info_overflow_alert,
    world_info_position,
    world_info_recursive,
    world_info_use_group_scoring,
};
