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
 * `/script.js`, `/lib.js`, and all 28+ `/scripts/*.js` paths required by
 * third-party SillyTavern extensions (including JS-Slash-Runner), sharing one
 * live module graph with the React Zustand stores.
 */
const compatEntries: Record<string, string> = {
    index: path.resolve(reactRoot, 'index.html'),
    script: path.resolve(compatDir, 'script.ts'),
    lib: path.resolve(compatDir, 'lib.ts'),
    'scripts/openai': path.resolve(compatDir, 'scripts/openai.ts'),
    'scripts/world-info': path.resolve(compatDir, 'scripts/world-info.ts'),
    'scripts/utils': path.resolve(compatDir, 'scripts/utils.ts'),
    'scripts/extensions': path.resolve(compatDir, 'scripts/extensions.ts'),
    'scripts/st-context': path.resolve(compatDir, 'scripts/st-context.ts'),
    'scripts/personas': path.resolve(compatDir, 'scripts/personas.ts'),
    'scripts/power-user': path.resolve(compatDir, 'scripts/power-user.ts'),
    'scripts/authors-note': path.resolve(compatDir, 'scripts/authors-note.ts'),
    'scripts/i18n': path.resolve(compatDir, 'scripts/i18n.ts'),
    'scripts/macros': path.resolve(compatDir, 'scripts/macros.ts'),
    'scripts/RossAscends-mods': path.resolve(compatDir, 'scripts/RossAscends-mods.ts'),
    'scripts/PromptManager': path.resolve(compatDir, 'scripts/PromptManager.ts'),
    'scripts/popup': path.resolve(compatDir, 'scripts/popup.ts'),
    'scripts/preset-manager': path.resolve(compatDir, 'scripts/preset-manager.ts'),
    'scripts/user': path.resolve(compatDir, 'scripts/user.ts'),
    'scripts/reasoning': path.resolve(compatDir, 'scripts/reasoning.ts'),
    'scripts/sse-stream': path.resolve(compatDir, 'scripts/sse-stream.ts'),
    'scripts/slash-commands': path.resolve(compatDir, 'scripts/slash-commands.ts'),
    'scripts/slash-commands/SlashCommand': path.resolve(compatDir, 'scripts/slash-commands/SlashCommand.ts'),
    'scripts/slash-commands/SlashCommandArgument': path.resolve(
        compatDir,
        'scripts/slash-commands/SlashCommandArgument.ts',
    ),
    'scripts/slash-commands/SlashCommandParser': path.resolve(
        compatDir,
        'scripts/slash-commands/SlashCommandParser.ts',
    ),
    'scripts/slash-commands/SlashCommandEnumValue': path.resolve(
        compatDir,
        'scripts/slash-commands/SlashCommandEnumValue.ts',
    ),
    'scripts/slash-commands/SlashCommandCommonEnumsProvider': path.resolve(
        compatDir,
        'scripts/slash-commands/SlashCommandCommonEnumsProvider.ts',
    ),
    'scripts/tokenizers': path.resolve(compatDir, 'scripts/tokenizers.ts'),
    'scripts/macros/engine/MacroRegistry': path.resolve(compatDir, 'scripts/macros/engine/MacroRegistry.ts'),
    'scripts/templates': path.resolve(compatDir, 'scripts/templates.ts'),
    'scripts/group-chats': path.resolve(compatDir, 'scripts/group-chats.ts'),
    'scripts/char-data': path.resolve(compatDir, 'scripts/char-data.ts'),
    'scripts/extensions/regex/engine': path.resolve(compatDir, 'scripts/extensions/regex/engine.ts'),
    'scripts/events': path.resolve(compatDir, 'scripts/events.ts'),
    'scripts/variables': path.resolve(compatDir, 'scripts/variables.ts'),
    'scripts/constants': path.resolve(compatDir, 'scripts/constants.ts'),
    'scripts/secrets': path.resolve(compatDir, 'scripts/secrets.ts'),
};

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
            input: compatEntries,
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
