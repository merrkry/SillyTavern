import {
    ArrowRightToLine,
    Brain,
    Check,
    ChevronLeft,
    ChevronRight,
    Copy,
    Eye,
    EyeOff,
    Pencil,
    RefreshCw,
    Trash2,
    X,
} from 'lucide-react';
import { type CSSProperties, memo, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage } from '../../shared/types.js';
import { default_avatar, getThumbnailUrl, system_avatar } from '../compat/script.js';
import { getUserAvatar } from '../compat/scripts/personas.js';
import { messageFormatting, parseReasoningFromString } from '../services/markdown.js';
import { deleteMessage, editMessage, Generate, saveChatConditional, swipe } from '../services/runtime.js';
import { getTokenCount } from '../services/tokenizers.js';
import { useAppStore } from '../stores/useAppStore.js';
import { notifyToast } from './ui.js';

export interface MessageRowProps {
    index: number;
    mes: ChatMessage;
    isLast: boolean;
    isStreaming: boolean;
    isGenerating: boolean;
    activeCharAvatar?: string;
    userAvatar: string;
    showTokenCount: boolean;
    autoParseReasoning: boolean;
    autoExpandReasoning: boolean;
    reasoningPrefix: string;
    reasoningSuffix: string;
    formatRevision: string;
    style: CSSProperties;
    measureRef: (node: HTMLDivElement | null) => void;
}

