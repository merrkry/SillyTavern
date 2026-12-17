import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Plug, Trash2, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CHAT_COMPLETION_SOURCES, type ChatCompletionSource } from '../../shared/constants.js';
import { SECRET_KEYS } from '../compat/scripts/secrets.js';
import { getChatCompletionModel } from '../services/prompt-builder.js';
import { deleteSecret, saveSettingsDebounced, testConnection, writeSecret } from '../services/runtime.js';
import { useAppStore } from '../stores/useAppStore.js';
import { notifyToast, SectionCard } from './ui.js';

interface ProviderSpec {
    id: ChatCompletionSource;
    label: string;
    modelField: string;
    secretKey: string;
    placeholderModel: string;
}

const PROVIDERS: ProviderSpec[] = [
    {
        id: CHAT_COMPLETION_SOURCES.OPENAI,
        label: 'OpenAI',
        modelField: 'openai_model',
        secretKey: SECRET_KEYS.OPENAI,
        placeholderModel: 'gpt-4o-mini',
    },
    {
        id: CHAT_COMPLETION_SOURCES.CLAUDE,
        label: 'Claude (Anthropic)',
        modelField: 'claude_model',
        secretKey: SECRET_KEYS.CLAUDE,
        placeholderModel: 'claude-sonnet-4-5',
    },
    {
        id: CHAT_COMPLETION_SOURCES.MAKERSUITE,
        label: 'Google AI Studio',
        modelField: 'google_model',
        secretKey: SECRET_KEYS.MAKERSUITE,
        placeholderModel: 'gemini-2.5-flash',
    },
    {
        id: CHAT_COMPLETION_SOURCES.VERTEXAI,
        label: 'Google Vertex AI',
        modelField: 'vertexai_model',
        secretKey: SECRET_KEYS.VERTEXAI,
        placeholderModel: 'gemini-2.5-flash',
    },
    {
        id: CHAT_COMPLETION_SOURCES.OPENROUTER,
        label: 'OpenRouter',
        modelField: 'openrouter_model',
        secretKey: SECRET_KEYS.OPENROUTER,
        placeholderModel: 'anthropic/claude-sonnet-4',
    },
    {
        id: CHAT_COMPLETION_SOURCES.DEEPSEEK,
        label: 'DeepSeek',
        modelField: 'deepseek_model',
        secretKey: SECRET_KEYS.DEEPSEEK,
        placeholderModel: 'deepseek-chat',
    },
    {
        id: CHAT_COMPLETION_SOURCES.MISTRALAI,
        label: 'Mistral AI',
        modelField: 'mistralai_model',
        secretKey: SECRET_KEYS.MISTRALAI,
        placeholderModel: 'mistral-large-latest',
    },
    {
        id: CHAT_COMPLETION_SOURCES.GROQ,
        label: 'Groq',
        modelField: 'groq_model',
        secretKey: SECRET_KEYS.GROQ,
        placeholderModel: 'llama-3.3-70b-versatile',
    },
    {
        id: CHAT_COMPLETION_SOURCES.XAI,
        label: 'xAI (Grok)',
        modelField: 'xai_model',
        secretKey: SECRET_KEYS.XAI,
        placeholderModel: 'grok-3',
    },
    {
        id: CHAT_COMPLETION_SOURCES.COHERE,
        label: 'Cohere',
        modelField: 'cohere_model',
        secretKey: SECRET_KEYS.COHERE,
        placeholderModel: 'command-a-03-2025',
    },
    {
        id: CHAT_COMPLETION_SOURCES.PERPLEXITY,
        label: 'Perplexity',
        modelField: 'perplexity_model',
        secretKey: SECRET_KEYS.PERPLEXITY,
        placeholderModel: 'sonar-pro',
    },
    {
        id: CHAT_COMPLETION_SOURCES.MOONSHOT,
        label: 'Moonshot (Kimi)',
        modelField: 'moonshot_model',
        secretKey: SECRET_KEYS.MOONSHOT,
        placeholderModel: 'moonshot-v1-32k',
    },
    {
        id: CHAT_COMPLETION_SOURCES.FIREWORKS,
        label: 'Fireworks AI',
        modelField: 'fireworks_model',
        secretKey: SECRET_KEYS.FIREWORKS,
        placeholderModel: 'accounts/fireworks/models/deepseek-v3',
    },
    {
        id: CHAT_COMPLETION_SOURCES.SILICONFLOW,
        label: 'SiliconFlow',
        modelField: 'siliconflow_model',
        secretKey: SECRET_KEYS.SILICONFLOW,
        placeholderModel: 'deepseek-ai/DeepSeek-V3',
    },
    {
        id: CHAT_COMPLETION_SOURCES.MINIMAX,
        label: 'MiniMax',
        modelField: 'minimax_model',
        secretKey: SECRET_KEYS.MINIMAX,
        placeholderModel: 'MiniMax-Text-01',
    },
    {
        id: CHAT_COMPLETION_SOURCES.ZAI,
        label: 'Z.AI (Zhipu)',
        modelField: 'zai_model',
        secretKey: SECRET_KEYS.ZAI,
        placeholderModel: 'glm-4.5',
    },
    {
        id: CHAT_COMPLETION_SOURCES.AZURE_OPENAI,
        label: 'Azure OpenAI',
        modelField: 'azure_openai_model',
        secretKey: SECRET_KEYS.AZURE_OPENAI,
        placeholderModel: 'gpt-4o',
    },
    {
        id: CHAT_COMPLETION_SOURCES.NANOGPT,
        label: 'NanoGPT',
        modelField: 'nanogpt_model',
        secretKey: SECRET_KEYS.NANOGPT,
        placeholderModel: 'chatgpt-4o-latest',
    },
    {
        id: CHAT_COMPLETION_SOURCES.CHUTES,
        label: 'Chutes',
        modelField: 'chutes_model',
        secretKey: SECRET_KEYS.CHUTES,
        placeholderModel: '',
    },
    {
        id: CHAT_COMPLETION_SOURCES.ELECTRONHUB,
        label: 'ElectronHub',
        modelField: 'electronhub_model',
        secretKey: SECRET_KEYS.ELECTRONHUB,
        placeholderModel: '',
    },
    {
        id: CHAT_COMPLETION_SOURCES.POLLINATIONS,
        label: 'Pollinations',
        modelField: 'pollinations_model',
        secretKey: SECRET_KEYS.POLLINATIONS,
        placeholderModel: 'openai',
    },
    {
        id: CHAT_COMPLETION_SOURCES.AIMLAPI,
        label: 'AI/ML API',
        modelField: 'aimlapi_model',
        secretKey: SECRET_KEYS.AIMLAPI,
        placeholderModel: 'gpt-4o',
    },
    {
        id: CHAT_COMPLETION_SOURCES.AI21,
        label: 'AI21',
        modelField: 'ai21_model',
        secretKey: SECRET_KEYS.AI21,
        placeholderModel: 'jamba-large',
    },
    {
        id: CHAT_COMPLETION_SOURCES.WORKERS_AI,
        label: 'Cloudflare Workers AI',
        modelField: 'workers_ai_model',
        secretKey: SECRET_KEYS.WORKERS_AI,
        placeholderModel: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    },
    {
        id: CHAT_COMPLETION_SOURCES.CUSTOM,
        label: 'Custom (OpenAI-compatible)',
        modelField: 'custom_model',
        secretKey: SECRET_KEYS.CUSTOM,
        placeholderModel: 'my-model',
    },
];

