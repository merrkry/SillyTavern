import { useAppStore } from '../stores/useAppStore.js';
import { substituteParams } from './macros.js';

export const ARGUMENT_TYPE = {
    STRING: 'string',
    NUMBER: 'number',
    RANGE: 'range',
    BOOLEAN: 'bool',
    VARIABLE_NAME: 'varname',
    CLOSURE: 'closure',
    SUBCOMMAND: 'subcommand',
    LIST: 'list',
    DICTIONARY: 'dictionary',
} as const;

export type ArgumentType = (typeof ARGUMENT_TYPE)[keyof typeof ARGUMENT_TYPE];

export const enumTypes = {
    enum: 'enum',
    command: 'command',
    namedArgument: 'namedArgument',
    variable: 'variable',
    qr: 'qr',
    macro: 'macro',
    number: 'number',
    name: 'name',
    getBasedOnIndex(index: number | null): string {
        const keys = ['enum', 'command', 'namedArgument', 'variable', 'qr', 'macro', 'number', 'name'];
        return keys[(index ?? 0) % keys.length];
    },
} as const;

export const enumIcons = {
    character: '👤',
    group: '👥',
    world: '🌐',
    preset: '⚙️',
    variable: '📦',
    macro: '✨',
    command: '⚡',
    boolean: '🔘',
    number: '#',
    key: '🔑',
    persona: '🎭',
    file: '📄',
    message: '💬',
    default: '◊',
} as const;

export class SlashCommandEnumValue {
    value: string;
    description: string | null;
    type: string;
    typeIcon: string;
    matchProvider: ((input: string) => boolean) | null;
    valueProvider: ((input: string) => string) | null;
    makeSelectable: boolean;

    constructor(
        value: string,
        description: string | null = null,
        type = 'enum',
        typeIcon = '◊',
        matchProvider: ((input: string) => boolean) | null = null,
        valueProvider: ((input: string) => string) | null = null,
        makeSelectable = false,
    ) {
        this.value = String(value);
        this.description = description;
        this.type = type ?? 'enum';
        this.typeIcon = typeIcon ?? '◊';
        this.matchProvider = matchProvider;
        this.valueProvider = valueProvider;
        this.makeSelectable = Boolean(makeSelectable);
    }

    toString(): string {
        return this.value;
    }
}

export const commonEnumProviders = {
    boolean:
        (trueLabel = 'true', falseLabel = 'false') =>
        () => [
            new SlashCommandEnumValue('true', trueLabel, enumTypes.enum, enumIcons.boolean),
            new SlashCommandEnumValue('false', falseLabel, enumTypes.enum, enumIcons.boolean),
        ],
    characters: () => () =>
        useAppStore
            .getState()
            .characters.map((c) => new SlashCommandEnumValue(c.name, c.avatar, enumTypes.name, enumIcons.character)),
    groups: () => () =>
        useAppStore
            .getState()
            .groups.map((g) => new SlashCommandEnumValue(g.name || g.id, g.id, enumTypes.name, enumIcons.group)),
    worlds: () => () =>
        useAppStore
            .getState()
            .world_names.map((w) => new SlashCommandEnumValue(w, null, enumTypes.name, enumIcons.world)),
    variables: () => () => {
        const local = Object.keys(useAppStore.getState().chat_metadata?.variables || {});
        const global = Object.keys(useAppStore.getState().extension_settings?.variables?.global || {});
        return [...new Set([...local, ...global])].map(
            (v) => new SlashCommandEnumValue(v, null, enumTypes.variable, enumIcons.variable),
        );
    },
    personas: () => () =>
        Object.entries(useAppStore.getState().power_user?.personas || {}).map(
            ([avatar, name]) => new SlashCommandEnumValue(String(name), avatar, enumTypes.name, enumIcons.persona),
        ),
    messages: () => () =>
        useAppStore
            .getState()
            .chat.map(
                (m, i) =>
                    new SlashCommandEnumValue(
                        String(i),
                        `${m.name}: ${(m.mes || '').slice(0, 60)}`,
                        enumTypes.number,
                        enumIcons.message,
                    ),
            ),
};

export const commonEnumMatchProviders = {
    numbers: (input: string) => /^-?\d+(?:\.\d+)?$/.test(input.trim()),
    integers: (input: string) => /^-?\d+$/.test(input.trim()),
};

