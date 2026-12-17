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
            const resolved = execFileSync('which', [candidate], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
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
const compatPort = Number(process.env.ST_E2E_COMPAT_PORT || 18100);
const reactPort = Number(process.env.ST_E2E_REACT_PORT || 18101);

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
        trace: 'retain-on-failure',
        launchOptions: executablePath ? { executablePath } : undefined,
    },
    projects: [
        {
            name: 'compat',
            testMatch: ['compat/**/*.e2e.ts', 'shared/**/*.e2e.ts'],
            use: {
                baseURL: externalBaseURL || `http://127.0.0.1:${compatPort}`,
            },
        },
        {
            name: 'react',
            testMatch: ['react/**/*.e2e.ts', 'shared/**/*.e2e.ts'],
            use: {
                baseURL: externalBaseURL || `http://127.0.0.1:${reactPort}`,
            },
        },
    ],
    webServer: externalBaseURL
        ? undefined
        : [
              {
                  command: `pnpm exec tsx tests/e2e/helpers/run-e2e-server.ts --frontend compat --port ${compatPort}`,
                  url: `http://127.0.0.1:${compatPort}/version`,
                  reuseExistingServer: false,
                  timeout: 30_000,
              },
              {
                  command: `pnpm exec tsx tests/e2e/helpers/run-e2e-server.ts --frontend react --port ${reactPort}`,
                  url: `http://127.0.0.1:${reactPort}/version`,
                  reuseExistingServer: false,
                  timeout: 30_000,
              },
          ],
});
