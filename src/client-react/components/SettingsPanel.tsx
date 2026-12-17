import { metadata_keys, setFloatingPrompt } from '../compat/scripts/authors-note.js';
import { clearMarkdownCache } from '../services/markdown.js';
import { saveMetadataDebounced, saveSettingsDebounced } from '../services/runtime.js';
import { useAppStore } from '../stores/useAppStore.js';
import { SectionCard, ToggleRow } from './ui.js';

export function SettingsPanel() {
    const powerUser = useAppStore((s) => s.power_user);
    const oai = useAppStore((s) => s.oai_settings);
    const chatMetadata = useAppStore((s) => s.chat_metadata);
    const extSettings = useAppStore((s) => s.extension_settings);
    const updatePowerUser = useAppStore((s) => s.updatePowerUser);
    const updateOaiSettings = useAppStore((s) => s.updateOaiSettings);
    const updateExtensionSettings = useAppStore((s) => s.updateExtensionSettings);
    const patchState = useAppStore((s) => s.patchState);

    const reasoning = powerUser?.reasoning || {};

    const patchPU = (patch: Record<string, any>, flushMarkdown = false) => {
        updatePowerUser(patch);
        if (flushMarkdown) {
            clearMarkdownCache();
        }
        saveSettingsDebounced();
    };

    const patchReasoning = (patch: Record<string, any>) => {
        updatePowerUser({ reasoning: { ...reasoning, ...patch } });
        saveSettingsDebounced();
    };

    const patchAuthorsNote = (patch: Record<string, any>) => {
        const nextMeta = { ...useAppStore.getState().chat_metadata, ...patch };
        patchState({ chat_metadata: nextMeta });
        setFloatingPrompt();
        saveMetadataDebounced();
    };

    return (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            <SectionCard title="Chat & Formatting">
                <label className="flex items-center justify-between gap-3 text-xs text-zinc-200">
                    <span>Chat Truncation (messages)</span>
                    <input
                        type="number"
                        min={0}
                        max={10000}
                        value={Number(powerUser?.chat_truncation ?? 50)}
                        onChange={(e) => patchPU({ chat_truncation: Math.max(0, Number(e.target.value) || 0) })}
                        className="w-24 rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-1 text-right text-xs text-zinc-100"
                    />
                </label>

                <label className="flex items-center justify-between gap-3 text-xs text-zinc-200">
                    <span>Send on Enter</span>
                    <select
                        value={Number(powerUser?.send_on_enter ?? 1)}
                        onChange={(e) => patchPU({ send_on_enter: Number(e.target.value) })}
                        className="rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-1 text-xs text-zinc-100"
                    >
                        <option value={0}>Disabled</option>
                        <option value={1}>Desktop Only</option>
                        <option value={2}>Always</option>
                    </select>
                </label>

                <ToggleRow
                    label="Stream Responses"
                    description="Receive tokens incrementally via SSE"
                    checked={Boolean(oai?.stream_openai)}
                    onChange={(v) => {
                        updateOaiSettings({ stream_openai: v });
                        saveSettingsDebounced();
                    }}
                />
                <ToggleRow
                    label="Auto-Fix Generated Markdown"
                    checked={Boolean(powerUser?.auto_fix_generated_markdown)}
                    onChange={(v) => patchPU({ auto_fix_generated_markdown: v })}
                />
                <ToggleRow
                    label="Trim Incomplete Sentences"
                    checked={Boolean(powerUser?.trim_sentences)}
                    onChange={(v) => patchPU({ trim_sentences: v })}
                />
                <ToggleRow
                    label="Encode HTML Tags"
                    description="Escape raw HTML tags inside messages"
                    checked={Boolean(powerUser?.encode_tags)}
                    onChange={(v) => patchPU({ encode_tags: v }, true)}
                />
                <ToggleRow
                    label="Forbid External Media"
                    description="Block external image/video URLs in chat messages"
                    checked={Boolean(powerUser?.forbid_external_media)}
                    onChange={(v) => patchPU({ forbid_external_media: v }, true)}
                />
                <ToggleRow
                    label="Show Message Token Count"
                    checked={powerUser?.message_token_count_enabled !== false}
                    onChange={(v) => patchPU({ message_token_count_enabled: v })}
                />
            </SectionCard>

            <SectionCard title="Reasoning / Thinking">
                <ToggleRow
                    label="Auto-Parse Reasoning Tags"
                    description="Extract thought blocks delimited by prefix & suffix"
                    checked={Boolean(reasoning.auto_parse ?? true)}
                    onChange={(v) => patchReasoning({ auto_parse: v })}
                />
                <ToggleRow
                    label="Auto-Expand Thought Blocks"
                    checked={Boolean(reasoning.auto_expand ?? false)}
                    onChange={(v) => patchReasoning({ auto_expand: v })}
                />
                <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                        <span className="text-[11px] text-zinc-400">Prefix</span>
                        <input
                            type="text"
                            value={String(reasoning.prefix ?? '<think>')}
                            onChange={(e) => patchReasoning({ prefix: e.target.value })}
                            className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2 py-1 text-xs font-mono text-zinc-100"
                        />
                    </label>
                    <label className="space-y-1">
                        <span className="text-[11px] text-zinc-400">Suffix</span>
                        <input
                            type="text"
                            value={String(reasoning.suffix ?? '</think>')}
                            onChange={(e) => patchReasoning({ suffix: e.target.value })}
                            className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2 py-1 text-xs font-mono text-zinc-100"
                        />
                    </label>
                </div>
            </SectionCard>

            <SectionCard title="Author's Note (Current Chat)">
                <label className="block space-y-1">
                    <span className="text-[11px] text-zinc-400">Prompt</span>
                    <textarea
                        rows={4}
                        value={String(chatMetadata?.[metadata_keys.prompt] ?? '')}
                        placeholder="Author's Note injected into context..."
                        onChange={(e) => patchAuthorsNote({ [metadata_keys.prompt]: e.target.value })}
                        className="w-full rounded-lg border border-white/10 bg-[#12131a] p-2 text-xs text-zinc-100 leading-relaxed focus:border-indigo-500 focus:outline-none"
                    />
                </label>

                <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1">
                        <span className="text-[11px] text-zinc-400">Position</span>
                        <select
                            value={Number(chatMetadata?.[metadata_keys.position] ?? 1)}
                            onChange={(e) => patchAuthorsNote({ [metadata_keys.position]: Number(e.target.value) })}
                            className="w-full rounded-lg border border-white/10 bg-[#12131a] px-1.5 py-1 text-xs text-zinc-100"
                        >
                            <option value={1}>In-Chat</option>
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
                            value={Number(chatMetadata?.[metadata_keys.depth] ?? 4)}
                            onChange={(e) => patchAuthorsNote({ [metadata_keys.depth]: Number(e.target.value) })}
                            className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2 py-1 text-xs text-zinc-100"
                        />
                    </label>
                    <label className="space-y-1">
                        <span className="text-[11px] text-zinc-400">Role</span>
                        <select
                            value={Number(chatMetadata?.[metadata_keys.role] ?? 0)}
                            onChange={(e) => patchAuthorsNote({ [metadata_keys.role]: Number(e.target.value) })}
                            className="w-full rounded-lg border border-white/10 bg-[#12131a] px-1.5 py-1 text-xs text-zinc-100"
                        >
                            <option value={0}>System</option>
                            <option value={1}>User</option>
                            <option value={2}>Assistant</option>
                        </select>
                    </label>
                </div>

                <ToggleRow
                    label="Allow World Info Scan of Author's Note"
                    checked={Boolean(extSettings?.note?.allowWIScan)}
                    onChange={(v) => {
                        updateExtensionSettings({ note: { ...extSettings?.note, allowWIScan: v } });
                        setFloatingPrompt();
                        saveSettingsDebounced();
                    }}
                />
            </SectionCard>
        </div>
    );
}
