import { useVirtualizer } from '@tanstack/react-virtual';
import {
    ArrowLeft,
    Copy,
    Download,
    ImagePlus,
    Loader2,
    Pencil,
    Plus,
    Save,
    Search,
    Star,
    Trash2,
    Upload,
    X,
} from 'lucide-react';
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { CharacterCard } from '../../shared/types.js';
import { default_avatar, getThumbnailUrl } from '../compat/script.js';
import { POPUP_RESULT, POPUP_TYPE, Popup, PopupUtils } from '../compat/scripts/popup.js';
import { apiPost, apiRequest } from '../services/api.js';
import { event_types, eventSource } from '../services/events.js';
import {
    deleteCharacter,
    getCharacters,
    getOneCharacter,
    selectCharacterById,
    unshallowCharacter,
} from '../services/runtime.js';
import { useAppStore } from '../stores/useAppStore.js';
import { notifyToast, triggerFileDownload } from './ui.js';

type SortMode = 'name' | 'recent' | 'added';

interface AlternateGreetingItem {
    id: string;
    text: string;
}

interface CharacterDraft {
    avatar?: string;
    name: string;
    description: string;
    personality: string;
    scenario: string;
    first_mes: string;
    alternate_greetings: AlternateGreetingItem[];
    mes_example: string;
    creator_notes: string;
    system_prompt: string;
    post_history_instructions: string;
    tags: string;
    world: string;
    fav: boolean;
}

let greetingSeq = 1;
function makeGreetingItem(text = ''): AlternateGreetingItem {
    return { id: `alt_${greetingSeq++}`, text };
}

function emptyDraft(): CharacterDraft {
    return {
        name: '',
        description: '',
        personality: '',
        scenario: '',
        first_mes: '',
        alternate_greetings: [],
        mes_example: '',
        creator_notes: '',
        system_prompt: '',
        post_history_instructions: '',
        tags: '',
        world: '',
        fav: false,
    };
}

function cardToDraft(card: CharacterCard): CharacterDraft {
    const tagsArr = Array.isArray(card.data?.tags) ? card.data.tags : Array.isArray(card.tags) ? card.tags : [];
    return {
        avatar: card.avatar,
        name: card.name || card.data?.name || '',
        description: card.description ?? card.data?.description ?? '',
        personality: card.personality ?? card.data?.personality ?? '',
        scenario: card.scenario ?? card.data?.scenario ?? '',
        first_mes: card.first_mes ?? card.data?.first_mes ?? '',
        alternate_greetings: Array.isArray(card.data?.alternate_greetings)
            ? card.data.alternate_greetings.map((g) => makeGreetingItem(g))
            : [],
        mes_example: card.mes_example ?? card.data?.mes_example ?? '',
        creator_notes: card.data?.creator_notes ?? card.creatorcomment ?? '',
        system_prompt: card.data?.system_prompt ?? '',
        post_history_instructions: card.data?.post_history_instructions ?? '',
        tags: tagsArr.join(', '),
        world: String(card.data?.extensions?.world ?? ''),
        fav: Boolean(card.fav ?? card.data?.extensions?.fav),
    };
}

