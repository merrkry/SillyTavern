import { X } from 'lucide-react';
import { type RightDrawerTab, useAppStore } from '../stores/useAppStore.js';
import { CharacterPanel } from './CharacterPanel.js';
import { ChatsPanel } from './ChatsPanel.js';
import { PersonaPanel } from './PersonaPanel.js';
import { SettingsPanel } from './SettingsPanel.js';

const TITLES: Record<Exclude<RightDrawerTab, null>, string> = {
    characters: 'Characters',
    chats: 'Chat History',
    personas: 'Personas',
    settings: 'User Settings',
};

export function RightDrawer() {
    const rightDrawer = useAppStore((s) => s.rightDrawer);
    const setRightDrawer = useAppStore((s) => s.setRightDrawer);

    if (!rightDrawer) {
        return null;
    }

    return (
        <aside
            aria-label="Right drawer"
            className="w-[380px] max-w-[92vw] shrink-0 border-l border-white/10 bg-[#181922] flex flex-col min-h-0 h-full max-lg:fixed max-lg:inset-y-12 max-lg:right-0 max-lg:z-30 max-lg:shadow-2xl"
        >
            <div className="h-11 shrink-0 border-b border-white/8 px-3.5 flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">{TITLES[rightDrawer]}</h2>
                <button
                    type="button"
                    aria-label="Close right drawer"
                    onClick={() => setRightDrawer(null)}
                    className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 transition-colors"
                >
                    <X className="w-4 h-4" />
                </button>
            </div>

            {rightDrawer === 'characters' && <CharacterPanel />}
            {rightDrawer === 'chats' && <ChatsPanel />}
            {rightDrawer === 'personas' && <PersonaPanel />}
            {rightDrawer === 'settings' && <SettingsPanel />}
        </aside>
    );
}
