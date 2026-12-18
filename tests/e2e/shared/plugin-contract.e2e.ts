import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { UpstreamCompatBaseline } from '../../compat/types.js';
import { testSetup } from '../helpers/test-utils.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const baseline = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'tests/compat/upstream-api-baseline.json'), 'utf8'),
) as UpstreamCompatBaseline;

test.describe('Plugin API & Preset Compatibility Contract', () => {
    test('exposes all baseline ESM modules, exports, live bindings, globals, getContext() keys, and DOM hosts', async ({
        page,
    }) => {
        const pageErrors: string[] = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));

        await testSetup.awaitST({ page });

        const skipSet = new Set(baseline.runtimeImportSkip);
        const runtimeModules = Object.entries(baseline.modules).filter(([modPath]) => !skipSet.has(modPath));

        const report = await page.evaluate(
            async ({ modules, contextKeys, windowGlobals, domHosts, liveBindingChecks }) => {
                const failedImports: Record<string, string> = {};
                const missingExports: Record<string, string[]> = {};
                const loadedModules = new Map<string, Record<string, unknown>>();

                for (const [modPath, requiredExports] of modules) {
                    try {
                        const mod = (await import(modPath)) as Record<string, unknown>;
                        loadedModules.set(modPath, mod);
                        const missing = requiredExports.filter((exportName) => !(exportName in mod));
                        if (missing.length > 0) {
                            missingExports[modPath] = missing;
                        }
                    } catch (err) {
                        failedImports[modPath] = err instanceof Error ? err.message : String(err);
                    }
                }

                const win = window as unknown as Record<string, unknown>;
                const missingGlobals: string[] = [];
                for (const globalPath of windowGlobals) {
                    const parts = globalPath.split('.');
                    let current: unknown = win;
                    for (const part of parts) {
                        if (current !== null && (typeof current === 'object' || typeof current === 'function')) {
                            current = (current as Record<string, unknown>)[part];
                        } else {
                            current = undefined;
                            break;
                        }
                    }
                    if (current === undefined || current === null) {
                        missingGlobals.push(globalPath);
                    }
                }

                const stGlobal = win.SillyTavern as { getContext?: () => Record<string, unknown> } | undefined;
                const ctx = stGlobal?.getContext?.() ?? {};
                const missingContextKeys = contextKeys.filter((key) => !(key in ctx));

                const brokenLiveBindings: string[] = [];
                for (const check of liveBindingChecks) {
                    const mod = loadedModules.get(check.module);
                    if (!mod || !(check.exportName in mod) || mod[check.exportName] !== ctx[check.contextKey]) {
                        brokenLiveBindings.push(
                            `${check.module}#${check.exportName} !== getContext().${check.contextKey}`,
                        );
                    }
                }

                const allDomIds = [...domHosts.staticHtmlIds, ...domHosts.runtimeIds];
                const missingDomIds = allDomIds.filter((id) => document.getElementById(id) === null);
                const brokenParentChild = domHosts.parentChild
                    .filter(({ childId, parentId }) => document.getElementById(childId)?.parentElement?.id !== parentId)
                    .map(({ childId, parentId }) => `#${childId} parent is not #${parentId}`);

                return {
                    loadedCount: loadedModules.size,
                    failedImports,
                    missingExports,
                    missingGlobals,
                    missingContextKeys,
                    brokenLiveBindings,
                    missingDomIds,
                    brokenParentChild,
                };
            },
            {
                modules: runtimeModules,
                contextKeys: baseline.contextKeys,
                windowGlobals: baseline.windowGlobals,
                domHosts: baseline.domHosts,
                liveBindingChecks: baseline.liveBindingChecks,
            },
        );

        expect(pageErrors).toEqual([]);
        expect(report.failedImports).toEqual({});
        expect(report.missingExports).toEqual({});
        expect(report.loadedCount).toBe(runtimeModules.length);
        expect(report.missingGlobals).toEqual([]);
        expect(report.missingContextKeys).toEqual([]);
        expect(report.brokenLiveBindings).toEqual([]);
        expect(report.missingDomIds).toEqual([]);
        expect(report.brokenParentChild).toEqual([]);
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

    test('preserves Chat Completion preset prompts, prompt_order, and arbitrary extensions fields across server reload', async ({
        page,
    }) => {
        await testSetup.awaitST({ page });

        const presetName = `E2E_Compat_Preset_${Date.now()}`;
        const result = await page.evaluate(async (name) => {
            const { getPresetManager } = await import('/scripts/preset-manager.js');
            const { getPresetApplicationPromise } = await import('/scripts/openai.js');
            const { getRequestHeaders } = await import('/script.js');

            const pm = getPresetManager('openai');
            if (!pm) {
                throw new Error('OpenAI preset manager not available');
            }

            const originalPresetName = pm.getSelectedPresetName();
            const basePreset = structuredClone(pm.getCompletionPresetByName(originalPresetName) ?? {});
            const customPrompt = {
                identifier: 'e2e_custom_prompt',
                name: 'E2E Custom Prompt',
                role: 'system',
                content: 'Preserve this exact prompt entry.',
                enabled: true,
                system_prompt: false,
                marker: false,
                injection_position: 1,
                injection_depth: 2,
                injection_order: 100,
                forbid_overrides: false,
                extra_custom_meta: { tag: 'preset-compat' },
            };
            const existingPrompts = Array.isArray(basePreset.prompts) ? basePreset.prompts : [];
            const existingOrder = Array.isArray(basePreset.prompt_order)
                ? basePreset.prompt_order
                : [{ character_id: 100001, order: [] }];

            const payload = {
                ...basePreset,
                temperature: 0.87,
                prompts: [...existingPrompts, customPrompt],
                prompt_order: existingOrder.map(
                    (entry: { character_id: number; order: Array<{ identifier: string; enabled: boolean }> }) => ({
                        ...entry,
                        order: [...(entry.order ?? []), { identifier: 'e2e_custom_prompt', enabled: true }],
                    }),
                ),
                extensions: {
                    ...(basePreset.extensions && typeof basePreset.extensions === 'object'
                        ? basePreset.extensions
                        : {}),
                    compat_plugin_data: {
                        version: 2,
                        flags: ['alpha', 'beta'],
                    },
                },
            };

            await pm.savePreset(name, payload);
            await getPresetApplicationPromise();
            await pm.writePresetExtensionField({
                name,
                path: 'compat_plugin_data.writtenViaHelper',
                value: 'roundtrip_ok',
            });

            const helperRead = pm.readPresetExtensionField({
                name,
                path: 'compat_plugin_data',
            });

            // Fetch directly from the server API to verify disk serialization preserved every field.
            const settingsResp = await fetch('/api/settings/get', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({}),
            });
            const settingsJson = (await settingsResp.json()) as {
                openai_setting_names?: string[];
                openai_settings?: string[];
            };
            const presetIndex = Array.isArray(settingsJson.openai_setting_names)
                ? settingsJson.openai_setting_names.indexOf(name)
                : -1;
            const persistedRaw =
                presetIndex >= 0 && Array.isArray(settingsJson.openai_settings)
                    ? settingsJson.openai_settings[presetIndex]
                    : null;
            const persisted = typeof persistedRaw === 'string' ? JSON.parse(persistedRaw) : persistedRaw;

            const deleted = await pm.deletePreset(name);

            const persistedPrompt = Array.isArray(persisted?.prompts)
                ? persisted.prompts.find((p: { identifier?: string }) => p.identifier === 'e2e_custom_prompt')
                : null;
            const persistedOrderHasEntry =
                Array.isArray(persisted?.prompt_order) &&
                persisted.prompt_order.some(
                    (group: { order?: Array<{ identifier?: string; enabled?: boolean }> }) =>
                        Array.isArray(group.order) &&
                        group.order.some((o) => o.identifier === 'e2e_custom_prompt' && o.enabled === true),
                );

            return {
                helperRead,
                persistedTemperature: persisted?.temperature ?? null,
                persistedPrompt,
                persistedOrderHasEntry,
                persistedExtensions: persisted?.extensions?.compat_plugin_data ?? null,
                deleted,
            };
        }, presetName);

        expect(result.helperRead).toEqual({
            version: 2,
            flags: ['alpha', 'beta'],
            writtenViaHelper: 'roundtrip_ok',
        });
        expect(result.persistedTemperature).toBe(0.87);
        expect(result.persistedPrompt).toMatchObject({
            identifier: 'e2e_custom_prompt',
            name: 'E2E Custom Prompt',
            role: 'system',
            content: 'Preserve this exact prompt entry.',
            enabled: true,
            injection_position: 1,
            injection_depth: 2,
            extra_custom_meta: { tag: 'preset-compat' },
        });
        expect(result.persistedOrderHasEntry).toBe(true);
        expect(result.persistedExtensions).toEqual({
            version: 2,
            flags: ['alpha', 'beta'],
            writtenViaHelper: 'roundtrip_ok',
        });
        expect(result.deleted).toBe(true);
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

        // Keep the test deterministic and offline-safe: block external network calls (e.g. GitHub update checks).
        await page.route('**/*', (route) => {
            const url = route.request().url();
            if (
                url.startsWith('http://127.0.0.1') ||
                url.startsWith('http://localhost') ||
                url.startsWith('data:') ||
                url.startsWith('blob:')
            ) {
                return route.continue();
            }
            return route.abort('blockedbyclient');
        });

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
