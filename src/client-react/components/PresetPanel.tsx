import { ChevronDown, ChevronUp, CopyPlus, Download, Pencil, Plus, Save, Trash2, Upload } from 'lucide-react';
import { type ChangeEvent, useMemo, useRef, useState } from 'react';
import type { PromptEntry, PromptOrderGroup } from '../../shared/types.js';
import { POPUP_RESULT, Popup } from '../compat/scripts/popup.js';
import { getPresetManager } from '../compat/scripts/preset-manager.js';
import { INJECTION_POSITION, reasoning_effort_types } from '../services/prompt-builder.js';
import { saveSettingsDebounced } from '../services/runtime.js';
import { useAppStore } from '../stores/useAppStore.js';
import { notifyToast, SectionCard, SliderField, ToggleRow, triggerFileDownload } from './ui.js';

function getActiveOrderGroup(
    prompts: PromptEntry[],
    promptOrder?: PromptOrderGroup[],
): { groupIndex: number; characterId: number; order: Array<{ identifier: string; enabled: boolean }> } {
    const groups = Array.isArray(promptOrder) ? promptOrder : [];
    const defaultIdx = groups.findIndex((g) => g.character_id === 100001);
    const idx = defaultIdx !== -1 ? defaultIdx : groups.length > 0 ? 0 : -1;
    if (idx !== -1 && Array.isArray(groups[idx].order)) {
        return {
            groupIndex: idx,
            characterId: groups[idx].character_id,
            order: groups[idx].order,
        };
    }
    return {
        groupIndex: -1,
        characterId: 100001,
        order: prompts.map((p) => ({ identifier: p.identifier, enabled: p.enabled !== false })),
    };
}

