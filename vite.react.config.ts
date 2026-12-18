import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const reactRoot = path.resolve(rootDir, 'src/client-react');
const compatDir = path.resolve(reactRoot, 'compat');

/**
 * Emits the React 19 app alongside live ESM compatibility entry points at
 * `/script.js`, `/lib.js`, and every `/scripts/<path>.js` module under
 * `src/client-react/compat/scripts/`, sharing one live module graph with the
 * React Zustand stores.
 */
function collectCompatEntries(): Record<string, string> {
    const entries: Record<string, string> = {
        index: path.resolve(reactRoot, 'index.html'),
        script: path.resolve(compatDir, 'script.ts'),
        lib: path.resolve(compatDir, 'lib.ts'),
    };

    const scriptsDir = path.resolve(compatDir, 'scripts');
    const walk = (dir: string) => {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(fullPath);
            } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
                const rel = path.relative(compatDir, fullPath).replace(/\.ts$/, '').split(path.sep).join('/');
                entries[rel] = fullPath;
            }
        }
    };
    walk(scriptsDir);
    return entries;
}

export default defineConfig({
    root: reactRoot,
    base: './',
    publicDir: false,
    plugins: [react(), tailwindcss()],
    resolve: {
        extensions: ['.ts', '.tsx', '.js', '.mjs', '.json'],
    },
    build: {
        outDir: path.resolve(rootDir, 'dist/client-react'),
        emptyOutDir: true,
        target: 'es2022',
        sourcemap: false,
        chunkSizeWarningLimit: 2000,
        rollupOptions: {
            input: collectCompatEntries(),
            preserveEntrySignatures: 'strict',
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
