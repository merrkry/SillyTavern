# SillyTavern Hard Fork Agent Instructions

## Architecture

- `src/server/`: Express backend (strict TypeScript, `tsconfig.server.json`).
- `src/shared/`: Shared constants, types, and event primitives.
- `src/client/core/`: Strictly typed, DOM-free domain engines and data structures (`tsconfig.client-strict.json`). Put new pure client logic here rather than adding business logic to legacy controllers.
- `src/client/scripts/`: DOM controllers and upstream-compatible ESM entry modules built by `vite.config.ts` into `dist/client/`.
- `tests/compat/`: Upstream compatibility baseline (`upstream-api-baseline.json`) and generator (`generate-baseline.ts`).
- `tests/unit/` and `tests/e2e/`: Vitest unit suites and Playwright E2E suites.

## Hard Compatibility Rules

- You must keep `tests/compat/upstream-api-baseline.json` passing across `src/client/`, built `dist/client/`, and browser runtime (`tests/unit/compat-contract.test.ts` and `tests/e2e/shared/plugin-contract.e2e.ts`).
- Never remove, rename, or break any baseline ESM module path (`/script.js`, `/lib.js`, `/scripts/**/*.js`), required named export, `window.SillyTavern.getContext()` key, `window` global shim, or host DOM container ID (`#extensions_settings`, `#extensionsMenu`, `#sheld > #chat`, `#send_form`, `#nonQRFormItems`, `#rm_api_block`, `#send_textarea`, `#send_but`).
- You must keep `preserveEntrySignatures: 'strict'` and public ESM path aliases in `vite.config.ts` so third-party extensions dynamically importing `/script.js`, `/lib.js`, or `/scripts/*.js` share the exact same live module instances as `window.SillyTavern.getContext()`.
- Preserve arbitrary unknown JSON fields on persistence paths, especially Worldbook `uid: 1000001` and entry `extra` objects, and Chat Completion preset `prompts`, `prompt_order`, and `extensions` objects.
- Do not reintroduce local AI inference, local LLM backends (Kobold, Oobabooga/Ollama/llama.cpp/TextGen, AI Horde, WebLLM), local TTS servers/ONNX/WASM models, or local Stable Diffusion/ComfyUI. Keep minimal compatibility shims (`/scripts/instruct-mode.js`, `/scripts/textgen-settings.js`, `/scripts/samplerSelect.js`) intact where extensions import them.
- Only regenerate `tests/compat/upstream-api-baseline.json` (`pnpm compat:generate`) when intentionally syncing with an upstream release ref or explicitly updating documented local-AI exclusions in `tests/compat/generate-baseline.ts`.

## Coding Standards

- Do not add handwritten `.js` application files under `src/`.
- New or refactored pure client modules under `src/client/core/` and newly strictified scripts must pass `tsconfig.client-strict.json`, `oxlint --deny-warnings`, and `biome check`.
- Keep changes to `src/client/scripts/*` focused on delegating domain work to `src/client/core/*` while preserving external ESM exports and jQuery/DOM event hooks.

## Verification

Run these commands after code changes (always run `pnpm build` before `pnpm test:unit` or `pnpm test:e2e` because both verify the compiled `dist/` output):

```bash
pnpm typecheck
pnpm lint
pnpm build
pnpm test:unit
pnpm test:e2e
```

To verify real third-party extension compatibility locally against a checkout of `JS-Slash-Runner`:

```bash
ST_JSR_PATH=/path/to/JS-Slash-Runner pnpm exec playwright test tests/e2e/shared/plugin-contract.e2e.ts
```
