import { apiPost } from '../../services/api.js';
import { event_types, eventSource } from '../../services/events.js';
import { Generate, saveChat, unshallowCharacter } from '../../services/runtime.js';
import { useAppStore } from '../../stores/useAppStore.js';

export const group_activation_strategy = {
    NATURAL: 0,
    LIST: 1,
    MANUAL: 2,
    POOLED: 3,
} as const;

export const group_generation_mode = {
    SWAP: 0,
    APPEND: 1,
    APPEND_DISABLED: 2,
} as const;

export const DEFAULT_AUTO_MODE_DELAY = 5;

export let groups: any[] = useAppStore.getState().groups;
export let selected_group: string | null = useAppStore.getState().selected_group;
export let openGroupId: string | null = useAppStore.getState().selected_group;
export const is_group_automode_enabled = false;
export const hideMutedSprites = false;
export let is_group_generating = false;
export const group_generation_id: string | null = null;
export const groupCandidatesFilter: Record<string, any> = {};
export const groupMembersFilter: Record<string, any> = {};

useAppStore.subscribe((state) => {
    groups = state.groups;
    selected_group = state.selected_group;
    openGroupId = state.selected_group;
});

export async function getGroups(): Promise<any[]> {
    const res = await apiPost<any[]>('/api/groups/all', {});
    const list = Array.isArray(res) ? res : [];
    useAppStore.getState().patchState({ groups: list });
    return list;
}

export function getGroupMembers(groupId?: string | null): any[] {
    const id = groupId ?? useAppStore.getState().selected_group;
    const group = useAppStore.getState().groups.find((g) => g.id === id);
    if (!group || !Array.isArray(group.members)) return [];
    const chars = useAppStore.getState().characters;
    return group.members.map((av: string) => chars.find((c) => c.avatar === av)).filter(Boolean);
}

export function getGroupNames(groupId?: string | null): string[] {
    return getGroupMembers(groupId).map((c) => c.name);
}

export function findGroupMemberId(groupId: string, avatar: string): number {
    const group = useAppStore.getState().groups.find((g) => g.id === groupId);
    if (!group || !Array.isArray(group.members)) return -1;
    return group.members.indexOf(avatar);
}

export function getGroupDepthPrompts(): Array<{ depth: number; prompt: string; role: string }> {
    return getGroupMembers()
        .map((c) => c?.data?.extensions?.depth_prompt)
        .filter((dp) => dp && dp.prompt);
}

export function getGroupCharacterCards(groupId?: string | null): any[] {
    return getGroupMembers(groupId);
}

export function getGroupCharacterCardsLazy(groupId?: string | null): () => any[] {
    return () => getGroupMembers(groupId);
}

export async function unshallowGroupMembers(groupId?: string | null): Promise<void> {
    const id = groupId ?? useAppStore.getState().selected_group;
    const group = useAppStore.getState().groups.find((g) => g.id === id);
    if (!group || !Array.isArray(group.members)) return;
    const chars = useAppStore.getState().characters;
    for (const av of group.members) {
        const idx = chars.findIndex((c) => c.avatar === av);
        if (idx !== -1 && chars[idx]?.shallow) {
            await unshallowCharacter(idx);
        }
    }
}

export async function getGroupChat(groupId: string): Promise<any[]> {
    const group = useAppStore.getState().groups.find((g) => g.id === groupId);
    const chatId = group?.chat_id;
    if (!chatId) return [];
    const res = await apiPost<any[]>('/api/chats/group/get', { id: chatId });
    return Array.isArray(res) ? res : [];
}

export async function openGroupChat(groupId: string, chatId: string): Promise<void> {
    const raw = await apiPost<any[]>('/api/chats/group/get', { id: chatId });
    let metadata: Record<string, any> = {};
    let messages: any[] = [];
    if (Array.isArray(raw) && raw.length > 0) {
        if ('chat_metadata' in raw[0] && !('mes' in raw[0])) {
            metadata = raw[0].chat_metadata || {};
            messages = raw.slice(1);
        } else {
            messages = raw;
        }
    }
    useAppStore.getState().patchState({
        selected_group: groupId,
        this_chid: undefined,
        chat: messages,
        chat_metadata: metadata,
        currentChatId: chatId,
    });
    await eventSource.emit(event_types.CHAT_CHANGED, chatId);
}

