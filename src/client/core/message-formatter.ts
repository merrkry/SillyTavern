/**
 * Strictly typed message formatting hook pipeline.
 * Pure, DOM-free core engine extracted from `src/client/scripts/message-formatter.ts`.
 * Maintains pre-sorted stage buckets so `runStage` performs zero per-message sorting or copying.
 */

export const formatting_stage = {
    BEFORE_REGEX: 'beforeRegex',
    AFTER_REGEX: 'afterRegex',
    AFTER_MARKDOWN: 'afterMarkdown',
} as const;

export type MessageFormattingStage = (typeof formatting_stage)[keyof typeof formatting_stage];

export const hook_order = {
    EARLIEST: 0,
    EARLY: 10,
    NORMAL: 50,
    LATE: 90,
    LATEST: 100,
} as const;

export type MessageFormattingHookOrder = (typeof hook_order)[keyof typeof hook_order] | number;

export interface MessageFormattingBase {
    ch_name?: string;
    characterName?: string;
    isSystem: boolean;
    isUser: boolean;
    messageId: number;
    isReasoning: boolean;
}

export type MessageFormattingContext = Readonly<MessageFormattingBase & { stage: MessageFormattingStage }>;

export type MessageFormattingHook = (mes: string, ctx: MessageFormattingContext) => string;

export interface AddHookOptions {
    stage?: MessageFormattingStage;
    order?: MessageFormattingHookOrder;
}

interface RegisteredHook {
    fn: MessageFormattingHook;
    order: number;
    sequence: number;
}

export class MessageFormatterEngine {
    readonly stage = formatting_stage;
    readonly order = hook_order;

    readonly #hooks = new Map<MessageFormattingStage, RegisteredHook[]>();
    #sequence = 0;

    constructor() {
        this.#hooks.set(formatting_stage.BEFORE_REGEX, []);
        this.#hooks.set(formatting_stage.AFTER_REGEX, []);
        this.#hooks.set(formatting_stage.AFTER_MARKDOWN, []);
    }

    addHook(
        fn: MessageFormattingHook,
        { stage = formatting_stage.AFTER_MARKDOWN, order = hook_order.NORMAL }: AddHookOptions = {},
    ): void {
        if (typeof fn !== 'function') {
            throw new TypeError('MessageFormatter: hook must be a function');
        }
        if (fn.constructor?.name === 'AsyncFunction') {
            throw new TypeError(
                `MessageFormatter: hook registered for stage '${stage}' must be synchronous - async functions are not supported`,
            );
        }
        const bucket = this.#hooks.get(stage);
        if (!bucket) {
            throw new RangeError(`MessageFormatter: unknown stage '${String(stage)}'`);
        }

        const entry: RegisteredHook = { fn, order, sequence: this.#sequence++ };
        // Keep bucket stably sorted on insert so `runStage` allocates and sorts nothing per message.
        let insertIndex = bucket.length;
        while (insertIndex > 0) {
            const prev = bucket[insertIndex - 1];
            if (!prev || prev.order <= entry.order) {
                break;
            }
            insertIndex--;
        }
        bucket.splice(insertIndex, 0, entry);
    }

    runStage(stage: MessageFormattingStage, mes: string, base: MessageFormattingBase): string {
        const bucket = this.#hooks.get(stage);
        if (!bucket?.length) {
            return mes;
        }
        const ctx: MessageFormattingContext = Object.freeze({ ...base, stage });
        let current = mes;
        for (const { fn } of bucket) {
            try {
                const result: unknown = fn(current, ctx);
                if (typeof result !== 'string') {
                    console.warn(
                        `[MessageFormatter] Hook at stage '${stage}' returned ${result instanceof Promise ? 'a Promise (hook may be async)' : typeof result} instead of a string. The hook's return value has been ignored.`,
                    );
                } else {
                    current = result;
                }
            } catch (error) {
                console.error(`[MessageFormatter] Hook error at stage '${stage}':`, error);
            }
        }
        return current;
    }
}
