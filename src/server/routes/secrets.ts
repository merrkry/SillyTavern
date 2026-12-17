import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import type { UserDirectoryList } from '../../shared/types.js';
import { asyncHandler, color, getConfigValue, uuidv4 } from '../core/util.js';

export const SECRETS_FILE = 'secrets.json';

export const SECRET_KEYS = {
    _MIGRATED: '_migrated',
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
    TOGETHERAI: 'api_key_togetherai',
    MISTRALAI: 'api_key_mistralai',
    CUSTOM: 'api_key_custom',
    NOMICAI: 'api_key_nomicai',
    COHERE: 'api_key_cohere',
    PERPLEXITY: 'api_key_perplexity',
    GROQ: 'api_key_groq',
    AZURE_TTS: 'api_key_azure_tts',
    HUGGINGFACE: 'api_key_huggingface',
    STABILITY: 'api_key_stability',
    CUSTOM_OPENAI_TTS: 'api_key_custom_openai_tts',
    TAVILY: 'api_key_tavily',
    CHUTES: 'api_key_chutes',
    ELECTRONHUB: 'api_key_electronhub',
    NANOGPT: 'api_key_nanogpt',
    BFL: 'api_key_bfl',
    COMFY_RUNPOD: 'api_key_comfy_runpod',
    FALAI: 'api_key_falai',
    DEEPSEEK: 'api_key_deepseek',
    SERPER: 'api_key_serper',
    AIMLAPI: 'api_key_aimlapi',
    XAI: 'api_key_xai',
    FIREWORKS: 'api_key_fireworks',
    VERTEXAI_SERVICE_ACCOUNT: 'vertexai_service_account_json',
    MINIMAX: 'api_key_minimax',
    MINIMAX_GROUP_ID: 'minimax_group_id',
    MOONSHOT: 'api_key_moonshot',
    AZURE_OPENAI: 'api_key_azure_openai',
    ZAI: 'api_key_zai',
    SILICONFLOW: 'api_key_siliconflow',
    ELEVENLABS: 'api_key_elevenlabs',
    POLLINATIONS: 'api_key_pollinations',
    VOLCENGINE_APP_ID: 'volcengine_app_id',
    VOLCENGINE_ACCESS_KEY: 'volcengine_access_key',
    WORKERS_AI: 'api_key_workers_ai',
} as const;

export interface SecretValue {
    id: string;
    value: string;
    label: string;
    active: boolean;
}

export interface SecretState {
    id: string;
    value: string;
    label: string;
    active: boolean;
}

export type SecretStateMap = Record<string, SecretState[] | null>;
export type SecretKeysMap = Record<string, SecretValue[]>;

const EXPORTABLE_KEYS: readonly string[] = [
    SECRET_KEYS.LIBRE_URL,
    SECRET_KEYS.LINGVA_URL,
    SECRET_KEYS.ONERING_URL,
    SECRET_KEYS.DEEPLX_URL,
];

function isAllowKeysExposure(): boolean {
    return !!getConfigValue('allowKeysExposure', false, 'boolean');
}

export const allowKeysExposure = isAllowKeysExposure();

interface CachedSecretsEntry {
    mtimeMs: number;
    data: SecretKeysMap;
}

// Per-file in-memory cache with mtime validation to avoid repeated sync JSON parses on hot paths.
const secretsCache = new Map<string, CachedSecretsEntry>();

export function clearSecretsCache(filePath?: string): void {
    if (filePath) {
        secretsCache.delete(filePath);
    } else {
        secretsCache.clear();
    }
}

export class SecretManager {
    readonly directories: UserDirectoryList;
    readonly filePath: string;
    private readonly defaultSecrets: SecretKeysMap = {};

    constructor(directories: UserDirectoryList) {
        this.directories = directories;
        this.filePath = path.join(directories.root, SECRETS_FILE);
    }

    private ensureSecretsFile(): void {
        if (!fs.existsSync(this.filePath)) {
            writeFileAtomicSync(this.filePath, JSON.stringify(this.defaultSecrets), 'utf-8');
            secretsCache.delete(this.filePath);
        }
    }

    private readSecretsFile(): SecretKeysMap {
        this.ensureSecretsFile();
        const stat = fs.statSync(this.filePath);
        const cached = secretsCache.get(this.filePath);
        if (cached && cached.mtimeMs === stat.mtimeMs) {
            return structuredClone(cached.data);
        }
        const fileContents = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(fileContents) as SecretKeysMap;
        secretsCache.set(this.filePath, { mtimeMs: stat.mtimeMs, data: parsed });
        return structuredClone(parsed);
    }

    private writeSecretsFile(secrets: SecretKeysMap): void {
        writeFileAtomicSync(this.filePath, JSON.stringify(secrets, null, 4), 'utf-8');
        try {
            const stat = fs.statSync(this.filePath);
            secretsCache.set(this.filePath, { mtimeMs: stat.mtimeMs, data: structuredClone(secrets) });
        } catch {
            secretsCache.delete(this.filePath);
        }
    }

