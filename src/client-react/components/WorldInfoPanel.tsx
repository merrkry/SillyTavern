import { BookPlus, ChevronDown, ChevronRight, Copy, Download, Plus, Search, Trash2, Upload } from 'lucide-react';
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { WorldInfoBook, WorldInfoEntry } from '../../shared/types.js';
import { POPUP_RESULT, Popup } from '../compat/scripts/popup.js';
import { assignLorebookToChat, charUpdatePrimaryWorld } from '../compat/scripts/world-info.js';
import { apiPost } from '../services/api.js';
import { saveSettingsDebounced } from '../services/runtime.js';
import {
    createNewWorldInfo,
    createWorldInfoEntry,
    deleteWorldInfo,
    deleteWorldInfoEntry,
    duplicateWorldInfoEntry,
    loadWorldInfo,
    METADATA_KEY,
    saveWorldInfo,
    splitKeywordsAndRegexes,
    updateWorldInfoList,
    world_info_logic,
    world_info_position,
} from '../services/world-info.js';
import { useAppStore } from '../stores/useAppStore.js';
import { notifyToast, SectionCard, triggerFileDownload } from './ui.js';

const POSITION_OPTIONS = [
    { value: world_info_position.before, label: 'Before Char Defs' },
    { value: world_info_position.after, label: 'After Char Defs' },
    { value: world_info_position.ANTop, label: "Before Author's Note" },
    { value: world_info_position.ANBottom, label: "After Author's Note" },
    { value: world_info_position.atDepth, label: 'At Depth (@D)' },
    { value: world_info_position.EMTop, label: 'Before Examples' },
    { value: world_info_position.EMBottom, label: 'After Examples' },
    { value: world_info_position.outlet, label: 'Outlet' },
];

const LOGIC_OPTIONS = [
    { value: world_info_logic.AND_ANY, label: 'AND ANY' },
    { value: world_info_logic.AND_ALL, label: 'AND ALL' },
    { value: world_info_logic.NOT_ANY, label: 'NOT ANY' },
    { value: world_info_logic.NOT_ALL, label: 'NOT ALL' },
];

