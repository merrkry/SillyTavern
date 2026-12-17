import { Download, MessageSquarePlus, Pencil, RefreshCw, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { POPUP_RESULT, Popup } from '../compat/scripts/popup.js';
import { apiPost } from '../services/api.js';
import {
    createNewChat,
    deleteChat,
    getPastCharacterChats,
    openCharacterChat,
    renameChat,
} from '../services/runtime.js';
import { useAppStore } from '../stores/useAppStore.js';
import { notifyToast, triggerFileDownload } from './ui.js';

async function renameChatInteractive(fileName: string): Promise<void> {
    const stem = fileName.replace(/\.jsonl$/i, '');
    const next = await Popup.show.input('Rename Chat', 'Enter new chat file name:', stem);
    if (!next?.trim() || next.trim() === stem) return;
    try {
        await renameChat(fileName, next.trim());
        notifyToast('success', `Renamed chat to "${next.trim()}"`);
    } catch (err: any) {
        notifyToast('error', err?.message || 'Failed to rename chat');
    }
}

async function deleteChatInteractive(fileName: string): Promise<void> {
    const stem = fileName.replace(/\.jsonl$/i, '');
    const confirmed = await Popup.show.confirm('Delete Chat', `Delete chat "${stem}" permanently?`);
    if (confirmed !== POPUP_RESULT.AFFIRMATIVE) return;
    try {
        await deleteChat(fileName);
        notifyToast('success', `Deleted "${stem}"`);
    } catch (err: any) {
        notifyToast('error', err?.message || 'Failed to delete chat');
    }
}

export function ChatsPanel() {
    const characters = useAppStore((s) => s.characters);
    const thisChid = useAppStore((s) => s.this_chid);
    const pastChats = useAppStore((s) => s.pastChats);
    const currentChatId = useAppStore((s) => s.currentChatId);
    const isGenerating = useAppStore((s) => s.isGenerating);

    const [searchQuery, setSearchQuery] = useState('');
    const [refreshing, setRefreshing] = useState(false);

    const activeChar = thisChid !== undefined ? characters[thisChid] : undefined;

    const filteredChats = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return pastChats.filter((item) => {
            if (!q) return true;
            return (item.file_name || '').toLowerCase().includes(q) || (item.mes || '').toLowerCase().includes(q);
        });
    }, [pastChats, searchQuery]);

    const handleRefresh = async () => {
        setRefreshing(true);
        try {
            await getPastCharacterChats();
        } finally {
            setRefreshing(false);
        }
    };

    const handleNewChat = async () => {
        if (isGenerating || !activeChar) return;
        try {
            await createNewChat();
            notifyToast('success', 'Created new chat');
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to create chat');
        }
    };

    const handleExportJsonl = async (fileName: string) => {
        if (!activeChar?.avatar) return;
        const cleanName = fileName.replace(/\.jsonl$/i, '');
        try {
            const rawLines = await apiPost<any[]>('/api/chats/get', {
                ch_name: activeChar.name,
                file_name: cleanName,
                avatar_url: activeChar.avatar,
            });
            const jsonl = Array.isArray(rawLines) ? rawLines.map((line) => JSON.stringify(line)).join('\n') : '';
            const blob = new Blob([jsonl], { type: 'application/x-ndjson' });
            triggerFileDownload(blob, `${cleanName}.jsonl`);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to export chat');
        }
    };

    if (!activeChar) {
        return (
            <div className="flex-1 flex items-center justify-center p-6 text-center text-xs text-zinc-400">
                Select a character first to browse and manage their past chats.
            </div>
        );
    }

    return (
        <div className="flex-1 min-h-0 flex flex-col">
            <div className="p-3 border-b border-white/8 space-y-2 shrink-0">
                <div className="flex items-center gap-1.5">
                    <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                            type="search"
                            value={searchQuery}
                            placeholder="Filter chats..."
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full rounded-lg border border-white/10 bg-[#12131a] pl-8 pr-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                        />
                    </div>
                    <button
                        type="button"
                        title="Refresh list"
                        onClick={() => void handleRefresh()}
                        className="rounded-lg border border-white/10 bg-white/5 p-1.5 text-zinc-300 hover:bg-white/10"
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                    </button>
                </div>

                <button
                    type="button"
                    disabled={isGenerating}
                    onClick={() => void handleNewChat()}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-400 disabled:opacity-40 transition-colors"
                >
                    <MessageSquarePlus className="w-3.5 h-3.5" />
                    Start New Chat with {activeChar.name}
                </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
                {filteredChats.length === 0 ? (
                    <p className="py-8 text-center text-xs text-zinc-500">No saved chats found.</p>
                ) : (
                    filteredChats.map((item) => {
                        const cleanName = (item.file_name || '').replace(/\.jsonl$/i, '');
                        const isActive = cleanName === currentChatId;
                        return (
                            <div
                                key={item.file_name}
                                className={`group rounded-xl border p-2.5 space-y-1.5 transition-colors ${
                                    isActive
                                        ? 'border-indigo-500/50 bg-indigo-500/15'
                                        : 'border-white/8 bg-[#1c1d27]/80 hover:border-white/15 hover:bg-[#222430]'
                                }`}
                            >
                                <div className="flex items-start justify-between gap-2">
                                    <button
                                        type="button"
                                        disabled={isGenerating}
                                        onClick={() => void openCharacterChat(item.file_name)}
                                        className="min-w-0 flex-1 text-left"
                                    >
                                        <div className="text-xs font-semibold text-zinc-100 truncate">{cleanName}</div>
                                        <div className="flex items-center gap-2 text-[10px] text-zinc-400 mt-0.5">
                                            {item.chat_items !== undefined && <span>{item.chat_items} msgs</span>}
                                            {item.file_size && <span>{item.file_size}</span>}
                                        </div>
                                    </button>
                                    <div className="flex items-center gap-0.5 shrink-0">
                                        <button
                                            type="button"
                                            title="Rename chat"
                                            onClick={() => void renameChatInteractive(item.file_name)}
                                            className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                                        >
                                            <Pencil className="w-3 h-3" />
                                        </button>
                                        <button
                                            type="button"
                                            title="Export JSONL"
                                            onClick={() => void handleExportJsonl(item.file_name)}
                                            className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                                        >
                                            <Download className="w-3 h-3" />
                                        </button>
                                        <button
                                            type="button"
                                            title="Delete chat"
                                            onClick={() => void deleteChatInteractive(item.file_name)}
                                            className="rounded p-1 text-zinc-400 hover:bg-red-500/20 hover:text-red-300"
                                        >
                                            <Trash2 className="w-3 h-3" />
                                        </button>
                                    </div>
                                </div>

                                {item.mes && (
                                    <button
                                        type="button"
                                        disabled={isGenerating}
                                        onClick={() => void openCharacterChat(item.file_name)}
                                        className="block w-full text-left text-[11px] text-zinc-400 line-clamp-2 leading-snug"
                                    >
                                        {item.mes}
                                    </button>
                                )}
                            </div>
                        );
                    })
                )}
            </div>
        </div>
    );
}