export class SlashCommandArgument {
    description: string;
    typeList: string[];
    isRequired: boolean;
    acceptsMultiple: boolean;
    defaultValue: any;
    enumList: SlashCommandEnumValue[];
    enumProvider: ((executor?: any, scope?: any) => SlashCommandEnumValue[]) | null;
    forceEnum: boolean;

    static fromProps(props: Record<string, any>): SlashCommandArgument {
        return new SlashCommandArgument(
            props.description ?? '',
            props.typeList ?? [ARGUMENT_TYPE.STRING],
            props.isRequired ?? false,
            props.acceptsMultiple ?? false,
            props.defaultValue ?? null,
            props.enumList ?? [],
            props.enumProvider ?? null,
            props.forceEnum ?? false,
        );
    }

    constructor(
        description = '',
        types: string | string[] = [ARGUMENT_TYPE.STRING],
        isRequired = false,
        acceptsMultiple = false,
        defaultValue: any = null,
        enums: any = [],
        enumProvider: ((executor?: any, scope?: any) => SlashCommandEnumValue[]) | null = null,
        forceEnum = false,
    ) {
        this.description = description;
        this.typeList = types ? (Array.isArray(types) ? types : [types]) : [];
        this.isRequired = Boolean(isRequired);
        this.acceptsMultiple = Boolean(acceptsMultiple);
        this.defaultValue = defaultValue;
        const enumArr = enums ? (Array.isArray(enums) ? enums : [enums]) : [];
        this.enumList = enumArr.map((it) =>
            it instanceof SlashCommandEnumValue ? it : new SlashCommandEnumValue(String(it)),
        );
        this.enumProvider = enumProvider;
        this.forceEnum = Boolean(forceEnum);
        if (!this.enumList.length && this.typeList.length === 1 && this.typeList.includes(ARGUMENT_TYPE.BOOLEAN)) {
            this.enumList = commonEnumProviders.boolean()();
        }
    }
}

export class SlashCommandNamedArgument extends SlashCommandArgument {
    name: string;
    aliasList: string[];

    static override fromProps(props: Record<string, any>): SlashCommandNamedArgument {
        return new SlashCommandNamedArgument(
            props.name ?? '',
            props.description ?? '',
            props.typeList ?? [ARGUMENT_TYPE.STRING],
            props.isRequired ?? false,
            props.acceptsMultiple ?? false,
            props.defaultValue ?? null,
            props.enumList ?? [],
            props.aliasList ?? [],
            props.enumProvider ?? null,
            props.forceEnum ?? false,
        );
    }

    constructor(
        name = '',
        description = '',
        types: string | string[] = [ARGUMENT_TYPE.STRING],
        isRequired = false,
        acceptsMultiple = false,
        defaultValue: any = null,
        enums: any = [],
        aliases: string | string[] = [],
        enumProvider: ((executor?: any, scope?: any) => SlashCommandEnumValue[]) | null = null,
        forceEnum = false,
    ) {
        super(description, types, isRequired, acceptsMultiple, defaultValue, enums, enumProvider, forceEnum);
        this.name = name;
        this.aliasList = aliases ? (Array.isArray(aliases) ? aliases : [aliases]) : [];
    }
}

export type SlashCommandCallback = (namedArgs: Record<string, any>, unnamedArgs: any) => any;

export class SlashCommand {
    name = '';
    callback: SlashCommandCallback = () => '';
    helpString = '';
    splitUnnamedArgument = false;
    splitUnnamedArgumentCount?: number;
    rawQuotes = false;
    aliases: string[] = [];
    returns = '';
    namedArgumentList: SlashCommandNamedArgument[] = [];
    unnamedArgumentList: SlashCommandArgument[] = [];
    isExtension = false;
    isThirdParty = false;
    source = '';

    static fromProps(props: Partial<SlashCommand> & Record<string, any>): SlashCommand {
        const instance = new SlashCommand();
        Object.assign(instance, props);
        return instance;
    }
}

export const PARSER_FLAG = {
    STRICT_ESCAPING: 'STRICT_ESCAPING',
    NEW_MACROS: 'NEW_MACROS',
    REPLACE_GETVAR: 'REPLACE_GETVAR',
} as const;

export interface ParsedCommandStep {
    name: string;
    namedArgs: Record<string, string>;
    unnamedArg: string;
}

