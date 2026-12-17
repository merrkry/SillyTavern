import { useAppStore } from '../../stores/useAppStore.js';

export const NOTE_MODULE_NAME = '1_memory';

export const metadata_keys = {
    prompt: 'note_prompt',
    interval: 'note_interval',
    depth: 'note_depth',
    position: 'note_position',
    role: 'note_role',
} as const;

export function shouldWIAddPrompt(): boolean {
    return Boolean(useAppStore.getState().extension_settings?.note?.allowWIScan);
}

export function setFloatingPrompt(): void {
    const state = useAppStore.getState();
    const meta = state.chat_metadata || {};
    const prompt = String(meta[metadata_keys.prompt] || '');
    const depth = Number(meta[metadata_keys.depth] ?? 4);
    const position = Number(meta[metadata_keys.position] ?? 1);
    const role = Number(meta[metadata_keys.role] ?? 0);
    state.setExtensionPrompt(NOTE_MODULE_NAME, prompt, position, depth, shouldWIAddPrompt(), role);
}

export function initAuthorsNote(): void {
    setFloatingPrompt();
}