export function ConnectionPanel() {
    const oai = useAppStore((s) => s.oai_settings);
    const secretsState = useAppStore((s) => s.secretsState);
    const availableModels = useAppStore((s) => s.availableModels);
    const onlineStatus = useAppStore((s) => s.online_status);
    const updateOaiSettings = useAppStore((s) => s.updateOaiSettings);

    const [apiKeyDraft, setApiKeyDraft] = useState('');
    const [showKey, setShowKey] = useState(false);
    const [savingKey, setSavingKey] = useState(false);
    const [testing, setTesting] = useState(false);
    const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
    const [modelFilter, setModelFilter] = useState('');

    const currentSource = String(oai?.chat_completion_source || CHAT_COMPLETION_SOURCES.OPENAI);
    const provider = useMemo(() => PROVIDERS.find((p) => p.id === currentSource) ?? PROVIDERS[0], [currentSource]);

    const activeSecretList = secretsState?.[provider.secretKey];
    const activeSecret = Array.isArray(activeSecretList)
        ? (activeSecretList.find((s) => s.active) ?? activeSecretList[0])
        : null;

    const currentModel = getChatCompletionModel(oai);

    const filteredModels = useMemo(() => {
        const q = modelFilter.trim().toLowerCase();
        if (!q) return availableModels;
        return availableModels.filter(
            (m) => m.id.toLowerCase().includes(q) || Boolean(m.name?.toLowerCase().includes(q)),
        );
    }, [availableModels, modelFilter]);

    const handleSourceChange = (nextSource: string) => {
        updateOaiSettings({ chat_completion_source: nextSource });
        saveSettingsDebounced();
        setTestResult(null);
        setApiKeyDraft('');
    };

    const handleModelChange = (modelId: string) => {
        const patch: Record<string, any> = { [provider.modelField]: modelId };
        if (provider.id === CHAT_COMPLETION_SOURCES.MAKERSUITE) {
            patch.makersuite_model = modelId;
            patch.google_model = modelId;
        }
        updateOaiSettings(patch);
        saveSettingsDebounced();
    };

    const handleSaveKey = async () => {
        if (!apiKeyDraft.trim()) return;
        setSavingKey(true);
        try {
            await writeSecret(provider.secretKey, apiKeyDraft.trim(), `${provider.label} Key`);
            setApiKeyDraft('');
            notifyToast('success', `Saved API key for ${provider.label}`);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to save API key');
        } finally {
            setSavingKey(false);
        }
    };

    const handleDeleteKey = async () => {
        if (!activeSecret) return;
        setSavingKey(true);
        try {
            await deleteSecret(provider.secretKey, activeSecret.id);
            notifyToast('info', `Removed API key for ${provider.label}`);
        } catch (err: any) {
            notifyToast('error', err?.message || 'Failed to remove API key');
        } finally {
            setSavingKey(false);
        }
    };

    const handleTestConnection = async () => {
        setTesting(true);
        setTestResult(null);
        try {
            const res = await testConnection();
            if (res.ok) {
                setTestResult({
                    ok: true,
                    message: `Connected (${res.models.length} model${res.models.length === 1 ? '' : 's'} available)`,
                });
                if (!currentModel && res.models[0]?.id) {
                    handleModelChange(res.models[0].id);
                }
            } else {
                setTestResult({
                    ok: false,
                    message: res.error || 'Connection failed',
                });
            }
        } catch (err: any) {
            setTestResult({
                ok: false,
                message: err?.message || 'Connection failed',
            });
        } finally {
            setTesting(false);
        }
    };

    const isOnline = Boolean(onlineStatus && onlineStatus !== 'no_connection');

    return (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
            <SectionCard
                title="Cloud Provider"
                actions={
                    <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            isOnline ? 'bg-emerald-500/15 text-emerald-300' : 'bg-zinc-700/60 text-zinc-400'
                        }`}
                    >
                        <span className={`w-1.5 h-1.5 rounded-full ${isOnline ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
                        {isOnline ? 'Connected' : 'Offline'}
                    </span>
                }
            >
                <label className="block space-y-1">
                    <span className="text-xs text-zinc-400">Chat Completion Source</span>
                    <select
                        value={provider.id}
                        onChange={(e) => handleSourceChange(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                    >
                        {PROVIDERS.map((p) => (
                            <option key={p.id} value={p.id}>
                                {p.label}
                            </option>
                        ))}
                    </select>
                </label>

                {provider.id === CHAT_COMPLETION_SOURCES.CUSTOM && (
                    <label className="block space-y-1">
                        <span className="text-xs text-zinc-400">Custom Endpoint URL (OpenAI-compatible)</span>
                        <input
                            type="url"
                            value={String(oai?.custom_url || '')}
                            placeholder="https://api.example.com/v1"
                            onChange={(e) => {
                                updateOaiSettings({ custom_url: e.target.value });
                                saveSettingsDebounced();
                            }}
                            className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                        />
                    </label>
                )}
            </SectionCard>

            <SectionCard title="API Key (Stored Securely)">
                <div className="flex items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#13141c] px-2.5 py-2">
                    <div className="flex items-center gap-2 min-w-0">
                        <KeyRound
                            className={`w-3.5 h-3.5 shrink-0 ${activeSecret ? 'text-emerald-400' : 'text-zinc-500'}`}
                        />
                        {activeSecret ? (
                            <span className="text-xs text-emerald-300 truncate font-mono">
                                Saved: {activeSecret.value}
                            </span>
                        ) : (
                            <span className="text-xs text-zinc-500">No key stored for {provider.label}</span>
                        )}
                    </div>
                    {activeSecret && (
                        <button
                            type="button"
                            disabled={savingKey}
                            title="Delete saved key"
                            onClick={() => void handleDeleteKey()}
                            className="rounded p-1 text-zinc-400 hover:bg-red-500/20 hover:text-red-300 transition-colors"
                        >
                            <Trash2 className="w-3.5 h-3.5" />
                        </button>
                    )}
                </div>

                <div className="flex items-center gap-1.5">
                    <div className="relative flex-1">
                        <input
                            type={showKey ? 'text' : 'password'}
                            value={apiKeyDraft}
                            placeholder={`Paste ${provider.label} API key...`}
                            onChange={(e) => setApiKeyDraft(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void handleSaveKey();
                                }
                            }}
                            className="w-full rounded-lg border border-white/10 bg-[#12131a] pl-2.5 pr-8 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                        />
                        <button
                            type="button"
                            aria-label={showKey ? 'Hide API key' : 'Show API key'}
                            onClick={() => setShowKey((s) => !s)}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300"
                        >
                            {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                    </div>
                    <button
                        type="button"
                        disabled={!apiKeyDraft.trim() || savingKey}
                        onClick={() => void handleSaveKey()}
                        className="rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-400 disabled:opacity-40 transition-colors shrink-0"
                    >
                        Save
                    </button>
                </div>
            </SectionCard>

            <SectionCard title="Model Selection">
                <label className="block space-y-1">
                    <span className="text-xs text-zinc-400">Active Model ID</span>
                    <input
                        type="text"
                        value={currentModel}
                        placeholder={provider.placeholderModel || 'Enter model ID...'}
                        onChange={(e) => handleModelChange(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-[#12131a] px-2.5 py-1.5 text-xs font-mono text-zinc-100 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                    />
                </label>

                {availableModels.length > 0 && (
                    <div className="space-y-1.5">
                        {availableModels.length > 12 && (
                            <input
                                type="search"
                                value={modelFilter}
                                placeholder={`Filter ${availableModels.length} fetched models...`}
                                onChange={(e) => setModelFilter(e.target.value)}
                                className="w-full rounded-md border border-white/8 bg-[#12131a] px-2.5 py-1 text-[11px] text-zinc-200 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
                            />
                        )}
                        <select
                            size={Math.min(6, Math.max(2, filteredModels.length))}
                            value={currentModel}
                            onChange={(e) => handleModelChange(e.target.value)}
                            className="w-full rounded-lg border border-white/10 bg-[#12131a] p-1 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
                        >
                            {filteredModels.map((m) => (
                                <option key={m.id} value={m.id} className="px-2 py-1 rounded">
                                    {m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id}
                                </option>
                            ))}
                        </select>
                    </div>
                )}

                <button
                    type="button"
                    disabled={testing}
                    onClick={() => void handleTestConnection()}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-500 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-400 disabled:opacity-50 transition-colors"
                >
                    {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plug className="w-3.5 h-3.5" />}
                    {testing ? 'Connecting...' : 'Test Connection & Fetch Models'}
                </button>

                {testResult && (
                    <div
                        className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs ${
                            testResult.ok
                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                                : 'border-red-500/30 bg-red-500/10 text-red-200'
                        }`}
                    >
                        {testResult.ok ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                        ) : (
                            <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                        )}
                        <span className="break-words">{testResult.message}</span>
                    </div>
                )}
            </SectionCard>

            {provider.id !== CHAT_COMPLETION_SOURCES.CUSTOM && (
                <details className="rounded-xl border border-white/8 bg-[#1d1e27]/60 px-3 py-2">
                    <summary className="cursor-pointer text-xs font-medium text-zinc-400 hover:text-zinc-200 select-none">
                        Reverse Proxy (Optional)
                    </summary>
                    <div className="mt-2.5 space-y-2">
                        <label className="block space-y-1">
                            <span className="text-[11px] text-zinc-400">Reverse Proxy URL</span>
                            <input
                                type="url"
                                value={String(oai?.reverse_proxy || '')}
                                placeholder="https://proxy.example.com/v1"
                                onChange={(e) => {
                                    updateOaiSettings({ reverse_proxy: e.target.value });
                                    saveSettingsDebounced();
                                }}
                                className="w-full rounded-md border border-white/10 bg-[#12131a] px-2 py-1.5 text-xs text-zinc-100"
                            />
                        </label>
                        <label className="block space-y-1">
                            <span className="text-[11px] text-zinc-400">Proxy Password</span>
                            <input
                                type="password"
                                value={String(oai?.proxy_password || '')}
                                onChange={(e) => {
                                    updateOaiSettings({ proxy_password: e.target.value });
                                    saveSettingsDebounced();
                                }}
                                className="w-full rounded-md border border-white/10 bg-[#12131a] px-2 py-1.5 text-xs text-zinc-100"
                            />
                        </label>
                    </div>
                </details>
            )}
        </div>
    );
}
