import type libs from './lib';
import type { FileAttachment } from './scripts/chats';
import type { IGNORE_SYMBOL, OVERSWIPE_BEHAVIOR } from './scripts/constants';
import type { QuickReplyApi } from './scripts/extensions/quick-reply/api/QuickReplyApi';
import type { oai_settings } from './scripts/openai';
import type { getThemeObject, power_user } from './scripts/power-user';
import type { ReasoningMessageExtra } from './scripts/reasoning';
import type getContext from './scripts/st-context';
import type { ToolInvocation } from './scripts/tool-calling';
import type { getWorldInfoSettings } from './scripts/world-info';

declare global {
    type InstructSettings = typeof power_user.instruct;
    type ContextSettings = typeof power_user.context;
    type ReasoningSettings = typeof power_user.reasoning;
    type ChatCompletionSettings = typeof oai_settings;
    type TextCompletionSettings = Record<string, any>;
    type WorldInfoSettings = ReturnType<typeof getWorldInfoSettings>;
    type MessageTimestamp = string | number | Date;
    type Character = import('./scripts/char-data').v1CharData;
    type ChatMessageExtra = BaseMessageExtra & Partial<ReasoningMessageExtra> & Record<string, any>;
    type Theme = ReturnType<typeof getThemeObject>;

    interface Group {
        id: string;
        name: string;
        members: string[];
        disabled_members: string[];
        chat_id: string;
        chats: string[];
        generation_mode?: number;
        generation_mode_join_prefix?: string;
        generation_mode_join_suffix?: string;
        activation_strategy?: number;
        auto_mode_delay?: number;
        allow_self_responses?: boolean;
        avatar_url?: string;
        hideMutedSprites?: boolean;
        fav?: boolean;
        date_last_chat?: MessageTimestamp;
    }

    interface ChatFile extends Array<ChatMessage> {
        [index: number]: ChatMessage;
        0?: ChatHeader;
    }

    interface ChatHeader {
        chat_metadata: ChatMetadata;
        user_name: 'unused';
        character_name: 'unused';
    }

    interface ChatMetadata {
        tainted?: boolean;
        integrity?: string;
        scenario?: string;
        persona?: string;
        [key: string]: any;
    }

    interface ChatMessage {
        name?: string;
        mes?: string;
        title?: string;
        gen_started?: MessageTimestamp;
        gen_finished?: MessageTimestamp;
        send_date?: MessageTimestamp;
        is_user?: boolean;
        is_system?: boolean;
        force_avatar?: string;
        original_avatar?: string;
        swipes?: string[];
        swipe_info?: SwipeInfo[];
        swipe_id?: number;
        extra?: ChatMessageExtra;
        variables?: Array<Record<string, any>>;
    }

    interface SwipeInfo {
        send_date?: MessageTimestamp;
        gen_started?: MessageTimestamp;
        gen_finished?: MessageTimestamp;
        extra?: ChatMessageExtra;
    }

    interface BaseMessageExtra {
        api?: string;
        model?: string;
        type?: string;
        gen_id?: number;
        bias?: string;
        uses_system_ui?: boolean;
        memory?: string;
        display_text?: string;
        reasoning_display_text?: string;
        tool_invocations?: ToolInvocation[];
        title?: string;
        isSmallSys?: boolean;
        token_count?: number;
        swipeable?: boolean;
        overswipe_behavior?: OVERSWIPE_BEHAVIOR;
        files?: FileAttachment[];
        inline_image?: boolean;
        media_display?: string;
        media_index?: number;
        media?: MediaAttachment[];
        file?: FileAttachment;
        image?: string;
        video?: string;
        image_swipes?: string[];
        append_title?: boolean;
        generationType?: number;
        negative?: string;
        [IGNORE_SYMBOL]?: boolean;
    }

    type MediaAttachment = MediaAttachmentProps & ImageGenerationAttachmentProps & ImageCaptionAttachmentProps;

    interface MediaAttachmentProps {
        url: string;
        title?: string;
        type: string;
        source?: string;
    }

    interface ImageGenerationAttachmentProps {
        generation_type?: number;
        negative?: string;
        width?: number;
        height?: number;
    }

    interface ImageCaptionAttachmentProps {
        append_title?: boolean;
        captioned?: boolean;
    }

    interface MediaState {
        currentTime: number;
        paused: boolean;
    }

    interface ChatCompletionMessage {
        name?: string;
        role: string;
        content: string;
    }

    interface Window {
        ai?: any;
        SillyTavern: {
            getContext: typeof getContext;
            llm?: any;
            libs: typeof libs;
        };
    }

    var pdfjsLib: any;
    var ePub: any;
    var quickReplyApi: QuickReplyApi;

    var SillyTavern: {
        getContext: typeof getContext;
        llm?: any;
        libs: typeof libs;
    };

    interface JQuery {
        nanogallery2(options?: any): JQuery;
        nanogallery2(method: string, options?: any): JQuery;
        pagination(method: 'getCurrentPageNum'): number;
        pagination(method: string, options?: any): JQuery;
        pagination(options?: any): JQuery;
        izoomify(options?: any): JQuery;
    }

    interface JQueryTransitOptions {
        queue?: boolean;
    }

    namespace Select2 {
        interface Options<Result = DataFormat | GroupedDataFormat, RemoteResult = any> {
            searchInputPlaceholder?: string;
            searchInputCssClass?: string;
        }
    }

    function translate(text: string, lang: string, provider?: string | null): Promise<string>;

    interface ConvertVideoArgs {
        buffer: Uint8Array;
        name: string;
    }

    function convertVideoToAnimatedWebp(args: ConvertVideoArgs): Promise<Uint8Array>;

    type ColorPickerEvent = Omit<JQuery.ChangeEvent<HTMLElement>, 'detail'> & {
        detail: {
            rgba: string;
        };
    };

    type SwipeEvent = JQuery.TriggeredEvent<any, any, HTMLElement, HTMLElement>;
}

declare module 'dompurify' {
    interface Config {
        MESSAGE_SANITIZE?: boolean;
        MESSAGE_ALLOW_SYSTEM_UI?: boolean;
    }
}

declare module '../lib/*' {
    const mod: any;
    export default mod;
}

