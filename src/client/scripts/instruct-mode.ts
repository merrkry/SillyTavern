/**
 * Compatibility ESM shim for removed local Instruct Mode formatting.
 * Allows third-party extensions that statically import from `/scripts/instruct-mode.js`
 * (while operating on cloud Chat Completion APIs) to load without 404 errors.
 */

export const instruct_presets: any[] = [];
export const default_instruct_settings: Record<string, any> = Object.freeze({
    enabled: false,
    input_sequence: '',
    output_sequence: '',
    system_sequence: '',
    stop_sequence: '',
    wrap: false,
    macro: false,
});

export function formatInstructModePrompt(
    _name?: string,
    _isImpersonate?: boolean,
    prompt = '',
): string {
    return String(prompt ?? '');
}

export function formatInstructModeSystemPrompt(prompt = ''): string {
    return String(prompt ?? '');
}

export function formatInstructModeExamples(mesExamples = ''): string {
    return String(mesExamples ?? '');
}

export function forceUpdateInstructMode(): void {
    // No-op: local instruct mode has been removed.
}
