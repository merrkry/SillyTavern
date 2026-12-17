import { MacroRegistry } from '../../services/macros.js';
import { sendOpenAIRequest } from '../../services/prompt-builder.js';
import { useAppStore } from '../../stores/useAppStore.js';
import {
    activateSendButtons,
    addOneMessage,
    appendMediaToMessage,
    CONNECT_API_MAP,
    callPopup,
    characters,
    chat,
    chat_metadata,
    clearChat,
    create_save,
    deactivateSendButtons,
    deleteLastMessage,
    deleteMessage,
    ensureMessageMediaIsArray,
    event_types,
    eventSource,
    extension_prompts,
    extractMessageFromData,
    Generate,
    generateQuietPrompt,
    generateRaw,
    generateRawData,
    getCharacterCardFields,
    getCharacterSource,
    getCharacters,
    getCurrentChatId,
    getMediaDisplay,
    getMediaIndex,
    getOneCharacter,
    getRequestHeaders,
    getThumbnailUrl,
    hideSwipeButtons,
    isSwipingAllowed,
    main_api,
    max_context,
    menu_type,
    messageFormatting,
    name1,
    name2,
    online_status,
    openCharacterChat,
    printMessages,
    refreshSwipeButtons,
    reloadCurrentChat,
    renameChat,
    saveChatConditional,
    saveMetadata,
    saveReply,
    saveSettingsDebounced,
    scrollChatToBottom,
    scrollOnMediaLoad,
    selectCharacterById,
    sendGenerationRequest,
    sendStreamingRequest,
    sendSystemMessage,
    setExtensionPrompt,
    showSwipeButtons,
    stopGeneration,
    streamingProcessor,
    substituteParams,
    substituteParamsExtended,
    swipe,
    swipe_left,
    swipe_right,
    swipeState,
    this_chid,
    unshallowCharacter,
    updateChatMetadata,
    updateMessageBlock,
} from '../script.js';
import { IGNORE_SYMBOL } from './constants.js';
import {
    extension_settings,
    getExtensionManifest,
    ModuleWorkerWrapper,
    openThirdPartyExtensionMenu,
    renderExtensionTemplate,
    renderExtensionTemplateAsync,
    saveMetadataDebounced,
    UNSET_VALUE,
    writeExtensionField,
    writeExtensionFieldBulk,
} from './extensions.js';
import { groups, openGroupChat, selected_group, unshallowGroupMembers } from './group-chats.js';
import { addLocaleData, getCurrentLocale, t, translate } from './i18n.js';
import { MacrosParser } from './macros.js';
import { getChatCompletionModel, oai_settings } from './openai.js';
import { callGenericPopup, POPUP_RESULT, POPUP_TYPE, Popup } from './popup.js';
import { power_user, registerDebugFunction } from './power-user.js';
import { getPresetManager } from './preset-manager.js';
import { humanizedDateTime, isMobile, shouldSendOnEnter } from './RossAscends-mods.js';
import { getReasoningTemplateByName, parseReasoningFromString, updateReasoningUI } from './reasoning.js';
import {
    ARGUMENT_TYPE,
    executeSlashCommands,
    executeSlashCommandsWithOptions,
    registerSlashCommand,
    SlashCommand,
    SlashCommandArgument,
    SlashCommandEnumValue,
    SlashCommandNamedArgument,
    SlashCommandParser,
} from './slash-commands.js';
import { getTextTokens, getTokenCount, getTokenCountAsync, getTokenizerModel, tokenizers } from './tokenizers.js';
import { importFromExternalUrl, timestampToMoment, uuidv4 } from './utils.js';
import {
    addGlobalVariable,
    addLocalVariable,
    decrementGlobalVariable,
    decrementLocalVariable,
    deleteGlobalVariable,
    deleteLocalVariable,
    existsGlobalVariable,
    existsLocalVariable,
    getGlobalVariable,
    getLocalVariable,
    incrementGlobalVariable,
    incrementLocalVariable,
    setGlobalVariable,
    setLocalVariable,
} from './variables.js';
import {
    convertCharacterBook,
    getWorldInfoPrompt,
    loadWorldInfo,
    reloadEditor,
    saveWorldInfo,
    updateWorldInfoList,
    world_names,
} from './world-info.js';

const accountStorage = {
    getItem(key: string): string | null {
        return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    },
    setItem(key: string, value: string): void {
        if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
    },
    removeItem(key: string): void {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
    },
};

const ToolManager = {
    registerFunctionTool: () => {},
    unregisterFunctionTool: () => {},
    isToolCallingSupported: () => false,
    canPerformToolCalls: () => false,
};

const loader = {
    show: () => {},
    hide: () => {},
};

const ChatCompletionService = {
    processRequest: async (custom: Record<string, any>) => {
        return await sendOpenAIRequest('quiet', custom.messages || [], custom.signal, {
            settingsOverride: { ...useAppStore.getState().oai_settings, ...custom },
        });
    },
};

const ConnectionManagerRequestService = {
    sendRequest: async (_profileId: string, prompt: any) => {
        const messages = Array.isArray(prompt) ? prompt : [{ role: 'user', content: String(prompt ?? '') }];
        return await sendOpenAIRequest('quiet', messages);
    },
};

const macrosCompat = {
    registry: MacroRegistry,
    register: MacroRegistry.registerMacro.bind(MacroRegistry),
    unregister: MacroRegistry.unregisterMacro.bind(MacroRegistry),
};