export class SlashCommandClosureResult {
    pipe: any;
    isAborted: boolean;
    abortReason: string;
    isBreak: boolean;

    constructor(pipe: any = '', isAborted = false, abortReason = '', isBreak = false) {
        this.pipe = pipe;
        this.isAborted = isAborted;
        this.abortReason = abortReason;
        this.isBreak = isBreak;
    }
}

export class SlashCommandParser {
    static commands: Record<string, SlashCommand> = {};

    static addCommandObject(cmd: SlashCommand): void {
        if (!cmd || !cmd.name) return;
        const primary = cmd.name.trim().toLowerCase();
        SlashCommandParser.commands[primary] = cmd;
        if (Array.isArray(cmd.aliases)) {
            for (const alias of cmd.aliases) {
                if (alias && alias.trim()) {
                    SlashCommandParser.commands[alias.trim().toLowerCase()] = cmd;
                }
            }
        }
    }

    /**
     * Splits a command script on unquoted `|` pipes (respecting `||` and escaped `\|`).
     */
    parse(input: string): ParsedCommandStep[] {
        const steps: string[] = [];
        let current = '';
        let inQuotes: '"' | "'" | null = null;
        let escaped = false;

        for (let i = 0; i < input.length; i++) {
            const ch = input[i];
            if (escaped) {
                current += ch;
                escaped = false;
                continue;
            }
            if (ch === '\\') {
                current += ch;
                escaped = true;
                continue;
            }
            if (inQuotes) {
                if (ch === inQuotes) {
                    inQuotes = null;
                }
                current += ch;
                continue;
            }
            if (ch === '"' || ch === "'") {
                inQuotes = ch;
                current += ch;
                continue;
            }
            if (ch === '|') {
                if (input[i + 1] === '|') {
                    // `||` starts a new command in ST; treat as pipe separator
                    i++;
                }
                if (current.trim()) steps.push(current.trim());
                current = '';
                continue;
            }
            current += ch;
        }
        if (current.trim()) steps.push(current.trim());

        return steps.map((step) => this.parseSingleStep(step)).filter((s): s is ParsedCommandStep => s !== null);
    }

    private parseSingleStep(step: string): ParsedCommandStep | null {
        const trimmed = step.trim();
        if (!trimmed.startsWith('/')) {
            return null;
        }
        const withoutSlash = trimmed.slice(1);
        const spaceIdx = withoutSlash.search(/\s/);
        const name = (spaceIdx === -1 ? withoutSlash : withoutSlash.slice(0, spaceIdx)).toLowerCase();
        const rest = spaceIdx === -1 ? '' : withoutSlash.slice(spaceIdx + 1).trim();

        const namedArgs: Record<string, string> = {};
        let idx = 0;

        // Parse leading `key=value` or `key="quoted value"` named arguments
        while (idx < rest.length) {
            while (idx < rest.length && /\s/.test(rest[idx])) idx++;
            const slice = rest.slice(idx);
            const eqMatch = slice.match(/^([a-zA-Z0-9_-]+)=/);
            if (!eqMatch) break;

            const key = eqMatch[1];
            idx += eqMatch[0].length;
            let value = '';
            if (rest[idx] === '"' || rest[idx] === "'") {
                const quote = rest[idx++];
                while (idx < rest.length && rest[idx] !== quote) {
                    if (rest[idx] === '\\' && idx + 1 < rest.length) {
                        idx++;
                    }
                    value += rest[idx++];
                }
                if (rest[idx] === quote) idx++;
            } else {
                while (idx < rest.length && !/\s/.test(rest[idx])) {
                    value += rest[idx++];
                }
            }
            namedArgs[key] = value;
        }

        const unnamedArg = rest.slice(idx).trim();
        return { name, namedArgs, unnamedArg };
    }

