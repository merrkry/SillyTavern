import lodash from 'lodash';
import { apiPost } from '../../services/api.js';
import { event_types, eventSource } from '../../services/events.js';
import { saveSettingsDebounced } from '../../services/runtime.js';
import { DEFAULT_OAI_SETTINGS, useAppStore } from '../../stores/useAppStore.js';

export class PresetManager {
    apiId: string;
    select: any = null;

    constructor(apiId: string) {
        this.apiId = apiId;
    }

    isKeyedApi(): boolean {
        return this.apiId === 'openai';
    }

    isAdvancedFormatting(): boolean {
        return ['instruct', 'context', 'sysprompt', 'reasoning'].includes(this.apiId);
    }

    getPresetList(): { presets: Array<Record<string, any>>; preset_names: Record<string, number> | string[] } {
        const state = useAppStore.getState();
        if (this.apiId === 'openai') {
            return {
                presets: state.openai_settings,
                preset_names: state.openai_setting_names,
            };
        }
        return { presets: [], preset_names: {} };
    }

    getAllPresets(): string[] {
        const { preset_names } = this.getPresetList();
        return Array.isArray(preset_names) ? [...preset_names] : Object.keys(preset_names);
    }

    findPreset(name: string): number | string | undefined {
        const { preset_names } = this.getPresetList();
        if (Array.isArray(preset_names)) {
            return preset_names.find((p) => p === name);
        }
        if (name in preset_names) return preset_names[name];
        const lower = name.toLowerCase();
        const match = Object.entries(preset_names).find(([k]) => k.toLowerCase() === lower);
        return match?.[1];
    }

    getSelectedPresetName(): string {
        const state = useAppStore.getState();
        if (this.apiId === 'openai') {
            return String(state.oai_settings?.preset_settings_openai || 'Default');
        }
        return '';
    }

    getSelectedPreset(): number | string {
        const name = this.getSelectedPresetName();
        const found = this.findPreset(name);
        return found ?? name;
    }

    getCompletionPresetByName(name?: string): Record<string, any> | undefined {
        const targetName = name || this.getSelectedPresetName();
        const state = useAppStore.getState();
        const idx = state.openai_setting_names[targetName];
        if (idx !== undefined && state.openai_settings[idx]) {
            return state.openai_settings[idx];
        }
        return state.oai_settings;
    }

    getPresetSettings(name?: string): Record<string, any> {
        return this.getCompletionPresetByName(name) ?? useAppStore.getState().oai_settings;
    }

    async selectPreset(value: number | string): Promise<void> {
        if (this.apiId !== 'openai') return;
        const state = useAppStore.getState();
        let presetName = '';
        let presetObj: Record<string, any> | undefined;

        if (typeof value === 'number') {
            presetObj = state.openai_settings[value];
            presetName = Object.entries(state.openai_setting_names).find(([, idx]) => idx === value)?.[0] || '';
        } else if (typeof value === 'string') {
            presetName = value;
            const idx = state.openai_setting_names[value];
            presetObj = idx !== undefined ? state.openai_settings[idx] : undefined;
        }

        if (!presetObj) return;

        await eventSource.emit(event_types.OAI_PRESET_CHANGED_BEFORE, presetName);
        state.updateOaiSettings({
            ...structuredClone(presetObj),
            preset_settings_openai: presetName,
        });
        saveSettingsDebounced();
        await eventSource.emit(event_types.OAI_PRESET_CHANGED_AFTER, presetName);
        await eventSource.emit(event_types.PRESET_CHANGED, { apiId: this.apiId, name: presetName });
    }

