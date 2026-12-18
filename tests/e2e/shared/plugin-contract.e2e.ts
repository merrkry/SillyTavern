import { expect, test } from '@playwright/test';
import { testSetup } from '../helpers/test-utils.js';

const JSR_REQUIRED_MODULES = [
    '/script.js',
    '/lib.js',
    '/scripts/PromptManager.js',
    '/scripts/RossAscends-mods.js',
    '/scripts/authors-note.js',
    '/scripts/chats.js',
    '/scripts/custom-request.js',
    '/scripts/events.js',
    '/scripts/extensions.js',
    '/scripts/extensions/quick-reply/index.js',
    '/scripts/extensions/quick-reply/src/QuickReplySet.js',
    '/scripts/extensions/regex/engine.js',
    '/scripts/extensions/shared.js',
    '/scripts/f-localStorage.js',
    '/scripts/group-chats.js',
    '/scripts/i18n.js',
    '/scripts/instruct-mode.js',
    '/scripts/itemized-prompts.js',
    '/scripts/macros.js',
    '/scripts/macros/engine/MacroRegistry.js',
    '/scripts/macros/macro-system.js',
    '/scripts/openai.js',
    '/scripts/personas.js',
    '/scripts/popup.js',
    '/scripts/power-user.js',
    '/scripts/preset-manager.js',
    '/scripts/reasoning.js',
    '/scripts/slash-commands.js',
    '/scripts/slash-commands/SlashCommand.js',
    '/scripts/slash-commands/SlashCommandAbortController.js',
    '/scripts/slash-commands/SlashCommandArgument.js',
    '/scripts/slash-commands/SlashCommandBreakController.js',
    '/scripts/slash-commands/SlashCommandClosure.js',
    '/scripts/slash-commands/SlashCommandClosureResult.js',
    '/scripts/slash-commands/SlashCommandCommonEnumsProvider.js',
    '/scripts/slash-commands/SlashCommandEnumValue.js',
    '/scripts/slash-commands/SlashCommandNamedArgumentAssignment.js',
    '/scripts/slash-commands/SlashCommandParser.js',
    '/scripts/slash-commands/SlashCommandScope.js',
    '/scripts/sse-stream.js',
    '/scripts/st-context.js',
    '/scripts/tags.js',
    '/scripts/textgen-settings.js',
    '/scripts/tokenizers.js',
    '/scripts/user.js',
    '/scripts/util/AccountStorage.js',
    '/scripts/utils.js',
    '/scripts/variables.js',
    '/scripts/world-info.js',
];

