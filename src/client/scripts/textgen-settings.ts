/**
 * Compatibility ESM shim for removed local Text Completion backends.
 * Allows third-party extensions that statically import from `/scripts/textgen-settings.js`
 * (while operating on cloud Chat Completion APIs) to load without 404 errors.
 */

export const textgen_types: Record<string, string> = Object.freeze({});
export const textgenerationwebui_settings: Record<string, any> = {};
export const textgenerationwebui_presets: any[] = [];
export const textgenerationwebui_preset_names: string[] = [];

export function isJsonSchemaSupported(): boolean {
    return false;
}

export function getTextGenServer(): string {
    return '';
}

export function getTextGenGenerationData(): Record<string, never> {
    return {};
}
