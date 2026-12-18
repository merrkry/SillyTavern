import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
    collectClientSourceModules,
    extractContextKeys,
    extractHtmlIds,
    type ModuleSource,
    readClientSourceModule,
    resolveModuleExports,
} from './ast-utils.js';
import type { IntentionalExportRemoval, UpstreamCompatBaseline } from './types.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const clientRoot = path.join(rootDir, 'src/client');
const outputPath = path.join(rootDir, 'tests/compat/upstream-api-baseline.json');

const GIT_OPTS = {
    cwd: rootDir,
    encoding: 'utf8' as const,
    maxBuffer: 64 * 1024 * 1024,
};

/**
 * Upstream modules intentionally removed by this hard fork (or kept as static non-ESM assets in `public/`).
 * Every key must exist in `upstream/release` and must not be an ESM TS module in `src/client/`.
 */
const INTENTIONAL_MODULE_REMOVALS: Record<string, string> = {
    '/scripts/cfg-scale.js': 'Removed local inference CFG scale controls',
    '/scripts/chat-templates.js': 'Removed local text-completion chat template formatter',
    '/scripts/extensions/gallery/jquery.nanogallery2.min.js': 'Static vendor script served directly from public/',
    '/scripts/extensions/tts/alltalk.js': 'Removed local TTS provider (AllTalk)',
    '/scripts/extensions/tts/chatterbox.js': 'Removed local TTS provider (Chatterbox)',
    '/scripts/extensions/tts/coqui.js': 'Removed local TTS provider (Coqui)',
    '/scripts/extensions/tts/cosyvoice.js': 'Removed local TTS provider (CosyVoice)',
    '/scripts/extensions/tts/gpt-sovits-adapter.js': 'Removed local TTS provider (GPT-SoVITS)',
    '/scripts/extensions/tts/gpt-sovits-v2.js': 'Removed local TTS provider (GPT-SoVITS v2)',
    '/scripts/extensions/tts/gsvi.js': 'Removed local TTS provider (GSVI)',
    '/scripts/extensions/tts/kokoro-worker.js': 'Removed local in-browser TTS worker (Kokoro)',
    '/scripts/extensions/tts/kokoro.js': 'Removed local in-browser TTS provider (Kokoro)',
    '/scripts/extensions/tts/lib/kokoro.web.js': 'Removed local in-browser ONNX/WASM TTS bundle (Kokoro)',
    '/scripts/extensions/tts/lib/pcm-processor.js': 'Static AudioWorklet script served directly from public/',
    '/scripts/extensions/tts/sbvits2.js': 'Removed local TTS provider (Style-Bert-VITS2)',
    '/scripts/extensions/tts/silerotts.js': 'Removed local TTS provider (Silero)',
    '/scripts/extensions/tts/speecht5.js': 'Removed local in-browser TTS provider (SpeechT5)',
    '/scripts/extensions/tts/tts-webui.js': 'Removed local TTS provider (TTS WebUI)',
    '/scripts/extensions/tts/vits.js': 'Removed local TTS provider (VITS)',
    '/scripts/extensions/tts/xtts.js': 'Removed local TTS provider (XTTS)',
    '/scripts/extensions/vectors/webllm.js': 'Removed local in-browser WebLLM vector provider',
    '/scripts/horde.js': 'Removed AI Horde backend',
    '/scripts/kai-settings.js': 'Removed KoboldAI/KoboldCpp backend',
    '/scripts/sysprompt.js': 'Removed local text-completion system prompt template manager',
    '/scripts/textgen-models.js': 'Removed local text-completion model loader',
};

/**
 * Individual exports intentionally removed from kept upstream modules (strictly local-AI only).
 */
const INTENTIONAL_EXPORT_REMOVALS: Record<string, IntentionalExportRemoval> = {
    '/script.js': {
        exports: ['koboldai_setting_names', 'koboldai_settings'],
        reason: 'Removed KoboldAI/KoboldCpp backend presets',
    },
    '/scripts/extensions/shared.js': {
        exports: ['countWebLlmTokens', 'getWebLlmContextSize'],
        reason: 'Removed local in-browser WebLLM helpers',
    },
    '/scripts/instruct-mode.js': {
        exports: [
            'autoSelectInstructPreset',
            'force_output_sequence',
            'formatInstructModeChat',
            'formatInstructModeStoryString',
            'getInstructMacros',
            'getInstructStoppingSequences',
            'loadInstructMode',
            'names_behavior_types',
            'selectContextPreset',
            'selectInstructPreset',
            'updateBindModelTemplatesState',
        ],
        reason: 'Replaced local text-completion instruct mode with minimal plugin-compatible shim',
    },
    '/scripts/textgen-settings.js': {
        exports: [
            'APHRODITE_DEFAULT_ORDER',
            'DREAMGEN_SERVER',
            'FEATHERLESS_SERVER',
            'INFERMATICAI_SERVER',
            'MANCER_SERVER',
            'OPENROUTER_SERVER',
            'SERVER_INPUTS',
            'TOGETHERAI_SERVER',
            'createTextGenGenerationData',
            'formatTextGenURL',
            'generateTextGenWithStreaming',
            'getLogprobsNumber',
            'getTextGenModel',
            'initTextGenSettings',
            'loadTextGenSettings',
            'parseTabbyLogprobs',
            'parseTextgenLogprobs',
            'replaceMacrosInList',
            'setting_names',
            'showTGSamplerControls',
            'textgenerationwebui_banned_in_macros',
            'validateTextGenUrl',
        ],
        reason: 'Replaced local text-completion backend with minimal plugin-compatible shim',
    },
};