test.describe('Plugin API & Preset Compatibility Contract', () => {
    test('exposes all SillyTavern ESM modules, globals, and host DOM containers', async ({ page }) => {
        const pageErrors: string[] = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));

        await testSetup.awaitST({ page });

        const report = await page.evaluate(async (modules) => {
            const loaded: Record<string, string[]> = {};
            const failed: Record<string, string> = {};

            for (const modPath of modules) {
                try {
                    const mod = await import(modPath);
                    loaded[modPath] = Object.keys(mod);
                } catch (err) {
                    failed[modPath] = err instanceof Error ? err.message : String(err);
                }
            }

            const w = window as unknown as Record<string, unknown>;
            const ctx = (w.SillyTavern as { getContext: () => Record<string, unknown> }).getContext();
            const globals = {
                jQuery: typeof w.$ === 'function' && typeof w.jQuery === 'function',
                select2: typeof (w.jQuery as { fn?: { select2?: unknown } } | undefined)?.fn?.select2 === 'function',
                lodash: typeof w._ === 'function' || typeof w._ === 'object',
                toastr: typeof w.toastr === 'object' && w.toastr !== null,
                SillyTavern: typeof w.SillyTavern === 'object' && typeof ctx === 'object',
            };
            const domHosts = {
                extensionsSettings: document.getElementById('extensions_settings') !== null,
                extensionsMenu: document.getElementById('extensionsMenu') !== null,
                sheld: document.getElementById('sheld') !== null,
                chatInsideSheld: document.getElementById('chat')?.parentElement?.id === 'sheld',
                chat: document.getElementById('chat') !== null,
                sendForm: document.getElementById('send_form') !== null,
                nonQRFormItems: document.getElementById('nonQRFormItems') !== null,
                rmApiBlock: document.getElementById('rm_api_block') !== null,
                sendTextarea: document.getElementById('send_textarea') !== null,
                sendBut: document.getElementById('send_but') !== null,
            };
            const ctxKeys = [
                'chat',
                'characters',
                'eventSource',
                'eventTypes',
                'extensionSettings',
                'SlashCommandParser',
                'getPresetManager',
                'substituteParams',
                'saveSettingsDebounced',
                'saveChat',
                'addOneMessage',
                'getRequestHeaders',
            ].filter((key) => !(key in ctx));

            return { loadedCount: Object.keys(loaded).length, failed, globals, domHosts, missingCtxKeys: ctxKeys };
        }, JSR_REQUIRED_MODULES);

        expect(pageErrors).toEqual([]);
        expect(report.failed).toEqual({});
        expect(report.loadedCount).toBe(JSR_REQUIRED_MODULES.length);
        expect(report.globals).toEqual({
            jQuery: true,
            select2: true,
            lodash: true,
            toastr: true,
            SillyTavern: true,
        });
        expect(report.domHosts).toEqual({
            extensionsSettings: true,
            extensionsMenu: true,
            sheld: true,
            chatInsideSheld: true,
            chat: true,
            sendForm: true,
            nonQRFormItems: true,
            rmApiBlock: true,
            sendTextarea: true,
            sendBut: true,
        });
        expect(report.missingCtxKeys).toEqual([]);
    });

    test('preserves Worldbook uid 1000001 and arbitrary extra fields on save/reload', async ({ page }) => {
        await testSetup.awaitST({ page });

        const bookName = `E2E_JSR_WB_${Date.now()}`;
        const result = await page.evaluate(async (name) => {
            const wi = await import('/scripts/world-info.js');
            const created = await wi.createNewWorldInfo(name, { interactive: false });
            const payload = {
                entries: {
                    '0': {
                        uid: 0,
                        key: ['dragon'],
                        keysecondary: [],
                        comment: 'Dragon lore',
                        content: 'Ancient red dragon.',
                        constant: false,
                        selective: true,
                        order: 100,
                        position: 0,
                        disable: false,
                        extra: { custom_plugin_flag: true },
                    },
                    '1000001': {
                        uid: 1000001,
                        key: [],
                        keysecondary: [],
                        comment: 'Tavern Helper Scripts',
                        content: '',
                        constant: false,
                        selective: false,
                        order: 100,
                        position: 0,
                        disable: true,
                        extra: {
                            tavern_helper: {
                                scripts: [{ id: 'script-1', name: 'Hello', enabled: true, content: 'console.log(1)' }],
                            },
                        },
                    },
                },
            };

            await wi.saveWorldInfo(name, payload, true);
            const loaded = await wi.loadWorldInfo(name);
            await wi.deleteWorldInfo(name);

            return {
                created,
                hasEntry0: Boolean(loaded?.entries?.['0']),
                entry0Extra: loaded?.entries?.['0']?.extra ?? null,
                hasScriptEntry: Boolean(loaded?.entries?.['1000001']),
                scriptEntryUid: loaded?.entries?.['1000001']?.uid ?? null,
                tavernHelper: loaded?.entries?.['1000001']?.extra?.tavern_helper ?? null,
            };
        }, bookName);

        expect(result.created).toBeTruthy();
        expect(result.hasEntry0).toBe(true);
        expect(result.entry0Extra).toEqual({ custom_plugin_flag: true });
        expect(result.hasScriptEntry).toBe(true);
        expect(result.scriptEntryUid).toBe(1000001);
        expect(result.tavernHelper).toEqual({
            scripts: [{ id: 'script-1', name: 'Hello', enabled: true, content: 'console.log(1)' }],
        });
    });

    test('supports preset manager, events, macros, and slash commands', async ({ page }) => {
        await testSetup.awaitST({ page });

        const result = await page.evaluate(async () => {
            const { getPresetManager } = await import('/scripts/preset-manager.js');
            const { SlashCommandParser } = await import('/scripts/slash-commands/SlashCommandParser.js');
            const { SlashCommand } = await import('/scripts/slash-commands/SlashCommand.js');
            const { eventSource, substituteParams } = await import('/script.js');
            const { power_user } = await import('/scripts/power-user.js');

            const pm = getPresetManager('openai');
            const hasPresetManager = Boolean(pm && typeof pm.getSelectedPresetName === 'function');

            // Event bus roundtrip
            let eventPayload: unknown = null;
            const listener = (val: unknown) => {
                eventPayload = val;
            };
            eventSource.on('e2e_plugin_test_event', listener);
            await eventSource.emit('e2e_plugin_test_event', { ok: 42 });
            eventSource.removeListener('e2e_plugin_test_event', listener);

            // Slash command registration & execution
            SlashCommandParser.addCommandObject(
                SlashCommand.fromProps({
                    name: 'e2e_ping',
                    callback: (_args: unknown, value: unknown) => `pong:${String(value ?? '')}`,
                    returns: 'pong string',
                    helpString: 'E2E test ping command',
                }),
            );
            const cmdObj = SlashCommandParser.commands.e2e_ping;
            const cmdResult = cmdObj ? await cmdObj.callback({}, 'hello') : null;

            // Macro substitution
            const macroOut = substituteParams('Hi {{user}} and {{char}}', {
                name1Override: 'Alice',
                name2Override: 'Bob',
            });

            // Legacy instruct compat stub checked by JS-Slash-Runner wi_tracer
            const instructStubOk =
                power_user !== null &&
                typeof power_user === 'object' &&
                (!power_user.instruct || power_user.instruct.enabled === false);

            return {
                hasPresetManager,
                eventPayload,
                cmdResult,
                macroOut,
                instructStubOk,
            };
        });

        expect(result.hasPresetManager).toBe(true);
        expect(result.eventPayload).toEqual({ ok: 42 });
        expect(result.cmdResult).toBe('pong:hello');
        expect(result.macroOut).toBe('Hi Alice and Bob');
        expect(result.instructStubOk).toBe(true);
    });

    test('loads real JS-Slash-Runner extension cleanly when ST_JSR_PATH is provided', async ({ page }) => {
        test.skip(
            !process.env.ST_JSR_PATH,
            'Set ST_JSR_PATH to a JS-Slash-Runner checkout to run real extension verification.',
        );

        const pageErrors: string[] = [];
        const failedRequests: string[] = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));
        page.on('requestfailed', (req) => failedRequests.push(`${req.url()} (${req.failure()?.errorText})`));

        await testSetup.awaitST({ page });

        // Wait for JS-Slash-Runner to initialize window.TavernHelper and mount #tavern_helper
        await page.waitForFunction(
            () => {
                const w = window as unknown as Record<string, unknown>;
                return (
                    Boolean(w.TavernHelper) &&
                    document.querySelector(
                        '#tavern_helper, #extensions_settings .tavern_helper, #extensions_settings [id*="tavern"]',
                    ) !== null
                );
            },
            undefined,
            { timeout: 30_000 },
        );

        const jsrReport = await page.evaluate(async () => {
            const w = window as unknown as {
                TavernHelper: Record<string, (...args: unknown[]) => any>;
            };
            const th = w.TavernHelper;
            const exportedFns = [
                'getChatMessages',
                'createChatMessages',
                'getVariables',
                'replaceVariables',
                'getWorldbookNames',
                'createWorldbook',
                'getWorldbook',
                'deleteWorldbook',
                'getPresetNames',
                'getPreset',
                'getTavernRegexes',
                'substitudeMacros',
                'triggerSlash',
                'getTavernHelperVersion',
            ].map((name) => ({ name, type: typeof th[name] }));

            const wbNames = th.getWorldbookNames();
            const testWb = `JSR_E2E_WB_${Date.now()}`;
            await th.createWorldbook(testWb, [
                {
                    name: 'Test Entry',
                    enabled: true,
                    strategy: { type: 'selective', keys: ['phoenix'] },
                    position: { type: 'before_character_definition', order: 100 },
                    content: 'Phoenix lore from TavernHelper.',
                },
            ]);
            const loadedWb = await th.getWorldbook(testWb);
            await th.deleteWorldbook(testWb);

            // Global variables roundtrip via TavernHelper
            await th.replaceVariables({ jsr_e2e_key: 'verified_123' }, { type: 'global' });
            const vars = th.getVariables({ type: 'global' });

            const version = th.getTavernHelperVersion();
            const macroSub = th.substitudeMacros('hello {{user}}');
            const presetNames = th.getPresetNames();

            return {
                hasTavernHelper: Boolean(th),
                version,
                exportedFns,
                wbNamesIsArray: Array.isArray(wbNames),
                loadedWbCount: Array.isArray(loadedWb) ? loadedWb.length : -1,
                loadedWbContent: Array.isArray(loadedWb) ? loadedWb[0]?.content : null,
                varValue: vars?.jsr_e2e_key ?? null,
                macroSub,
                presetNamesIsArray: Array.isArray(presetNames),
                mountedInExtensionsSettings:
                    document.querySelector(
                        '#extensions_settings #tavern_helper, #extensions_settings [id*="tavern"]',
                    ) !== null,
            };
        });

        expect(pageErrors).toEqual([]);
        expect(
            failedRequests.filter(
                (u) =>
                    (u.startsWith('http://127.0.0.1') || u.startsWith('http://localhost')) &&
                    (u.includes('/script') || u.includes('JS-Slash-Runner')),
            ),
        ).toEqual([]);
        expect(jsrReport.hasTavernHelper).toBe(true);
        expect(jsrReport.mountedInExtensionsSettings).toBe(true);
        expect(jsrReport.wbNamesIsArray).toBe(true);
        expect(jsrReport.loadedWbCount).toBe(1);
        expect(jsrReport.loadedWbContent).toBe('Phoenix lore from TavernHelper.');
        expect(jsrReport.varValue).toBe('verified_123');
        expect(jsrReport.presetNamesIsArray).toBe(true);
        expect(typeof jsrReport.version).toBe('string');
        for (const fn of jsrReport.exportedFns) {
            expect(fn.type, `TavernHelper.${fn.name} should be a function`).toBe('function');
        }
    });
});
