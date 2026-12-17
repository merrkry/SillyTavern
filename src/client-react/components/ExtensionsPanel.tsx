import { ChevronDown, ChevronRight, Download, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { POPUP_RESULT, Popup } from '../compat/scripts/popup.js';
import { clearMarkdownCache } from '../services/markdown.js';
import { regex_placement, SCRIPT_TYPES, saveScriptsByType, substitute_find_regex } from '../services/regex.js';
import {
    deleteExtension,
    installExtension,
    saveSettingsDebounced,
    toggleExtension,
    updateExtension,
} from '../services/runtime.js';
import { type RegexScriptItem, useAppStore } from '../stores/useAppStore.js';
import { notifyToast, SectionCard } from './ui.js';

const PLACEMENT_OPTIONS = [
    { value: regex_placement.USER_INPUT, label: 'User Input' },
    { value: regex_placement.AI_OUTPUT, label: 'AI Output' },
    { value: regex_placement.SLASH_COMMAND, label: 'Slash Cmd' },
    { value: regex_placement.WORLD_INFO, label: 'World Info' },
    { value: regex_placement.REASONING, label: 'Reasoning' },
];

async function commitRegexScripts(next: RegexScriptItem[]): Promise<void> {
    await saveScriptsByType(next, SCRIPT_TYPES.GLOBAL);
    clearMarkdownCache();
    saveSettingsDebounced();
}

export function ExtensionsPanel() {
    const installedExtensions = useAppStore((s) => s.installedExtensions);
    const regexScripts: RegexScriptItem[] = useAppStore((s) =>
        Array.isArray(s.extension_settings?.regex) ? s.extension_settings.regex : [],
    );

    const [subTab, setSubTab] = useState<'extensions' | 'regex'>('extensions');
    const [gitUrl, setGitUrl] = useState('');
    const [gitBranch, setGitBranch] = useState('');
    const [installing, setInstalling] = useState(false);
    const [busyExt, setBusyExt] = useState<string | null>(null);
    const [expandedRegexId, setExpandedRegexId] = useState<string | null>(null);

    const handleInstall = async () => {
        if (!gitUrl.trim()) return;
        setInstalling(true);
        try {
            const res = await installExtension(gitUrl.trim(), false, gitBranch.trim() || undefined);
            setGitUrl('');
            setGitBranch('');
            notifyToast('success', `Installed "${res?.display_name || res?.folderName || 'extension'}"`);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to install extension');
        } finally {
            setInstalling(false);
        }
    };

    const handleUpdateExt = async (name: string) => {
        setBusyExt(name);
        try {
            const res = await updateExtension(name);
            notifyToast(
                'info',
                res?.isUpToDate
                    ? `${name} is already up to date`
                    : `Updated ${name} (${res?.shortCommitHash || 'latest'}). Reload to apply.`,
            );
        } catch (err: any) {
            notifyToast('error', err?.message || `Failed to update ${name}`);
        } finally {
            setBusyExt(null);
        }
    };

    const handleDeleteExt = async (name: string, displayName: string) => {
        const confirmed = await Popup.show.confirm('Delete Extension', `Remove extension "${displayName}" from disk?`);
        if (confirmed !== POPUP_RESULT.AFFIRMATIVE) return;
        setBusyExt(name);
        try {
            await deleteExtension(name);
            notifyToast('success', `Deleted "${displayName}"`);
        } catch (err: any) {
            notifyToast('error', err?.message || `Failed to delete ${displayName}`);
        } finally {
            setBusyExt(null);
        }
    };

    const handleAddRegex = () => {
        const id = `regex_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const created: RegexScriptItem = {
            id,
            scriptName: 'New Regex Script',
            findRegex: '',
            replaceString: '',
            trimStrings: [],
            placement: [regex_placement.AI_OUTPUT],
            disabled: false,
            markdownOnly: true,
            promptOnly: false,
            runOnEdit: false,
            substituteRegex: substitute_find_regex.NONE,
            minDepth: null,
            maxDepth: null,
        };
        void commitRegexScripts([...regexScripts, created]);
        setExpandedRegexId(id);
    };

    const handleUpdateRegex = (id: string, patch: Partial<RegexScriptItem>) => {
        const next = regexScripts.map((s) => (s.id === id ? { ...s, ...patch } : s));
        void commitRegexScripts(next);
    };

    const handleDeleteRegex = (id: string) => {
        const next = regexScripts.filter((s) => s.id !== id);
        void commitRegexScripts(next);
        if (expandedRegexId === id) setExpandedRegexId(null);
    };

    return (
        <div className="flex-1 min-h-0 flex flex-col">
            <div className="p-3 border-b border-white/8 shrink-0">
                <div className="grid grid-cols-2 rounded-lg bg-[#12131a] p-0.5 border border-white/8">
                    <button
                        type="button"
                        onClick={() => setSubTab('extensions')}
                        className={`rounded-md py-1 text-xs font-medium transition-colors ${
                            subTab === 'extensions'
                                ? 'bg-indigo-500/25 text-indigo-200'
                                : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                    >
                        Extensions ({installedExtensions.length})
                    </button>
                    <button
                        type="button"
                        onClick={() => setSubTab('regex')}
                        className={`rounded-md py-1 text-xs font-medium transition-colors ${
                            subTab === 'regex'
                                ? 'bg-indigo-500/25 text-indigo-200'
                                : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                    >
                        Regex Scripts ({regexScripts.length})
                    </button>
                </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
                {/*
                  Keep Extensions tab + `#extensions_settings` ALWAYS mounted in the live DOM
                  (hidden via CSS only when Regex sub-tab is active) so mounted third-party
                  extension views like `#tavern_helper` are never detached or destroyed.
                */}
                <div className={subTab === 'extensions' ? 'space-y-3' : 'hidden'}>
                    <SectionCard title="Install Third-Party Extension">
                        <div className="space-y-2">
                            <input
                                type="url"
                                value={gitUrl}
                                placeholder="https://github.com/user/extension-repo"
                                onChange={(e) => setGitUrl(e.target.value)}
                                className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                            />
                            <div className="flex items-center gap-1.5">
                                <input
                                    type="text"
                                    value={gitBranch}
                                    placeholder="Branch / Tag (optional)"
                                    onChange={(e) => setGitBranch(e.target.value)}
                                    className="flex-1 rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                                />
                                <button
                                    type="button"
                                    disabled={!gitUrl.trim() || installing}
                                    onClick={() => void handleInstall()}
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-400 disabled:opacity-40 transition-colors shrink-0"
                                >
                                    {installing ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                        <Download className="w-3.5 h-3.5" />
                                    )}
                                    Install
                                </button>
                            </div>
                        </div>
                    </SectionCard>

                    <SectionCard title="Installed Extensions">
                        {installedExtensions.length === 0 ? (
                            <p className="text-xs text-zinc-500">No extensions discovered.</p>
                        ) : (
                            <div className="space-y-1.5">
                                {installedExtensions.map((ext) => {
                                    const displayName = ext.manifest?.display_name || ext.name;
                                    const isBusy = busyExt === ext.name;
                                    return (
                                        <div
                                            key={ext.name}
                                            className="rounded-lg border border-white/8 bg-[#14151c] p-2.5 space-y-1.5"
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                                                    <input
                                                        type="checkbox"
                                                        checked={ext.enabled}
                                                        onChange={(e) =>
                                                            void toggleExtension(ext.name, e.target.checked)
                                                        }
                                                        className="h-3.5 w-3.5 rounded accent-indigo-500 shrink-0"
                                                    />
                                                    <span className="text-xs font-medium text-zinc-100 truncate">
                                                        {displayName}
                                                    </span>
                                                </label>
                                                <div className="flex items-center gap-1 shrink-0">
                                                    <span className="rounded bg-white/6 px-1.5 py-0.5 text-[10px] text-zinc-400">
                                                        {ext.type}
                                                    </span>
                                                    {ext.type !== 'system' && (
                                                        <>
                                                            <button
                                                                type="button"
                                                                title="Update extension"
                                                                disabled={isBusy}
                                                                onClick={() => void handleUpdateExt(ext.name)}
                                                                className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 disabled:opacity-35"
                                                            >
                                                                <RefreshCw
                                                                    className={`w-3 h-3 ${isBusy ? 'animate-spin' : ''}`}
                                                                />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                title="Delete extension"
                                                                disabled={isBusy}
                                                                onClick={() =>
                                                                    void handleDeleteExt(ext.name, displayName)
                                                                }
                                                                className="rounded p-1 text-zinc-400 hover:bg-red-500/20 hover:text-red-300 disabled:opacity-35"
                                                            >
                                                                <Trash2 className="w-3 h-3" />
                                                            </button>
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                            {(ext.manifest?.author || ext.manifest?.version) && (
                                                <div className="text-[11px] text-zinc-500 pl-5">
                                                    {[ext.manifest.author, ext.manifest.version]
                                                        .filter(Boolean)
                                                        .join(' · ')}
                                                </div>
                                            )}
                                            {ext.error && (
                                                <div className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/20 rounded px-2 py-1">
                                                    {ext.error}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </SectionCard>

                    {/* Live third-party extension settings mount containers */}
                    <SectionCard title="Extension Panels">
                        <div id="extensions_settings" className="space-y-2 text-xs text-zinc-200" />
                        <div id="extensions_settings2" className="space-y-2 text-xs text-zinc-200" />
                    </SectionCard>
                </div>

                {/* Global Regex Scripts Manager */}
                {subTab === 'regex' && (
                    <div className="space-y-2.5">
                        <div className="flex items-center justify-between">
                            <span className="text-xs text-zinc-400">Global Regex Scripts</span>
                            <button
                                type="button"
                                onClick={handleAddRegex}
                                className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 border border-indigo-500/35 px-2.5 py-1 text-xs font-medium text-indigo-200 hover:bg-indigo-500/30"
                            >
                                <Plus className="w-3.5 h-3.5" />
                                Add Script
                            </button>
                        </div>

                        {regexScripts.length === 0 ? (
                            <p className="text-xs text-zinc-500 text-center py-4">
                                No global regex scripts configured.
                            </p>
                        ) : (
                            regexScripts.map((script) => {
                                const isOpen = expandedRegexId === script.id;
                                return (
                                    <div
                                        key={script.id}
                                        className={`rounded-xl border ${
                                            script.disabled
                                                ? 'border-white/6 bg-[#15161d] opacity-60'
                                                : 'border-white/10 bg-[#1b1c25]'
                                        }`}
                                    >
                                        <div className="flex items-center gap-2 px-2.5 py-2">
                                            <input
                                                type="checkbox"
                                                checked={!script.disabled}
                                                onChange={(e) =>
                                                    handleUpdateRegex(script.id, { disabled: !e.target.checked })
                                                }
                                                className="h-3.5 w-3.5 rounded accent-indigo-500 shrink-0"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setExpandedRegexId(isOpen ? null : script.id)}
                                                className="flex-1 min-w-0 flex items-center gap-1.5 text-left"
                                            >
                                                {isOpen ? (
                                                    <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                                ) : (
                                                    <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                                )}
                                                <span className="text-xs font-medium text-zinc-100 truncate">
                                                    {script.scriptName || 'Untitled Script'}
                                                </span>
                                            </button>
                                            <button
                                                type="button"
                                                title="Delete regex script"
                                                onClick={() => handleDeleteRegex(script.id)}
                                                className="rounded p-1 text-zinc-400 hover:bg-red-500/20 hover:text-red-300"
                                            >
                                                <Trash2 className="w-3 h-3" />
                                            </button>
                                        </div>

                                        {isOpen && (
                                            <div className="border-t border-white/8 p-2.5 space-y-2.5 bg-[#12131a] rounded-b-xl">
                                                <label className="block space-y-1">
                                                    <span className="text-[11px] text-zinc-400">Script Name</span>
                                                    <input
                                                        type="text"
                                                        value={script.scriptName}
                                                        onChange={(e) =>
                                                            handleUpdateRegex(script.id, { scriptName: e.target.value })
                                                        }
                                                        className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-2 py-1 text-xs text-zinc-100"
                                                    />
                                                </label>
                                                <label className="block space-y-1">
                                                    <span className="text-[11px] text-zinc-400">Find Regex</span>
                                                    <input
                                                        type="text"
                                                        value={script.findRegex}
                                                        placeholder="/pattern/gi"
                                                        onChange={(e) =>
                                                            handleUpdateRegex(script.id, { findRegex: e.target.value })
                                                        }
                                                        className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-2 py-1 text-xs font-mono text-zinc-100"
                                                    />
                                                </label>
                                                <label className="block space-y-1">
                                                    <span className="text-[11px] text-zinc-400">Replace With</span>
                                                    <textarea
                                                        rows={2}
                                                        value={script.replaceString}
                                                        onChange={(e) =>
                                                            handleUpdateRegex(script.id, {
                                                                replaceString: e.target.value,
                                                            })
                                                        }
                                                        className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-2 py-1 text-xs font-mono text-zinc-100"
                                                    />
                                                </label>

                                                <div className="space-y-1">
                                                    <span className="text-[11px] text-zinc-400">Affects</span>
                                                    <div className="flex flex-wrap gap-2">
                                                        {PLACEMENT_OPTIONS.map((opt) => {
                                                            const active = script.placement.includes(opt.value);
                                                            return (
                                                                <label
                                                                    key={opt.value}
                                                                    className="inline-flex items-center gap-1 text-[11px] text-zinc-300 cursor-pointer"
                                                                >
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={active}
                                                                        onChange={() => {
                                                                            const nextP = active
                                                                                ? script.placement.filter(
                                                                                      (v) => v !== opt.value,
                                                                                  )
                                                                                : [...script.placement, opt.value];
                                                                            handleUpdateRegex(script.id, {
                                                                                placement: nextP,
                                                                            });
                                                                        }}
                                                                        className="accent-indigo-500"
                                                                    />
                                                                    {opt.label}
                                                                </label>
                                                            );
                                                        })}
                                                    </div>
                                                </div>

                                                <div className="flex flex-wrap gap-3 text-[11px] text-zinc-300">
                                                    <label className="inline-flex items-center gap-1 cursor-pointer">
                                                        <input
                                                            type="checkbox"
                                                            checked={script.markdownOnly}
                                                            onChange={(e) =>
                                                                handleUpdateRegex(script.id, {
                                                                    markdownOnly: e.target.checked,
                                                                })
                                                            }
                                                            className="accent-indigo-500"
                                                        />
                                                        Format Display Only
                                                    </label>
                                                    <label className="inline-flex items-center gap-1 cursor-pointer">
                                                        <input
                                                            type="checkbox"
                                                            checked={script.promptOnly}
                                                            onChange={(e) =>
                                                                handleUpdateRegex(script.id, {
                                                                    promptOnly: e.target.checked,
                                                                })
                                                            }
                                                            className="accent-indigo-500"
                                                        />
                                                        Prompt Only
                                                    </label>
                                                    <label className="inline-flex items-center gap-1 cursor-pointer">
                                                        <input
                                                            type="checkbox"
                                                            checked={script.runOnEdit}
                                                            onChange={(e) =>
                                                                handleUpdateRegex(script.id, {
                                                                    runOnEdit: e.target.checked,
                                                                })
                                                            }
                                                            className="accent-indigo-500"
                                                        />
                                                        Run on Edit
                                                    </label>
                                                </div>

                                                <div className="grid grid-cols-3 gap-2">
                                                    <label className="space-y-0.5">
                                                        <span className="text-[10px] text-zinc-400">Macros</span>
                                                        <select
                                                            value={script.substituteRegex}
                                                            onChange={(e) =>
                                                                handleUpdateRegex(script.id, {
                                                                    substituteRegex: Number(e.target.value),
                                                                })
                                                            }
                                                            className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-1.5 py-1 text-[11px] text-zinc-100"
                                                        >
                                                            <option value={substitute_find_regex.NONE}>None</option>
                                                            <option value={substitute_find_regex.RAW}>Raw</option>
                                                            <option value={substitute_find_regex.ESCAPED}>
                                                                Escaped
                                                            </option>
                                                        </select>
                                                    </label>
                                                    <label className="space-y-0.5">
                                                        <span className="text-[10px] text-zinc-400">Min Depth</span>
                                                        <input
                                                            type="number"
                                                            value={script.minDepth ?? ''}
                                                            placeholder="None"
                                                            onChange={(e) =>
                                                                handleUpdateRegex(script.id, {
                                                                    minDepth:
                                                                        e.target.value === ''
                                                                            ? null
                                                                            : Number(e.target.value),
                                                                })
                                                            }
                                                            className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-1.5 py-1 text-[11px] text-zinc-100"
                                                        />
                                                    </label>
                                                    <label className="space-y-0.5">
                                                        <span className="text-[10px] text-zinc-400">Max Depth</span>
                                                        <input
                                                            type="number"
                                                            value={script.maxDepth ?? ''}
                                                            placeholder="None"
                                                            onChange={(e) =>
                                                                handleUpdateRegex(script.id, {
                                                                    maxDepth:
                                                                        e.target.value === ''
                                                                            ? null
                                                                            : Number(e.target.value),
                                                                })
                                                            }
                                                            className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-1.5 py-1 text-[11px] text-zinc-100"
                                                        />
                                                    </label>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
