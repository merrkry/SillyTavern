import { X } from 'lucide-react';
import { type LeftDrawerTab, useAppStore } from '../stores/useAppStore.js';
import { ConnectionPanel } from './ConnectionPanel.js';
import { ExtensionsPanel } from './ExtensionsPanel.js';
import { PresetPanel } from './PresetPanel.js';
import { WorldInfoPanel } from './WorldInfoPanel.js';

const TITLES: Record<Exclude<LeftDrawerTab, null>, string> = {
    presets: 'Presets & Prompts',
    connection: 'API Connection',
    worldinfo: 'World Info',
    extensions: 'Extensions & Regex',
};

export function LeftDrawer() {
    const leftDrawer = useAppStore((s) => s.leftDrawer);
    const setLeftDrawer = useAppStore((s) => s.setLeftDrawer);

    return (
        <aside
            aria-label="Left drawer"
            className={`w-[380px] max-w-[92vw] shrink-0 border-r border-white/10 bg-[#181922] flex-col min-h-0 h-full max-lg:fixed max-lg:inset-y-12 max-lg:left-0 max-lg:z-30 max-lg:shadow-2xl ${
                leftDrawer ? 'flex' : 'hidden'
            }`}
        >
            {leftDrawer && (
                <div className="h-11 shrink-0 border-b border-white/8 px-3.5 flex items-center justify-between">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                        {TITLES[leftDrawer]}
                    </h2>
                    <button
                        type="button"
                        aria-label="Close left drawer"
                        onClick={() => setLeftDrawer(null)}
                        className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-zinc-100 transition-colors"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>
            )}

            {leftDrawer === 'presets' && <PresetPanel />}
            {leftDrawer === 'connection' && <ConnectionPanel />}
            {leftDrawer === 'worldinfo' && <WorldInfoPanel />}

            {/*
              ExtensionsPanel MUST stay mounted at all times so `#extensions_settings`
              exists in the live DOM from initial mount even when closed or viewing another tab.
            */}
            <div className={leftDrawer === 'extensions' ? 'flex-1 min-h-0 flex flex-col' : 'hidden'}>
                <ExtensionsPanel />
            </div>
        </aside>
    );
}
