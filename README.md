# SillyTavern (TypeScript Hard Fork)

Modernized TypeScript hard fork of SillyTavern focused on cloud LLM APIs, strict typing, rendering performance, and a dual-frontend architecture with plugin and preset compatibility.

## Key Changes

- **Full TypeScript codebase**: Server (`src/server/`), shared contracts (`src/shared/`), DOM-compatible frontend (`src/client/`), React 19 frontend (`src/client-react/`), and test suites (`tests/`) are written in TypeScript with zero handwritten `.js` application source files.
- **Modern toolchain**: `pnpm`, TypeScript 7, Vite 8, Vitest 5, Playwright, Biome 2, and Oxlint on Node.js >= 22. Legacy shells (Electron, Colab, Replit, batch scripts, Webpack, Jest, ESLint v8) have been removed.
- **Cloud-first API scope**: All built-in local model inference (`sillytavern-transformers`/ONNX/WASM, WebLLM, Kokoro, SpeechT5, Extras) and local inference backends (Kobold/KoboldCpp, Text Completion/Oobabooga/Ollama/llama.cpp/vLLM/TabbyAPI, AI Horde, local Stable Diffusion/ComfyUI, local TTS servers) have been removed. Cloud chat-completion providers, Custom OpenAI-compatible endpoints, and NovelAI cloud remain supported.
- **Dual frontends in one repository**:
  - `compat` (default): `src/client/` -> `dist/client-compat/`, preserving SillyTavern DOM IDs and live ESM modules with windowed `#chat` rendering, format caching, lazy syntax highlighting, rAF + `morphdom` incremental streaming, async batch tokenization, and World Info scan caching.
  - `react`: `src/client-react/` -> `dist/client-react/`, built with React 19, Tailwind CSS v4, Zustand, and `@tanstack/react-virtual`, paired with a live ESM compatibility bridge emitting `/script.js`, `/lib.js`, and `/scripts/*.js`.
- **Plugin and preset compatibility**: Both frontends serve a unified live ESM module graph (`/script.js`, `/lib.js`, `/scripts/*.js`), `window.SillyTavern.getContext()`, `#extensions_settings`, preset manager APIs, and Worldbook `extra` + `uid: 1000001` preservation verified against pre-built `JS-Slash-Runner`.

## Requirements

- Node.js >= 22.0.0
- `pnpm` (managed via `packageManager` field / Corepack)

## Quick Start

```bash
pnpm install
pnpm build

# Start with the DOM-compatible frontend (default)
pnpm start

# Start with the React 19 frontend
pnpm start:react
```

You can also choose the frontend via `--frontend compat|react` or `frontend: compat|react` in `config.yaml`.

### Development

```bash
# Server with watch reload (compat frontend)
pnpm dev

# Server with watch reload (React 19 frontend)
pnpm dev:react
```

## Verification & Testing

```bash
# Typecheck server, compat client, and React client
pnpm typecheck

# Build all targets (server + compat + react)
pnpm build

# Lint and format checks
pnpm exec oxlint src/server src/shared src/client-react tests/unit
pnpm exec biome check src/server src/shared src/client-react tests/unit

# Unit tests (Vitest)
pnpm test:unit

# End-to-end tests (Playwright across both compat and react frontends)
pnpm test:e2e

# Optional: verify against a local checkout of JS-Slash-Runner
ST_JSR_PATH=/path/to/JS-Slash-Runner pnpm test:e2e tests/e2e/shared/plugin-contract.e2e.ts
```

## Project Layout

- `src/shared/`: Shared constants, event emitter, and API/domain types
- `src/server/`: Modular Express server, cloud provider routers, vector store, tokenizers, and CLI entry points
- `src/client/`: DOM-compatible TypeScript frontend built with `vite.compat.config.ts`
- `src/client-react/`: React 19 frontend and SillyTavern plugin compatibility bridge built with `vite.react.config.ts`
- `tests/unit/`: Vitest unit and regression test suites
- `tests/e2e/`: Playwright end-to-end suites (`compat/`, `react/`, and `shared/`)

## License

AGPL-3.0
