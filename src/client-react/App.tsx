import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { useEffect } from 'react';
import { setFloatingPrompt } from './compat/scripts/authors-note.js';
import { ChatComposer } from './components/ChatComposer.js';
import { CompatDomBridge } from './components/CompatDomBridge.js';
import { LeftDrawer } from './components/LeftDrawer.js';
import { PopupHost } from './components/PopupHost.js';
import { RightDrawer } from './components/RightDrawer.js';
import { TopBar } from './components/TopBar.js';
import { VirtualizedChatList } from './components/VirtualizedChatList.js';
import { bootApp } from './services/runtime.js';
import { useAppStore } from './stores/useAppStore.js';

export function App() {
    const initialized = useAppStore((s) => s.initialized);
    const bootError = useAppStore((s) => s.bootError);
    const chatMetadata = useAppStore((s) => s.chat_metadata);

    useEffect(() => {
        void bootApp().catch(() => {
            // bootError is already recorded in store by bootApp()
        });
    }, []);

    // Keep Author's Note extension prompt synchronized when chats switch or load
    useEffect(() => {
        if (initialized && chatMetadata) {
            setFloatingPrompt();
        }
    }, [initialized, chatMetadata]);

    return (
        <div className="h-dvh w-screen flex flex-col overflow-hidden bg-[#141418] text-[#e8e6e3] relative">
            {/* Boot loading overlay — shell stays mounted underneath so compat anchors exist from frame 0 */}
            {!initialized && (
                <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-[#141418]">
                    <div className="flex items-center justify-center w-12 h-12 rounded-2xl border border-indigo-500/30 bg-indigo-500/10">
                        <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
                    </div>
                    <div className="text-center space-y-1">
                        <div className="text-sm font-semibold text-zinc-100">Loading SillyTavern</div>
                        <div className="text-xs text-zinc-400">
                            Initializing workspace, characters, and extensions...
                        </div>
                    </div>
                </div>
            )}

            {/* Boot error state */}
            {initialized && bootError && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#141418]/95 p-6">
                    <div className="max-w-md w-full rounded-2xl border border-red-500/30 bg-[#1b1922] p-6 space-y-4 shadow-2xl">
                        <div className="flex items-center gap-3 text-red-400">
                            <AlertTriangle className="w-6 h-6 shrink-0" />
                            <h1 className="text-base font-semibold text-zinc-100">Failed to initialize SillyTavern</h1>
                        </div>
                        <p className="text-xs text-zinc-300 font-mono bg-black/30 rounded-lg p-3 break-words">
                            {bootError}
                        </p>
                        <div className="flex justify-end">
                            <button
                                type="button"
                                onClick={() => window.location.reload()}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-400 transition-colors"
                            >
                                <RefreshCw className="w-3.5 h-3.5" />
                                Reload Page
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <TopBar />

            <div className="flex-1 flex min-h-0 overflow-hidden relative">
                <LeftDrawer />

                <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#141418]">
                    <VirtualizedChatList />
                    <ChatComposer />
                </main>

                <RightDrawer />
            </div>

            {/* Always-mounted legacy compatibility anchors for third-party extensions */}
            <div id="extensionsMenu" className="hidden" />
            <div
                id="movingDivs"
                className="pointer-events-none fixed inset-0 z-30 empty:hidden [&>*]:pointer-events-auto"
            />
            <CompatDomBridge />
            <PopupHost />
        </div>
    );
}

export default App;
