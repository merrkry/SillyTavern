import { Loader2, Lock, Trash2, Unlock, Upload } from 'lucide-react';
import { type ChangeEvent, useMemo, useRef, useState } from 'react';
import { getThumbnailUrl } from '../compat/script.js';
import {
    getUserAvatar,
    isPersonaLocked,
    persona_description_positions,
    setPersonaDescription,
    setUserAvatar,
    togglePersonaLock,
} from '../compat/scripts/personas.js';
import { POPUP_RESULT, Popup } from '../compat/scripts/popup.js';
import { apiPost } from '../services/api.js';
import { saveSettingsDebounced } from '../services/runtime.js';
import { useAppStore } from '../stores/useAppStore.js';
import { notifyToast, SectionCard } from './ui.js';

const POSITION_OPTIONS = [
    { value: persona_description_positions.IN_PROMPT, label: 'In Story String / Prompt' },
    { value: persona_description_positions.AFTER_CHAR, label: 'After Char Defs' },
    { value: persona_description_positions.TOP_AN, label: "Top of Author's Note" },
    { value: persona_description_positions.BOTTOM_AN, label: "Bottom of Author's Note" },
    { value: persona_description_positions.AT_DEPTH, label: 'In-Chat @ Depth' },
    { value: persona_description_positions.NONE, label: 'None (Disabled)' },
];