export function WorldInfoPanel() {
    const worldNames = useAppStore((s) => s.world_names);
    const selectedWorldInfo = useAppStore((s) => s.selected_world_info);
    const worldInfoState = useAppStore((s) => s.world_info);
    const worldBooksCache = useAppStore((s) => s.worldBooksCache);
    const characters = useAppStore((s) => s.characters);
    const thisChid = useAppStore((s) => s.this_chid);
    const chatMetadata = useAppStore((s) => s.chat_metadata);
    const patchState = useAppStore((s) => s.patchState);

    const activeChar = thisChid !== undefined ? characters[thisChid] : undefined;
    const charWorld = String(activeChar?.data?.extensions?.world || '');
    const chatWorld = String(chatMetadata?.[METADATA_KEY] || '');

    const [editingBook, setEditingBook] = useState<string>('');
    const [loadingBook, setLoadingBook] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [expandedEntryKey, setExpandedEntryKey] = useState<string | null>(null);
    const importRef = useRef<HTMLInputElement | null>(null);

    const bookData: WorldInfoBook | undefined = editingBook ? worldBooksCache[editingBook] : undefined;

    // Pick initial book to view if available
    useEffect(() => {
        if (!editingBook && worldNames.length > 0) {
            const preferred = charWorld || chatWorld || selectedWorldInfo[0] || worldNames[0];
            if (preferred) setEditingBook(preferred);
        }
    }, [editingBook, worldNames, charWorld, chatWorld, selectedWorldInfo]);

    // Load selected book into cache when editingBook changes
    useEffect(() => {
        if (!editingBook) return;
        if (useAppStore.getState().worldBooksCache[editingBook]) return;
        let cancelled = false;
        setLoadingBook(true);
        void loadWorldInfo(editingBook).finally(() => {
            if (!cancelled) setLoadingBook(false);
        });
        return () => {
            cancelled = true;
        };
    }, [editingBook]);

    const toggleGlobalBook = (name: string) => {
        const exists = selectedWorldInfo.includes(name);
        const next = exists ? selectedWorldInfo.filter((n) => n !== name) : [...selectedWorldInfo, name];
        patchState({
            selected_world_info: next,
            world_info: { ...worldInfoState, globalSelect: next },
        });
        saveSettingsDebounced();
    };

    const handleCreateBook = async () => {
        const name = await Popup.show.input('New World Info Book', 'Enter lorebook name:');
        if (!name?.trim()) return;
        try {
            const ok = await createNewWorldInfo(name.trim());
            if (ok) {
                setEditingBook(name.trim());
                notifyToast('success', `Created World Info "${name.trim()}"`);
            }
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to create World Info');
        }
    };

    const handleDeleteBook = async () => {
        if (!editingBook) return;
        const ok = await Popup.show.confirm('Delete World Info', `Delete lorebook "${editingBook}" permanently?`);
        if (ok !== POPUP_RESULT.AFFIRMATIVE) return;
        const deleted = await deleteWorldInfo(editingBook);
        if (deleted) {
            notifyToast('success', `Deleted "${editingBook}"`);
            setEditingBook('');
            setExpandedEntryKey(null);
        }
    };

    const handleImportBook = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
            const form = new FormData();
            form.append('avatar', file);
            const res = await apiPost<{ name?: string }>('/api/worldinfo/import', form);
            await updateWorldInfoList();
            if (res?.name) {
                setEditingBook(res.name);
                await loadWorldInfo(res.name);
                notifyToast('success', `Imported World Info "${res.name}"`);
            }
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to import World Info');
        }
    };

    const handleExportBook = () => {
        if (!editingBook || !bookData) return;
        const blob = new Blob([JSON.stringify(bookData, null, 2)], { type: 'application/json' });
        triggerFileDownload(blob, `${editingBook}.json`);
    };

    // Preserve ALL book & entry fields (including extra & JS-Slash-Runner uid 1000001)
    const mutateBook = (mutator: (draft: WorldInfoBook) => void, immediately = false) => {
        if (!editingBook || !bookData) return;
        const draft = structuredClone(bookData);
        if (!draft.entries || typeof draft.entries !== 'object') {
            draft.entries = {};
        }
        mutator(draft);
        void saveWorldInfo(editingBook, draft, immediately);
    };

    const handleAddEntry = () => {
        if (!editingBook || !bookData) return;
        let createdUid: number | null = null;
        mutateBook((draft) => {
            const entry = createWorldInfoEntry(editingBook, draft, { comment: 'New Entry' });
            createdUid = entry.uid;
        }, true);
        if (createdUid !== null) {
            setExpandedEntryKey(String(createdUid));
        }
    };

    const handleUpdateEntry = (entryKey: string, patch: Partial<WorldInfoEntry>) => {
        mutateBook((draft) => {
            const existing = draft.entries[entryKey];
            if (!existing) return;
            draft.entries[entryKey] = { ...existing, ...patch };
        });
    };

    const handleDuplicateEntry = (uid: number) => {
        let dupUid: number | null = null;
        mutateBook((draft) => {
            const dup = duplicateWorldInfoEntry(editingBook, draft, uid);
            if (dup) dupUid = dup.uid;
        }, true);
        if (dupUid !== null) {
            setExpandedEntryKey(String(dupUid));
        }
    };

    const handleDeleteEntry = async (uid: number) => {
        if (!editingBook || !bookData) return;
        const draft = structuredClone(bookData);
        await deleteWorldInfoEntry(draft, uid);
        await saveWorldInfo(editingBook, draft, true);
        if (expandedEntryKey === String(uid)) {
            setExpandedEntryKey(null);
        }
    };

    const entryList = useMemo(() => {
        if (!bookData?.entries) return [];
        const q = searchQuery.trim().toLowerCase();
        return Object.entries(bookData.entries)
            .filter(([, entry]) => {
                if (!entry || typeof entry !== 'object') return false;
                if (!q) return true;
                return (
                    String(entry.comment || '')
                        .toLowerCase()
                        .includes(q) ||
                    String(entry.content || '')
                        .toLowerCase()
                        .includes(q) ||
                    String(entry.uid).includes(q) ||
                    (Array.isArray(entry.key) && entry.key.some((k) => k.toLowerCase().includes(q))) ||
                    (Array.isArray(entry.keysecondary) && entry.keysecondary.some((k) => k.toLowerCase().includes(q)))
                );
            })
            .toSorted(([, a], [, b]) => {
                const idxA = Number(a.displayIndex ?? a.uid ?? 0);
                const idxB = Number(b.displayIndex ?? b.uid ?? 0);
                return idxA - idxB;
            });
    }, [bookData, searchQuery]);

    return (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            {/* Global Active Books */}
            <SectionCard title={`Global Active Books (${selectedWorldInfo.length})`}>
                {worldNames.length === 0 ? (
                    <p className="text-xs text-zinc-500">No World Info books yet. Create or import one below.</p>
                ) : (
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                        {worldNames.map((name) => {
                            const active = selectedWorldInfo.includes(name);
                            return (
                                <button
                                    key={name}
                                    type="button"
                                    onClick={() => toggleGlobalBook(name)}
                                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium border transition-colors ${
                                        active
                                            ? 'border-indigo-500/50 bg-indigo-500/20 text-indigo-200'
                                            : 'border-white/10 bg-[#12131a] text-zinc-400 hover:text-zinc-200'
                                    }`}
                                >
                                    {name}
                                </button>
                            );
                        })}
                    </div>
                )}
            </SectionCard>

            {/* Character & Chat Bound Books */}
            <SectionCard title="Bound Books">
                <div className="grid grid-cols-1 gap-2">
                    <label className="space-y-1">
                        <span className="text-[11px] text-zinc-400">
                            Character Lorebook {activeChar ? `(${activeChar.name})` : '(No character)'}
                        </span>
                        <select
                            disabled={!activeChar}
                            value={charWorld}
                            onChange={(e) => void charUpdatePrimaryWorld(e.target.value || null)}
                            className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2 py-1.5 text-xs text-zinc-100 disabled:opacity-40"
                        >
                            <option value="">None</option>
                            {worldNames.map((name) => (
                                <option key={name} value={name}>
                                    {name}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="space-y-1">
                        <span className="text-[11px] text-zinc-400">Chat Lorebook</span>
                        <select
                            disabled={!activeChar}
                            value={chatWorld}
                            onChange={(e) => assignLorebookToChat(e.target.value || null)}
                            className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2 py-1.5 text-xs text-zinc-100 disabled:opacity-40"
                        >
                            <option value="">None</option>
                            {worldNames.map((name) => (
                                <option key={name} value={name}>
                                    {name}
                                </option>
                            ))}
                        </select>
                    </label>
                </div>
            </SectionCard>

            {/* Book Editor Header */}
            <SectionCard
                title="Book Editor"
                actions={
                    <div className="flex items-center gap-1">
                        <input
                            ref={importRef}
                            type="file"
                            accept=".json,application/json"
                            className="hidden"
                            onChange={(e) => void handleImportBook(e)}
                        />
                        <button
                            type="button"
                            title="New book"
                            onClick={() => void handleCreateBook()}
                            className="rounded-md border border-white/10 bg-white/5 p-1 text-zinc-300 hover:bg-white/10"
                        >
                            <BookPlus className="w-3.5 h-3.5" />
                        </button>
                        <button
                            type="button"
                            title="Import book JSON"
                            onClick={() => importRef.current?.click()}
                            className="rounded-md border border-white/10 bg-white/5 p-1 text-zinc-300 hover:bg-white/10"
                        >
                            <Upload className="w-3.5 h-3.5" />
                        </button>
                        <button
                            type="button"
                            title="Export book JSON"
                            disabled={!bookData}
                            onClick={handleExportBook}
                            className="rounded-md border border-white/10 bg-white/5 p-1 text-zinc-300 hover:bg-white/10 disabled:opacity-35"
                        >
                            <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                            type="button"
                            title="Delete book"
                            disabled={!editingBook}
                            onClick={() => void handleDeleteBook()}
                            className="rounded-md border border-white/10 bg-white/5 p-1 text-zinc-300 hover:bg-red-500/20 hover:text-red-300 disabled:opacity-35"
                        >
                            <Trash2 className="w-3.5 h-3.5" />
                        </button>
                    </div>
                }
            >
                <select
                    value={editingBook}
                    onChange={(e) => {
                        setEditingBook(e.target.value);
                        setExpandedEntryKey(null);
                    }}
                    className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-1.5 text-xs text-zinc-100"
                >
                    <option value="">Select book to edit...</option>
                    {worldNames.map((name) => (
                        <option key={name} value={name}>
                            {name}
                        </option>
                    ))}
                </select>

                {editingBook && (
                    <div className="flex items-center gap-1.5">
                        <div className="relative flex-1">
                            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                            <input
                                type="search"
                                value={searchQuery}
                                placeholder="Search entries, keys, content..."
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="w-full rounded-lg border border-white/10 bg-[#12131a] pl-8 pr-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                            />
                        </div>
                        <button
                            type="button"
                            disabled={!bookData}
                            onClick={handleAddEntry}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 border border-indigo-500/35 px-2.5 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/30 shrink-0"
                        >
                            <Plus className="w-3.5 h-3.5" />
                            Entry
                        </button>
                    </div>
                )}

                {loadingBook && <p className="text-xs text-zinc-400">Loading lorebook...</p>}

                {editingBook && !loadingBook && bookData && (
                    <div className="space-y-2">
                        {entryList.length === 0 ? (
                            <p className="text-xs text-zinc-500 py-2 text-center">No entries match.</p>
                        ) : (
                            entryList.map(([entryKey, entry]) => {
                                const isOpen = expandedEntryKey === entryKey;
                                const title =
                                    entry.comment ||
                                    (Array.isArray(entry.key) && entry.key.length > 0 ? entry.key.join(', ') : '') ||
                                    `Entry #${entry.uid}`;
                                return (
                                    <div
                                        key={entryKey}
                                        className={`rounded-xl border transition-colors ${
                                            entry.disable
                                                ? 'border-white/6 bg-[#14151c] opacity-60'
                                                : 'border-white/10 bg-[#161720]'
                                        }`}
                                    >
                                        <div className="flex items-center gap-1.5 px-2.5 py-2">
                                            <input
                                                type="checkbox"
                                                title="Enabled"
                                                checked={!entry.disable}
                                                onChange={(e) =>
                                                    handleUpdateEntry(entryKey, { disable: !e.target.checked })
                                                }
                                                className="h-3.5 w-3.5 rounded accent-indigo-500 shrink-0"
                                            />
                                            <span
                                                title={
                                                    entry.constant ? 'Constant (always active)' : 'Keyword triggered'
                                                }
                                                className={`h-2 w-2 rounded-full shrink-0 ${
                                                    entry.constant ? 'bg-sky-400' : 'bg-emerald-400'
                                                }`}
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setExpandedEntryKey(isOpen ? null : entryKey)}
                                                className="flex-1 min-w-0 flex items-center gap-1.5 text-left"
                                            >
                                                {isOpen ? (
                                                    <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                                ) : (
                                                    <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                                )}
                                                <span className="text-xs font-medium text-zinc-100 truncate">
                                                    {title}
                                                </span>
                                            </button>
                                            <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                                                #{entry.uid} · O:{entry.order ?? 100}
                                            </span>
                                        </div>

                                        {isOpen && (
                                            <div className="border-t border-white/8 p-2.5 space-y-2.5 bg-[#12131a] rounded-b-xl">
                                                <label className="block space-y-1">
                                                    <span className="text-[11px] text-zinc-400">Title / Memo</span>
                                                    <input
                                                        type="text"
                                                        value={entry.comment || ''}
                                                        onChange={(e) =>
                                                            handleUpdateEntry(entryKey, { comment: e.target.value })
                                                        }
                                                        className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-2 py-1 text-xs text-zinc-100"
                                                    />
                                                </label>

                                                <label className="block space-y-1">
                                                    <span className="text-[11px] text-zinc-400">
                                                        Primary Keys (comma-separated or /regex/)
                                                    </span>
                                                    <input
                                                        type="text"
                                                        value={Array.isArray(entry.key) ? entry.key.join(', ') : ''}
                                                        onChange={(e) =>
                                                            handleUpdateEntry(entryKey, {
                                                                key: splitKeywordsAndRegexes(e.target.value),
                                                            })
                                                        }
                                                        className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-2 py-1 text-xs text-zinc-100"
                                                    />
                                                </label>

                                                <div className="grid grid-cols-2 gap-2">
                                                    <label className="space-y-1">
                                                        <span className="text-[11px] text-zinc-400">
                                                            Secondary Keys
                                                        </span>
                                                        <input
                                                            type="text"
                                                            value={
                                                                Array.isArray(entry.keysecondary)
                                                                    ? entry.keysecondary.join(', ')
                                                                    : ''
                                                            }
                                                            onChange={(e) =>
                                                                handleUpdateEntry(entryKey, {
                                                                    keysecondary: splitKeywordsAndRegexes(
                                                                        e.target.value,
                                                                    ),
                                                                })
                                                            }
                                                            className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-2 py-1 text-xs text-zinc-100"
                                                        />
                                                    </label>
                                                    <label className="space-y-1">
                                                        <span className="text-[11px] text-zinc-400">
                                                            Selective Logic
                                                        </span>
                                                        <select
                                                            value={entry.selectiveLogic ?? world_info_logic.AND_ANY}
                                                            onChange={(e) =>
                                                                handleUpdateEntry(entryKey, {
                                                                    selectiveLogic: Number(e.target.value),
                                                                    selective: true,
                                                                })
                                                            }
                                                            className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-2 py-1 text-xs text-zinc-100"
                                                        >
                                                            {LOGIC_OPTIONS.map((opt) => (
                                                                <option key={opt.value} value={opt.value}>
                                                                    {opt.label}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    </label>
                                                </div>

                                                <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-300">
                                                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                                        <input
                                                            type="checkbox"
                                                            checked={Boolean(entry.constant)}
                                                            onChange={(e) =>
                                                                handleUpdateEntry(entryKey, {
                                                                    constant: e.target.checked,
                                                                })
                                                            }
                                                            className="accent-sky-400"
                                                        />
                                                        Constant
                                                    </label>
                                                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                                        <input
                                                            type="checkbox"
                                                            checked={Boolean(entry.selective)}
                                                            onChange={(e) =>
                                                                handleUpdateEntry(entryKey, {
                                                                    selective: e.target.checked,
                                                                })
                                                            }
                                                            className="accent-indigo-500"
                                                        />
                                                        Selective
                                                    </label>
                                                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                                        <input
                                                            type="checkbox"
                                                            checked={Boolean(entry.disable)}
                                                            onChange={(e) =>
                                                                handleUpdateEntry(entryKey, {
                                                                    disable: e.target.checked,
                                                                })
                                                            }
                                                            className="accent-red-500"
                                                        />
                                                        Disabled
                                                    </label>
                                                </div>

                                                <div className="grid grid-cols-2 gap-2">
                                                    <label className="space-y-1">
                                                        <span className="text-[11px] text-zinc-400">Position</span>
                                                        <select
                                                            value={entry.position ?? world_info_position.before}
                                                            onChange={(e) =>
                                                                handleUpdateEntry(entryKey, {
                                                                    position: Number(e.target.value),
                                                                })
                                                            }
                                                            className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-2 py-1 text-xs text-zinc-100"
                                                        >
                                                            {POSITION_OPTIONS.map((opt) => (
                                                                <option key={opt.value} value={opt.value}>
                                                                    {opt.label}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    </label>
                                                    <label className="space-y-1">
                                                        <span className="text-[11px] text-zinc-400">Depth</span>
                                                        <input
                                                            type="number"
                                                            min={0}
                                                            max={999}
                                                            value={entry.depth ?? 4}
                                                            onChange={(e) =>
                                                                handleUpdateEntry(entryKey, {
                                                                    depth: Number(e.target.value),
                                                                })
                                                            }
                                                            className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-2 py-1 text-xs text-zinc-100"
                                                        />
                                                    </label>
                                                </div>

                                                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                                                    <label className="space-y-0.5">
                                                        <span className="text-[10px] text-zinc-400">Order</span>
                                                        <input
                                                            type="number"
                                                            value={entry.order ?? 100}
                                                            onChange={(e) =>
                                                                handleUpdateEntry(entryKey, {
                                                                    order: Number(e.target.value),
                                                                })
                                                            }
                                                            className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-1.5 py-1 text-xs text-zinc-100"
                                                        />
                                                    </label>
                                                    <label className="space-y-0.5">
                                                        <span className="text-[10px] text-zinc-400">Prob %</span>
                                                        <input
                                                            type="number"
                                                            min={0}
                                                            max={100}
                                                            value={entry.probability ?? 100}
                                                            onChange={(e) =>
                                                                handleUpdateEntry(entryKey, {
                                                                    probability: Number(e.target.value),
                                                                })
                                                            }
                                                            className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-1.5 py-1 text-xs text-zinc-100"
                                                        />
                                                    </label>
                                                    <label className="space-y-0.5">
                                                        <span className="text-[10px] text-zinc-400">Sticky</span>
                                                        <input
                                                            type="number"
                                                            min={0}
                                                            value={entry.sticky ?? 0}
                                                            onChange={(e) =>
                                                                handleUpdateEntry(entryKey, {
                                                                    sticky: Number(e.target.value),
                                                                })
                                                            }
                                                            className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-1.5 py-1 text-xs text-zinc-100"
                                                        />
                                                    </label>
                                                    <label className="space-y-0.5">
                                                        <span className="text-[10px] text-zinc-400">Cooldown</span>
                                                        <input
                                                            type="number"
                                                            min={0}
                                                            value={entry.cooldown ?? 0}
                                                            onChange={(e) =>
                                                                handleUpdateEntry(entryKey, {
                                                                    cooldown: Number(e.target.value),
                                                                })
                                                            }
                                                            className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-1.5 py-1 text-xs text-zinc-100"
                                                        />
                                                    </label>
                                                    <label className="space-y-0.5">
                                                        <span className="text-[10px] text-zinc-400">Delay</span>
                                                        <input
                                                            type="number"
                                                            min={0}
                                                            value={entry.delay ?? 0}
                                                            onChange={(e) =>
                                                                handleUpdateEntry(entryKey, {
                                                                    delay: Number(e.target.value),
                                                                })
                                                            }
                                                            className="w-full rounded-md border border-white/10 bg-[#0d0e14] px-1.5 py-1 text-xs text-zinc-100"
                                                        />
                                                    </label>
                                                </div>

                                                <label className="block space-y-1">
                                                    <span className="text-[11px] text-zinc-400">Content</span>
                                                    <textarea
                                                        rows={5}
                                                        value={entry.content || ''}
                                                        onChange={(e) =>
                                                            handleUpdateEntry(entryKey, { content: e.target.value })
                                                        }
                                                        className="w-full rounded-lg border border-white/10 bg-[#0d0e14] p-2 text-xs text-zinc-100 leading-relaxed focus:border-indigo-500 focus:outline-none"
                                                    />
                                                </label>

                                                <div className="flex items-center justify-end gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDuplicateEntry(entry.uid)}
                                                        className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/10"
                                                    >
                                                        <Copy className="w-3 h-3" />
                                                        Duplicate
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => void handleDeleteEntry(entry.uid)}
                                                        className="inline-flex items-center gap-1 rounded-md border border-red-500/25 bg-red-500/10 px-2.5 py-1 text-[11px] text-red-300 hover:bg-red-500/20"
                                                    >
                                                        <Trash2 className="w-3 h-3" />
                                                        Delete
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </div>
                )}
            </SectionCard>
        </div>
    );
}
