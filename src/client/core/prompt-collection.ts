/**
 * Strictly typed Prompt model, PromptCollection container, and legacy prompt migration helper.
 * Pure, DOM-free core module extracted from `src/client/scripts/PromptManager.ts`.
 */

export const DEFAULT_PROMPT_DEPTH = 4;
export const DEFAULT_PROMPT_ORDER = 100;

export const INJECTION_POSITION = {
    RELATIVE: 0,
    ABSOLUTE: 1,
} as const;

export type InjectionPosition = (typeof INJECTION_POSITION)[keyof typeof INJECTION_POSITION];

export interface PromptInit {
    enabled?: boolean;
    identifier?: string;
    role?: string;
    content?: string;
    name?: string;
    system_prompt?: boolean;
    position?: string | number | boolean;
    injection_position?: number;
    injection_depth?: number;
    injection_order?: number;
    forbid_overrides?: boolean;
    extension?: boolean;
    injection_trigger?: string[];
    marker?: boolean;
}

export class Prompt {
    enabled?: boolean;
    identifier: string;
    role: string;
    content: string;
    name: string;
    system_prompt: boolean;
    position?: string | number | boolean;
    injection_position?: number;
    injection_depth?: number;
    injection_order: number;
    forbid_overrides: boolean;
    extension: boolean;
    injection_trigger: string[];
    marker?: boolean;

    constructor({
        identifier,
        role,
        content,
        name,
        system_prompt,
        position,
        injection_depth,
        injection_position,
        forbid_overrides,
        extension,
        injection_order,
        injection_trigger,
        enabled,
        marker,
    }: PromptInit = {}) {
        this.identifier = identifier as string;
        this.role = role as string;
        this.content = content as string;
        this.name = name as string;
        this.system_prompt = system_prompt as boolean;
        this.position = position;
        this.injection_depth = injection_depth;
        this.injection_position = injection_position;
        this.forbid_overrides = forbid_overrides as boolean;
        this.extension = extension ?? false;
        this.injection_order = injection_order ?? DEFAULT_PROMPT_ORDER;
        this.injection_trigger = injection_trigger ?? [];
        if (enabled !== undefined) {
            this.enabled = enabled;
        }
        if (marker !== undefined) {
            this.marker = marker;
        }
    }
}

export class PromptCollection {
    collection: Prompt[] = [];
    overriddenPrompts: string[] = [];

    constructor(...prompts: Prompt[]) {
        this.add(...prompts);
    }

    checkPromptInstance(...prompts: unknown[]): void {
        for (const prompt of prompts) {
            if (!(prompt instanceof Prompt)) {
                throw new Error('Only Prompt instances can be added to PromptCollection');
            }
        }
    }

    add(...prompts: Prompt[]): void {
        this.checkPromptInstance(...prompts);
        this.collection.push(...prompts);
    }

    set(prompt: Prompt, position: number): void {
        this.checkPromptInstance(prompt);
        this.collection[position] = prompt;
    }

    get(identifier: string): Prompt | undefined {
        return this.collection.find((prompt) => prompt.identifier === identifier);
    }

    index(identifier: string): number {
        return this.collection.findIndex((prompt) => prompt.identifier === identifier);
    }

    has(identifier: string): boolean {
        return this.index(identifier) !== -1;
    }

    override(prompt: Prompt, position: number): void {
        this.set(prompt, position);
        this.overriddenPrompts.push(prompt.identifier);
    }
}

export interface LegacyPromptSettings {
    main_prompt?: string;
    nsfw_prompt?: string;
    jailbreak_prompt?: string;
    prompts?: Array<{ identifier?: string; content?: string; [key: string]: unknown }>;
    [key: string]: unknown;
}

/**
 * Migrates legacy top-level `main_prompt`/`nsfw_prompt`/`jailbreak_prompt` preset fields
 * into the structured `prompts` array in place. Returns true if a migration was performed.
 */
export function migrateLegacyPromptSettings(
    settings: LegacyPromptSettings,
    defaultPrompts: Array<{ identifier?: string; content?: string; [key: string]: unknown }>,
    presetName?: string | null,
): boolean {
    if (presetName === 'Default') {
        return false;
    }

    if (!settings.main_prompt && !settings.nsfw_prompt && !settings.jailbreak_prompt) {
        return false;
    }

    if (settings.prompts === undefined || settings.prompts.length === 0) {
        settings.prompts = structuredClone(defaultPrompts);
    }

    const findPrompt = (identifier: string) => settings.prompts?.find((prompt) => prompt.identifier === identifier);

    if (settings.main_prompt) {
        const target = findPrompt('main');
        if (target) {
            target.content = settings.main_prompt;
        }
        delete settings.main_prompt;
    }

    if (settings.nsfw_prompt) {
        const target = findPrompt('nsfw');
        if (target) {
            target.content = settings.nsfw_prompt;
        }
        delete settings.nsfw_prompt;
    }

    if (settings.jailbreak_prompt) {
        const target = findPrompt('jailbreak');
        if (target) {
            target.content = settings.jailbreak_prompt;
        }
        delete settings.jailbreak_prompt;
    }

    return true;
}
