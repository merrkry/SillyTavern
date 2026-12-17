import { beforeAll, describe, expect, test, vi } from 'vitest';

const jqueryElement: Record<string, ReturnType<typeof vi.fn>> = {
    append: vi.fn(function (this: unknown) {
        return this;
    }),
    children: vi.fn(() => ({ each: vi.fn() })),
    detach: vi.fn(function (this: unknown) {
        return this;
    }),
    empty: vi.fn(function (this: unknown) {
        return this;
    }),
    find: vi.fn(function (this: unknown) {
        return this;
    }),
    on: vi.fn(function (this: unknown) {
        return this;
    }),
    prop: vi.fn(function (this: unknown) {
        return this;
    }),
    trigger: vi.fn(function (this: unknown) {
        return this;
    }),
    val: vi.fn(function (this: unknown) {
        return this;
    }),
};

(globalThis as Record<string, unknown>).$ = vi.fn(() => jqueryElement);

vi.mock('../../src/client/script.js', () => ({
    abortStatusCheck: { signal: undefined },
    event_types: {},
    eventSource: { emit: vi.fn() },
    getRequestHeaders: vi.fn(),
    getStoppingStrings: vi.fn(),
    resultCheckStatus: vi.fn(),
    saveSettingsDebounced: vi.fn(),
    setGenerationParamsFromPreset: vi.fn(),
    setOnlineStatus: vi.fn(),
    startStatusLoading: vi.fn(),
}));
vi.mock('../../src/client/scripts/power-user.js', () => ({
    MAX_CONTEXT_DEFAULT: 8192,
    MAX_RESPONSE_DEFAULT: 150,
    power_user: {},
}));
vi.mock('../../src/client/scripts/tokenizers.js', () => ({
    getTextTokens: vi.fn(),
    tokenizers: { NONE: 0, NERD: 1, NERD2: 2, LLAMA3: 3 },
}));
vi.mock('../../src/client/scripts/sse-stream.js', () => ({
    getEventSourceStream: vi.fn(),
}));
vi.mock('../../src/client/scripts/utils.js', () => ({
    getSortableDelay: vi.fn(),
    getStringHash: vi.fn(),
    onlyUnique: vi.fn(),
}));
vi.mock('../../src/client/scripts/logit-bias.js', () => ({
    BIAS_CACHE: new Map(),
    createNewLogitBiasEntry: vi.fn(),
    displayLogitBias: vi.fn(),
    getLogitBiasListResult: vi.fn(),
}));
vi.mock('../../src/client/scripts/secrets.js', () => ({
    SECRET_KEYS: {},
    secret_state: {},
    writeSecret: vi.fn(),
}));

type NaiSettingsModule = typeof import('../../src/client/scripts/nai-settings.js');
let loadNovelPreset: NaiSettingsModule['loadNovelPreset'];
let loadNovelSettings: NaiSettingsModule['loadNovelSettings'];
let naiSettings: NaiSettingsModule['nai_settings'];

beforeAll(async () => {
    ({
        loadNovelPreset,
        loadNovelSettings,
        nai_settings: naiSettings,
    } = await import('../../src/client/scripts/nai-settings.js'));
});

describe('NovelAI settings', () => {
    test('preserves a zero Math1 temperature when loading settings', () => {
        loadNovelSettings({ novelai_setting_names: [], novelai_settings: [] }, { ...naiSettings, math1_temp: 0 });
        expect(naiSettings.math1_temp).toBe(0);

        naiSettings.math1_temp = 1;
        loadNovelPreset({ ...naiSettings, genamt: 150, math1_temp: 0 });
        expect(naiSettings.math1_temp).toBe(0);
    });
});
