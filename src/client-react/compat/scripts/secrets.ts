import { apiPost } from '../../services/api.js';
import { event_types, eventSource } from '../../services/events.js';
import { chat_completion_sources } from '../../services/prompt-builder.js';
import { deleteSecret, readSecretState, writeSecret } from '../../services/runtime.js';
import { type SecretItemView, useAppStore } from '../../stores/useAppStore.js';

export const SECRET_KEYS: Record<string, string> = {
    HORDE: 'api_key_horde',
    MANCER: 'api_key_mancer',
    VLLM: 'api_key_vllm',
    APHRODITE: 'api_key_aphrodite',
    TABBY: 'api_key_tabby',
    OPENAI: 'api_key_openai',
    NOVEL: 'api_key_novel',
    CLAUDE: 'api_key_claude',
    DEEPL: 'deepl',
    LIBRE: 'libre',
    LIBRE_URL: 'libre_url',
    LINGVA_URL: 'lingva_url',
    OPENROUTER: 'api_key_openrouter',
    AI21: 'api_key_ai21',
    ONERING_URL: 'oneringtranslator_url',
    DEEPLX_URL: 'deeplx_url',
    MAKERSUITE: 'api_key_makersuite',
    VERTEXAI: 'api_key_vertexai',
    SERPAPI: 'api_key_serpapi',
    MISTRALAI: 'api_key_mistralai',
    TOGETHERAI: 'api_key_togetherai',
    INFERMATICAI: 'api_key_infermaticai',
    DREAMGEN: 'api_key_dreamgen',
    CUSTOM: 'api_key_custom',
    OOBA: 'api_key_ooba',
    NOMICAI: 'api_key_nomicai',
    KOBOLDCPP: 'api_key_koboldcpp',
    LLAMACPP: 'api_key_llamacpp',
    COHERE: 'api_key_cohere',
    PERPLEXITY: 'api_key_perplexity',
    GROQ: 'api_key_groq',
    AZURE_TTS: 'api_key_azure_tts',
    AZURE_OPENAI: 'api_key_azure_openai',
    FEATHERLESS: 'api_key_featherless',
    HUGGINGFACE: 'api_key_huggingface',
    STABILITY: 'api_key_stability',
    CUSTOM_OPENAI_TTS: 'api_key_custom_openai_tts',
    CHUTES: 'api_key_chutes',
    ELECTRONHUB: 'api_key_electronhub',
    NANOGPT: 'api_key_nanogpt',
    TAVILY: 'api_key_tavily',
    BFL: 'api_key_bfl',
    COMFY_RUNPOD: 'api_key_comfy_runpod',
    GENERIC: 'api_key_generic',
    DEEPSEEK: 'api_key_deepseek',
    SERPER: 'api_key_serper',
    AIMLAPI: 'api_key_aimlapi',
    FALAI: 'api_key_falai',
    XAI: 'api_key_xai',
    FIREWORKS: 'api_key_fireworks',
    VERTEXAI_SERVICE_ACCOUNT: 'vertexai_service_account_json',
    MINIMAX: 'api_key_minimax',
    MINIMAX_GROUP_ID: 'minimax_group_id',
    MOONSHOT: 'api_key_moonshot',
    COMETAPI: 'api_key_cometapi',
    ZAI: 'api_key_zai',
    SILICONFLOW: 'api_key_siliconflow',
    ELEVENLABS: 'api_key_elevenlabs',
    POLLINATIONS: 'api_key_pollinations',
    VOLCENGINE_APP_ID: 'volcengine_app_id',
    VOLCENGINE_ACCESS_KEY: 'volcengine_access_key',
    WORKERS_AI: 'api_key_workers_ai',
};

export let secret_state: Record<string, SecretItemView[] | null> = useAppStore.getState().secretsState;

useAppStore.subscribe((state) => {
    secret_state = state.secretsState;
});

export function resolveSecretKey(): string | null {
    const state = useAppStore.getState();
    const source = state.oai_settings?.chat_completion_source;
    if (state.main_api === 'openai') {
        if (source === chat_completion_sources.VERTEXAI) {
            return state.oai_settings?.vertexai_auth_mode === 'full'
                ? SECRET_KEYS.VERTEXAI_SERVICE_ACCOUNT
                : SECRET_KEYS.VERTEXAI;
        }
        const entry = Object.entries(chat_completion_sources).find(([, val]) => val === source);
        if (entry && SECRET_KEYS[entry[0]]) {
            return SECRET_KEYS[entry[0]];
        }
    }
    return null;
}

export function getSecretLabelById(id: string): string {
    for (const key of Object.values(SECRET_KEYS)) {
        const list = secret_state[key];
        if (!Array.isArray(list)) continue;
        const found = list.find((s) => s.id === id);
        if (found) return `${found.label} (${found.value})`;
    }
    return '';
}

export async function canViewSecrets(): Promise<boolean | null> {
    try {
        const data = await apiPost<{ allowKeysExposure?: boolean }>('/api/secrets/settings', {});
        return data?.allowKeysExposure === true;
    } catch {
        return null;
    }
}

export async function findSecret(key: string, id?: string): Promise<string | null> {
    try {
        const data = await apiPost<{ value?: string }>('/api/secrets/find', { key, id });
        return data?.value ?? null;
    } catch {
        return null;
    }
}

export async function rotateSecret(key: string, id: string): Promise<void> {
    await apiPost('/api/secrets/rotate', { key, id });
    await readSecretState();
    await eventSource.emit(event_types.SECRET_ROTATED, key);
}

export async function renameSecret(key: string, id: string, label: string): Promise<void> {
    await apiPost('/api/secrets/rename', { key, id, label });
    await readSecretState();
    await eventSource.emit(event_types.SECRET_EDITED, key);
}

export function updateSecretDisplay(): void {}
export async function checkOpenRouterAuth(): Promise<void> {}
export function initSecrets(): void {}

export { deleteSecret, readSecretState, writeSecret };
