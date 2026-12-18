import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, Plug, Sparkles, Star, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { default_avatar, getThumbnailUrl } from '../compat/script.js';
import { getRegexVersion } from '../services/regex.js';
import { selectCharacterById } from '../services/runtime.js';
import { useAppStore } from '../stores/useAppStore.js';
import { MessageRow } from './MessageRow.js';

export function VirtualizedChatList() {
    const chat = useAppStore((s) => s.chat);
    const characters = useAppStore((s) => s.characters);
    const thisChid = useAppStore((s) => s.this_chid);
    const selectedGroup = useAppStore((s) => s.selected_group);
    const userAvatar = useAppStore((s) => s.user_avatar);
    const isGenerating = useAppStore((s) => s.isGenerating);
    const streamingMessageId = useAppStore((s) => s.streamingMessageId);
    const powerUser = useAppStore((s) => s.power_user);
    const regexScripts = useAppStore((s) => s.extension_settings?.regex);
    const setLeftDrawer = useAppStore((s) => s.setLeftDrawer);
    const setRightDrawer = useAppStore((s) => s.setRightDrawer);

    const scrollRef = useRef<HTMLDivElement | null>(null);
    const isNearBottomRef = useRef(true);
    const [showJumpToBottom, setShowJumpToBottom] = useState(false);

    const activeChar = thisChid !== undefined ? characters[thisChid] : undefined;

    const showTokenCount = powerUser?.message_token_count_enabled !== false;
    const autoParseReasoning = Boolean(powerUser?.reasoning?.auto_parse ?? true);
    const autoExpandReasoning = Boolean(powerUser?.reasoning?.auto_expand ?? false);
    const reasoningPrefix = String(powerUser?.reasoning?.prefix ?? '<think>');
    const reasoningSuffix = String(powerUser?.reasoning?.suffix ?? '</think>');

    const formatRevision = `${getRegexVersion()}_${Array.isArray(regexScripts) ? regexScripts.length : 0}_${Boolean(powerUser?.encode_tags)}_${Boolean(powerUser?.forbid_external_media)}`;

    const virtualizer = useVirtualizer({
        count: chat.length,
        getScrollElement: () => scrollRef.current,
        estimateSize: () => 148,
        overscan: 8,
        paddingStart: 14,
        paddingEnd: 24,
    });

    const handleScroll = useCallback(() => {
        const el = scrollRef.current;
        if (!el) return;
        const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        const near = distFromBottom < 120;
        isNearBottomRef.current = near;
        setShowJumpToBottom(!near && chat.length > 0);
    }, [chat.length]);

    const scrollToBottom = useCallback((smooth = false) => {
        const el = scrollRef.current;
        if (!el) return;
        isNearBottomRef.current = true;
        setShowJumpToBottom(false);
        el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    }, []);

    // Auto-scroll when new messages arrive or streaming updates the tail message
    const lastMessage = chat.length > 0 ? chat[chat.length - 1] : undefined;
    const lastMesLength = lastMessage?.mes?.length ?? 0;
    const lastReasoningLength =
        typeof lastMessage?.extra?.reasoning === 'string' ? lastMessage.extra.reasoning.length : 0;

    useEffect(() => {
        if (!isNearBottomRef.current || chat.length === 0) return;
        void lastMesLength;
        void lastReasoningLength;
        void thisChid;
        const raf = requestAnimationFrame(() => {
            const el = scrollRef.current;
            if (el && isNearBottomRef.current) {
                el.scrollTop = el.scrollHeight;
            }
        });
        return () => cancelAnimationFrame(raf);
    }, [chat.length, lastMesLength, lastReasoningLength, thisChid]);

    // Quick-pick characters for the welcome view
    const quickCharacters = useMemo(() => {
        return characters
            .map((char, idx) => ({ char, idx }))
            .toSorted((a, b) => {
                const favDiff = Number(Boolean(b.char.fav)) - Number(Boolean(a.char.fav));
                if (favDiff !== 0) return favDiff;
                const recentDiff = Number(b.char.date_last_chat || 0) - Number(a.char.date_last_chat || 0);
                if (recentDiff !== 0) return recentDiff;
                return (a.char.name || '').localeCompare(b.char.name || '');
            })
            .slice(0, 12);
    }, [characters]);

    const showWelcome = thisChid === undefined && !selectedGroup && chat.length === 0;
    const virtualItems = virtualizer.getVirtualItems();

    return (
        <div id="sheld" className="relative flex-1 min-h-0 flex flex-col">
            {/*
              `#chat` is the scroll container and every `.mes` row is rendered as a direct
              child of `#chat` so third-party selectors like `$('#chat > .mes')` match directly.
            */}
            <div
                id="chat"
                ref={scrollRef}
                onScroll={handleScroll}
                className="relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
            >
                {showWelcome ? (
                    <div className="welcomePanel max-w-4xl mx-auto px-5 py-10 space-y-8">
                        <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#1d1e2a] to-[#171820] p-6 sm:p-8 shadow-xl">
                            <div className="flex items-start justify-between gap-4 flex-wrap">
                                <div className="space-y-2 max-w-xl">
                                    <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-300">
                                        <Sparkles className="w-3.5 h-3.5" />
                                        SillyTavern Studio
                                    </div>
                                    <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
                                        Choose a character to start chatting
                                    </h1>
                                    <p className="text-sm text-zinc-400 leading-relaxed">
                                        Pick a character card below, open the Characters drawer to import or create one,
                                        or configure your cloud API provider.
                                    </p>
                                </div>
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setLeftDrawer('connection')}
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10 transition-colors"
                                    >
                                        <Plug className="w-3.5 h-3.5 text-indigo-400" />
                                        API Setup
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setRightDrawer('characters')}
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-400 transition-colors"
                                    >
                                        <Users className="w-3.5 h-3.5" />
                                        All Characters ({characters.length})
                                    </button>
                                </div>
                            </div>
                        </div>

                        {quickCharacters.length > 0 ? (
                            <div className="space-y-3">
                                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                                    Quick Pick Characters
                                </h2>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                                    {quickCharacters.map(({ char, idx }) => (
                                        <button
                                            key={char.avatar || `${char.name}_${idx}`}
                                            type="button"
                                            onClick={() => void selectCharacterById(idx)}
                                            className="group flex items-center gap-3 rounded-xl border border-white/8 bg-[#1a1b23] p-3 text-left hover:border-indigo-500/40 hover:bg-[#20222d] transition-all"
                                        >
                                            <img
                                                src={
                                                    char.avatar
                                                        ? getThumbnailUrl('avatar', char.avatar)
                                                        : default_avatar
                                                }
                                                alt={char.name}
                                                loading="lazy"
                                                className="w-12 h-12 rounded-xl object-cover border border-white/10 bg-zinc-900 shrink-0"
                                                onError={(e) => {
                                                    e.currentTarget.src = default_avatar;
                                                }}
                                            />
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-1.5">
                                                    <span className="text-sm font-semibold text-zinc-100 truncate group-hover:text-indigo-200 transition-colors">
                                                        {char.name}
                                                    </span>
                                                    {char.fav && (
                                                        <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0" />
                                                    )}
                                                </div>
                                                <p className="text-xs text-zinc-400 line-clamp-2 mt-0.5">
                                                    {char.creatorcomment ||
                                                        char.data?.creator_notes ||
                                                        char.description ||
                                                        'Click to open chat'}
                                                </p>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ) : (
                            <div className="rounded-xl border border-dashed border-white/12 p-8 text-center text-sm text-zinc-400">
                                No characters found yet. Open the Characters drawer on the right to create or import a
                                PNG / JSON / CharX card.
                            </div>
                        )}
                    </div>
                ) : chat.length === 0 ? (
                    <div className="max-w-2xl mx-auto px-5 py-16 text-center space-y-2">
                        <p className="text-sm font-medium text-zinc-300">
                            {activeChar ? `Ready to chat with ${activeChar.name}` : 'Empty chat'}
                        </p>
                        <p className="text-xs text-zinc-500">Send a message below to begin the conversation.</p>
                    </div>
                ) : (
                    <>
                        {/* Virtual scroll height spacer */}
                        <div
                            aria-hidden="true"
                            style={{
                                height: `${virtualizer.getTotalSize()}px`,
                                width: '1px',
                                pointerEvents: 'none',
                            }}
                        />

                        {virtualItems.map((virtualItem) => {
                            const mes = chat[virtualItem.index];
                            if (!mes) return null;
                            const isLast = virtualItem.index === chat.length - 1;
                            return (
                                <MessageRow
                                    key={virtualItem.key}
                                    index={virtualItem.index}
                                    mes={mes}
                                    isLast={isLast}
                                    isStreaming={isGenerating && streamingMessageId === virtualItem.index}
                                    isGenerating={isGenerating}
                                    activeCharAvatar={activeChar?.avatar}
                                    userAvatar={userAvatar}
                                    showTokenCount={showTokenCount}
                                    autoParseReasoning={autoParseReasoning}
                                    autoExpandReasoning={autoExpandReasoning}
                                    reasoningPrefix={reasoningPrefix}
                                    reasoningSuffix={reasoningSuffix}
                                    formatRevision={formatRevision}
                                    measureRef={virtualizer.measureElement}
                                    style={{
                                        position: 'absolute',
                                        top: 0,
                                        left: 0,
                                        right: 0,
                                        transform: `translateY(${virtualItem.start}px)`,
                                    }}
                                />
                            );
                        })}
                    </>
                )}
            </div>

            {showJumpToBottom && (
                <button
                    type="button"
                    onClick={() => scrollToBottom(true)}
                    className="absolute bottom-4 right-6 z-10 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#1f202b]/95 px-3.5 py-2 text-xs font-medium text-zinc-200 shadow-lg hover:bg-indigo-500 hover:text-white hover:border-indigo-400 transition-colors"
                >
                    <ArrowDown className="w-3.5 h-3.5" />
                    Latest
                </button>
            )}
        </div>
    );
}
