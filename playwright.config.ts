import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import process from 'node:process';
import { chromium, defineConfig } from '@playwright/test';

function resolveChromiumExecutable(): string | undefined {
    if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
        return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
    }

    try {
        const bundled = chromium.executablePath();
        if (bundled && fs.existsSync(bundled)) {
            return undefined;
        }
    } catch {
        // Fall through to system browser discovery
    }

    for (const candidate of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']) {
        try {
            const resolved = execFileSync('which', [candidate], {
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'ignore'],
            }).trim();
            if (resolved && fs.existsSync(resolved)) {
                return resolved;
            }
        } catch {
            // Try next candidate
        }
    }

    return undefined;
}

const executablePath = resolveChromiumExecutable();
const externalBaseURL = process.env.ST_BASE_URL;
const e2ePort = Number(process.env.ST_E2E_PORT || 18100);

export default defineConfig({
    testDir: './tests/e2e',
    testMatch: '**/*.e2e.ts',
    timeout: 60_000,
    expect: {
        timeout: 15_000,
    },
    fullyParallel: false,
    workers: process.env.CI ? 2 : 4,
    reporter: 'list',
    use: {
        baseURL: externalBaseURL || `http://127.0.0.1:${e2ePort}`,
        trace: 'retain-on-failure',
        launchOptions: executablePath ? { executablePath } : undefined,
    },
    webServer: externalBaseURL
        ? undefined
        : {
              command: `pnpm exec tsx tests/e2e/helpers/run-e2e-server.ts --port ${e2ePort}`,
              url: `http://127.0.0.1:${e2ePort}/version`,
              reuseExistingServer: false,
              timeout: 30_000,
          },
});
