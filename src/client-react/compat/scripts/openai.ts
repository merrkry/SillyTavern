import {
    MINIMAX_ENDPOINT,
    POLLINATIONS_ENDPOINT,
    SILICONFLOW_ENDPOINT,
    ZAI_ENDPOINT,
} from '../../../shared/constants.js';
import {
    ChatCompletion,
    chat_completion_sources,
    createGenerationParameters,
    custom_prompt_post_processing_types,
    formatWorldInfo,
    getChatCompletionModel,
    getPromptPosition,
    getPromptRole,
    getStreamingReply,
    IdentifierNotFoundError,
    isAudioInliningSupported,
    isImageInliningSupported,
    isReasoningSignatureSupported,
    isVideoInliningSupported,
    Message,
    MessageCollection,
    openai_max_stop_strings,
    openai_messages_count,
    parseExampleIntoIndividual,
    prepareOpenAIMessages,
    promptManager,
    proxies,
    reasoning_effort_types,
    selected_proxy,
    sendOpenAIRequest,
    setOpenAIMessageExamples,
    setOpenAIMessages,
    setupChatCompletionPromptManager,
    TokenHandler,
    tryParseStreamingError,
    verbosity_levels,
} from '../../services/prompt-builder.js';
import { useAppStore } from '../../stores/useAppStore.js';

export let oai_settings: Record<string, any> = useAppStore.getState().oai_settings;
export let openai_settings: Array<Record<string, any>> = useAppStore.getState().openai_settings;
export let openai_setting_names: Record<string, number> = useAppStore.getState().openai_setting_names;
export let model_list: Array<{ id: string; name?: string; context_length?: number }> =
    useAppStore.getState().availableModels;

useAppStore.subscribe((state) => {
    oai_settings = state.oai_settings;
    openai_settings = state.openai_settings;
    openai_setting_names = state.openai_setting_names;
    model_list = state.availableModels;
});

export const tool_reasoning_modes = {
    AUTO: 'auto',
    OFF: 'off',
    ON: 'on',
} as const;

export const settingsToUpdate: Record<string, any> = {};

export function getChatCompletionPreset(name?: string): Record<string, any> {
    if (!name) return useAppStore.getState().oai_settings;
    const state = useAppStore.getState();
    const idx = state.openai_setting_names[name];
    return idx !== undefined ? state.openai_settings[idx] : state.oai_settings;
}

export function getPresetApplicationPromise(): Promise<void> {
    return Promise.resolve();
}

export async function loadProxyPresets(): Promise<void> {}
export function loadOpenAISettings(): void {}
export function initOpenAI(): void {
    setupChatCompletionPromptManager();
}

export {
    ChatCompletion,
    chat_completion_sources,
    createGenerationParameters,
    custom_prompt_post_processing_types,
    formatWorldInfo,
    getChatCompletionModel,
    getPromptPosition,
    getPromptRole,
    getStreamingReply,
    IdentifierNotFoundError,
    isAudioInliningSupported,
    isImageInliningSupported,
    isReasoningSignatureSupported,
    isVideoInliningSupported,
    Message,
    MessageCollection,
    MINIMAX_ENDPOINT,
    openai_max_stop_strings,
    openai_messages_count,
    POLLINATIONS_ENDPOINT,
    parseExampleIntoIndividual,
    prepareOpenAIMessages,
    promptManager,
    proxies,
    reasoning_effort_types,
    SILICONFLOW_ENDPOINT,
    selected_proxy,
    sendOpenAIRequest,
    setOpenAIMessageExamples,
    setOpenAIMessages,
    setupChatCompletionPromptManager,
    TokenHandler,
    tryParseStreamingError,
    verbosity_levels,
    ZAI_ENDPOINT,
};
