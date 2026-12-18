import { sendOpenAIRequest } from '../../services/prompt-builder.js';
import { useAppStore } from '../../stores/useAppStore.js';

export const ChatCompletionService = {
    async processRequest(custom: Record<string, any>, options: { presetName?: string } = {}): Promise<any> {
        const state = useAppStore.getState();
        const messages = Array.isArray(custom?.messages) ? custom.messages : [];
        return await sendOpenAIRequest('quiet', messages, custom?.signal, {
            settingsOverride: { ...state.oai_settings, ...custom, ...(options.presetName ? {} : {}) },
        });
    },
    createRequestData(custom: Record<string, any>): Record<string, any> {
        return { ...useAppStore.getState().oai_settings, ...custom };
    },
};

export const TextCompletionService = {
    async processRequest(): Promise<never> {
        throw new Error('Local Text Completion API is not supported in this cloud-only fork.');
    },
};

export const ConnectionManagerRequestService = {
    async sendRequest(_profileId: string, prompt: any, _maxTokens?: number): Promise<any> {
        const messages = Array.isArray(prompt) ? prompt : [{ role: 'user', content: String(prompt ?? '') }];
        return await sendOpenAIRequest('quiet', messages);
    },
};