const STATIC_HTML_HOST_IDS = [
    'WorldInfo',
    'chat',
    'extensions_settings',
    'extensions_settings2',
    'left-nav-panel',
    'main_api',
    'nonQRFormItems',
    'openai_settings',
    'right-nav-panel',
    'rm_api_block',
    'rm_ch_create_block',
    'send_but',
    'send_form',
    'send_textarea',
    'sheld',
    'top-bar',
    'top-settings-holder',
    'world_info',
];

const RUNTIME_DOM_HOST_IDS = ['extensionsMenu', 'extensionsMenuButton'];

const WINDOW_GLOBALS = [
    '$',
    'jQuery',
    'jQuery.fn.select2',
    '_',
    'Fuse',
    'DOMPurify',
    'hljs',
    'localforage',
    'Handlebars',
    'diff_match_patch',
    'SVGInject',
    'showdown',
    'moment',
    'Popper',
    'droll',
    'toastr',
    'SillyTavern',
];

function parseCliRef(): string {
    const idx = process.argv.indexOf('--ref');
    if (idx !== -1 && process.argv[idx + 1]) {
        return process.argv[idx + 1];
    }
    return 'upstream/release';
}

function gitShow(ref: string, filePath: string): string {
    return execFileSync('git', ['show', `${ref}:${filePath}`], GIT_OPTS);
}

