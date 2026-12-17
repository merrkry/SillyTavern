import Fuse from 'fuse.js';
import { useAppStore } from '../../stores/useAppStore.js';

export const MAX_CONTEXT_DEFAULT = 128000;
export const MAX_RESPONSE_DEFAULT = 2048;

export const toastPositionClasses = {
    'top-right': 'toast-top-right',
    'bottom-right': 'toast-bottom-right',
    'bottom-left': 'toast-bottom-left',
    'top-left': 'toast-top-left',
    'top-center': 'toast-top-center',
    'bottom-center': 'toast-bottom-center',
} as const;

export const chat_styles = {
    DEFAULT: 0,
    BUBBLES: 1,
    DOCUMENT: 2,
} as const;

export const send_on_enter_options = {
    DISABLED: 0,
    AUTO: 1,
    ENABLED: 2,
} as const;

export const persona_description_positions = {
    IN_PROMPT: 0,
    AFTER_CHAR: 1,
    TOP_AN: 2,
    BOTTOM_AN: 3,
    AT_DEPTH: 4,
    NONE: 9,
} as const;

export let power_user: Record<string, any> = useAppStore.getState().power_user;
export const context_presets: Array<Record<string, any>> = [];

useAppStore.subscribe((state) => {
    power_user = state.power_user;
});

const debugFunctions: Record<string, { name: string; description: string; fn: () => any }> = {};
const ephemeralStoppingStrings: string[] = [];

export function registerDebugFunction(id: string, name: string, description: string, fn: () => any): void {
    debugFunctions[id] = { name, description, fn };
}

export function playMessageSound(): void {}

export function collapseNewlines(x: string): string {
    return String(x ?? '').replace(/\n{3,}/g, '\n\n');
}

export function fixMarkdown(text: string): string {
    return String(text ?? '');
}

export function applyPowerUserSettings(): void {}
export function applyStylePins(): void {}
export function loadPowerUserSettings(): void {}
export function loadMovingUIState(): void {}

export function getContextSettings(): Record<string, any> {
    return useAppStore.getState().power_user?.context || {};
}

export function performFuzzySearch<T>(
    collection: T[],
    searchTerm: string,
    keys: Array<string | { name: string; weight?: number }>,
): Array<{ item: T; score?: number }> {
    if (!searchTerm || !Array.isArray(collection) || collection.length === 0) {
        return collection.map((item) => ({ item }));
    }
    const fuse = new Fuse(collection, { keys, threshold: 0.4, includeScore: true });
    return fuse.search(searchTerm);
}

export function fuzzySearchCharacters(searchTerm: string): any[] {
    return performFuzzySearch(useAppStore.getState().characters, searchTerm, ['name', 'avatar', 'tags']).map(
        (r) => r.item,
    );
}

export function fuzzySearchWorldInfo(searchTerm: string): string[] {
    const items = useAppStore.getState().world_names.map((name) => ({ name }));
    return performFuzzySearch(items, searchTerm, ['name']).map((r) => r.item.name);
}

export function fuzzySearchPersonas(searchTerm: string): string[] {
    const personas = Object.entries(useAppStore.getState().power_user?.personas || {}).map(([avatar, name]) => ({
        avatar,
        name: String(name),
    }));
    return performFuzzySearch(personas, searchTerm, ['name', 'avatar']).map((r) => r.item.avatar);
}

export function fuzzySearchTags(searchTerm: string): any[] {
    return performFuzzySearch(useAppStore.getState().tags, searchTerm, ['name']).map((r) => r.item);
}

export function fuzzySearchGroups(searchTerm: string): any[] {
    return performFuzzySearch(useAppStore.getState().groups, searchTerm, ['name']).map((r) => r.item);
}

export function renderStoryString(params: Record<string, any> = {}): string {
    return [
        params.system,
        params.wiBefore,
        params.description,
        params.personality,
        params.persona,
        params.scenario,
        params.wiAfter,
    ]
        .filter(Boolean)
        .join('\n');
}

export function sortEntitiesList<T extends { name?: string }>(list: T[]): T[] {
    return [...list].toSorted((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? '')));
}

export function getThemeObject(): Record<string, any> {
    return { name: 'React Dark' };
}

export function resetMovableStyles(): void {}

export function addEphemeralStoppingString(str: string): void {
    if (str && !ephemeralStoppingStrings.includes(str)) {
        ephemeralStoppingStrings.push(str);
    }
}

export function flushEphemeralStoppingStrings(): void {
    ephemeralStoppingStrings.length = 0;
}

export function getCustomStoppingStrings(): string[] {
    const custom = useAppStore.getState().power_user?.custom_stopping_strings;
    const base = Array.isArray(custom) ? custom : [];
    return [...base, ...ephemeralStoppingStrings];
}

export function generatedTextFiltered(text: string): string {
    return text;
}

export function forceCharacterEditorTokenize(): void {}
