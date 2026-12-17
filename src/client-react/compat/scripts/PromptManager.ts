import { INJECTION_POSITION, Prompt, PromptCollection, PromptManager } from '../../services/prompt-builder.js';
import { DEFAULT_OAI_SETTINGS } from '../../stores/useAppStore.js';

export const chatCompletionDefaultPrompts = DEFAULT_OAI_SETTINGS.prompts || [];
export const promptManagerDefaultPromptOrders = DEFAULT_OAI_SETTINGS.prompt_order || [];

export function registerPromptManagerMigration(_migration: any): void {
    // Compat stub for prompt manager schema migrations.
}

export { INJECTION_POSITION, Prompt, PromptCollection, PromptManager };
