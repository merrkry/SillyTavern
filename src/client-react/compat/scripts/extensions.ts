import lodash from 'lodash';
import type { ExtensionManifest } from '../../../shared/types.js';
import { apiPost } from '../../services/api.js';
import {
    loadInstalledExtensions,
    deleteExtension as runtimeDeleteExtension,
    installExtension as runtimeInstallExtension,
    saveMetadataDebounced as runtimeSaveMetadataDebounced,
    toggleExtension,
} from '../../services/runtime.js';
import { useAppStore } from '../../stores/useAppStore.js';
import { getContext } from './st-context.js';
import { renderTemplate, renderTemplateAsync } from './templates.js';

export const UNSET_VALUE = Symbol('UNSET_VALUE');
export const EMPTY_AUTHOR = 'Unknown';
export const modules: string[] = [];

export let extension_settings: Record<string, any> = useAppStore.getState().extension_settings;
export let extensionNames: string[] = useAppStore.getState().installedExtensions.map((e) => e.name);
export let extensionTypes: Record<string, string> = {};

function syncExtensionBindings(): void {
    const state = useAppStore.getState();
    extension_settings = state.extension_settings;
    extensionNames = state.installedExtensions.map((e) => e.name);
    const types: Record<string, string> = {};
    for (const ext of state.installedExtensions) {
        types[ext.name] = ext.type;
    }
    extensionTypes = types;
}

syncExtensionBindings();
useAppStore.subscribe(syncExtensionBindings);

export class ModuleWorkerWrapper {
    private busy = false;
    private callback: (...args: any[]) => Promise<any>;

    constructor(callback: (...args: any[]) => Promise<any>) {
        this.callback = callback;
    }

    async update(...args: any[]): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        try {
            await this.callback(...args);
        } finally {
            this.busy = false;
        }
    }
}

export function getApiUrl(): string {
    return String(useAppStore.getState().extension_settings?.apiUrl || '');
}

export function isOfficialExtension(url: string): boolean {
    try {
        return /^https:\/\/github\.com\/SillyTavern\/(.+)$/i.test(new URL(url).href);
    } catch {
        return false;
    }
}

export function getAuthorFromUrl(url: string): string {
    try {
        const parsed = new URL(url);
        const parts = parsed.pathname.split('/').filter(Boolean);
        return parts[0] || EMPTY_AUTHOR;
    } catch {
        return EMPTY_AUTHOR;
    }
}

export function cancelDebouncedMetadataSave(): void {}

export function saveMetadataDebounced(): void {
    runtimeSaveMetadataDebounced();
}

export function renderExtensionTemplate(
    extensionName: string,
    templateId: string,
    templateData: Record<string, any> = {},
    sanitize = true,
    localize = true,
): string {
    return renderTemplate(
        `scripts/extensions/${extensionName}/${templateId}.html`,
        templateData,
        sanitize,
        localize,
        true,
    );
}

export function renderExtensionTemplateAsync(
    extensionName: string,
    templateId: string,
    templateData: Record<string, any> = {},
    sanitize = true,
    localize = true,
): Promise<string> {
    return renderTemplateAsync(
        `scripts/extensions/${extensionName}/${templateId}.html`,
        templateData,
        sanitize,
        localize,
        true,
    );
}

export async function doExtrasFetch(_endpoint: string | URL, _args: RequestInit = {}): Promise<Response> {
    throw new Error('Extras API is no longer supported.');
}

export async function enableExtension(name: string, _reload = false): Promise<void> {
    await toggleExtension(name, true);
}

export async function disableExtension(name: string, _reload = false): Promise<void> {
    await toggleExtension(name, false);
}

export function findExtension(name: string): string | undefined {
    const list = useAppStore.getState().installedExtensions;
    return list.find((e) => e.name === name || e.name === `third-party/${name}`)?.name;
}

export function getExtensionManifest(name: string): ExtensionManifest | null {
    const list = useAppStore.getState().installedExtensions;
    const found = list.find((e) => e.name === name || e.name === `third-party/${name}`);
    return found?.manifest ?? null;
}

export async function deleteExtension(name: string, isGlobal = false): Promise<void> {
    await runtimeDeleteExtension(name, isGlobal);
}

export async function installExtension(url: string, isGlobal = false, branch?: string): Promise<any> {
    return await runtimeInstallExtension(url, isGlobal, branch);
}

export async function loadExtensionSettings(): Promise<void> {}
export async function doDailyExtensionUpdatesCheck(): Promise<void> {}
export async function runGenerationInterceptors(): Promise<boolean> {
    return false;
}

export async function writeExtensionField(characterId: number | string, key: string, value: any): Promise<void> {
    const idx = Number(characterId);
    const state = useAppStore.getState();
    const ch = state.characters[idx];
    if (!ch || !ch.avatar) return;

    const chars = [...state.characters];
    const cloned = structuredClone(ch);
    if (!cloned.data) {
        cloned.data = {
            name: cloned.name,
            description: cloned.description,
            personality: cloned.personality,
            scenario: cloned.scenario,
            first_mes: cloned.first_mes,
            mes_example: cloned.mes_example,
            creator_notes: cloned.creatorcomment || '',
            system_prompt: '',
            post_history_instructions: '',
            alternate_greetings: [],
            tags: cloned.tags || [],
            creator: '',
            character_version: '',
            extensions: {},
        };
    }
    if (!cloned.data.extensions) cloned.data.extensions = {};

    if (value === UNSET_VALUE) {
        lodash.unset(cloned.data.extensions, key);
    } else {
        lodash.set(cloned.data.extensions, key, value);
    }

    chars[idx] = cloned;
    state.patchState({ characters: chars });

    const payloadExtensions: Record<string, any> = {};
    lodash.set(payloadExtensions, key, value === UNSET_VALUE ? null : value);

    await apiPost('/api/characters/merge-attributes', {
        avatar: cloned.avatar,
        data: { extensions: payloadExtensions },
    });
}

export async function writeExtensionFieldBulk(
    characterIds: Array<number | string>,
    key: string,
    value: any,
): Promise<void> {
    for (const id of characterIds) {
        await writeExtensionField(id, key, value);
    }
}

export function openThirdPartyExtensionMenu(): void {
    useAppStore.getState().setLeftDrawer('extensions');
}

export async function initExtensions(): Promise<void> {
    await loadInstalledExtensions();
}

export { getContext };