function generate(): void {
    const upstreamRef = parseCliRef();
    const upstreamCommit = execFileSync('git', ['rev-parse', upstreamRef], GIT_OPTS).trim();

    const upstreamFiles = execFileSync(
        'git',
        ['ls-tree', '-r', '--name-only', upstreamRef, 'public/script.js', 'public/lib.js', 'public/scripts'],
        GIT_OPTS,
    )
        .trim()
        .split('\n')
        .filter((f) => f.endsWith('.js'))
        .toSorted();

    const upstreamSourceCache = new Map<string, ModuleSource>();
    for (const repoPath of upstreamFiles) {
        const modPath = `/${repoPath.slice('public/'.length)}`;
        upstreamSourceCache.set(modPath, {
            filename: repoPath,
            code: gitShow(upstreamRef, repoPath),
        });
    }

    const clientModules = collectClientSourceModules(clientRoot);

    // Sanity check allowlists so stale entries cannot accumulate silently.
    for (const removedMod of Object.keys(INTENTIONAL_MODULE_REMOVALS)) {
        if (!upstreamSourceCache.has(removedMod)) {
            throw new Error(`Allowlisted removed module does not exist in ${upstreamRef}: ${removedMod}`);
        }
        if (clientModules.has(removedMod)) {
            throw new Error(`Allowlisted removed module still exists in src/client/: ${removedMod}`);
        }
    }

    const baselineModules: Record<string, string[]> = {};
    const unexpectedMissingModules: string[] = [];
    const unexpectedMissingExports: Record<string, string[]> = {};
    let totalRequiredExports = 0;

    for (const modPath of [...upstreamSourceCache.keys()].toSorted()) {
        if (modPath in INTENTIONAL_MODULE_REMOVALS) {
            continue;
        }

        const upstreamExports = resolveModuleExports(modPath, (p) => upstreamSourceCache.get(p) ?? null);
        const intentionalRemoval = INTENTIONAL_EXPORT_REMOVALS[modPath];
        const excludedSet = new Set(intentionalRemoval?.exports ?? []);

        if (intentionalRemoval) {
            for (const removedExport of intentionalRemoval.exports) {
                if (!upstreamExports.includes(removedExport)) {
                    throw new Error(
                        `Allowlisted removed export "${removedExport}" does not exist in ${upstreamRef}:${modPath}`,
                    );
                }
            }
        }

        const requiredExports = upstreamExports.filter((name) => !excludedSet.has(name)).toSorted();
        baselineModules[modPath] = requiredExports;
        totalRequiredExports += requiredExports.length;

        if (!clientModules.has(modPath)) {
            unexpectedMissingModules.push(modPath);
            continue;
        }

        const currentExports = resolveModuleExports(modPath, (p) => readClientSourceModule(clientRoot, p));
        const missing = requiredExports.filter((name) => !currentExports.includes(name));
        if (missing.length > 0) {
            unexpectedMissingExports[modPath] = missing;
        }
    }

    if (unexpectedMissingModules.length > 0 || Object.keys(unexpectedMissingExports).length > 0) {
        throw new Error(
            [
                'Current src/client/ does not satisfy the generated upstream compatibility baseline:',
                unexpectedMissingModules.length > 0
                    ? `Missing modules: ${JSON.stringify(unexpectedMissingModules, null, 2)}`
                    : '',
                Object.keys(unexpectedMissingExports).length > 0
                    ? `Missing exports: ${JSON.stringify(unexpectedMissingExports, null, 2)}`
                    : '',
            ]
                .filter(Boolean)
                .join('\n'),
        );
    }

    // Extract SillyTavern.getContext() keys directly from upstream st-context.js.
    const upstreamContextCode = gitShow(upstreamRef, 'public/scripts/st-context.js');
    const contextKeys = extractContextKeys('st-context.js', upstreamContextCode);
    const currentContextCode = fs.readFileSync(path.join(clientRoot, 'scripts/st-context.ts'), 'utf8');
    const currentContextKeys = extractContextKeys('st-context.ts', currentContextCode);
    const missingContextKeys = contextKeys.filter((key) => !currentContextKeys.includes(key));
    if (missingContextKeys.length > 0) {
        throw new Error(
            `Current st-context.ts is missing upstream getContext() keys: ${missingContextKeys.join(', ')}`,
        );
    }

    // Verify all static HTML host IDs exist in both upstream and current index.html.
    const upstreamHtmlIds = extractHtmlIds(gitShow(upstreamRef, 'public/index.html'));
    const currentHtmlIds = extractHtmlIds(fs.readFileSync(path.join(clientRoot, 'index.html'), 'utf8'));
    for (const id of STATIC_HTML_HOST_IDS) {
        if (!upstreamHtmlIds.has(id)) {
            throw new Error(`Static HTML host ID "#${id}" not found in ${upstreamRef}:public/index.html`);
        }
        if (!currentHtmlIds.has(id)) {
            throw new Error(`Static HTML host ID "#${id}" not found in src/client/index.html`);
        }
    }

    const sortedRemovedModules: Record<string, string> = {};
    for (const key of Object.keys(INTENTIONAL_MODULE_REMOVALS).toSorted()) {
        sortedRemovedModules[key] = INTENTIONAL_MODULE_REMOVALS[key];
    }

    const sortedRemovedExports: Record<string, IntentionalExportRemoval> = {};
    for (const key of Object.keys(INTENTIONAL_EXPORT_REMOVALS).toSorted()) {
        const entry = INTENTIONAL_EXPORT_REMOVALS[key];
        sortedRemovedExports[key] = {
            exports: [...entry.exports].toSorted(),
            reason: entry.reason,
        };
    }

    const baseline: UpstreamCompatBaseline = {
        schemaVersion: 1,
        generatedFrom: {
            upstreamRef,
            upstreamCommit,
        },
        summary: {
            upstreamModules: upstreamSourceCache.size,
            keptModules: Object.keys(baselineModules).length,
            requiredExports: totalRequiredExports,
            contextKeys: contextKeys.length,
        },
        modules: baselineModules,
        runtimeImportSkip: ['/scripts/login.js'],
        contextKeys,
        windowGlobals: WINDOW_GLOBALS,
        domHosts: {
            staticHtmlIds: [...STATIC_HTML_HOST_IDS].toSorted(),
            runtimeIds: [...RUNTIME_DOM_HOST_IDS].toSorted(),
            parentChild: [{ childId: 'chat', parentId: 'sheld' }],
        },
        liveBindingChecks: [
            { module: '/script.js', exportName: 'eventSource', contextKey: 'eventSource' },
            { module: '/script.js', exportName: 'chat', contextKey: 'chat' },
            { module: '/scripts/extensions.js', exportName: 'extension_settings', contextKey: 'extensionSettings' },
            { module: '/scripts/world-info.js', exportName: 'saveWorldInfo', contextKey: 'saveWorldInfo' },
            { module: '/scripts/preset-manager.js', exportName: 'getPresetManager', contextKey: 'getPresetManager' },
        ],
        pinnedExtensions: {
            jsSlashRunner: {
                repo: 'N0VI028/JS-Slash-Runner',
                commit: '95e70517470d1349888a48990783f4fa09f4fd12',
            },
        },
        intentionallyRemoved: {
            modules: sortedRemovedModules,
            exports: sortedRemovedExports,
        },
    };

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, `${JSON.stringify(baseline, null, 4)}\n`, 'utf8');

    console.log(
        `Generated ${path.relative(rootDir, outputPath)} from ${upstreamRef} (${upstreamCommit.slice(0, 9)}): ` +
            `${baseline.summary.keptModules}/${baseline.summary.upstreamModules} modules, ` +
            `${baseline.summary.requiredExports} exports, ${baseline.summary.contextKeys} getContext() keys.`,
    );
}

generate();
