import {
    extractReasoningFromData,
    extractReasoningSignatureFromData,
    formatReasoning,
    parseReasoningFromString,
    removeReasoningFromString,
} from '../../services/markdown.js';
import { getChatCompletionModel } from '../../services/prompt-builder.js';
import { useAppStore } from '../../stores/useAppStore.js';

export interface ReasoningTemplate {
    name: string;
    prefix: string;
    suffix: string;
    separator: string;
}

export const DEFAULT_REASONING_TEMPLATE = 'Think XML';

export const reasoning_templates: ReasoningTemplate[] = [
    { name: 'Think XML', prefix: '<think>', suffix: '</think>', separator: '\n\n' },
    { name: 'DeepSeek', prefix: '<think>\n', suffix: '\n</think>', separator: '\n\n' },
];

export const ReasoningType = {
    Model: 'model',
    Parsed: 'parsed',
    Manual: 'manual',
    Edited: 'edited',
} as const;

export const ReasoningState = {
    None: 'none',
    Thinking: 'thinking',
    Done: 'done',
    Hidden: 'hidden',
} as const;

export function getReasoningTemplateByName(name: string): ReasoningTemplate | undefined {
    return reasoning_templates.find((t) => t.name === name) ?? reasoning_templates[0];
}

export function isHiddenReasoningModel(): boolean {
    if (useAppStore.getState().main_api !== 'openai') return false;
    const model = (getChatCompletionModel() || '').toLowerCase();
    return ['gpt-4.5', 'o1', 'o3', 'gemini-2.0-flash-thinking-exp', 'gemini-2.0-pro-exp'].some((prefix) =>
        model.startsWith(prefix),
    );
}

export function updateReasoningUI(_messageIdOrElement?: any, _options?: any): void {
    // React message component renders reasoning blocks reactively from message.extra.reasoning.
}

export class ReasoningHandler {
    state: string = ReasoningState.None;
    type: string | null = null;
    reasoning = '';
    reasoningDisplayText: string | null = null;
    startTime: Date | null = null;
    endTime: Date | null = null;
    initialTime: Date;

    constructor(timeStarted: Date | null = null) {
        this.initialTime = timeStarted ?? new Date();
    }

    initHandleMessage(_messageIdOrElement?: any, _options?: any): void {}
    updateReasoning(text: string): void {
        this.reasoning = text;
        this.state = text ? ReasoningState.Thinking : ReasoningState.None;
    }
    finish(): void {
        this.endTime = new Date();
        this.state = this.reasoning ? ReasoningState.Done : ReasoningState.None;
    }
}

export class PromptReasoning {
    reasoning = '';
    constructor(reasoning = '') {
        this.reasoning = reasoning;
    }
}

export function parseReasoningInSwipes(message: any): void {
    if (!message || !Array.isArray(message.swipes)) return;
    for (let i = 0; i < message.swipes.length; i++) {
        const parsed = parseReasoningFromString(message.swipes[i], { strict: true });
        if (parsed) {
            message.swipes[i] = parsed.content;
            if (!Array.isArray(message.swipe_info)) message.swipe_info = [];
            message.swipe_info[i] = {
                ...message.swipe_info[i],
                extra: {
                    ...message.swipe_info[i]?.extra,
                    reasoning: parsed.reasoning,
                    reasoning_type: ReasoningType.Parsed,
                },
            };
        }
    }
}

export function loadReasoningTemplates(templates?: ReasoningTemplate[]): void {
    if (Array.isArray(templates) && templates.length > 0) {
        reasoning_templates.splice(0, reasoning_templates.length, ...templates);
    }
}

export function initReasoning(): void {}

export {
    extractReasoningFromData,
    extractReasoningSignatureFromData,
    formatReasoning,
    parseReasoningFromString,
    removeReasoningFromString,
};
