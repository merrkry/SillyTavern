import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(rootDir, 'src/client');

/**
 * Collects all TypeScript modules under `src/client/scripts/` so Vite emits
 * matching `/scripts/<path>.js` entry points on the exact same shared module graph.
 * This guarantees pre-built third-party extensions (such as JS-Slash-Runner) and
 * built-in dynamic extension imports share live bindings with `/script.js` and `/lib.js`.
 */
function collectClientEntries(): Record<string, string> {
    const entries: Record<string, string> = {
        index: path.resolve(clientRoot, 'index.html'),
        script: path.resolve(clientRoot, 'script.ts'),
        lib: path.resolve(clientRoot, 'lib.ts'),
    };

    const scriptsDir = path.resolve(clientRoot, 'scripts');
    const walk = (dir: string) => {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(fullPath);
            } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
                const rel = path.relative(clientRoot, fullPath).replace(/\.ts$/, '').split(path.sep).join('/');
                entries[rel] = fullPath;
            }
        }
    };
    walk(scriptsDir);
    return entries;
}

export default defineConfig({
    root: clientRoot,
    base: './',
    publicDir: false,
    resolve: {
        extensions: ['.ts', '.tsx', '.js', '.mjs', '.json'],
        alias: [
            { find: /^\/script\.js$/, replacement: path.resolve(clientRoot, 'script.ts') },
            { find: /^\/lib\.js$/, replacement: path.resolve(clientRoot, 'lib.ts') },
            { find: /^\/scripts\/(.*)$/, replacement: path.resolve(clientRoot, 'scripts/$1') },
        ],
    },
    build: {
        outDir: path.resolve(rootDir, 'dist/client-compat'),
        emptyOutDir: true,
        target: 'es2022',
        sourcemap: false,
        chunkSizeWarningLimit: 2000,
        rollupOptions: {
            input: collectClientEntries(),
            preserveEntrySignatures: 'strict',
            external: (id, importer) => {
                // Static vendor scripts served from public/lib/ — never externalize internal imports inside node_modules!
                if (importer && importer.includes('node_modules')) {
                    return false;
                }
                if (id.startsWith('/lib/')) {
                    return true;
                }
                if (importer && (id.startsWith('./lib/') || id.startsWith('../lib/') || id.startsWith('../../lib/'))) {
                    const resolved = path.resolve(path.dirname(importer), id);
                    return resolved.startsWith(path.resolve(clientRoot, 'lib') + path.sep);
                }
                return false;
            },
            output: {
                format: 'es',
                entryFileNames: (chunkInfo) => {
                    if (chunkInfo.name === 'index') return 'assets/[name]-[hash].js';
                    return `${chunkInfo.name}.js`;
                },
                chunkFileNames: 'assets/chunks/[name]-[hash].js',
                assetFileNames: 'assets/[name]-[hash][extname]',
            },
        },
    },
});