    async evaluate(
        input: string,
        options: {
            handleExecutionErrors?: boolean;
            handleParserErrors?: boolean;
            abortController?: AbortController;
            pipe?: string;
            scope?: Record<string, any>;
        } = {},
    ): Promise<SlashCommandClosureResult> {
        const steps = this.parse(input);
        let pipe: any = options.pipe ?? '';
        const scope = options.scope ?? {};

        for (const step of steps) {
            if (options.abortController?.signal?.aborted) {
                return new SlashCommandClosureResult(pipe, true, 'Aborted');
            }
            const cmd = SlashCommandParser.commands[step.name];
            if (!cmd) {
                if (options.handleParserErrors !== false) {
                    console.warn(`Unknown slash command: /${step.name}`);
                }
                continue;
            }

            const rawUnnamed = step.unnamedArg || (typeof pipe === 'string' ? pipe : '');
            const resolvedUnnamed = substituteParams(rawUnnamed, undefined, undefined, undefined, undefined, true, {
                pipe: String(pipe ?? ''),
            });

            const resolvedNamed: Record<string, any> = {
                _scope: scope,
                _hasUnnamedArgument: step.unnamedArg.length > 0,
                _abortController: options.abortController,
            };

            for (const def of cmd.namedArgumentList) {
                if (def.defaultValue !== null && def.defaultValue !== undefined) {
                    resolvedNamed[def.name] = def.defaultValue;
                }
            }
            for (const [k, v] of Object.entries(step.namedArgs)) {
                resolvedNamed[k] = substituteParams(v, undefined, undefined, undefined, undefined, true, {
                    pipe: String(pipe ?? ''),
                });
            }

            const unnamedValue = cmd.splitUnnamedArgument
                ? resolvedUnnamed.split(/\s+/).filter(Boolean)
                : resolvedUnnamed;

            try {
                const res = await cmd.callback(resolvedNamed, unnamedValue);
                if (res !== undefined) {
                    pipe = res;
                }
            } catch (err) {
                if (options.handleExecutionErrors !== false) {
                    console.error(`Error executing /${step.name}:`, err);
                } else {
                    throw err;
                }
                return new SlashCommandClosureResult(pipe, true, err instanceof Error ? err.message : String(err));
            }
        }

        return new SlashCommandClosureResult(pipe);
    }
}

export const parser = new SlashCommandParser();

export interface SlashCommandRuntimeHooks {
    sendUserMessage?: (text: string, opts?: Record<string, any>) => Promise<void>;
    sendSystemMessage?: (type: string, text: string) => Promise<void>;
    triggerGeneration?: (type?: string, params?: Record<string, any>) => Promise<any>;
    deleteMessage?: (index: number) => Promise<void>;
    deleteLastMessage?: () => Promise<void>;
    saveMetadata?: () => Promise<void>;
    saveSettings?: () => Promise<void>;
}

let runtimeHooks: SlashCommandRuntimeHooks = {};

export function bindSlashCommandRuntimeHooks(hooks: SlashCommandRuntimeHooks): void {
    runtimeHooks = { ...runtimeHooks, ...hooks };
}

export async function executeSlashCommandsWithOptions(
    text: string,
    options: {
        handleExecutionErrors?: boolean;
        handleParserErrors?: boolean;
        abortController?: AbortController;
        pipe?: string;
        scope?: Record<string, any>;
    } = {},
): Promise<SlashCommandClosureResult> {
    if (!text || typeof text !== 'string') {
        return new SlashCommandClosureResult('');
    }
    return parser.evaluate(text, options);
}

export async function executeSlashCommands(text: string): Promise<SlashCommandClosureResult> {
    return executeSlashCommandsWithOptions(text);
}

export function registerSlashCommand(
    name: string,
    callback: SlashCommandCallback,
    aliases: string[] = [],
    helpString = '',
    _interrupts = true,
    _purge = true,
): void {
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name,
            callback,
            aliases,
            helpString,
        }),
    );
}

