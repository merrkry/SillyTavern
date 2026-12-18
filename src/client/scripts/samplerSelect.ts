/**
 * Strictly typed compatibility shim for legacy local Text Completion sampler selector UI.
 * Local Text Completion backends (Ooba, KoboldCpp, LlamaCpp, Aphrodite) were removed in this hard fork;
 * all exported functions remain no-op / empty-state safe for plugins importing `/scripts/samplerSelect.js`.
 */

export async function validateDisabledSamplers(_redraw = false): Promise<void> {}

export async function loadApiSelectedSamplers(): Promise<void> {}

export async function saveApiSelectedSamplers(): Promise<void> {}

export async function resetApiSelectedSamplers(_tcApiType = '', _silent = false): Promise<void> {}

export function setApiSamplersState(_samplerName: string, _state: boolean, _tcApiType = ''): void {}

export function getAllManualApiSamplers(_tcApiType = ''): Record<string, boolean> {
    return {};
}

export function getActiveManualApiSamplers(_tcApiType = ''): string[] {
    return [];
}

export function toggleSamplerManualPriority(_state = false, _tcApiType = ''): void {}

export function isSamplerManualPriorityEnabled(_tcApiType = ''): boolean {
    return false;
}

export async function initCustomSelectedSamplers(): Promise<void> {}