export function CharacterPanel() {
    const characters = useAppStore((s) => s.characters);
    const thisChid = useAppStore((s) => s.this_chid);
    const worldNames = useAppStore((s) => s.world_names);
    const patchState = useAppStore((s) => s.patchState);

    const [mode, setMode] = useState<'list' | 'editor'>('list');
    const [editingIndex, setEditingIndex] = useState<number | null>(null);
    const [draft, setDraft] = useState<CharacterDraft>(emptyDraft);
    const [avatarFile, setAvatarFile] = useState<File | null>(null);
    const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string>('');
    const [avatarCacheBust, setAvatarCacheBust] = useState<number>(0);
    const [saving, setSaving] = useState(false);
    const [loadingEditor, setLoadingEditor] = useState(false);
    const [importing, setImporting] = useState(false);

    const [searchQuery, setSearchQuery] = useState('');
    const [favOnly, setFavOnly] = useState(false);
    const [sortMode, setSortMode] = useState<SortMode>('name');

    const listParentRef = useRef<HTMLDivElement | null>(null);
    const importInputRef = useRef<HTMLInputElement | null>(null);
    const avatarInputRef = useRef<HTMLInputElement | null>(null);

    // Clean up blob preview URL on change/unmount
    useEffect(() => {
        if (!avatarFile) {
            setAvatarPreviewUrl('');
            return;
        }
        const url = URL.createObjectURL(avatarFile);
        setAvatarPreviewUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [avatarFile]);

    const filteredCharacters = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        const items = characters
            .map((char, index) => ({ char, index }))
            .filter(({ char }) => {
                if (favOnly && !char.fav) return false;
                if (!q) return true;
                const tagsStr = Array.isArray(char.tags) ? char.tags.join(' ') : '';
                return (
                    (char.name || '').toLowerCase().includes(q) ||
                    tagsStr.toLowerCase().includes(q) ||
                    (char.creatorcomment || char.data?.creator_notes || '').toLowerCase().includes(q)
                );
            });

        return items.toSorted((a, b) => {
            if (sortMode === 'recent') {
                const diff = Number(b.char.date_last_chat || 0) - Number(a.char.date_last_chat || 0);
                if (diff !== 0) return diff;
            } else if (sortMode === 'added') {
                const diff = Number(b.char.date_added || 0) - Number(a.char.date_added || 0);
                if (diff !== 0) return diff;
            }
            return (a.char.name || '').localeCompare(b.char.name || '');
        });
    }, [characters, searchQuery, favOnly, sortMode]);

    const rowVirtualizer = useVirtualizer({
        count: filteredCharacters.length,
        getScrollElement: () => listParentRef.current,
        estimateSize: () => 68,
        overscan: 10,
    });

    const openEditorFor = async (index: number) => {
        setLoadingEditor(true);
        setEditingIndex(index);
        setAvatarFile(null);
        setMode('editor');
        try {
            const full = (await unshallowCharacter(index)) ?? useAppStore.getState().characters[index];
            if (full) {
                setDraft(cardToDraft(full));
            }
        } finally {
            setLoadingEditor(false);
        }
    };

    const openCreateCharacter = () => {
        setEditingIndex(null);
        setDraft(emptyDraft());
        setAvatarFile(null);
        setMode('editor');
    };

    const handleToggleFav = async (index: number, currentFav: boolean) => {
        const ch = characters[index];
        if (!ch?.avatar) return;
        const nextFav = !currentFav;
        const nextChars = [...characters];
        const cloned = structuredClone(ch);
        cloned.fav = nextFav;
        if (cloned.data?.extensions) {
            cloned.data.extensions.fav = nextFav;
        }
        nextChars[index] = cloned;
        patchState({ characters: nextChars });
        try {
            await apiPost('/api/characters/merge-attributes', {
                avatar: ch.avatar,
                fav: nextFav,
                data: { extensions: { fav: nextFav } },
            });
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to update favorite');
        }
    };

    const handleImportCharacter = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        const ext = file.name.split('.').pop()?.toLowerCase() || '';
        const allowed = new Set(['png', 'json', 'charx', 'byaf', 'yaml', 'yml']);
        if (!allowed.has(ext)) {
            notifyToast('error', `Unsupported character format ".${ext}"`);
            return;
        }
        setImporting(true);
        try {
            const form = new FormData();
            form.append('avatar', file);
            form.append('file_type', ext);
            const res = await apiPost<{ file_name?: string; error?: boolean }>('/api/characters/import', form);
            if (res?.error) {
                throw new Error('Server failed to import character card');
            }
            const refreshed = await getCharacters();
            const importedAvatar = res?.file_name ? `${res.file_name}.png` : '';
            const importedIdx = refreshed.findIndex((c) => c.avatar === importedAvatar || c.avatar === res?.file_name);
            if (importedIdx !== -1) {
                await selectCharacterById(importedIdx);
            }
            notifyToast('success', `Imported character "${res?.file_name || file.name}"`);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to import character');
        } finally {
            setImporting(false);
        }
    };

    const handleSaveEditor = async () => {
        const trimmedName = draft.name.trim();
        if (!trimmedName) {
            notifyToast('warning', 'Character name is required.');
            return;
        }

        setSaving(true);
        try {
            const parsedTags = draft.tags
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean);

            if (editingIndex === null) {
                // Create new character
                const form = new FormData();
                form.append('ch_name', trimmedName);
                form.append('description', draft.description);
                form.append('personality', draft.personality);
                form.append('scenario', draft.scenario);
                form.append('first_mes', draft.first_mes);
                form.append('mes_example', draft.mes_example);
                form.append('creator_notes', draft.creator_notes);
                form.append('system_prompt', draft.system_prompt);
                form.append('post_history_instructions', draft.post_history_instructions);
                form.append('tags', parsedTags.join(', '));
                form.append('world', draft.world);
                form.append('fav', String(draft.fav));
                for (const alt of draft.alternate_greetings) {
                    form.append('alternate_greetings', alt.text);
                }
                if (avatarFile) {
                    form.append('avatar', avatarFile);
                }

                const avatarName = await apiPost<string>('/api/characters/create', form);
                const refreshed = await getCharacters();
                const createdIdx = refreshed.findIndex((c) => c.avatar === String(avatarName).trim());
                if (createdIdx !== -1) {
                    await selectCharacterById(createdIdx);
                    setEditingIndex(createdIdx);
                    setDraft(cardToDraft(refreshed[createdIdx]));
                } else {
                    setMode('list');
                }
                setAvatarFile(null);
                notifyToast('success', `Created character "${trimmedName}"`);
            } else {
                // Update existing character via merge-attributes so extension data is preserved
                const existing = useAppStore.getState().characters[editingIndex];
                if (!existing?.avatar) {
                    throw new Error('Character avatar missing');
                }

                const payload = {
                    avatar: existing.avatar,
                    name: trimmedName,
                    description: draft.description,
                    personality: draft.personality,
                    scenario: draft.scenario,
                    first_mes: draft.first_mes,
                    mes_example: draft.mes_example,
                    creatorcomment: draft.creator_notes,
                    tags: parsedTags,
                    fav: draft.fav,
                    data: {
                        name: trimmedName,
                        description: draft.description,
                        personality: draft.personality,
                        scenario: draft.scenario,
                        first_mes: draft.first_mes,
                        mes_example: draft.mes_example,
                        creator_notes: draft.creator_notes,
                        system_prompt: draft.system_prompt,
                        post_history_instructions: draft.post_history_instructions,
                        alternate_greetings: draft.alternate_greetings.map((g) => g.text),
                        tags: parsedTags,
                        extensions: {
                            fav: draft.fav,
                            world: draft.world,
                        },
                    },
                };

                await apiPost('/api/characters/merge-attributes', payload);

                if (avatarFile) {
                    const avatarForm = new FormData();
                    avatarForm.append('avatar_url', existing.avatar);
                    avatarForm.append('avatar', avatarFile);
                    await apiPost('/api/characters/edit-avatar', avatarForm);
                    setAvatarFile(null);
                    setAvatarCacheBust(Date.now());
                }

                const updated = await getOneCharacter(existing.avatar);
                if (updated) {
                    setDraft(cardToDraft(updated));
                }
                await eventSource.emit(event_types.CHARACTER_EDITED, {
                    detail: { id: editingIndex, character: updated ?? existing },
                });
                notifyToast('success', `Saved "${trimmedName}"`);
            }
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to save character');
        } finally {
            setSaving(false);
        }
    };

    const handleExport = async (format: 'png' | 'json') => {
        if (!draft.avatar) return;
        try {
            const res = await apiRequest<Response>('/api/characters/export', {
                method: 'POST',
                body: JSON.stringify({ format, avatar_url: draft.avatar }),
                rawResponse: true,
            });
            if (!res.ok) throw new Error(`Export failed (${res.status})`);
            const blob = await res.blob();
            const stem = draft.avatar.replace(/\.png$/i, '');
            triggerFileDownload(blob, `${stem}.${format}`);
        } catch (err: any) {
            notifyToast('error', err?.message || `Failed to export ${format.toUpperCase()}`);
        }
    };

    const handleDuplicate = async () => {
        if (!draft.avatar) return;
        try {
            const res = await apiPost<{ path?: string; error?: boolean }>('/api/characters/duplicate', {
                avatar_url: draft.avatar,
            });
            if (res?.error) throw new Error('Failed to duplicate character');
            const refreshed = await getCharacters();
            const dupIdx = refreshed.findIndex((c) => c.avatar === res?.path);
            notifyToast('success', 'Character duplicated');
            if (dupIdx !== -1) {
                await openEditorFor(dupIdx);
            }
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to duplicate character');
        }
    };

    const handleDelete = async () => {
        if (!draft.avatar) return;
        const popup = new Popup(
            PopupUtils.BuildTextWithHeader('Delete Character', `Delete "${draft.name}" permanently?`),
            POPUP_TYPE.CONFIRM,
            null,
            {
                customInputs: [{ id: 'delete_char_chats', label: 'Also delete all chat history', defaultState: false }],
            },
        );
        const confirmed = await popup.show();
        if (confirmed !== POPUP_RESULT.AFFIRMATIVE) return;
        const deleteChats = Boolean(popup.inputResults.get('delete_char_chats'));
        try {
            await deleteCharacter(draft.avatar, { deleteChats });
            notifyToast('success', `Deleted "${draft.name}"`);
            setMode('list');
            setEditingIndex(null);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to delete character');
        }
    };

    if (mode === 'editor') {
        const previewSrc =
            avatarPreviewUrl ||
            (draft.avatar
                ? `${getThumbnailUrl('avatar', draft.avatar)}${avatarCacheBust ? `&t=${avatarCacheBust}` : ''}`
                : default_avatar);

        return (
            <div className="flex-1 min-h-0 flex flex-col">
                <div className="px-3 py-2 border-b border-white/8 flex items-center justify-between gap-2 shrink-0">
                    <button
                        type="button"
                        onClick={() => setMode('list')}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-300 hover:bg-white/8"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        Back
                    </button>
                    <div className="flex items-center gap-1.5">
                        <button
                            type="button"
                            disabled={saving || loadingEditor}
                            onClick={() => void handleSaveEditor()}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-400 disabled:opacity-40"
                        >
                            {saving ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                                <Save className="w-3.5 h-3.5" />
                            )}
                            {editingIndex === null ? 'Create' : 'Save'}
                        </button>
                    </div>
                </div>

                {loadingEditor ? (
                    <div className="flex-1 flex items-center justify-center text-xs text-zinc-400">
                        <Loader2 className="w-4 h-4 animate-spin mr-2" />
                        Loading character card...
                    </div>
                ) : (
                    <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
                        {/* Avatar & Name header */}
                        <div className="flex items-start gap-3">
                            <div className="relative group shrink-0">
                                <img
                                    src={previewSrc}
                                    alt={draft.name || 'Character'}
                                    className="w-16 h-16 rounded-xl object-cover border border-white/12 bg-zinc-900"
                                    onError={(e) => {
                                        e.currentTarget.src = default_avatar;
                                    }}
                                />
                                <input
                                    ref={avatarInputRef}
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    onChange={(e) => {
                                        const f = e.target.files?.[0] ?? null;
                                        e.target.value = '';
                                        if (f) setAvatarFile(f);
                                    }}
                                />
                                <button
                                    type="button"
                                    title="Change avatar image"
                                    onClick={() => avatarInputRef.current?.click()}
                                    className="absolute inset-0 rounded-xl bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition-opacity"
                                >
                                    <ImagePlus className="w-5 h-5" />
                                </button>
                            </div>

                            <div className="flex-1 min-w-0 space-y-2">
                                <label className="block space-y-1">
                                    <span className="text-[11px] text-zinc-400">Character Name</span>
                                    <input
                                        type="text"
                                        value={draft.name}
                                        placeholder="Enter name..."
                                        onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                                        className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                                    />
                                </label>
                                <label className="inline-flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={draft.fav}
                                        onChange={(e) => setDraft((d) => ({ ...d, fav: e.target.checked }))}
                                        className="accent-amber-400"
                                    />
                                    Favorite
                                </label>
                            </div>
                        </div>

                        {/* Export / Duplicate / Delete toolbar for existing characters */}
                        {editingIndex !== null && draft.avatar && (
                            <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                    type="button"
                                    onClick={() => void handleExport('png')}
                                    className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/10"
                                >
                                    <Download className="w-3 h-3" />
                                    PNG
                                </button>
                                <button
                                    type="button"
                                    onClick={() => void handleExport('json')}
                                    className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/10"
                                >
                                    <Download className="w-3 h-3" />
                                    JSON
                                </button>
                                <button
                                    type="button"
                                    onClick={() => void handleDuplicate()}
                                    className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/10"
                                >
                                    <Copy className="w-3 h-3" />
                                    Duplicate
                                </button>
                                <button
                                    type="button"
                                    onClick={() => void handleDelete()}
                                    className="ml-auto inline-flex items-center gap-1 rounded-md border border-red-500/25 bg-red-500/10 px-2 py-1 text-[11px] text-red-300 hover:bg-red-500/20"
                                >
                                    <Trash2 className="w-3 h-3" />
                                    Delete
                                </button>
                            </div>
                        )}

                        <label className="block space-y-1">
                            <span className="text-[11px] text-zinc-400">Description</span>
                            <textarea
                                rows={5}
                                value={draft.description}
                                onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                                className="w-full rounded-lg border border-white/10 bg-[#12131a] p-2 text-xs text-zinc-100 leading-relaxed focus:border-indigo-500 focus:outline-none"
                            />
                        </label>

                        <label className="block space-y-1">
                            <span className="text-[11px] text-zinc-400">Personality</span>
                            <textarea
                                rows={3}
                                value={draft.personality}
                                onChange={(e) => setDraft((d) => ({ ...d, personality: e.target.value }))}
                                className="w-full rounded-lg border border-white/10 bg-[#12131a] p-2 text-xs text-zinc-100 leading-relaxed focus:border-indigo-500 focus:outline-none"
                            />
                        </label>

                        <label className="block space-y-1">
                            <span className="text-[11px] text-zinc-400">Scenario</span>
                            <textarea
                                rows={3}
                                value={draft.scenario}
                                onChange={(e) => setDraft((d) => ({ ...d, scenario: e.target.value }))}
                                className="w-full rounded-lg border border-white/10 bg-[#12131a] p-2 text-xs text-zinc-100 leading-relaxed focus:border-indigo-500 focus:outline-none"
                            />
                        </label>

                        <label className="block space-y-1">
                            <span className="text-[11px] text-zinc-400">First Message</span>
                            <textarea
                                rows={4}
                                value={draft.first_mes}
                                onChange={(e) => setDraft((d) => ({ ...d, first_mes: e.target.value }))}
                                className="w-full rounded-lg border border-white/10 bg-[#12131a] p-2 text-xs text-zinc-100 leading-relaxed focus:border-indigo-500 focus:outline-none"
                            />
                        </label>

                        {/* Alternate Greetings */}
                        <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                                <span className="text-[11px] text-zinc-400">
                                    Alternate Greetings ({draft.alternate_greetings.length})
                                </span>
                                <button
                                    type="button"
                                    onClick={() =>
                                        setDraft((d) => ({
                                            ...d,
                                            alternate_greetings: [...d.alternate_greetings, makeGreetingItem('')],
                                        }))
                                    }
                                    className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-indigo-300 hover:bg-white/10"
                                >
                                    <Plus className="w-3 h-3" />
                                    Add
                                </button>
                            </div>
                            {draft.alternate_greetings.map((greeting, idx) => (
                                <div key={greeting.id} className="relative">
                                    <textarea
                                        rows={2}
                                        value={greeting.text}
                                        placeholder={`Alternate greeting #${idx + 1}`}
                                        onChange={(e) => {
                                            const next = draft.alternate_greetings.map((item) =>
                                                item.id === greeting.id ? { ...item, text: e.target.value } : item,
                                            );
                                            setDraft((d) => ({ ...d, alternate_greetings: next }));
                                        }}
                                        className="w-full rounded-lg border border-white/10 bg-[#12131a] p-2 pr-7 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                                    />
                                    <button
                                        type="button"
                                        title="Remove greeting"
                                        onClick={() => {
                                            const next = draft.alternate_greetings.filter(
                                                (item) => item.id !== greeting.id,
                                            );
                                            setDraft((d) => ({ ...d, alternate_greetings: next }));
                                        }}
                                        className="absolute top-1.5 right-1.5 rounded p-0.5 text-zinc-500 hover:bg-white/10 hover:text-red-300"
                                    >
                                        <X className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            ))}
                        </div>

                        <label className="block space-y-1">
                            <span className="text-[11px] text-zinc-400">Example Dialogue</span>
                            <textarea
                                rows={3}
                                value={draft.mes_example}
                                onChange={(e) => setDraft((d) => ({ ...d, mes_example: e.target.value }))}
                                className="w-full rounded-lg border border-white/10 bg-[#12131a] p-2 text-xs font-mono text-zinc-100 leading-relaxed focus:border-indigo-500 focus:outline-none"
                            />
                        </label>

                        <label className="block space-y-1">
                            <span className="text-[11px] text-zinc-400">Character-Bound Lorebook</span>
                            <select
                                value={draft.world}
                                onChange={(e) => setDraft((d) => ({ ...d, world: e.target.value }))}
                                className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-1.5 text-xs text-zinc-100"
                            >
                                <option value="">None</option>
                                {worldNames.map((w) => (
                                    <option key={w} value={w}>
                                        {w}
                                    </option>
                                ))}
                            </select>
                        </label>

                        <label className="block space-y-1">
                            <span className="text-[11px] text-zinc-400">Tags (comma-separated)</span>
                            <input
                                type="text"
                                value={draft.tags}
                                placeholder="fantasy, sci-fi, assistant"
                                onChange={(e) => setDraft((d) => ({ ...d, tags: e.target.value }))}
                                className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-1.5 text-xs text-zinc-100"
                            />
                        </label>

                        <label className="block space-y-1">
                            <span className="text-[11px] text-zinc-400">Creator Notes</span>
                            <textarea
                                rows={3}
                                value={draft.creator_notes}
                                onChange={(e) => setDraft((d) => ({ ...d, creator_notes: e.target.value }))}
                                className="w-full rounded-lg border border-white/10 bg-[#12131a] p-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                            />
                        </label>

                        <details className="rounded-xl border border-white/8 bg-[#14151c] p-2.5">
                            <summary className="cursor-pointer text-xs font-medium text-zinc-400 select-none">
                                Advanced Card Prompts
                            </summary>
                            <div className="mt-2.5 space-y-2.5">
                                <label className="block space-y-1">
                                    <span className="text-[11px] text-zinc-400">System Prompt Override</span>
                                    <textarea
                                        rows={3}
                                        value={draft.system_prompt}
                                        onChange={(e) => setDraft((d) => ({ ...d, system_prompt: e.target.value }))}
                                        className="w-full rounded-lg border border-white/10 bg-[#0f1017] p-2 text-xs text-zinc-100"
                                    />
                                </label>
                                <label className="block space-y-1">
                                    <span className="text-[11px] text-zinc-400">Post-History Instructions</span>
                                    <textarea
                                        rows={3}
                                        value={draft.post_history_instructions}
                                        onChange={(e) =>
                                            setDraft((d) => ({ ...d, post_history_instructions: e.target.value }))
                                        }
                                        className="w-full rounded-lg border border-white/10 bg-[#0f1017] p-2 text-xs text-zinc-100"
                                    />
                                </label>
                            </div>
                        </details>
                    </div>
                )}
            </div>
        );
    }

    return (
        <div className="flex-1 min-h-0 flex flex-col">
            {/* Search & Toolbar */}
            <div className="p-3 border-b border-white/8 space-y-2 shrink-0">
                <div className="flex items-center gap-1.5">
                    <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                            type="search"
                            value={searchQuery}
                            placeholder={`Search ${characters.length} characters...`}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full rounded-lg border border-white/10 bg-[#12131a] pl-8 pr-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <button
                        type="button"
                        title="Favorites only"
                        onClick={() => setFavOnly((v) => !v)}
                        className={`rounded-lg border p-1.5 transition-colors ${
                            favOnly
                                ? 'border-amber-400/50 bg-amber-400/15 text-amber-300'
                                : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
                        }`}
                    >
                        <Star className={`w-3.5 h-3.5 ${favOnly ? 'fill-amber-400' : ''}`} />
                    </button>
                </div>

                <div className="flex items-center justify-between gap-1.5">
                    <select
                        aria-label="Sort characters"
                        value={sortMode}
                        onChange={(e) => setSortMode(e.target.value as SortMode)}
                        className="rounded-lg border border-white/10 bg-[#12131a] px-2 py-1 text-[11px] text-zinc-300"
                    >
                        <option value="name">Sort: Name A-Z</option>
                        <option value="recent">Sort: Recent Chat</option>
                        <option value="added">Sort: Recently Added</option>
                    </select>

                    <div className="flex items-center gap-1">
                        <input
                            ref={importInputRef}
                            type="file"
                            accept=".png,.json,.charx,.byaf,.yaml,.yml"
                            className="hidden"
                            onChange={(e) => void handleImportCharacter(e)}
                        />
                        <button
                            type="button"
                            disabled={importing}
                            onClick={() => importInputRef.current?.click()}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-40"
                        >
                            {importing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
                            Import
                        </button>
                        <button
                            type="button"
                            onClick={openCreateCharacter}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-400"
                        >
                            <Plus className="w-3 h-3" />
                            New
                        </button>
                    </div>
                </div>
            </div>

            {/* Virtualized Character List */}
            <div ref={listParentRef} className="flex-1 min-h-0 overflow-y-auto px-2 py-2">
                {filteredCharacters.length === 0 ? (
                    <div className="py-12 text-center text-xs text-zinc-500">
                        {characters.length === 0
                            ? 'No characters yet. Create or import a card above.'
                            : 'No characters match your filter.'}
                    </div>
                ) : (
                    <div
                        style={{
                            height: `${rowVirtualizer.getTotalSize()}px`,
                            width: '100%',
                            position: 'relative',
                        }}
                    >
                        {rowVirtualizer.getVirtualItems().map((vRow) => {
                            const item = filteredCharacters[vRow.index];
                            if (!item) return null;
                            const { char, index } = item;
                            const isActive = thisChid === index;
                            return (
                                <div
                                    key={char.avatar || `${char.name}_${index}`}
                                    style={{
                                        position: 'absolute',
                                        top: 0,
                                        left: 0,
                                        width: '100%',
                                        height: `${vRow.size}px`,
                                        transform: `translateY(${vRow.start}px)`,
                                    }}
                                    className="pb-1.5"
                                >
                                    <div
                                        className={`group h-full flex items-center gap-2 rounded-xl border px-2.5 transition-colors ${
                                            isActive
                                                ? 'border-indigo-500/50 bg-indigo-500/15'
                                                : 'border-white/8 bg-[#1c1d27]/80 hover:border-white/15 hover:bg-[#222430]'
                                        }`}
                                    >
                                        <button
                                            type="button"
                                            onClick={() => void selectCharacterById(index)}
                                            className="flex flex-1 min-w-0 h-full items-center gap-2.5 text-left"
                                        >
                                            <img
                                                src={
                                                    char.avatar
                                                        ? getThumbnailUrl('avatar', char.avatar)
                                                        : default_avatar
                                                }
                                                alt={char.name}
                                                loading="lazy"
                                                className="w-10 h-10 rounded-lg object-cover border border-white/10 bg-zinc-900 shrink-0"
                                                onError={(e) => {
                                                    e.currentTarget.src = default_avatar;
                                                }}
                                            />
                                            <div className="min-w-0 flex-1">
                                                <div className="text-xs font-semibold text-zinc-100 truncate">
                                                    {char.name}
                                                </div>
                                                <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                                                    {char.creatorcomment ||
                                                        char.data?.creator_notes ||
                                                        (Array.isArray(char.tags) && char.tags.length > 0
                                                            ? char.tags.slice(0, 3).join(', ')
                                                            : 'Click to open chat')}
                                                </div>
                                            </div>
                                        </button>
                                        <div className="flex items-center gap-0.5 shrink-0">
                                            <button
                                                type="button"
                                                title={char.fav ? 'Unfavorite' : 'Favorite'}
                                                onClick={() => void handleToggleFav(index, Boolean(char.fav))}
                                                className={`rounded p-1 transition-colors ${
                                                    char.fav
                                                        ? 'text-amber-400'
                                                        : 'text-zinc-500 opacity-0 group-hover:opacity-100 hover:text-amber-300'
                                                }`}
                                            >
                                                <Star className={`w-3.5 h-3.5 ${char.fav ? 'fill-amber-400' : ''}`} />
                                            </button>
                                            <button
                                                type="button"
                                                title="Edit character"
                                                onClick={() => void openEditorFor(index)}
                                                className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 transition-colors"
                                            >
                                                <Pencil className="w-3.5 h-3.5" />
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