    private deactivateAllSecrets(secretArray: SecretValue[]): void {
        for (const secret of secretArray) {
            secret.active = false;
        }
    }

    private validateSecretKey(secrets: SecretKeysMap, key: string): boolean {
        return Object.hasOwn(secrets, key) && Array.isArray(secrets[key]);
    }

    getMaskedValue(value: string, key: string): string {
        if (isAllowKeysExposure() || EXPORTABLE_KEYS.includes(key)) {
            return value;
        }
        const threshold = 10;
        const exposedChars = 3;
        const placeholder = '*';
        if (value.length <= threshold) {
            return placeholder.repeat(threshold);
        }
        const visibleEnd = value.slice(-exposedChars);
        const maskedMiddle = placeholder.repeat(threshold - exposedChars);
        return `${maskedMiddle}${visibleEnd}`;
    }

    writeSecret(key: string, value: string, label = 'Unlabeled'): string {
        const secrets = this.readSecretsFile();
        if (!Array.isArray(secrets[key])) {
            secrets[key] = [];
        }
        this.deactivateAllSecrets(secrets[key]);

        const secret: SecretValue = {
            id: uuidv4(),
            value,
            label,
            active: true,
        };
        secrets[key].push(secret);
        this.writeSecretsFile(secrets);
        return secret.id;
    }

    deleteSecret(key: string, id?: string | null): void {
        if (!fs.existsSync(this.filePath)) {
            return;
        }
        const secrets = this.readSecretsFile();
        if (!this.validateSecretKey(secrets, key)) {
            return;
        }

        const secretArray = secrets[key];
        const targetIndex = secretArray.findIndex((s) => (id ? s.id === id : s.active));
        if (targetIndex !== -1) {
            secretArray.splice(targetIndex, 1);
        }
        if (secretArray.length > 0 && !secretArray.some((s) => s.active)) {
            secretArray[0].active = true;
        }
        if (secretArray.length === 0) {
            delete secrets[key];
        }
        this.writeSecretsFile(secrets);
    }

    readSecret(key: string, id?: string | null): string {
        if (!fs.existsSync(this.filePath)) {
            return '';
        }
        const secrets = this.readSecretsFile();
        const secretArray = secrets[key];
        if (Array.isArray(secretArray) && secretArray.length > 0) {
            const activeSecret = secretArray.find((s) => (id ? s.id === id : s.active));
            return activeSecret?.value || '';
        }
        return '';
    }

    rotateSecret(key: string, id: string): void {
        if (!fs.existsSync(this.filePath)) {
            return;
        }
        const secrets = this.readSecretsFile();
        if (!this.validateSecretKey(secrets, key)) {
            return;
        }
        const secretArray = secrets[key];
        const targetIndex = secretArray.findIndex((s) => s.id === id);
        if (targetIndex === -1) {
            console.warn(`Secret with ID ${id} not found for key ${key}`);
            return;
        }
        this.deactivateAllSecrets(secretArray);
        secretArray[targetIndex].active = true;
        this.writeSecretsFile(secrets);
    }

    renameSecret(key: string, id: string, label: string): void {
        const secrets = this.readSecretsFile();
        if (!this.validateSecretKey(secrets, key)) {
            return;
        }
        const secretArray = secrets[key];
        const targetIndex = secretArray.findIndex((s) => s.id === id);
        if (targetIndex === -1) {
            console.warn(`Secret with ID ${id} not found for key ${key}`);
            return;
        }
        secretArray[targetIndex].label = label;
        this.writeSecretsFile(secrets);
    }

    getSecretState(): SecretStateMap {
        const secrets = this.readSecretsFile();
        const state: SecretStateMap = {};
        for (const key of Object.values(SECRET_KEYS)) {
            if (key === SECRET_KEYS._MIGRATED) continue;
            const value = secrets[key];
            if (Array.isArray(value) && value.length > 0) {
                state[key] = value.map((secret) => ({
                    id: secret.id,
                    value: this.getMaskedValue(secret.value, key),
                    label: secret.label,
                    active: secret.active,
                }));
            } else {
                state[key] = null;
            }
        }
        return state;
    }

    getAllSecrets(): SecretKeysMap {
        return this.readSecretsFile();
    }

    migrateFlatSecrets(): void {
        if (!fs.existsSync(this.filePath)) {
            return;
        }
        const fileContents = fs.readFileSync(this.filePath, 'utf8');
        const secrets = JSON.parse(fileContents) as Record<string, unknown>;
        const values = Object.values(secrets);

        if (secrets[SECRET_KEYS._MIGRATED] || values.length === 0 || values.some((v) => Array.isArray(v))) {
            return;
        }

        const migratedSecrets: SecretKeysMap = {};
        for (const [key, value] of Object.entries(secrets)) {
            if (typeof value === 'string' && value.trim()) {
                migratedSecrets[key] = [
                    {
                        id: uuidv4(),
                        value,
                        label: key,
                        active: true,
                    },
                ];
            }
        }

        migratedSecrets[SECRET_KEYS._MIGRATED] = [];
        const backupFilePath = path.join(this.directories.backups, `secrets_migration_${Date.now()}.json`);
        fs.cpSync(this.filePath, backupFilePath);
        this.writeSecretsFile(migratedSecrets);
        console.info(color.green('Secrets migrated successfully, old secrets backed up to:'), backupFilePath);
    }
}

