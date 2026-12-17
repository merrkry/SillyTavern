import { event_types, eventSource } from '../../services/events.js';
import { saveMetadataDebounced, saveSettingsDebounced } from '../../services/runtime.js';
import { useAppStore } from '../../stores/useAppStore.js';

export const persona_description_positions = {
    IN_PROMPT: 0,
    AFTER_CHAR: 1,
    TOP_AN: 2,
    BOTTOM_AN: 3,
    AT_DEPTH: 4,
    NONE: 9,
} as const;

export let user_avatar: string = useAppStore.getState().user_avatar;
export const personasFilter: Record<string, any> = {};

useAppStore.subscribe((state) => {
    user_avatar = state.user_avatar;
});

export function isPersonaPanelOpen(): boolean {
    return useAppStore.getState().rightDrawer === 'personas';
}

export function getUserAvatar(avatar?: string): string {
    const target = avatar || useAppStore.getState().user_avatar || 'user-default.png';
    if (
        target.startsWith('http://') ||
        target.startsWith('https://') ||
        target.startsWith('/') ||
        target.startsWith('data:')
    ) {
        return target;
    }
    return `/User Avatars/${encodeURIComponent(target)}`;
}

export function getUserAvatars(): string[] {
    return [...useAppStore.getState().userAvatars];
}

export async function setUserAvatar(avatar: string, { navigateToPersona = false } = {}): Promise<void> {
    void navigateToPersona;
    if (!avatar) return;
    const state = useAppStore.getState();
    const pu = state.power_user || {};
    const personaName = pu.personas?.[avatar];
    const descObj = pu.persona_descriptions?.[avatar];

    state.patchState({
        user_avatar: avatar,
        ...(personaName ? { name1: String(personaName) } : {}),
    });

    if (descObj) {
        state.updatePowerUser({
            persona_description: descObj.description ?? '',
            persona_description_position: descObj.position ?? 0,
            persona_description_depth: descObj.depth ?? 2,
            persona_description_role: descObj.role ?? 0,
            persona_description_lorebook: descObj.lorebook ?? '',
        });
    }

    saveSettingsDebounced();
    await eventSource.emit(event_types.PERSONA_CHANGED, avatar);
}

export function setPersonaDescription(description: string, position?: number): void {
    const state = useAppStore.getState();
    const avatar = state.user_avatar;
    const pu = state.power_user || {};
    const nextDescs = { ...pu.persona_descriptions };
    nextDescs[avatar] = {
        ...nextDescs[avatar],
        description,
        position: position ?? nextDescs[avatar]?.position ?? pu.persona_description_position ?? 0,
    };
    state.updatePowerUser({
        persona_description: description,
        ...(position !== undefined ? { persona_description_position: position } : {}),
        persona_descriptions: nextDescs,
    });
    saveSettingsDebounced();
}

export function getOrCreatePersonaDescriptor(avatar?: string): Record<string, any> {
    const target = avatar || useAppStore.getState().user_avatar;
    const descs = useAppStore.getState().power_user?.persona_descriptions || {};
    if (!descs[target]) {
        descs[target] = { description: '', position: 0, depth: 2, role: 0, lorebook: '' };
    }
    return descs[target];
}

export function isPersonaLocked(): boolean {
    return Boolean(useAppStore.getState().chat_metadata?.persona);
}

export function isPersonaConnectionLocked(): boolean {
    return false;
}

export function setPersonaLockState(locked: boolean): void {
    const state = useAppStore.getState();
    const meta = { ...state.chat_metadata };
    if (locked) {
        meta.persona = state.user_avatar;
    } else {
        delete meta.persona;
    }
    state.patchState({ chat_metadata: meta });
    saveMetadataDebounced();
}

export function togglePersonaLock(): void {
    setPersonaLockState(!isPersonaLocked());
}

export function getCurrentConnectionObj(): { type: 'character' | 'group'; id: string } | null {
    const state = useAppStore.getState();
    if (state.selected_group) return { type: 'group', id: state.selected_group };
    const ch = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    if (ch?.avatar) return { type: 'character', id: ch.avatar };
    return null;
}

export function getConnectedPersonas(): string[] {
    return [];
}

export function initUserAvatar(): void {}
export async function createPersona(): Promise<void> {}
export function initPersona(): void {}
export async function convertCharacterToPersona(): Promise<void> {}
export function buildPersonaAvatarList(): void {}
export function updatePersonaConnectionsAvatarList(): void {}
export async function askForPersonaSelection(): Promise<string | null> {
    return null;
}
export function autoSelectPersona(): void {}
export function showCharConnections(): void {}
export function retriggerFirstMessageOnEmptyChat(): void {}
export function initPersonas(): void {}