export function getContext() {
    return {
        accountStorage,
        get chat() {
            return chat;
        },
        get characters() {
            return characters;
        },
        get groups() {
            return groups;
        },
        get name1() {
            return name1;
        },
        get name2() {
            return name2;
        },
        get characterId() {
            return this_chid;
        },
        get groupId() {
            return selected_group;
        },
        get chatId() {
            const state = useAppStore.getState();
            const activeChar = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
            const activeGroup = state.selected_group
                ? state.groups.find((g) => g.id === state.selected_group)
                : undefined;
            return state.currentChatId ?? (activeGroup ? activeGroup.chat_id : activeChar?.chat);
        },
        getCurrentChatId,
        getRequestHeaders,
        reloadCurrentChat,
        renameChat,
        saveSettingsDebounced,
        get onlineStatus() {
            return online_status;
        },
        get maxContext() {
            return Number(max_context);
        },
        get chatMetadata() {
            return chat_metadata;
        },
        saveMetadataDebounced,
        get streamingProcessor() {
            return streamingProcessor;
        },
        eventSource,
        eventTypes: event_types,
        addOneMessage,
        deleteLastMessage,
        deleteMessage,
        generate: Generate,
        sendStreamingRequest,
        sendGenerationRequest,
        stopGeneration,
        tokenizers,
        getTextTokens,
        getTokenCount,
        getTokenCountAsync,
        get extensionPrompts() {
            return extension_prompts;
        },
        setExtensionPrompt,
        updateChatMetadata,
        saveChat: saveChatConditional,
        openCharacterChat,
        openGroupChat,
        saveMetadata,
        sendSystemMessage,
        activateSendButtons,
        deactivateSendButtons,
        saveReply,
        substituteParams,
        substituteParamsExtended,
        SlashCommandParser,
        SlashCommand,
        SlashCommandArgument,
        SlashCommandNamedArgument,
        SlashCommandEnumValue,
        ARGUMENT_TYPE,
        executeSlashCommandsWithOptions,
        registerSlashCommand,
        executeSlashCommands,
        timestampToMoment,
        registerHelper: () => {},
        registerMacro: MacrosParser.registerMacro.bind(MacrosParser),
        unregisterMacro: MacrosParser.unregisterMacro.bind(MacrosParser),
        registerFunctionTool: ToolManager.registerFunctionTool,
        unregisterFunctionTool: ToolManager.unregisterFunctionTool,
        isToolCallingSupported: ToolManager.isToolCallingSupported,
        canPerformToolCalls: ToolManager.canPerformToolCalls,
        ToolManager,
        registerDebugFunction,
        renderExtensionTemplate,
        renderExtensionTemplateAsync,
        registerDataBankScraper: () => {},
        callPopup,
        callGenericPopup,
        showLoader: loader.show,
        hideLoader: loader.hide,
        get mainApi() {
            return main_api;
        },
        get extensionSettings() {
            return extension_settings;
        },
        ModuleWorkerWrapper,
        getTokenizerModel,
        generateQuietPrompt,
        generateRaw,
        generateRawData,
        writeExtensionField,
        writeExtensionFieldBulk,
        getThumbnailUrl,
        selectCharacterById,
        messageFormatting,
        shouldSendOnEnter,
        isMobile,
        t,
        translate,
        getCurrentLocale,
        addLocaleData,
        get tags() {
            return useAppStore.getState().tags;
        },
        get tagMap() {
            return useAppStore.getState().tag_map;
        },
        get menuType() {
            return menu_type;
        },
        createCharacterData: create_save,
        event_types,
        Popup,
        POPUP_TYPE,
        POPUP_RESULT,
        get chatCompletionSettings() {
            return oai_settings;
        },
        textCompletionSettings: {},
        get powerUserSettings() {
            return power_user;
        },
        getCharacters,
        getOneCharacter,
        getCharacterCardFields,
        getCharacterSource,
        importFromExternalUrl,
        importTags: () => {},
        uuidv4,
        humanizedDateTime,
        updateMessageBlock,
        appendMediaToMessage,
        ensureMessageMediaIsArray,
        getMediaDisplay,
        getMediaIndex,
        scrollChatToBottom,
        scrollOnMediaLoad,
        macros: macrosCompat,
        messageFormatter: { format: messageFormatting },
        loader,
        swipe: {
            left: swipe_left,
            right: swipe_right,
            to: swipe,
            show: showSwipeButtons,
            hide: hideSwipeButtons,
            refresh: refreshSwipeButtons,
            isAllowed: isSwipingAllowed,
            state: () => swipeState,
        },
        variables: {
            local: {
                get: getLocalVariable,
                set: setLocalVariable,
                del: deleteLocalVariable,
                add: addLocalVariable,
                inc: incrementLocalVariable,
                dec: decrementLocalVariable,
                has: existsLocalVariable,
            },
            global: {
                get: getGlobalVariable,
                set: setGlobalVariable,
                del: deleteGlobalVariable,
                add: addGlobalVariable,
                inc: incrementGlobalVariable,
                dec: decrementGlobalVariable,
                has: existsGlobalVariable,
            },
        },
        loadWorldInfo,
        saveWorldInfo,
        reloadWorldInfoEditor: reloadEditor,
        updateWorldInfoList,
        convertCharacterBook,
        getWorldInfoPrompt,
        getWorldInfoNames: () => (Array.isArray(world_names) ? [...world_names] : []),
        CONNECT_API_MAP,
        getTextGenServer: () => '',
        extractMessageFromData,
        getPresetManager,
        getChatCompletionModel,
        printMessages,
        clearChat,
        ChatCompletionService,
        TextCompletionService: {},
        ConnectionManagerRequestService,
        updateReasoningUI,
        parseReasoningFromString,
        getReasoningTemplateByName,
        unshallowCharacter,
        unshallowGroupMembers,
        getExtensionManifest,
        openThirdPartyExtensionMenu,
        symbols: {
            ignore: IGNORE_SYMBOL,
        },
        constants: {
            unset: UNSET_VALUE,
        },
    };
}

export default getContext;