export function writeSecret(directories: UserDirectoryList, key: string, value: string): string {
    return new SecretManager(directories).writeSecret(key, value);
}

export function deleteSecret(directories: UserDirectoryList, key: string): void {
    new SecretManager(directories).deleteSecret(key, null);
}

export function readSecret(directories: UserDirectoryList, key: string, id: string | null = null): string {
    return new SecretManager(directories).readSecret(key, id);
}

export function readSecretState(directories: UserDirectoryList): Record<string, boolean> {
    const state = new SecretManager(directories).getSecretState();
    const result: Record<string, boolean> = {};
    for (const key of Object.values(SECRET_KEYS)) {
        if (key === SECRET_KEYS._MIGRATED) continue;
        result[key] = Array.isArray(state[key]) && state[key]!.length > 0;
    }
    return result;
}

export function getAllSecrets(directories: UserDirectoryList): Record<string, string> {
    const secrets = new SecretManager(directories).getAllSecrets();
    const result: Record<string, string> = {};
    for (const [key, values] of Object.entries(secrets)) {
        if (key === SECRET_KEYS._MIGRATED) continue;
        if (Array.isArray(values) && values.length > 0) {
            const activeSecret = values.find((secret) => secret.active);
            if (activeSecret) {
                result[key] = activeSecret.value;
            }
        }
    }
    return result;
}

export function migrateFlatSecrets(directoriesList: UserDirectoryList[]): void {
    for (const directories of directoriesList) {
        try {
            new SecretManager(directories).migrateFlatSecrets();
        } catch (error) {
            console.warn(color.red(`Failed to migrate secrets for ${directories.root}:`), error);
        }
    }
}

export const router = express.Router();

router.post(
    '/write',
    asyncHandler((request, response) => {
        const { key, value, label } = request.body ?? {};
        if (!key || typeof value !== 'string') {
            return response.status(400).send('Invalid key or value');
        }
        const id = new SecretManager(request.user.directories).writeSecret(
            String(key),
            value,
            label ? String(label) : undefined,
        );
        return response.send({ id });
    }),
);

router.post(
    '/read',
    asyncHandler((request, response) => {
        try {
            const state = new SecretManager(request.user.directories).getSecretState();
            return response.send(state);
        } catch (error) {
            console.error('Error reading secret state:', error);
            return response.send({});
        }
    }),
);

router.post(
    '/view',
    asyncHandler((request, response) => {
        if (!isAllowKeysExposure()) {
            console.error('secrets.json could not be viewed unless allowKeysExposure in config.yaml is set to true');
            return response.sendStatus(403);
        }
        const secrets = getAllSecrets(request.user.directories);
        if (!secrets) {
            return response.sendStatus(404);
        }
        return response.send(secrets);
    }),
);

router.post(
    '/find',
    asyncHandler((request, response) => {
        const { key, id } = request.body ?? {};
        if (!key) {
            return response.status(400).send('Key is required');
        }
        if (!isAllowKeysExposure() && !EXPORTABLE_KEYS.includes(String(key))) {
            console.error('Cannot fetch secrets unless allowKeysExposure in config.yaml is set to true');
            return response.sendStatus(403);
        }
        const manager = new SecretManager(request.user.directories);
        const state = manager.getSecretState();
        if (!state[String(key)]) {
            return response.sendStatus(404);
        }
        const secretValue = manager.readSecret(String(key), id ? String(id) : null);
        return response.send({ value: secretValue });
    }),
);

router.post(
    '/delete',
    asyncHandler((request, response) => {
        const { key, id } = request.body ?? {};
        if (!key) {
            return response.status(400).send('Key and ID are required');
        }
        new SecretManager(request.user.directories).deleteSecret(String(key), id ? String(id) : null);
        return response.sendStatus(204);
    }),
);

router.post(
    '/rotate',
    asyncHandler((request, response) => {
        const { key, id } = request.body ?? {};
        if (!key || !id) {
            return response.status(400).send('Key and ID are required');
        }
        new SecretManager(request.user.directories).rotateSecret(String(key), String(id));
        return response.sendStatus(204);
    }),
);

router.post(
    '/rename',
    asyncHandler((request, response) => {
        const { key, id, label } = request.body ?? {};
        if (!key || !id || !label) {
            return response.status(400).send('Key, ID, and label are required');
        }
        new SecretManager(request.user.directories).renameSecret(String(key), String(id), String(label));
        return response.sendStatus(204);
    }),
);

router.post(
    '/settings',
    asyncHandler((_request, response) => {
        return response.send({ allowKeysExposure: isAllowKeysExposure() });
    }),
);
