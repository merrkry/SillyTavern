import {
    BookOpen,
    MessageSquarePlus,
    MessagesSquare,
    Plug,
    Puzzle,
    Settings,
    SlidersHorizontal,
    UserCircle,
    Users,
} from 'lucide-react';
import { getThumbnailUrl } from '../compat/script.js';
import { getChatCompletionModel } from '../services/prompt-builder.js';
import { createNewChat } from '../services/runtime.js';
import { type LeftDrawerTab, type RightDrawerTab, useAppStore } from '../stores/useAppStore.js';
import { notifyToast } from './ui.js';

export function TopBar() {
    const leftDrawer = useAppStore((s) => s.leftDrawer);
    const rightDrawer = useAppStore((s) => s.rightDrawer);
    const setLeftDrawer = useAppStore((s) => s.setLeftDrawer);
    const setRightDrawer = useAppStore((s) => s.setRightDrawer);
    const characters = useAppStore((s) => s.characters);
    const thisChid = useAppStore((s) => s.this_chid);
    const oai = useAppStore((s) => s.oai_settings);
    const onlineStatus = useAppStore((s) => s.online_status);
    const isGenerating = useAppStore((s) => s.isGenerating);
    const selectedWorldInfo = useAppStore((s) => s.selected_world_info);

    const activeChar = thisChid !== undefined ? characters[thisChid] : undefined;
    const activeModel = getChatCompletionModel(oai) || String(oai?.chat_completion_source || 'openai');
    const isOnline = Boolean(onlineStatus && onlineStatus !== 'no_connection');

    const leftTabs: Array<{ id: Exclude<LeftDrawerTab, null>; label: string; icon: typeof Plug; badge?: number }> = [
        { id: 'presets', label: 'Presets', icon: SlidersHorizontal },
        { id: 'connection', label: 'API', icon: Plug },
        { id: 'worldinfo', label: 'World Info', icon: BookOpen, badge: selectedWorldInfo.length },
        { id: 'extensions', label: 'Extensions', icon: Puzzle },
    ];

    const rightTabs: Array<{ id: Exclude<RightDrawerTab, null>; label: string; icon: typeof Users }> = [
        { id: 'characters', label: 'Characters', icon: Users },
        { id: 'chats', label: 'Chats', icon: MessagesSquare },
        { id: 'personas', label: 'Personas', icon: UserCircle },
        { id: 'settings', label: 'Settings', icon: Settings },
    ];

    const handleNewChat = async () => {
        if (!activeChar || isGenerating) return;
        try {
            await createNewChat();
            notifyToast('success', `Started a new chat with ${activeChar.name}`);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to start new chat');
        }
    };

    return (
        <header className="h-12 shrink-0 border-b border-white/10 bg-[#171820]/95 backdrop-blur px-2.5 flex items-center justify-between gap-2 z-20">
            {/* Left drawer buttons */}
            <nav className="flex items-center gap-1" aria-label="Left panels">
                {leftTabs.map(({ id, label, icon: Icon, badge }) => {
                    const active = leftDrawer === id;
                    return (
                        <button
                            key={id}
                            type="button"
                            title={label}
                            onClick={() => setLeftDrawer(id)}
                            className={`relative flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors border ${
                                active
                                    ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40'
                                    : 'border-transparent text-zinc-400 hover:bg-white/6 hover:text-zinc-100'
                            }`}
                        >
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="hidden xl:inline">{label}</span>
                            {badge !== undefined && badge > 0 && (
                                <span className="ml-0.5 rounded-full bg-indigo-500/30 px-1.5 py-0.2 text-[10px] text-indigo-200">
                                    {badge}
                                </span>
                            )}
                        </button>
                    );
                })}
            </nav>

            {/* Center active character + model pill + quick New Chat */}
            <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                    {activeChar?.avatar && (
                        <img
                            src={getThumbnailUrl('avatar', activeChar.avatar)}
                            alt={activeChar.name}
                            className="w-6 h-6 rounded-md object-cover border border-white/10 shrink-0"
                            onError={(e) => {
                                e.currentTarget.style.display = 'none';
                            }}
                        />
                    )}
                    <span className="text-sm font-semibold text-zinc-100 truncate max-w-[160px] sm:max-w-[240px]">
                        {activeChar ? activeChar.name : 'SillyTavern'}
                    </span>
                </div>

                <button
                    type="button"
                    onClick={() => setLeftDrawer('connection')}
                    title={isOnline ? `Connected: ${onlineStatus}` : 'Click to configure API connection'}
                    className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#111218] px-2.5 py-1 text-[11px] text-zinc-300 hover:border-indigo-500/40 hover:text-zinc-100 transition-colors max-w-[220px]"
                >
                    <span
                        className={`h-2 w-2 rounded-full shrink-0 ${
                            isOnline ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]' : 'bg-zinc-500'
                        }`}
                    />
                    <span className="truncate">{activeModel}</span>
                </button>

                {activeChar && (
                    <button
                        type="button"
                        disabled={isGenerating}
                        onClick={() => void handleNewChat()}
                        title="Start New Chat"
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:opacity-40 transition-colors shrink-0"
                    >
                        <MessageSquarePlus className="w-3.5 h-3.5" />
                        <span className="hidden md:inline">New Chat</span>
                    </button>
                )}
            </div>

            {/* Right drawer buttons */}
            <nav className="flex items-center gap-1" aria-label="Right panels">
                {rightTabs.map(({ id, label, icon: Icon }) => {
                    const active = rightDrawer === id;
                    return (
                        <button
                            key={id}
                            type="button"
                            title={label}
                            onClick={() => setRightDrawer(id)}
                            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors border ${
                                active
                                    ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40'
                                    : 'border-transparent text-zinc-400 hover:bg-white/6 hover:text-zinc-100'
                            }`}
                        >
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="hidden xl:inline">{label}</span>
                        </button>
                    );
                })}
            </nav>
        </header>
    );
}