export async function openGroupById(groupId: string): Promise<void> {
    const group = useAppStore.getState().groups.find((g) => g.id === groupId);
    if (!group) return;
    useAppStore.getState().patchState({ selected_group: groupId, this_chid: undefined });
    if (group.chat_id) {
        await openGroupChat(groupId, group.chat_id);
    }
}

export async function saveGroupChat(groupId?: string, chatId?: string): Promise<void> {
    void groupId;
    await saveChat({ chatName: chatId });
}

export async function editGroup(groupId: string, _immediately = false, _reopen = false): Promise<void> {
    const group = useAppStore.getState().groups.find((g) => g.id === groupId);
    if (!group) return;
    await apiPost('/api/groups/edit', group);
    await eventSource.emit(event_types.GROUP_UPDATED, group);
}

export async function deleteGroup(groupId: string): Promise<void> {
    await apiPost('/api/groups/delete', { id: groupId });
    const state = useAppStore.getState();
    state.patchState({
        groups: state.groups.filter((g) => g.id !== groupId),
        ...(state.selected_group === groupId ? { selected_group: null, chat: [], currentChatId: undefined } : {}),
    });
}

export async function generateGroupWrapper(
    dryRun = false,
    type = 'normal',
    params: Record<string, any> = {},
): Promise<any> {
    is_group_generating = true;
    try {
        return await Generate(type, params, dryRun);
    } finally {
        is_group_generating = false;
    }
}

export function resetSelectedGroup(): void {
    useAppStore.getState().patchState({ selected_group: null });
}

export function getGroupAvatar(group: any): string {
    return group?.avatar_url || '/img/five.png';
}

export function getGroupChatNames(groupId?: string): string[] {
    const group = useAppStore
        .getState()
        .groups.find((g) => g.id === (groupId ?? useAppStore.getState().selected_group));
    return Array.isArray(group?.chats) ? [...group.chats] : [];
}

export async function getGroupPastChats(groupId?: string): Promise<any[]> {
    const chats = getGroupChatNames(groupId);
    return chats.map((id) => ({ file_name: id }));
}

export async function createNewGroupChat(groupId: string): Promise<void> {
    const group = useAppStore.getState().groups.find((g) => g.id === groupId);
    if (!group) return;
    const newId = `${groupId}_${Date.now()}`;
    group.chat_id = newId;
    if (!Array.isArray(group.chats)) group.chats = [];
    group.chats.push(newId);
    await editGroup(groupId);
    useAppStore.getState().patchState({ chat: [], chat_metadata: {}, currentChatId: newId });
    await saveGroupChat(groupId, newId);
    await eventSource.emit(event_types.GROUP_CHAT_CREATED, newId);
}

export async function renameGroupChat(oldName: string, newName: string): Promise<void> {
    await apiPost('/api/chats/rename', { is_group: true, original_file: oldName, renamed_file: newName });
}

export async function deleteGroupChatByName(groupId: string, chatId: string): Promise<void> {
    await apiPost('/api/chats/group/delete', { id: chatId });
    await eventSource.emit(event_types.GROUP_CHAT_DELETED, chatId, groupId);
}

export async function deleteGroupChat(groupId: string, chatId: string): Promise<void> {
    await deleteGroupChatByName(groupId, chatId);
}

export async function renameGroupMember(): Promise<void> {}
export function getGroupBlock(): HTMLElement | null {
    return null;
}
export async function importGroupChat(): Promise<void> {}
export async function saveGroupBookmarkChat(): Promise<void> {}
export async function regenerateGroup(): Promise<void> {
    await Generate('regenerate');
}
export function select_group_chats(): void {}
