import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
    collectClientSourceModules,
    extractContextKeys,
    extractHtmlIds,
    extractStaticExports,
    readClientSourceModule,
    resolveModuleExports,
} from '../compat/ast-utils.js';
import type { UpstreamCompatBaseline } from '../compat/types.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const clientRoot = path.join(rootDir, 'src/client');
const distClientRoot = path.join(rootDir, 'dist/client');
const baselinePath = path.join(rootDir, 'tests/compat/upstream-api-baseline.json');

const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8')) as UpstreamCompatBaseline;

describe('Upstream SillyTavern Compatibility Contract', () => {
    it('keeps baseline metadata internally consistent', () => {
        const moduleEntries = Object.entries(baseline.modules);
        const totalExports = moduleEntries.reduce((sum, [, exportsList]) => sum + exportsList.length, 0);

        expect(baseline.schemaVersion).toBe(1);
        expect(baseline.summary.keptModules).toBe(moduleEntries.length);
        expect(baseline.summary.requiredExports).toBe(totalExports);
        expect(baseline.summary.contextKeys).toBe(baseline.contextKeys.length);
        expect(baseline.summary.keptModules + Object.keys(baseline.intentionallyRemoved.modules).length).toBe(
            baseline.summary.upstreamModules,
        );
    });

    it('preserves every baseline ESM module and named export in src/client/', () => {
        const sourceModules = collectClientSourceModules(clientRoot);
        const missingModules: string[] = [];
        const missingExports: Record<string, string[]> = {};

        for (const [modPath, requiredExports] of Object.entries(baseline.modules)) {
            if (!sourceModules.has(modPath)) {
                missingModules.push(modPath);
                continue;
            }
            const actualExports = resolveModuleExports(modPath, (p) => readClientSourceModule(clientRoot, p));
            const actualSet = new Set(actualExports);
            const missing = requiredExports.filter((name) => !actualSet.has(name));
            if (missing.length > 0) {
                missingExports[modPath] = missing;
            }
        }

        expect(missingModules, 'Missing baseline ESM modules in src/client/').toEqual([]);
        expect(missingExports, 'Missing baseline ESM named exports in src/client/').toEqual({});
    });

    it('preserves every baseline ESM module and named export in built dist/client/', () => {
        const distReady = fs.existsSync(path.join(distClientRoot, 'script.js'));
        if (process.env.CI) {
            expect(distReady, 'dist/client/script.js must be built before running unit tests in CI').toBe(true);
        }
        if (!distReady) {
            return;
        }

        const missingFiles: string[] = [];
        const missingExports: Record<string, string[]> = {};

        for (const [modPath, requiredExports] of Object.entries(baseline.modules)) {
            const distFile = path.join(distClientRoot, modPath.replace(/^\/+/, ''));
            if (!fs.existsSync(distFile)) {
                missingFiles.push(modPath);
                continue;
            }
            const code = fs.readFileSync(distFile, 'utf8');
            const { named } = extractStaticExports(distFile, code);
            const actualSet = new Set(named);
            const missing = requiredExports.filter((name) => !actualSet.has(name));
            if (missing.length > 0) {
                missingExports[modPath] = missing;
            }
        }

        expect(missingFiles, 'Missing baseline ESM entry chunks in dist/client/').toEqual([]);
        expect(missingExports, 'Missing baseline ESM exports in dist/client/').toEqual({});
    });

    it('exposes every baseline key in SillyTavern.getContext()', () => {
        const stContextPath = path.join(clientRoot, 'scripts/st-context.ts');
        const actualKeys = new Set(extractContextKeys(stContextPath, fs.readFileSync(stContextPath, 'utf8')));
        const missingKeys = baseline.contextKeys.filter((key) => !actualKeys.has(key));

        expect(missingKeys, 'Missing keys in src/client/scripts/st-context.ts getContext()').toEqual([]);
    });

    it('preserves every static host DOM container ID in src/client/index.html', () => {
        const indexHtmlPath = path.join(clientRoot, 'index.html');
        const htmlIds = extractHtmlIds(fs.readFileSync(indexHtmlPath, 'utf8'));
        const missingIds = baseline.domHosts.staticHtmlIds.filter((id) => !htmlIds.has(id));

        expect(missingIds, 'Missing host DOM container IDs in src/client/index.html').toEqual([]);
    });

    it('keeps Vite strict entry signatures and public ESM path aliases intact', () => {
        const viteConfig = fs.readFileSync(path.join(rootDir, 'vite.config.ts'), 'utf8');

        expect(viteConfig).toContain("preserveEntrySignatures: 'strict'");
        expect(viteConfig).toContain('/^\\/script\\.js$/');
        expect(viteConfig).toContain('/^\\/lib\\.js$/');
        expect(viteConfig).toContain('/^\\/scripts\\/(.*)$/');
    });

    it('keeps CI JS-Slash-Runner checkout pinned to the baseline audited commit', () => {
        const ciWorkflow = fs.readFileSync(path.join(rootDir, '.github/workflows/ci.yml'), 'utf8');
        const { repo, commit } = baseline.pinnedExtensions.jsSlashRunner;

        expect(ciWorkflow).toContain(repo);
        expect(ciWorkflow).toContain(commit);
    });
});