function registerBuiltInSlashCommands(): void {
    // /send - sends a message as the user
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'send',
            aliases: ['say'],
            helpString: 'Adds a user message to the chat without triggering generation.',
            unnamedArgumentList: [SlashCommandArgument.fromProps({ description: 'Message text', isRequired: true })],
            callback: async (args, value) => {
                const text = String(value ?? '');
                if (runtimeHooks.sendUserMessage) {
                    await runtimeHooks.sendUserMessage(text, args);
                } else {
                    const state = useAppStore.getState();
                    state.setChat([
                        ...state.chat,
                        { name: state.name1, is_user: true, mes: text, send_date: Date.now() },
                    ]);
                }
                return text;
            },
        }),
    );

    // /echo - displays a toast notification
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'echo',
            helpString: 'Shows a toast notification.',
            namedArgumentList: [
                SlashCommandNamedArgument.fromProps({
                    name: 'severity',
                    description: 'Toast severity (info, success, warning, error)',
                    defaultValue: 'info',
                }),
                SlashCommandNamedArgument.fromProps({ name: 'title', description: 'Toast title' }),
            ],
            unnamedArgumentList: [SlashCommandArgument.fromProps({ description: 'Message text' })],
            callback: (args, value) => {
                const text = String(value ?? '');
                const severity = String(args?.severity || 'info');
                const title = args?.title ? String(args.title) : undefined;
                const toast = typeof window !== 'undefined' ? window.toastr : undefined;
                if (toast && typeof toast[severity] === 'function') {
                    toast[severity](text, title);
                } else if (toast?.info) {
                    toast.info(text, title);
                } else {
                    console.info(`[echo:${severity}]`, title ? `${title}: ` : '', text);
                }
                return text;
            },
        }),
    );

    // /sys - inserts a narrator / system message
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'sys',
            aliases: ['narrator', 'comment'],
            helpString: 'Adds a system narrator message to the chat.',
            unnamedArgumentList: [SlashCommandArgument.fromProps({ description: 'Message text', isRequired: true })],
            callback: async (_args, value) => {
                const text = String(value ?? '');
                if (runtimeHooks.sendSystemMessage) {
                    await runtimeHooks.sendSystemMessage('generic', text);
                }
                return text;
            },
        }),
    );

    // /getvar
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'getvar',
            helpString: 'Gets a local chat variable.',
            unnamedArgumentList: [SlashCommandArgument.fromProps({ description: 'Variable name', isRequired: true })],
            callback: (_args, value) => {
                const key = String(value ?? '').trim();
                const vars = useAppStore.getState().chat_metadata?.variables;
                if (!vars || !(key in vars)) return '';
                const v = vars[key];
                return v === undefined || v === null ? '' : String(v);
            },
        }),
    );

    // /setvar
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'setvar',
            helpString: 'Sets a local chat variable.',
            namedArgumentList: [SlashCommandNamedArgument.fromProps({ name: 'key', description: 'Variable name' })],
            unnamedArgumentList: [SlashCommandArgument.fromProps({ description: 'Value' })],
            callback: async (args, value) => {
                const key = String(args?.key ?? '').trim();
                if (!key) return '';
                const val = String(value ?? '');
                const state = useAppStore.getState();
                const meta = state.chat_metadata || {};
                const vars = { ...meta.variables, [key]: val };
                state.patchState({ chat_metadata: { ...meta, variables: vars } });
                if (runtimeHooks.saveMetadata) await runtimeHooks.saveMetadata();
                return val;
            },
        }),
    );

    // /getglobalvar
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'getglobalvar',
            helpString: 'Gets a global variable.',
            unnamedArgumentList: [SlashCommandArgument.fromProps({ description: 'Variable name', isRequired: true })],
            callback: (_args, value) => {
                const key = String(value ?? '').trim();
                const vars = useAppStore.getState().extension_settings?.variables?.global;
                if (!vars || !(key in vars)) return '';
                const v = vars[key];
                return v === undefined || v === null ? '' : String(v);
            },
        }),
    );

    // /setglobalvar
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'setglobalvar',
            helpString: 'Sets a global variable.',
            namedArgumentList: [SlashCommandNamedArgument.fromProps({ name: 'key', description: 'Variable name' })],
            unnamedArgumentList: [SlashCommandArgument.fromProps({ description: 'Value' })],
            callback: async (args, value) => {
                const key = String(args?.key ?? '').trim();
                if (!key) return '';
                const val = String(value ?? '');
                const state = useAppStore.getState();
                const vars = state.extension_settings?.variables || { global: {} };
                state.updateExtensionSettings({
                    variables: { ...vars, global: { ...vars.global, [key]: val } },
                });
                if (runtimeHooks.saveSettings) await runtimeHooks.saveSettings();
                return val;
            },
        }),
    );

    // /flushvar
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'flushvar',
            helpString: 'Deletes a local chat variable.',
            unnamedArgumentList: [SlashCommandArgument.fromProps({ description: 'Variable name', isRequired: true })],
            callback: async (_args, value) => {
                const key = String(value ?? '').trim();
                if (!key) return '';
                const state = useAppStore.getState();
                const meta = state.chat_metadata || {};
                const vars = { ...meta.variables };
                delete vars[key];
                state.patchState({ chat_metadata: { ...meta, variables: vars } });
                if (runtimeHooks.saveMetadata) await runtimeHooks.saveMetadata();
                return '';
            },
        }),
    );

    // /inject
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'inject',
            helpString: 'Injects a custom prompt into the context.',
            namedArgumentList: [
                SlashCommandNamedArgument.fromProps({ name: 'id', description: 'Prompt identifier', isRequired: true }),
                SlashCommandNamedArgument.fromProps({
                    name: 'position',
                    description: 'before | after | chat',
                    defaultValue: 'chat',
                }),
                SlashCommandNamedArgument.fromProps({ name: 'depth', description: 'Depth in chat', defaultValue: '4' }),
                SlashCommandNamedArgument.fromProps({
                    name: 'role',
                    description: 'system | user | assistant',
                    defaultValue: 'system',
                }),
                SlashCommandNamedArgument.fromProps({
                    name: 'scan',
                    description: 'Include in WI scan',
                    defaultValue: 'false',
                }),
            ],
            unnamedArgumentList: [SlashCommandArgument.fromProps({ description: 'Prompt content' })],
            callback: (args, value) => {
                const id = String(args?.id || 'slash_inject');
                const posStr = String(args?.position || 'chat').toLowerCase();
                const position = posStr === 'before' ? 2 : posStr === 'after' ? 0 : 1;
                const depth = Number(args?.depth ?? 4);
                const roleStr = String(args?.role || 'system').toLowerCase();
                const role = roleStr === 'user' ? 1 : roleStr === 'assistant' ? 2 : 0;
                const scan = String(args?.scan) === 'true';
                useAppStore.getState().setExtensionPrompt(id, String(value ?? ''), position, depth, scan, role);
                return '';
            },
        }),
    );

    // /flushinject
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'flushinject',
            helpString: 'Removes an injected prompt by ID (or all if omitted).',
            unnamedArgumentList: [SlashCommandArgument.fromProps({ description: 'Prompt identifier' })],
            callback: (_args, value) => {
                const id = String(value ?? '').trim();
                const state = useAppStore.getState();
                if (id) {
                    state.setExtensionPrompt(id, '', 0, 0);
                } else {
                    state.patchState({ extension_prompts: {} });
                }
                return '';
            },
        }),
    );

    // /trigger
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'trigger',
            helpString: 'Triggers a new AI response generation.',
            callback: async () => {
                if (runtimeHooks.triggerGeneration) {
                    await runtimeHooks.triggerGeneration('normal');
                }
                return '';
            },
        }),
    );

    // /cut
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'cut',
            helpString: 'Deletes messages by index or range (e.g., /cut 3 or /cut 2-5).',
            unnamedArgumentList: [
                SlashCommandArgument.fromProps({ description: 'Message index or range', isRequired: true }),
            ],
            callback: async (_args, value) => {
                const raw = String(value ?? '').trim();
                const chat = useAppStore.getState().chat;
                const rangeMatch = raw.match(/^(\d+)\s*-\s*(\d+)$/);
                if (rangeMatch) {
                    const start = Math.max(0, Number(rangeMatch[1]));
                    const end = Math.min(chat.length - 1, Number(rangeMatch[2]));
                    for (let i = end; i >= start; i--) {
                        if (runtimeHooks.deleteMessage) {
                            await runtimeHooks.deleteMessage(i);
                        }
                    }
                    return '';
                }
                const idx = Number(raw);
                if (Number.isInteger(idx) && idx >= 0 && idx < chat.length) {
                    if (runtimeHooks.deleteMessage) {
                        await runtimeHooks.deleteMessage(idx);
                    }
                }
                return '';
            },
        }),
    );

    // /del
    SlashCommandParser.addCommandObject(
        SlashCommand.fromProps({
            name: 'del',
            helpString: 'Deletes the last N messages (default 1).',
            unnamedArgumentList: [SlashCommandArgument.fromProps({ description: 'Count', defaultValue: '1' })],
            callback: async (_args, value) => {
                const count = Math.max(1, Number(value || 1) || 1);
                for (let i = 0; i < count; i++) {
                    if (useAppStore.getState().chat.length === 0) break;
                    if (runtimeHooks.deleteLastMessage) {
                        await runtimeHooks.deleteLastMessage();
                    }
                }
                return '';
            },
        }),
    );
}

registerBuiltInSlashCommands();
