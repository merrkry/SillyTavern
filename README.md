# SillyTavern (TypeScript Hard Fork)

Modernized TypeScript hard fork of SillyTavern focused on cloud LLM APIs, rendering and prompt-pipeline performance, and third-party plugin and preset compatibility.

## Key Changes

- **Full TypeScript codebase**: Server (`src/server/`), shared contracts (`src/shared/`), frontend (`src/client/`), and test suites (`tests/`) are written in TypeScript with zero handwritten `.js` application source files.
- **Modern toolchain**: `pnpm`, TypeScript 7, Vite 8, Vitest 5, Playwright, Biome 2, and Oxlint on Node.js >= 22. Legacy shells (Electron, Colab, Replit, batch scripts, Webpack, Jest, ESLint v8) have been removed.
- **Cloud-first API scope**: All built-in local model inference (`sillytavern-transformers`/ONNX/WASM, WebLLM, Kokoro, SpeechT5, Extras) and local inference backends (Kobold/KoboldCpp, Text Completion/Oobabooga/Ollama/llama.cpp/vLLM/TabbyAPI, AI Horde, local Stable Diffusion/ComfyUI, local TTS servers) have been removed. Cloud chat-completion providers, Custom OpenAI-compatible endpoints, and NovelAI cloud remain supported.
- **Rendering and pipeline performance**: Windowed `#chat` DOM management (`ChatWindow`), message format caching (`FormatCache`), lazy syntax highlighting via `IntersectionObserver`, rAF + `morphdom` incremental streaming, async batch tokenization (`/api/tokenizers/*/count-batch`), active-depth prompt injection scanning, World Info O(1) hash-indexed timed effects and scan caching, fast-path DOM MutationObservers (`a11y`, `i18n`), and parallel `DOMContentLoaded` startup.
- **Strict core architecture**: Pure, DOM-free domain engines (World Info scanning/timed effects/inclusion groups, Chat Completion token budgeting and squashing, Prompt collection, SSE frame parsing and smooth streaming, regex engine, custom `<style>` sanitization, message formatting pipeline, variable store, token/format/LRU caches, and text utilities) live under `src/client/core/` governed by `tsconfig.client-strict.json` (`strict: true`), Oxlint (`--deny-warnings`), Biome, and Vitest unit tests, while `src/client/scripts/*` stays a thin DOM and ESM compatibility layer.
- **Plugin and preset compatibility**: Preserves SillyTavern DOM IDs and serves a unified live ESM module graph (`/script.js`, `/lib.js`, `/scripts/*.js`) built by Vite with strict entry signatures, `window.SillyTavern.getContext()`, preset manager APIs, and Worldbook `extra` + `uid: 1000001` preservation. Verified against `JS-Slash-Runner` and 12 additional popular community and official extensions.

## Requirements

- Node.js >= 22.0.0
- `pnpm` (managed via `packageManager` field / Corepack)

## Quick Start

```bash
pnpm install
pnpm build
pnpm start
```

### Development

```bash
# Server with watch reload
pnpm dev

# Rebuild frontend bundle after editing src/client/
pnpm build:client
```

## Verification & Testing

```bash
# Typecheck server and client
pnpm typecheck

# Build server and client
pnpm build

# Lint and format checks
pnpm lint

# Unit tests (Vitest)
pnpm test:unit

# End-to-end tests (Playwright)
pnpm test:e2e

# Optional: verify against a local checkout of JS-Slash-Runner
ST_JSR_PATH=/path/to/JS-Slash-Runner pnpm test:e2e tests/e2e/shared/plugin-contract.e2e.ts

# Regenerate the upstream ESM/context/DOM compatibility baseline (requires upstream/release ref)
pnpm compat:generate
```

## Project Layout

- `src/shared/`: Shared constants, event emitter, and API/domain types
- `src/server/`: Modular Express server, cloud provider routers, vector store, tokenizers, and CLI entry points
- `src/client/`: DOM-compatible TypeScript frontend built with `vite.config.ts` -> `dist/client/`
  - `src/client/core/`: Strictly typed, DOM-free core engines and data structures (`tsconfig.client-strict.json`)
  - `src/client/scripts/`: UI controllers and SillyTavern ESM compatibility modules
- `tests/compat/`: Upstream SillyTavern compatibility baseline (`upstream-api-baseline.json`) and generator
- `tests/unit/`: Vitest unit and regression test suites
- `tests/e2e/`: Playwright end-to-end suites

## License

AGPL-3.0
