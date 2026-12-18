import type { ChatMessage } from '../../../shared/types.js';
import { apiPost } from '../../services/api.js';
import { useAppStore } from '../../stores/useAppStore.js';

export async function uploadFileAttachment(
    urlOrBase64: string,
    fileName: string,
): Promise<{ path?: string; url?: string }> {
    const data = urlOrBase64.includes(',') ? urlOrBase64.split(',')[1] : urlOrBase64;
    const res = await apiPost<{ path?: string }>('/api/files/upload', { name: fileName, data });
    return { path: res?.path, url: res?.path };
}

export function appendFileContent(message: ChatMessage, content: string): string {
    const base = String(message?.mes ?? '');
    if (!content) return base;
    return base ? `${base}\n\n${content}` : content;
}

export function getFileAttachment(message?: ChatMessage): any {
    return message?.extra?.file ?? null;
}

export function getChatFileName(): string {
    const state = useAppStore.getState();
    const activeChar = state.this_chid !== undefined ? state.characters[state.this_chid] : undefined;
    return state.currentChatId ?? activeChar?.chat ?? '';
}

export function decodeStyleTags(text: string): string {
    return String(text ?? '');
}