    async savePreset(name?: string, settings?: Record<string, any>, { skipUpdate = false } = {}): Promise<void> {
        const targetName = (name || this.getSelectedPresetName() || 'Default').trim();
        const presetData = settings ?? useAppStore.getState().oai_settings;

        await apiPost('/api/presets/save', {
            apiId: this.apiId,
            name: targetName,
            preset: presetData,
        });

        if (!skipUpdate && this.apiId === 'openai') {
            const state = useAppStore.getState();
            const nextPresets = [...state.openai_settings];
            const nextNames = { ...state.openai_setting_names };
            const existingIdx = nextNames[targetName];
            if (existingIdx !== undefined) {
                nextPresets[existingIdx] = structuredClone(presetData);
            } else {
                nextNames[targetName] = nextPresets.length;
                nextPresets.push(structuredClone(presetData));
            }
            state.patchState({
                openai_settings: nextPresets,
                openai_setting_names: nextNames,
            });
        }
    }

    async savePresetAs(name: string, settings?: Record<string, any>): Promise<void> {
        await this.savePreset(name, settings);
        await this.selectPreset(name);
    }

    async updatePreset(): Promise<void> {
        await this.savePreset(this.getSelectedPresetName());
    }

    async deletePreset(name?: string): Promise<boolean> {
        const targetName = name || this.getSelectedPresetName();
        if (!targetName) return false;
        await apiPost('/api/presets/delete', { apiId: this.apiId, name: targetName });
        if (this.apiId === 'openai') {
            const state = useAppStore.getState();
            const nextNames = { ...state.openai_setting_names };
            delete nextNames[targetName];
            state.patchState({ openai_setting_names: nextNames });
        }
        await eventSource.emit(event_types.PRESET_DELETED, { apiId: this.apiId, name: targetName });
        return true;
    }

    async renamePreset(newName: string): Promise<void> {
        const oldName = this.getSelectedPresetName();
        if (!oldName || !newName || oldName === newName) return;
        await eventSource.emit(event_types.PRESET_RENAMED_BEFORE, { apiId: this.apiId, oldName, newName });
        const current = this.getPresetSettings(oldName);
        await this.savePreset(newName, current);
        await this.deletePreset(oldName);
        await this.selectPreset(newName);
        await eventSource.emit(event_types.PRESET_RENAMED, { apiId: this.apiId, oldName, newName });
    }

    async getDefaultPreset(name?: string): Promise<Record<string, any>> {
        try {
            const res = await apiPost<{ isDefault?: boolean; preset?: Record<string, any> }>('/api/presets/restore', {
                apiId: this.apiId,
                name: name || this.getSelectedPresetName(),
            });
            return res?.preset || structuredClone(DEFAULT_OAI_SETTINGS);
        } catch {
            return structuredClone(DEFAULT_OAI_SETTINGS);
        }
    }

    readPresetExtensionField({ path, name }: { path: string; name?: string }): any {
        const preset = this.getPresetSettings(name);
        return lodash.get(preset?.extensions, path);
    }

    async writePresetExtensionField({ path, value, name }: { path: string; value: any; name?: string }): Promise<void> {
        const targetName = name || this.getSelectedPresetName();
        const state = useAppStore.getState();
        const preset = structuredClone(this.getPresetSettings(targetName));
        if (!preset.extensions || typeof preset.extensions !== 'object') {
            preset.extensions = {};
        }
        lodash.set(preset.extensions, path, value);
        if (targetName === this.getSelectedPresetName() && this.apiId === 'openai') {
            state.updateOaiSettings({ extensions: preset.extensions });
        }
        await this.savePreset(targetName, preset);
    }

    updateList(): void {}
}

const managers: Record<string, PresetManager> = {
    openai: new PresetManager('openai'),
    instruct: new PresetManager('instruct'),
    context: new PresetManager('context'),
    sysprompt: new PresetManager('sysprompt'),
    reasoning: new PresetManager('reasoning'),
};

export function getPresetManager(apiId = ''): PresetManager | null {
    const resolved = apiId || useAppStore.getState().main_api || 'openai';
    if (!managers[resolved]) {
        managers[resolved] = new PresetManager(resolved);
    }
    return managers[resolved];
}

export function initPresetManager(): void {}