export function PersonaPanel() {
    const name1 = useAppStore((s) => s.name1);
    const userAvatar = useAppStore((s) => s.user_avatar);
    const userAvatars = useAppStore((s) => s.userAvatars);
    const powerUser = useAppStore((s) => s.power_user);
    const worldNames = useAppStore((s) => s.world_names);
    const chatMetadata = useAppStore((s) => s.chat_metadata);
    const patchState = useAppStore((s) => s.patchState);
    const updatePowerUser = useAppStore((s) => s.updatePowerUser);

    const [uploading, setUploading] = useState(false);
    const uploadRef = useRef<HTMLInputElement | null>(null);

    const locked = Boolean(chatMetadata?.persona) || isPersonaLocked();
    const personaDescription = String(powerUser?.persona_description ?? '');
    const personaPosition = Number(powerUser?.persona_description_position ?? persona_description_positions.IN_PROMPT);
    const personaDepth = Number(powerUser?.persona_description_depth ?? 2);
    const personaRole = Number(powerUser?.persona_description_role ?? 0);
    const personaLorebook = String(powerUser?.persona_description_lorebook ?? '');

    const allAvatars = useMemo(() => {
        const set = new Set<string>(userAvatars);
        if (userAvatar) set.add(userAvatar);
        return Array.from(set);
    }, [userAvatars, userAvatar]);

    const handleUserNameChange = (nextName: string) => {
        const nextPersonas = { ...powerUser?.personas, [userAvatar]: nextName };
        patchState({ name1: nextName });
        updatePowerUser({ personas: nextPersonas });
        saveSettingsDebounced();
    };

    const updatePersonaMeta = (patch: Record<string, any>) => {
        const nextDescs = { ...powerUser?.persona_descriptions };
        nextDescs[userAvatar] = {
            description: personaDescription,
            position: personaPosition,
            depth: personaDepth,
            role: personaRole,
            lorebook: personaLorebook,
            ...nextDescs[userAvatar],
            ...patch,
        };
        updatePowerUser({
            ...(patch.position !== undefined ? { persona_description_position: patch.position } : {}),
            ...(patch.depth !== undefined ? { persona_description_depth: patch.depth } : {}),
            ...(patch.role !== undefined ? { persona_description_role: patch.role } : {}),
            ...(patch.lorebook !== undefined ? { persona_description_lorebook: patch.lorebook } : {}),
            persona_descriptions: nextDescs,
        });
        saveSettingsDebounced();
    };

    const handleUploadAvatar = async (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        setUploading(true);
        try {
            const form = new FormData();
            form.append('avatar', file);
            const res = await apiPost<{ path?: string }>('/api/avatars/upload', form);
            const refreshed = await apiPost<string[]>('/api/avatars/get', {});
            if (Array.isArray(refreshed)) {
                patchState({ userAvatars: refreshed });
            }
            if (res?.path) {
                await setUserAvatar(res.path);
                notifyToast('success', 'Uploaded persona avatar');
            }
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to upload avatar');
        } finally {
            setUploading(false);
        }
    };

    const handleDeleteAvatar = async (avatar: string) => {
        const confirmed = await Popup.show.confirm('Delete Persona Avatar', `Delete avatar "${avatar}"?`);
        if (confirmed !== POPUP_RESULT.AFFIRMATIVE) return;
        try {
            await apiPost('/api/avatars/delete', { avatar });
            const refreshed = await apiPost<string[]>('/api/avatars/get', {});
            if (Array.isArray(refreshed)) {
                patchState({ userAvatars: refreshed });
            }
            notifyToast('success', `Deleted "${avatar}"`);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to delete avatar');
        }
    };

    return (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            <SectionCard
                title="Active Persona"
                actions={
                    <button
                        type="button"
                        title={locked ? 'Unlock persona from chat' : 'Lock persona to current chat'}
                        onClick={() => togglePersonaLock()}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                            locked
                                ? 'border-indigo-500/50 bg-indigo-500/20 text-indigo-200'
                                : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
                        }`}
                    >
                        {locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                        {locked ? 'Locked' : 'Lock'}
                    </button>
                }
            >
                <div className="flex items-center gap-3">
                    <img
                        src={getThumbnailUrl('persona', userAvatar)}
                        alt={name1}
                        className="w-14 h-14 rounded-xl object-cover border border-white/12 bg-zinc-900 shrink-0"
                        onError={(e) => {
                            const img = e.currentTarget;
                            if (!img.dataset.fallbackApplied) {
                                img.dataset.fallbackApplied = '1';
                                img.src = getUserAvatar(userAvatar);
                            }
                        }}
                    />
                    <div className="flex-1 min-w-0 space-y-1.5">
                        <label className="block space-y-1">
                            <span className="text-[11px] text-zinc-400">Your Name</span>
                            <input
                                type="text"
                                value={name1}
                                onChange={(e) => handleUserNameChange(e.target.value)}
                                className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                            />
                        </label>
                    </div>
                </div>

                <label className="block space-y-1">
                    <span className="text-[11px] text-zinc-400">Persona Description</span>
                    <textarea
                        rows={4}
                        value={personaDescription}
                        placeholder="Describe your character/persona..."
                        onChange={(e) => setPersonaDescription(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-[#12131a] p-2 text-xs text-zinc-100 leading-relaxed focus:border-indigo-500 focus:outline-none"
                    />
                </label>

                <label className="block space-y-1">
                    <span className="text-[11px] text-zinc-400">Injection Position</span>
                    <select
                        value={personaPosition}
                        onChange={(e) => updatePersonaMeta({ position: Number(e.target.value) })}
                        className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2 py-1.5 text-xs text-zinc-100"
                    >
                        {POSITION_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                                {opt.label}
                            </option>
                        ))}
                    </select>
                </label>

                {personaPosition === persona_description_positions.AT_DEPTH && (
                    <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1">
                            <span className="text-[11px] text-zinc-400">Depth</span>
                            <input
                                type="number"
                                min={0}
                                max={999}
                                value={personaDepth}
                                onChange={(e) => updatePersonaMeta({ depth: Number(e.target.value) })}
                                className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2 py-1 text-xs text-zinc-100"
                            />
                        </label>
                        <label className="space-y-1">
                            <span className="text-[11px] text-zinc-400">Role</span>
                            <select
                                value={personaRole}
                                onChange={(e) => updatePersonaMeta({ role: Number(e.target.value) })}
                                className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2 py-1 text-xs text-zinc-100"
                            >
                                <option value={0}>System</option>
                                <option value={1}>User</option>
                                <option value={2}>Assistant</option>
                            </select>
                        </label>
                    </div>
                )}

                <label className="block space-y-1">
                    <span className="text-[11px] text-zinc-400">Persona Lorebook</span>
                    <select
                        value={personaLorebook}
                        onChange={(e) => updatePersonaMeta({ lorebook: e.target.value })}
                        className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2 py-1.5 text-xs text-zinc-100"
                    >
                        <option value="">None</option>
                        {worldNames.map((w) => (
                            <option key={w} value={w}>
                                {w}
                            </option>
                        ))}
                    </select>
                </label>
            </SectionCard>

            <SectionCard
                title={`Personas & Avatars (${allAvatars.length})`}
                actions={
                    <>
                        <input
                            ref={uploadRef}
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => void handleUploadAvatar(e)}
                        />
                        <button
                            type="button"
                            disabled={uploading}
                            onClick={() => uploadRef.current?.click()}
                            className="inline-flex items-center gap-1 rounded-md bg-indigo-500/20 border border-indigo-500/35 px-2 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/30 disabled:opacity-40"
                        >
                            {uploading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
                            Upload
                        </button>
                    </>
                }
            >
                <div className="grid grid-cols-3 gap-2">
                    {allAvatars.map((avatar) => {
                        const isSelected = avatar === userAvatar;
                        const label = powerUser?.personas?.[avatar] || avatar.replace(/\.[^.]+$/, '');
                        return (
                            <div
                                key={avatar}
                                className={`group relative rounded-xl border p-1.5 text-center transition-all ${
                                    isSelected
                                        ? 'border-indigo-500 bg-indigo-500/15'
                                        : 'border-white/8 bg-[#14151c] hover:border-white/20'
                                }`}
                            >
                                <button
                                    type="button"
                                    onClick={() => void setUserAvatar(avatar)}
                                    className="block w-full text-center"
                                >
                                    <img
                                        src={getThumbnailUrl('persona', avatar)}
                                        alt={label}
                                        loading="lazy"
                                        className="w-full aspect-square rounded-lg object-cover bg-zinc-900"
                                        onError={(e) => {
                                            const img = e.currentTarget;
                                            if (!img.dataset.fallbackApplied) {
                                                img.dataset.fallbackApplied = '1';
                                                img.src = getUserAvatar(avatar);
                                            }
                                        }}
                                    />
                                    <div className="text-[11px] text-zinc-200 truncate mt-1 px-0.5">{label}</div>
                                </button>
                                {!isSelected && avatar !== 'user-default.png' && (
                                    <button
                                        type="button"
                                        title="Delete avatar"
                                        onClick={() => void handleDeleteAvatar(avatar)}
                                        className="absolute top-2 right-2 rounded-md bg-black/70 p-1 text-zinc-300 opacity-0 group-hover:opacity-100 hover:text-red-300 transition-opacity"
                                    >
                                        <Trash2 className="w-3 h-3" />
                                    </button>
                                )}
                            </div>
                        );
                    })}
                </div>
            </SectionCard>
        </div>
    );
}