function formatSendDate(sendDate?: string | number): string {
    if (!sendDate) return '';
    const d = typeof sendDate === 'number' ? new Date(sendDate) : new Date(sendDate);
    if (Number.isNaN(d.getTime())) return String(sendDate);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

async function triggerMessageAction(genType: 'regenerate' | 'continue'): Promise<void> {
    try {
        await Generate(genType);
    } catch (err: any) {
        notifyToast('error', err?.message || `Failed to ${genType}`);
    }
}

export const MessageRow = memo(function MessageRow({
    index,
    mes,
    isLast,
    isStreaming,
    isGenerating,
    activeCharAvatar,
    userAvatar,
    showTokenCount,
    autoParseReasoning,
    autoExpandReasoning,
    reasoningPrefix,
    reasoningSuffix,
    formatRevision,
    style,
    measureRef,
}: MessageRowProps) {
    const [isEditing, setIsEditing] = useState(false);
    const [editDraft, setEditDraft] = useState('');
    const [copied, setCopied] = useState(false);
    const mesTextRef = useRef<HTMLDivElement | null>(null);
    const editAreaRef = useRef<HTMLTextAreaElement | null>(null);

    useEffect(() => {
        if (isEditing) {
            editAreaRef.current?.focus();
        }
    }, [isEditing]);

    const swipeId = mes.swipe_id ?? 0;
    const totalSwipes = Array.isArray(mes.swipes) && mes.swipes.length > 0 ? mes.swipes.length : 1;

    // Extract reasoning block from structured extra.reasoning or inline <think> tags
    const { reasoningText, bodyText } = useMemo(() => {
        const extraReasoning = typeof mes.extra?.reasoning === 'string' ? mes.extra.reasoning : '';
        if (extraReasoning) {
            return { reasoningText: extraReasoning, bodyText: mes.mes || '' };
        }
        if (autoParseReasoning && !mes.is_user && mes.mes) {
            const parsed = parseReasoningFromString(mes.mes, {
                strict: !isStreaming,
                prefix: reasoningPrefix,
                suffix: reasoningSuffix,
            });
            if (parsed) {
                return { reasoningText: parsed.reasoning, bodyText: parsed.content };
            }
        }
        return { reasoningText: '', bodyText: mes.mes || '' };
    }, [mes.extra?.reasoning, mes.mes, mes.is_user, autoParseReasoning, isStreaming, reasoningPrefix, reasoningSuffix]);

    const formattedHtml = useMemo(() => {
        void formatRevision;
        return messageFormatting(bodyText, mes.name, Boolean(mes.is_system), Boolean(mes.is_user), index);
    }, [bodyText, mes.name, mes.is_system, mes.is_user, index, formatRevision]);

    const reasoningHtml = useMemo(() => {
        if (!reasoningText) return '';
        void formatRevision;
        return messageFormatting(reasoningText, mes.name, false, false, index, undefined, true);
    }, [reasoningText, mes.name, index, formatRevision]);

    const tokenCount = useMemo(() => {
        if (!showTokenCount) return 0;
        if (typeof mes.extra?.token_count === 'number') return mes.extra.token_count;
        return getTokenCount(mes.mes || '');
    }, [showTokenCount, mes.extra?.token_count, mes.mes]);

    // Lazily highlight code blocks and attach copy buttons
    useEffect(() => {
        const container = mesTextRef.current;
        if (!container || !formattedHtml) return;
        const preNodes = container.querySelectorAll('pre');
        if (preNodes.length === 0) return;

        let cancelled = false;

        const enhanceCodeBlocks = async () => {
            const codeNodes = Array.from(container.querySelectorAll('pre code')).filter(
                (el) => !(el as HTMLElement).dataset.highlighted,
            );
            if (codeNodes.length > 0) {
                try {
                    const hljsMod = (window as unknown as Record<string, any>).hljs
                        ? (window as unknown as Record<string, any>).hljs
                        : (await import('highlight.js/lib/common')).default;
                    if (cancelled) return;
                    for (const codeEl of codeNodes) {
                        try {
                            hljsMod.highlightElement(codeEl);
                        } catch {
                            // Ignore unknown language highlighting failures
                        }
                    }
                } catch {
                    // Highlighting is progressive enhancement
                }
            }

            if (cancelled) return;
            for (const pre of Array.from(preNodes)) {
                if (pre.querySelector('.st-code-copy-btn')) continue;
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className =
                    'st-code-copy-btn absolute top-2 right-2 rounded-md border border-white/10 bg-[#181922]/90 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-white/15 hover:text-white transition-colors';
                btn.textContent = 'Copy';
                btn.addEventListener('click', () => {
                    const codeText = pre.querySelector('code')?.textContent ?? pre.textContent ?? '';
                    void navigator.clipboard.writeText(codeText).then(() => {
                        btn.textContent = 'Copied';
                        setTimeout(() => {
                            btn.textContent = 'Copy';
                        }, 1500);
                    });
                });
                pre.appendChild(btn);
            }
        };

        void enhanceCodeBlocks();
        return () => {
            cancelled = true;
        };
    }, [formattedHtml]);

    const avatarSrc = useMemo(() => {
        if (mes.force_avatar) return mes.force_avatar;
        if (mes.is_user) {
            return userAvatar ? getThumbnailUrl('persona', userAvatar) : getUserAvatar();
        }
        if (mes.is_system) {
            return system_avatar;
        }
        if (activeCharAvatar) {
            return getThumbnailUrl('avatar', activeCharAvatar);
        }
        return default_avatar;
    }, [mes.force_avatar, mes.is_user, mes.is_system, userAvatar, activeCharAvatar]);

    const handleStartEdit = () => {
        setEditDraft(mes.mes || '');
        setIsEditing(true);
    };

    const handleSaveEdit = async () => {
        setIsEditing(false);
        await editMessage(index, editDraft);
    };

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(mes.mes || '');
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
        } catch {
            notifyToast('error', 'Failed to copy to clipboard');
        }
    };

    const handleToggleHidden = async () => {
        const state = useAppStore.getState();
        if (index < 0 || index >= state.chat.length) return;
        const nextChat = [...state.chat];
        nextChat[index] = { ...nextChat[index], is_system: !nextChat[index].is_system };
        state.setChat(nextChat);
        await saveChatConditional();
    };

    const handleDelete = async () => {
        await deleteMessage(index);
    };

    const handleSwipe = async (dir: 'left' | 'right') => {
        if (isGenerating) return;
        try {
            await swipe(dir, index);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Swipe generation failed');
        }
    };

    const showSwipes = !mes.is_user && !mes.is_system && (totalSwipes > 1 || isLast);
    const timeLabel = formatSendDate(mes.send_date);
    const modelLabel = typeof mes.extra?.model === 'string' && mes.extra.model ? mes.extra.model : '';

    return (
        <div
            ref={measureRef}
            data-index={index}
            style={style}
            className={`mes group px-3 sm:px-5 py-1.5 ${isLast ? 'last_mes' : ''}`}
            mesid={String(index)}
            swipeid={String(swipeId)}
            ch_name={mes.name ?? ''}
            is_user={String(Boolean(mes.is_user))}
            is_system={String(Boolean(mes.is_system))}
            force_avatar={String(Boolean(mes.force_avatar))}
            type={String(mes.extra?.type ?? '')}
        >
            <div
                className={`max-w-4xl mx-auto rounded-2xl border px-3.5 py-3 transition-colors ${
                    mes.is_system
                        ? 'border-amber-500/20 bg-amber-950/15 opacity-80'
                        : mes.is_user
                          ? 'border-indigo-500/20 bg-indigo-950/20'
                          : 'border-white/8 bg-[#1a1b23]'
                }`}
            >
                <div className="flex gap-3">
                    {/* Avatar */}
                    <div className="avatar shrink-0 pt-0.5">
                        <img
                            src={avatarSrc}
                            alt={mes.name || 'Avatar'}
                            loading="lazy"
                            className="w-10 h-10 rounded-xl object-cover border border-white/10 bg-zinc-900"
                            onError={(e) => {
                                const img = e.currentTarget;
                                if (!img.dataset.fallbackApplied) {
                                    img.dataset.fallbackApplied = '1';
                                    img.src = mes.is_user ? getUserAvatar(userAvatar) : default_avatar;
                                }
                            }}
                        />
                    </div>

                    {/* Message body column */}
                    <div className="min-w-0 flex-1">
                        {/* Header row */}
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <span className="ch_name inline-flex items-center gap-1.5">
                                    <span
                                        className={`name_text text-sm font-semibold truncate ${
                                            mes.is_user
                                                ? 'text-indigo-300'
                                                : mes.is_system
                                                  ? 'text-amber-300'
                                                  : 'text-zinc-100'
                                        }`}
                                    >
                                        {mes.name || (mes.is_user ? 'User' : 'Assistant')}
                                    </span>
                                </span>

                                <span className="mesIDDisplay text-[11px] font-mono text-zinc-500">#{index}</span>

                                {timeLabel && <span className="text-[11px] text-zinc-500">{timeLabel}</span>}

                                {showTokenCount && (
                                    <span className="tokenCounterDisplay rounded bg-white/5 px-1.5 py-0.5 text-[10px] font-mono text-zinc-400">
                                        {tokenCount}t
                                    </span>
                                )}

                                {modelLabel && (
                                    <span className="hidden sm:inline-block max-w-[160px] truncate rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-zinc-400">
                                        {modelLabel}
                                    </span>
                                )}

                                {mes.is_system && (
                                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                                        Hidden / System
                                    </span>
                                )}
                            </div>

                            {/* Action buttons */}
                            <div
                                className={`flex items-center gap-0.5 transition-opacity ${
                                    isLast || isEditing
                                        ? 'opacity-100'
                                        : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                                }`}
                            >
                                {!isEditing && (
                                    <>
                                        <button
                                            type="button"
                                            title="Edit message"
                                            onClick={handleStartEdit}
                                            className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 transition-colors"
                                        >
                                            <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                            type="button"
                                            title="Copy text"
                                            onClick={() => void handleCopy()}
                                            className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 transition-colors"
                                        >
                                            {copied ? (
                                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                                            ) : (
                                                <Copy className="w-3.5 h-3.5" />
                                            )}
                                        </button>
                                        <button
                                            type="button"
                                            title={mes.is_system ? 'Unhide from prompt' : 'Hide from prompt'}
                                            onClick={() => void handleToggleHidden()}
                                            className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 transition-colors"
                                        >
                                            {mes.is_system ? (
                                                <Eye className="w-3.5 h-3.5 text-amber-300" />
                                            ) : (
                                                <EyeOff className="w-3.5 h-3.5" />
                                            )}
                                        </button>
                                        {isLast && !mes.is_user && !isGenerating && (
                                            <>
                                                <button
                                                    type="button"
                                                    title="Regenerate"
                                                    onClick={() => void triggerMessageAction('regenerate')}
                                                    className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 transition-colors"
                                                >
                                                    <RefreshCw className="w-3.5 h-3.5" />
                                                </button>
                                                <button
                                                    type="button"
                                                    title="Continue message"
                                                    onClick={() => void triggerMessageAction('continue')}
                                                    className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 transition-colors"
                                                >
                                                    <ArrowRightToLine className="w-3.5 h-3.5" />
                                                </button>
                                            </>
                                        )}
                                        <button
                                            type="button"
                                            title="Delete message"
                                            disabled={isGenerating}
                                            onClick={() => void handleDelete()}
                                            className="rounded-md p-1 text-zinc-400 hover:bg-red-500/20 hover:text-red-300 disabled:opacity-40 transition-colors"
                                        >
                                            <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                    </>
                                )}
                            </div>
                        </div>

                        {/* Reasoning / Thinking collapsible block */}
                        {reasoningText && !isEditing && (
                            <details
                                className="mes_reasoning_details mb-2.5 rounded-xl border border-indigo-400/20 bg-indigo-950/20 overflow-hidden"
                                open={(isStreaming && !bodyText) || autoExpandReasoning}
                            >
                                <summary className="cursor-pointer select-none px-3 py-1.5 text-xs font-medium text-indigo-300/90 flex items-center gap-1.5 hover:bg-indigo-500/10 transition-colors">
                                    <Brain className="w-3.5 h-3.5 shrink-0" />
                                    <span>Thought Process</span>
                                    {typeof mes.extra?.reasoning_duration === 'number' && (
                                        <span className="text-[11px] text-indigo-300/60">
                                            ({(mes.extra.reasoning_duration / 1000).toFixed(1)}s)
                                        </span>
                                    )}
                                </summary>
                                <div
                                    className="mes_reasoning px-3 py-2 text-xs leading-relaxed text-zinc-300/85 border-t border-indigo-400/15"
                                    // biome-ignore lint/security/noDangerouslySetInnerHtml: HTML is sanitized by DOMPurify inside messageFormatting
                                    dangerouslySetInnerHTML={{ __html: reasoningHtml }}
                                />
                            </details>
                        )}

                        {/* Message content or inline edit textarea */}
                        {isEditing ? (
                            <div className="space-y-2">
                                <textarea
                                    ref={editAreaRef}
                                    rows={Math.min(16, Math.max(3, editDraft.split('\n').length + 1))}
                                    value={editDraft}
                                    onChange={(e) => setEditDraft(e.target.value)}
                                    onKeyDown={(e) => {
                                        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                                            e.preventDefault();
                                            void handleSaveEdit();
                                        } else if (e.key === 'Escape') {
                                            e.preventDefault();
                                            setIsEditing(false);
                                        }
                                    }}
                                    className="w-full rounded-xl border border-indigo-500/40 bg-[#111218] p-2.5 text-sm text-zinc-100 leading-relaxed focus:border-indigo-400 focus:outline-none"
                                />
                                <div className="flex items-center justify-end gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setIsEditing(false)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-3 py-1 text-xs text-zinc-300 hover:bg-white/10"
                                    >
                                        <X className="w-3.5 h-3.5" />
                                        Cancel
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void handleSaveEdit()}
                                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-400"
                                    >
                                        <Check className="w-3.5 h-3.5" />
                                        Save
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div className="relative">
                                <div
                                    ref={mesTextRef}
                                    className="mes_text text-[15px] leading-relaxed text-zinc-100 break-words"
                                    // biome-ignore lint/security/noDangerouslySetInnerHtml: HTML is sanitized by DOMPurify inside messageFormatting
                                    dangerouslySetInnerHTML={{ __html: formattedHtml }}
                                />
                                {isStreaming && (
                                    <span
                                        role="status"
                                        aria-label="Streaming"
                                        className="inline-block w-2 h-4 ml-1 align-middle rounded-xs bg-indigo-400 animate-pulse"
                                    />
                                )}
                            </div>
                        )}

                        {/* Swipes bar */}
                        {showSwipes && !isEditing && (
                            <div className="mt-2.5 pt-2 border-t border-white/6 flex items-center justify-between text-xs text-zinc-400">
                                <div className="flex items-center gap-1.5">
                                    <button
                                        type="button"
                                        title="Previous swipe"
                                        disabled={swipeId <= 0 || isGenerating}
                                        onClick={() => void handleSwipe('left')}
                                        className="rounded-md p-1 hover:bg-white/10 hover:text-zinc-100 disabled:opacity-30 transition-colors"
                                    >
                                        <ChevronLeft className="w-3.5 h-3.5" />
                                    </button>
                                    <span className="swipes-counter font-mono text-[11px] tabular-nums px-1">
                                        {swipeId + 1} / {totalSwipes}
                                    </span>
                                    <button
                                        type="button"
                                        title={
                                            isLast && swipeId + 1 >= totalSwipes ? 'Generate new swipe' : 'Next swipe'
                                        }
                                        disabled={isGenerating || (!isLast && swipeId + 1 >= totalSwipes)}
                                        onClick={() => void handleSwipe('right')}
                                        className="rounded-md p-1 hover:bg-white/10 hover:text-zinc-100 disabled:opacity-30 transition-colors"
                                    >
                                        <ChevronRight className="w-3.5 h-3.5" />
                                    </button>
                                </div>

                                {typeof mes.extra?.time_to_first_token === 'number' && (
                                    <span className="text-[10px] font-mono text-zinc-500">
                                        TTFT {(mes.extra.time_to_first_token / 1000).toFixed(2)}s
                                    </span>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
});
