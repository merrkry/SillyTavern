import { FastForward, FileText, RefreshCw, Send, Sparkles, Square, X } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { sendMessageAsUser } from '../compat/script.js';
import { metadata_keys, setFloatingPrompt } from '../compat/scripts/authors-note.js';
import { shouldSendOnEnter } from '../compat/scripts/RossAscends-mods.js';
import { event_types, eventSource } from '../services/events.js';
import { Generate, saveMetadataDebounced, stopGeneration } from '../services/runtime.js';
import { executeSlashCommandsWithOptions, type SlashCommand, SlashCommandParser } from '../services/slash-commands.js';
import { useAppStore } from '../stores/useAppStore.js';
import { notifyToast } from './ui.js';

export function ChatComposer() {
    const isGenerating = useAppStore((s) => s.isGenerating);
    const chatLength = useAppStore((s) => s.chat.length);
    const thisChid = useAppStore((s) => s.this_chid);
    const selectedGroup = useAppStore((s) => s.selected_group);
    const chatMetadata = useAppStore((s) => s.chat_metadata);
    const patchState = useAppStore((s) => s.patchState);

    const [input, setInput] = useState('');
    const [acIndex, setAcIndex] = useState(0);
    const [dismissedAc, setDismissedAc] = useState(false);
    const [showAuthorsNote, setShowAuthorsNote] = useState(false);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);

    const hasTarget = thisChid !== undefined || Boolean(selectedGroup);
    const notePrompt = String(chatMetadata?.[metadata_keys.prompt] ?? '');
    const noteDepth = Number(chatMetadata?.[metadata_keys.depth] ?? 4);
    const notePosition = Number(chatMetadata?.[metadata_keys.position] ?? 1);
    const noteRole = Number(chatMetadata?.[metadata_keys.role] ?? 0);

    // Sync impersonation results into textarea
    useEffect(() => {
        const onImpersonate = (text: string) => {
            if (typeof text === 'string' && text) {
                setInput(text);
                requestAnimationFrame(() => textareaRef.current?.focus());
            }
        };
        eventSource.on(event_types.IMPERSONATE_READY, onImpersonate);
        return () => {
            eventSource.removeListener(event_types.IMPERSONATE_READY, onImpersonate);
        };
    }, []);

    // Auto-resize textarea smoothly
    useEffect(() => {
        const el = textareaRef.current;
        if (!el) return;
        void input;
        el.style.height = 'auto';
        el.style.height = `${Math.min(200, Math.max(42, el.scrollHeight))}px`;
    }, [input]);

    // Slash command autocomplete suggestions
    const slashSuggestions = useMemo<SlashCommand[]>(() => {
        if (dismissedAc || !input.startsWith('/')) return [];
        const spaceIdx = input.search(/\s/);
        if (spaceIdx !== -1) return [];
        const query = input.slice(1).toLowerCase();
        const unique = new Map<string, SlashCommand>();
        for (const cmd of Object.values(SlashCommandParser.commands)) {
            if (!cmd?.name) continue;
            if (!unique.has(cmd.name)) {
                unique.set(cmd.name, cmd);
            }
        }
        return Array.from(unique.values())
            .filter(
                (cmd) =>
                    !query ||
                    cmd.name.toLowerCase().startsWith(query) ||
                    cmd.aliases.some((a) => a.toLowerCase().startsWith(query)),
            )
            .toSorted((a, b) => a.name.localeCompare(b.name))
            .slice(0, 10);
    }, [input, dismissedAc]);

    const safeAcIndex = slashSuggestions.length > 0 ? Math.min(acIndex, slashSuggestions.length - 1) : 0;

    const applySlashSuggestion = (cmd: SlashCommand) => {
        setInput(`/${cmd.name} `);
        setDismissedAc(true);
        requestAnimationFrame(() => textareaRef.current?.focus());
    };

    const submitCurrentInput = async () => {
        if (isGenerating) return;
        // Read directly from DOM ref if an external extension mutated #send_textarea.value
        const rawText = (textareaRef.current?.value ?? input).trim();
        setInput('');
        setDismissedAc(false);
        if (textareaRef.current) {
            textareaRef.current.value = '';
        }

        if (rawText.startsWith('/')) {
            try {
                const res = await executeSlashCommandsWithOptions(rawText);
                if (res.isAborted && res.abortReason) {
                    notifyToast('warning', res.abortReason, 'Slash Command');
                }
            } catch (err: any) {
                notifyToast('error', err?.message || 'Slash command failed');
            }
            return;
        }

        if (!hasTarget) {
            notifyToast('info', 'Select a character first to start chatting.');
            return;
        }

        try {
            if (rawText) {
                await sendMessageAsUser(rawText);
            }
            await Generate('normal');
        } catch (err: any) {
            notifyToast('error', err?.message || 'Generation failed');
        }
    };

    const handleFormSubmit = (e: FormEvent) => {
        e.preventDefault();
        void submitCurrentInput();
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (slashSuggestions.length > 0) {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                setAcIndex((prev) => (prev + 1) % slashSuggestions.length);
                return;
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault();
                setAcIndex((prev) => (prev - 1 + slashSuggestions.length) % slashSuggestions.length);
                return;
            }
            if (e.key === 'Tab') {
                e.preventDefault();
                applySlashSuggestion(slashSuggestions[safeAcIndex]);
                return;
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                setDismissedAc(true);
                return;
            }
        }

        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && shouldSendOnEnter()) {
            e.preventDefault();
            void submitCurrentInput();
        }
    };

    const updateAuthorsNote = (patch: Record<string, any>) => {
        const nextMeta = { ...useAppStore.getState().chat_metadata, ...patch };
        patchState({ chat_metadata: nextMeta });
        setFloatingPrompt();
        saveMetadataDebounced();
    };

    const handleQuickGenerate = async (type: 'regenerate' | 'continue' | 'impersonate') => {
        if (isGenerating || !hasTarget) return;
        try {
            await Generate(type);
        } catch (err: any) {
            notifyToast('error', err?.message || `Failed to ${type}`);
        }
    };

    return (
        <form
            id="send_form"
            onSubmit={handleFormSubmit}
            className="shrink-0 border-t border-white/10 bg-[#171820]/95 backdrop-blur px-3 sm:px-5 pt-2.5 pb-3"
        >
            <div className="max-w-4xl mx-auto relative">
                {/* Quick Replies & JS-Slash-Runner script button mount slot */}
                <div id="qr--bar" className="flex flex-wrap gap-1.5 mb-2 empty:mb-0" />

                {/* Slash command autocomplete dropdown */}
                {slashSuggestions.length > 0 && (
                    <div className="absolute bottom-full left-0 right-0 mb-2 z-30 rounded-xl border border-white/12 bg-[#1c1d27] shadow-2xl overflow-hidden max-h-64 overflow-y-auto">
                        {slashSuggestions.map((cmd, idx) => (
                            <button
                                key={cmd.name}
                                type="button"
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                    applySlashSuggestion(cmd);
                                }}
                                className={`w-full px-3 py-2 text-left flex items-baseline justify-between gap-3 text-xs transition-colors ${
                                    idx === safeAcIndex
                                        ? 'bg-indigo-500/25 text-white'
                                        : 'text-zinc-200 hover:bg-white/6'
                                }`}
                            >
                                <span className="font-mono font-semibold text-indigo-300 shrink-0">/{cmd.name}</span>
                                <span className="text-zinc-400 truncate flex-1">{cmd.helpString || 'Command'}</span>
                            </button>
                        ))}
                    </div>
                )}

                {/* Author's Note popover */}
                {showAuthorsNote && (
                    <div className="absolute bottom-full left-0 mb-2 z-30 w-full sm:w-[420px] rounded-2xl border border-white/12 bg-[#1c1d27] p-3.5 shadow-2xl space-y-3">
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                                Author&apos;s Note (Current Chat)
                            </span>
                            <button
                                type="button"
                                onClick={() => setShowAuthorsNote(false)}
                                className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                            >
                                <X className="w-3.5 h-3.5" />
                            </button>
                        </div>
                        <textarea
                            rows={3}
                            value={notePrompt}
                            placeholder="Write steering instructions injected into the chat..."
                            onChange={(e) => updateAuthorsNote({ [metadata_keys.prompt]: e.target.value })}
                            className="w-full rounded-lg border border-white/10 bg-[#111218] p-2.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                        />
                        <div className="grid grid-cols-3 gap-2">
                            <label className="space-y-1">
                                <span className="text-[11px] text-zinc-400">Position</span>
                                <select
                                    value={notePosition}
                                    onChange={(e) =>
                                        updateAuthorsNote({ [metadata_keys.position]: Number(e.target.value) })
                                    }
                                    className="w-full rounded-lg border border-white/10 bg-[#111218] px-2 py-1 text-xs text-zinc-200"
                                >
                                    <option value={1}>In-Chat @ Depth</option>
                                    <option value={0}>After Char</option>
                                    <option value={2}>Before Prompt</option>
                                </select>
                            </label>
                            <label className="space-y-1">
                                <span className="text-[11px] text-zinc-400">Depth</span>
                                <input
                                    type="number"
                                    min={0}
                                    max={999}
                                    value={noteDepth}
                                    onChange={(e) =>
                                        updateAuthorsNote({ [metadata_keys.depth]: Number(e.target.value) })
                                    }
                                    className="w-full rounded-lg border border-white/10 bg-[#111218] px-2 py-1 text-xs text-zinc-200"
                                />
                            </label>
                            <label className="space-y-1">
                                <span className="text-[11px] text-zinc-400">Role</span>
                                <select
                                    value={noteRole}
                                    onChange={(e) =>
                                        updateAuthorsNote({ [metadata_keys.role]: Number(e.target.value) })
                                    }
                                    className="w-full rounded-lg border border-white/10 bg-[#111218] px-2 py-1 text-xs text-zinc-200"
                                >
                                    <option value={0}>System</option>
                                    <option value={1}>User</option>
                                    <option value={2}>Assistant</option>
                                </select>
                            </label>
                        </div>
                    </div>
                )}

                {/* Composer row */}
                <div
                    id="nonQRFormItems"
                    className="flex items-end gap-2 rounded-2xl border border-white/10 bg-[#12131a] p-1.5 focus-within:border-indigo-500/50 transition-colors"
                >
                    {/* Quick action toolbar */}
                    <div className="flex items-center gap-0.5 pb-1 pl-0.5 shrink-0">
                        <button
                            type="button"
                            title="Author's Note"
                            onClick={() => setShowAuthorsNote((v) => !v)}
                            className={`relative rounded-lg p-1.5 transition-colors ${
                                showAuthorsNote
                                    ? 'bg-indigo-500/20 text-indigo-300'
                                    : 'text-zinc-400 hover:bg-white/8 hover:text-zinc-100'
                            }`}
                        >
                            <FileText className="w-4 h-4" />
                            {notePrompt.trim().length > 0 && (
                                <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-indigo-400" />
                            )}
                        </button>
                        <button
                            type="button"
                            title="Regenerate last response"
                            disabled={isGenerating || chatLength === 0 || !hasTarget}
                            onClick={() => void handleQuickGenerate('regenerate')}
                            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/8 hover:text-zinc-100 disabled:opacity-30 transition-colors"
                        >
                            <RefreshCw className="w-4 h-4" />
                        </button>
                        <button
                            type="button"
                            title="Continue last message"
                            disabled={isGenerating || chatLength === 0 || !hasTarget}
                            onClick={() => void handleQuickGenerate('continue')}
                            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/8 hover:text-zinc-100 disabled:opacity-30 transition-colors"
                        >
                            <FastForward className="w-4 h-4" />
                        </button>
                        <button
                            type="button"
                            title="Impersonate user"
                            disabled={isGenerating || !hasTarget}
                            onClick={() => void handleQuickGenerate('impersonate')}
                            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/8 hover:text-zinc-100 disabled:opacity-30 transition-colors"
                        >
                            <Sparkles className="w-4 h-4" />
                        </button>
                    </div>

                    {/* Message input textarea */}
                    <textarea
                        id="send_textarea"
                        ref={textareaRef}
                        rows={1}
                        value={input}
                        onChange={(e) => {
                            setInput(e.target.value);
                            setAcIndex(0);
                            setDismissedAc(false);
                        }}
                        onKeyDown={handleKeyDown}
                        placeholder={
                            hasTarget ? 'Type a message or /command...' : 'Select a character or run a /command...'
                        }
                        className="flex-1 resize-none bg-transparent py-2 px-1.5 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none leading-relaxed max-h-[200px]"
                    />

                    {/* Send / Stop button */}
                    <div className="pb-0.5 pr-0.5 shrink-0">
                        {isGenerating ? (
                            <button
                                id="mes_stop"
                                type="button"
                                title="Stop generation"
                                onClick={() => stopGeneration()}
                                className="inline-flex items-center justify-center h-9 w-9 rounded-xl bg-red-500/85 text-white hover:bg-red-500 transition-colors"
                            >
                                <Square className="w-4 h-4 fill-current" />
                            </button>
                        ) : (
                            <button
                                id="send_but"
                                type="submit"
                                title="Send message"
                                className="inline-flex items-center justify-center h-9 w-9 rounded-xl bg-indigo-500 text-white hover:bg-indigo-400 transition-colors"
                            >
                                <Send className="w-4 h-4" />
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </form>
    );
}
