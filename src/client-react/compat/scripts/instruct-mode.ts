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

export function formatInstructModePrompt(_name?: string, _isImpersonate?: boolean, prompt = ''): string {
    return String(prompt ?? '');
}

export function formatInstructModeSystemPrompt(prompt = ''): string {
    return String(prompt ?? '');
}

export function formatInstructModeExamples(mesExamples = ''): string {
    return String(mesExamples ?? '');
}

export function forceUpdateInstructMode(): void {}
