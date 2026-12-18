import { MacroRegistry } from '../../../services/macros.js';

export const MacroCategory = Object.freeze({
    PROMPTS: 'prompts',
    CHARACTER: 'character',
    CHAT: 'chat',
    STATE: 'state',
    VARIABLE: 'variable',
    UTILITY: 'utility',
    DATETIME: 'datetime',
    RANDOM: 'random',
    MISC: 'misc',
});

export const MacroValueType = Object.freeze({
    STRING: 'string',
    NUMBER: 'number',
    INTEGER: 'integer',
    BOOLEAN: 'boolean',
    LIST: 'list',
    ANY: 'any',
});

export const macros = {
    registry: MacroRegistry,
    register(name: string, defOrFn: any): void {
        if (typeof defOrFn === 'function') {
            MacroRegistry.registerMacro(name, { handler: defOrFn });
        } else if (defOrFn && typeof defOrFn === 'object') {
            MacroRegistry.registerMacro(name, defOrFn);
        }
    },
    unregister(name: string): void {
        MacroRegistry.unregisterMacro(name);
    },
    registerAlias(alias: string, target: string): void {
        const existing = MacroRegistry.getMacro(target);
        if (existing) {
            MacroRegistry.registerMacro(alias, {
                handler: existing.handler,
                description: existing.description,
                category: existing.category,
            });
        }
    },
};

export { MacroRegistry };
