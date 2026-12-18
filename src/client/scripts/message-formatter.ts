import {
    formatting_stage,
    hook_order,
    MessageFormatterEngine,
    type AddHookOptions,
    type MessageFormattingBase,
    type MessageFormattingContext,
    type MessageFormattingHook,
    type MessageFormattingHookOrder,
    type MessageFormattingStage,
} from '../core/message-formatter.js';
import { messageFormatting } from '../script.js';

export {
    formatting_stage,
    hook_order,
    type AddHookOptions,
    type MessageFormattingBase,
    type MessageFormattingContext,
    type MessageFormattingHook,
    type MessageFormattingHookOrder,
    type MessageFormattingStage,
};

class MessageFormatterImpl extends MessageFormatterEngine {
    static #instance: MessageFormatterImpl | undefined;

    static get instance(): MessageFormatterImpl {
        MessageFormatterImpl.#instance ??= new MessageFormatterImpl();
        return MessageFormatterImpl.#instance;
    }

    /**
     * Formats a message using the full pipeline (including all registered hooks).
     */
    format(
        mes: string,
        characterName: string,
        isSystem: boolean,
        isUser: boolean,
        messageId: number,
        sanitizerOverrides: Record<string, unknown> = {},
        isReasoning = false,
    ): string {
        return messageFormatting(mes, characterName, isSystem, isUser, messageId, sanitizerOverrides, isReasoning);
    }
}

export const MessageFormatter = MessageFormatterImpl.instance;