export function PresetPanel() {
    const oai = useAppStore((s) => s.oai_settings);
    const presetNamesMap = useAppStore((s) => s.openai_setting_names);
    const updateOaiSettings = useAppStore((s) => s.updateOaiSettings);

    const [subTab, setSubTab] = useState<'params' | 'prompts'>('params');
    const [editingPromptId, setEditingPromptId] = useState<string | null>(null);
    const importRef = useRef<HTMLInputElement | null>(null);

    const pm = useMemo(() => getPresetManager('openai'), []);
    const presetNames = useMemo(
        () => Object.keys(presetNamesMap).toSorted((a, b) => a.localeCompare(b)),
        [presetNamesMap],
    );
    const selectedPreset = String(oai?.preset_settings_openai || presetNames[0] || 'Default');

    const patchOai = (patch: Record<string, any>) => {
        updateOaiSettings(patch);
        saveSettingsDebounced();
    };

    const handleSelectPreset = async (name: string) => {
        if (!pm || !name) return;
        try {
            await pm.selectPreset(name);
            setEditingPromptId(null);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to load preset');
        }
    };

    const handleSavePreset = async () => {
        if (!pm) return;
        try {
            await pm.updatePreset();
            notifyToast('success', `Saved preset "${selectedPreset}"`);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to save preset');
        }
    };

    const handleSaveAs = async () => {
        if (!pm) return;
        const name = await Popup.show.input(
            'Save Preset As',
            'Enter a name for the new preset:',
            `${selectedPreset} Copy`,
        );
        if (!name?.trim()) return;
        try {
            await pm.savePresetAs(name.trim());
            notifyToast('success', `Created preset "${name.trim()}"`);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to save preset');
        }
    };

    const handleRename = async () => {
        if (!pm) return;
        const newName = await Popup.show.input('Rename Preset', `Rename "${selectedPreset}" to:`, selectedPreset);
        if (!newName?.trim() || newName.trim() === selectedPreset) return;
        try {
            await pm.renamePreset(newName.trim());
            notifyToast('success', `Renamed preset to "${newName.trim()}"`);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to rename preset');
        }
    };

    const handleDelete = async () => {
        if (!pm) return;
        const confirmed = await Popup.show.confirm(
            'Delete Preset',
            `Are you sure you want to delete preset "${selectedPreset}"?`,
        );
        if (confirmed !== POPUP_RESULT.AFFIRMATIVE) return;
        try {
            await pm.deletePreset(selectedPreset);
            const remaining = pm.getAllPresets();
            if (remaining.length > 0) {
                await pm.selectPreset(remaining[0]);
            }
            notifyToast('success', `Deleted preset "${selectedPreset}"`);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to delete preset');
        }
    };

    const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file || !pm) return;
        try {
            const text = await file.text();
            const parsed = JSON.parse(text) as Record<string, any>;
            if (!parsed || typeof parsed !== 'object') {
                throw new Error('Invalid preset JSON');
            }
            const name = file.name.replace(/\.json$/i, '').trim() || 'Imported Preset';
            await pm.savePresetAs(name, parsed);
            notifyToast('success', `Imported preset "${name}"`);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to import preset');
        }
    };

    const handleExport = () => {
        const blob = new Blob([JSON.stringify(oai, null, 2)], { type: 'application/json' });
        triggerFileDownload(blob, `${selectedPreset}.json`);
    };

    // Prompt manager helpers
    const prompts: PromptEntry[] = useMemo(() => (Array.isArray(oai?.prompts) ? oai.prompts : []), [oai?.prompts]);
    const promptById = useMemo(() => new Map(prompts.map((p) => [p.identifier, p])), [prompts]);
    const orderInfo = useMemo(() => getActiveOrderGroup(prompts, oai?.prompt_order), [prompts, oai?.prompt_order]);

    const commitPromptOrder = (
        nextOrder: Array<{ identifier: string; enabled: boolean }>,
        nextPrompts?: PromptEntry[],
    ) => {
        const prevGroups: PromptOrderGroup[] = Array.isArray(oai?.prompt_order)
            ? structuredClone(oai.prompt_order)
            : [];
        if (orderInfo.groupIndex !== -1) {
            prevGroups[orderInfo.groupIndex] = {
                ...prevGroups[orderInfo.groupIndex],
                order: nextOrder,
            };
        } else {
            prevGroups.push({ character_id: orderInfo.characterId, order: nextOrder });
        }
        patchOai({
            prompt_order: prevGroups,
            ...(nextPrompts ? { prompts: nextPrompts } : {}),
        });
    };

    const handleTogglePrompt = (identifier: string) => {
        const nextOrder = orderInfo.order.map((item) =>
            item.identifier === identifier ? { ...item, enabled: !item.enabled } : item,
        );
        const target = nextOrder.find((item) => item.identifier === identifier);
        const nextPrompts = prompts.map((p) =>
            p.identifier === identifier ? { ...p, enabled: target ? target.enabled : !p.enabled } : p,
        );
        commitPromptOrder(nextOrder, nextPrompts);
    };

    const handleMovePrompt = (index: number, delta: -1 | 1) => {
        const target = index + delta;
        if (target < 0 || target >= orderInfo.order.length) return;
        const nextOrder = [...orderInfo.order];
        const [moved] = nextOrder.splice(index, 1);
        nextOrder.splice(target, 0, moved);
        commitPromptOrder(nextOrder);
    };

    const handleUpdatePrompt = (identifier: string, patch: Partial<PromptEntry>) => {
        const nextPrompts = prompts.map((p) => (p.identifier === identifier ? { ...p, ...patch } : p));
        patchOai({ prompts: nextPrompts });
    };

    const handleAddPrompt = () => {
        const identifier = `custom_${Date.now()}`;
        const newPrompt: PromptEntry = {
            identifier,
            name: 'New Prompt',
            role: 'system',
            content: '',
            system_prompt: false,
            marker: false,
            enabled: true,
            injection_position: INJECTION_POSITION.RELATIVE,
            injection_depth: 4,
            injection_order: 100,
        };
        const nextPrompts = [...prompts, newPrompt];
        const nextOrder = [...orderInfo.order, { identifier, enabled: true }];
        commitPromptOrder(nextOrder, nextPrompts);
        setEditingPromptId(identifier);
    };

    const handleDeletePrompt = (identifier: string) => {
        const nextPrompts = prompts.filter((p) => p.identifier !== identifier);
        const nextOrder = orderInfo.order.filter((o) => o.identifier !== identifier);
        commitPromptOrder(nextOrder, nextPrompts);
        if (editingPromptId === identifier) setEditingPromptId(null);
    };

    return (
        <div className="flex-1 min-h-0 flex flex-col">
            {/* Preset selector bar */}
            <div className="p-3 border-b border-white/8 space-y-2.5 shrink-0">
                <div className="flex items-center gap-1.5">
                    <select
                        aria-label="Chat Completion Preset"
                        value={selectedPreset}
                        onChange={(e) => void handleSelectPreset(e.target.value)}
                        className="flex-1 min-w-0 rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                    >
                        {presetNames.map((name) => (
                            <option key={name} value={name}>
                                {name}
                            </option>
                        ))}
                        {!presetNames.includes(selectedPreset) && (
                            <option value={selectedPreset}>{selectedPreset}</option>
                        )}
                    </select>
                    <button
                        type="button"
                        title="Save current preset"
                        onClick={() => void handleSavePreset()}
                        className="rounded-lg border border-white/10 bg-indigo-500/20 p-1.5 text-indigo-300 hover:bg-indigo-500/30 transition-colors"
                    >
                        <Save className="w-3.5 h-3.5" />
                    </button>
                </div>

                <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            title="Save preset as..."
                            onClick={() => void handleSaveAs()}
                            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/10"
                        >
                            <CopyPlus className="w-3 h-3" />
                            Save As
                        </button>
                        <button
                            type="button"
                            title="Rename preset"
                            onClick={() => void handleRename()}
                            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/10"
                        >
                            <Pencil className="w-3 h-3" />
                            Rename
                        </button>
                        <button
                            type="button"
                            title="Delete preset"
                            onClick={() => void handleDelete()}
                            className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:bg-red-500/20 hover:text-red-300"
                        >
                            <Trash2 className="w-3 h-3" />
                        </button>
                    </div>
                    <div className="flex items-center gap-1">
                        <input
                            ref={importRef}
                            type="file"
                            accept=".json,application/json"
                            className="hidden"
                            onChange={(e) => void handleImportFile(e)}
                        />
                        <button
                            type="button"
                            title="Import preset JSON"
                            onClick={() => importRef.current?.click()}
                            className="rounded-md border border-white/10 bg-white/5 p-1.5 text-zinc-300 hover:bg-white/10"
                        >
                            <Upload className="w-3 h-3" />
                        </button>
                        <button
                            type="button"
                            title="Export preset JSON"
                            onClick={handleExport}
                            className="rounded-md border border-white/10 bg-white/5 p-1.5 text-zinc-300 hover:bg-white/10"
                        >
                            <Download className="w-3 h-3" />
                        </button>
                    </div>
                </div>

                {/* Sub-tabs */}
                <div className="grid grid-cols-2 rounded-lg bg-[#12131a] p-0.5 border border-white/8">
                    <button
                        type="button"
                        onClick={() => setSubTab('params')}
                        className={`rounded-md py-1 text-xs font-medium transition-colors ${
                            subTab === 'params'
                                ? 'bg-indigo-500/25 text-indigo-200'
                                : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                    >
                        Sampling &amp; Behavior
                    </button>
                    <button
                        type="button"
                        onClick={() => setSubTab('prompts')}
                        className={`rounded-md py-1 text-xs font-medium transition-colors ${
                            subTab === 'prompts'
                                ? 'bg-indigo-500/25 text-indigo-200'
                                : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                    >
                        Prompts ({orderInfo.order.length})
                    </button>
                </div>
            </div>

            {/* Scrollable body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
                {subTab === 'params' ? (
                    <>
                        <SectionCard title="Context & Output">
                            <SliderField
                                label="Max Context Size"
                                value={Number(oai?.openai_max_context ?? 128000)}
                                min={4096}
                                max={1000000}
                                step={1024}
                                suffix="tok"
                                onChange={(v) => patchOai({ openai_max_context: v })}
                            />
                            <SliderField
                                label="Max Response Length"
                                value={Number(oai?.openai_max_tokens ?? 2048)}
                                min={64}
                                max={65536}
                                step={64}
                                suffix="tok"
                                onChange={(v) => patchOai({ openai_max_tokens: v })}
                            />
                        </SectionCard>

                        <SectionCard title="Sampling Parameters">
                            <SliderField
                                label="Temperature"
                                value={Number(oai?.temp_openai ?? 1.0)}
                                min={0}
                                max={2}
                                step={0.01}
                                onChange={(v) => patchOai({ temp_openai: v, temperature: v })}
                            />
                            <SliderField
                                label="Top P"
                                value={Number(oai?.top_p_openai ?? 1.0)}
                                min={0}
                                max={1}
                                step={0.01}
                                onChange={(v) => patchOai({ top_p_openai: v, top_p: v })}
                            />
                            <SliderField
                                label="Top K"
                                value={Number(oai?.top_k_openai ?? 0)}
                                min={0}
                                max={500}
                                step={1}
                                onChange={(v) => patchOai({ top_k_openai: v, top_k: v })}
                            />
                            <SliderField
                                label="Min P"
                                value={Number(oai?.min_p_openai ?? 0)}
                                min={0}
                                max={1}
                                step={0.01}
                                onChange={(v) => patchOai({ min_p_openai: v, min_p: v })}
                            />
                            <SliderField
                                label="Frequency Penalty"
                                value={Number(oai?.freq_pen_openai ?? 0)}
                                min={-2}
                                max={2}
                                step={0.01}
                                onChange={(v) => patchOai({ freq_pen_openai: v, frequency_penalty: v })}
                            />
                            <SliderField
                                label="Presence Penalty"
                                value={Number(oai?.pres_pen_openai ?? 0)}
                                min={-2}
                                max={2}
                                step={0.01}
                                onChange={(v) => patchOai({ pres_pen_openai: v, presence_penalty: v })}
                            />
                            <SliderField
                                label="Repetition Penalty"
                                value={Number(oai?.repetition_penalty_openai ?? 1)}
                                min={0.5}
                                max={2}
                                step={0.01}
                                onChange={(v) => patchOai({ repetition_penalty_openai: v, repetition_penalty: v })}
                            />
                        </SectionCard>

                        <SectionCard title="Reasoning & Generation">
                            <label className="flex items-center justify-between gap-2 text-xs text-zinc-300">
                                <span>Reasoning Effort</span>
                                <select
                                    value={String(oai?.reasoning_effort ?? 'medium')}
                                    onChange={(e) => patchOai({ reasoning_effort: e.target.value })}
                                    className="rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-1 text-xs text-zinc-100"
                                >
                                    {Object.values(reasoning_effort_types).map((level) => (
                                        <option key={level} value={level}>
                                            {level}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <ToggleRow
                                label="Show Thoughts / Reasoning"
                                description="Request and display model thinking blocks"
                                checked={Boolean(oai?.show_thoughts)}
                                onChange={(v) => patchOai({ show_thoughts: v })}
                            />
                            <ToggleRow
                                label="Stream Response"
                                description="Render tokens live as they arrive"
                                checked={Boolean(oai?.stream_openai)}
                                onChange={(v) => patchOai({ stream_openai: v })}
                            />
                            <ToggleRow
                                label="Squash System Messages"
                                description="Merge consecutive system messages into one"
                                checked={Boolean(oai?.squash_system_messages)}
                                onChange={(v) => patchOai({ squash_system_messages: v })}
                            />
                            <ToggleRow
                                label="Function Calling"
                                description="Allow registered tools during generation"
                                checked={Boolean(oai?.function_calling)}
                                onChange={(v) => patchOai({ function_calling: v })}
                            />
                            <ToggleRow
                                label="Enable Web Search"
                                description="Pass provider web search grounding flag"
                                checked={Boolean(oai?.enable_web_search)}
                                onChange={(v) => patchOai({ enable_web_search: v })}
                            />
                        </SectionCard>
                    </>
                ) : (
                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-zinc-400">Prompt Order</span>
                            <button
                                type="button"
                                onClick={handleAddPrompt}
                                className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 border border-indigo-500/35 px-2.5 py-1 text-xs font-medium text-indigo-200 hover:bg-indigo-500/30 transition-colors"
                            >
                                <Plus className="w-3.5 h-3.5" />
                                Add Prompt
                            </button>
                        </div>

                        {orderInfo.order.map((entry, idx) => {
                            const prompt = promptById.get(entry.identifier);
                            if (!prompt) return null;
                            const isExpanded = editingPromptId === prompt.identifier;
                            const isAbsolute = prompt.injection_position === INJECTION_POSITION.ABSOLUTE;
                            return (
                                <div
                                    key={entry.identifier}
                                    className={`rounded-xl border transition-colors ${
                                        entry.enabled
                                            ? 'border-white/10 bg-[#1d1e27]'
                                            : 'border-white/6 bg-[#171820] opacity-65'
                                    }`}
                                >
                                    <div className="flex items-center gap-1.5 px-2.5 py-2">
                                        <input
                                            type="checkbox"
                                            checked={entry.enabled}
                                            onChange={() => handleTogglePrompt(entry.identifier)}
                                            className="h-3.5 w-3.5 rounded accent-indigo-500 shrink-0"
                                        />

                                        <button
                                            type="button"
                                            onClick={() => setEditingPromptId(isExpanded ? null : prompt.identifier)}
                                            className="flex-1 min-w-0 text-left flex items-center gap-1.5"
                                        >
                                            <span className="text-xs font-medium text-zinc-100 truncate">
                                                {prompt.name || prompt.identifier}
                                            </span>
                                            {prompt.marker ? (
                                                <span className="rounded bg-zinc-700/70 px-1.5 py-0.5 text-[10px] text-zinc-300 shrink-0">
                                                    Marker
                                                </span>
                                            ) : (
                                                <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300 shrink-0">
                                                    {prompt.role || 'system'}
                                                </span>
                                            )}
                                            {isAbsolute && !prompt.marker && (
                                                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-mono text-amber-300 shrink-0">
                                                    @D{prompt.injection_depth ?? 4}
                                                </span>
                                            )}
                                        </button>

                                        <div className="flex items-center gap-0.5 shrink-0">
                                            <button
                                                type="button"
                                                title="Move up"
                                                disabled={idx === 0}
                                                onClick={() => handleMovePrompt(idx, -1)}
                                                className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 disabled:opacity-25"
                                            >
                                                <ChevronUp className="w-3.5 h-3.5" />
                                            </button>
                                            <button
                                                type="button"
                                                title="Move down"
                                                disabled={idx === orderInfo.order.length - 1}
                                                onClick={() => handleMovePrompt(idx, 1)}
                                                className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 disabled:opacity-25"
                                            >
                                                <ChevronDown className="w-3.5 h-3.5" />
                                            </button>
                                            {!prompt.marker && (
                                                <button
                                                    type="button"
                                                    title="Edit prompt"
                                                    onClick={() =>
                                                        setEditingPromptId(isExpanded ? null : prompt.identifier)
                                                    }
                                                    className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                                                >
                                                    <Pencil className="w-3 h-3" />
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {isExpanded && !prompt.marker && (
                                        <div className="border-t border-white/8 p-2.5 space-y-2.5 bg-[#15161e] rounded-b-xl">
                                            <div className="grid grid-cols-2 gap-2">
                                                <label className="space-y-1">
                                                    <span className="text-[11px] text-zinc-400">Name</span>
                                                    <input
                                                        type="text"
                                                        value={prompt.name || ''}
                                                        onChange={(e) =>
                                                            handleUpdatePrompt(prompt.identifier, {
                                                                name: e.target.value,
                                                            })
                                                        }
                                                        className="w-full rounded-md border border-white/10 bg-[#101118] px-2 py-1 text-xs text-zinc-100"
                                                    />
                                                </label>
                                                <label className="space-y-1">
                                                    <span className="text-[11px] text-zinc-400">Role</span>
                                                    <select
                                                        value={prompt.role || 'system'}
                                                        onChange={(e) =>
                                                            handleUpdatePrompt(prompt.identifier, {
                                                                role: e.target.value,
                                                            })
                                                        }
                                                        className="w-full rounded-md border border-white/10 bg-[#101118] px-2 py-1 text-xs text-zinc-100"
                                                    >
                                                        <option value="system">System</option>
                                                        <option value="user">User</option>
                                                        <option value="assistant">Assistant</option>
                                                    </select>
                                                </label>
                                            </div>

                                            <div className="grid grid-cols-3 gap-2">
                                                <label className="space-y-1">
                                                    <span className="text-[11px] text-zinc-400">Position</span>
                                                    <select
                                                        value={prompt.injection_position ?? INJECTION_POSITION.RELATIVE}
                                                        onChange={(e) =>
                                                            handleUpdatePrompt(prompt.identifier, {
                                                                injection_position: Number(e.target.value),
                                                            })
                                                        }
                                                        className="w-full rounded-md border border-white/10 bg-[#101118] px-2 py-1 text-xs text-zinc-100"
                                                    >
                                                        <option value={INJECTION_POSITION.RELATIVE}>Relative</option>
                                                        <option value={INJECTION_POSITION.ABSOLUTE}>In-Chat</option>
                                                    </select>
                                                </label>
                                                <label className="space-y-1">
                                                    <span className="text-[11px] text-zinc-400">Depth</span>
                                                    <input
                                                        type="number"
                                                        min={0}
                                                        max={999}
                                                        disabled={!isAbsolute}
                                                        value={prompt.injection_depth ?? 4}
                                                        onChange={(e) =>
                                                            handleUpdatePrompt(prompt.identifier, {
                                                                injection_depth: Number(e.target.value),
                                                            })
                                                        }
                                                        className="w-full rounded-md border border-white/10 bg-[#101118] px-2 py-1 text-xs text-zinc-100 disabled:opacity-40"
                                                    />
                                                </label>
                                                <label className="space-y-1">
                                                    <span className="text-[11px] text-zinc-400">Order</span>
                                                    <input
                                                        type="number"
                                                        value={prompt.injection_order ?? 100}
                                                        onChange={(e) =>
                                                            handleUpdatePrompt(prompt.identifier, {
                                                                injection_order: Number(e.target.value),
                                                            })
                                                        }
                                                        className="w-full rounded-md border border-white/10 bg-[#101118] px-2 py-1 text-xs text-zinc-100"
                                                    />
                                                </label>
                                            </div>

                                            <label className="block space-y-1">
                                                <span className="text-[11px] text-zinc-400">Prompt Content</span>
                                                <textarea
                                                    rows={5}
                                                    value={prompt.content || ''}
                                                    onChange={(e) =>
                                                        handleUpdatePrompt(prompt.identifier, {
                                                            content: e.target.value,
                                                        })
                                                    }
                                                    className="w-full rounded-lg border border-white/10 bg-[#101118] p-2 text-xs font-mono text-zinc-100 leading-relaxed focus:border-indigo-500 focus:outline-none"
                                                />
                                            </label>

                                            {!prompt.system_prompt && (
                                                <div className="flex justify-end">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeletePrompt(prompt.identifier)}
                                                        className="inline-flex items-center gap-1 rounded-md border border-red-500/25 bg-red-500/10 px-2.5 py-1 text-[11px] text-red-300 hover:bg-red-500/20"
                                                    >
                                                        <Trash2 className="w-3 h-3" />
                                                        Delete Prompt
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
