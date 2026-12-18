/**
 * Shared TypeScript interfaces for the structured macro environment object (`MacroEnv`)
 * used by the macro engine, registry, env builder, and macro definition modules.
 * Intentionally type-only so importing it never introduces runtime dependencies.
 */

export type DynamicMacroValue = string | ((...args: any[]) => any) | Record<string, any>;

export interface MacroEnvNames {
    user: string;
    char: string;
    group: string;
    groupNotMuted: string;
    notChar: string;
}

export interface MacroEnvCharacter {
    description?: string;
    personality?: string;
    scenario?: string;
    persona?: string;
    charPrompt?: string;
    charInstruction?: string;
    mesExamplesRaw?: string;
    charDepthPrompt?: string;
    creatorNotes?: string;
    version?: string;
    firstMessage?: string;
    alternateGreetings?: string[];
}

export interface MacroEnvSystem {
    model: string;
}

export interface MacroEnvFunctions {
    original?: () => string;
    postProcess: (text: string) => string;
}

export interface MacroEnv {
    content: string;
    contentHash: number;
    names: MacroEnvNames;
    character: MacroEnvCharacter;
    system: MacroEnvSystem;
    functions: MacroEnvFunctions;
    dynamicMacros: Record<string, DynamicMacroValue>;
    extra: Record<string, unknown>;
}
