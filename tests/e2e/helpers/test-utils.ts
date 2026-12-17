import type { Page } from '@playwright/test';

const fallbackBaseURL = process.env.ST_BASE_URL || process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:18100';

export const testSetup = {
    /**
     * Navigates to the home page without waiting for SillyTavern to load.
     */
    goST: async ({ page }: { page: Page }): Promise<void> => {
        await page.goto('/');
    },

    /**
     * Waits for SillyTavern (either compat or react frontend) to finish loading.
     */
    awaitST: async ({ page }: { page: Page }): Promise<void> => {
        await page.goto('/');
        if (await testSetup.isLoginPage({ page })) {
            await page.waitForLoadState('networkidle');
            const userSelects = page.locator('#userList .userSelect');
            const userCount = await userSelects.count();
            const origin = new URL(page.url() || fallbackBaseURL).origin;
            for (let i = userCount - 1; i >= 0; i--) {
                await userSelects.nth(i).click();
                const loggedIn = await page
                    .waitForURL((url) => url.origin === origin && url.pathname !== '/login', { timeout: 3000 })
                    .then(
                        () => true,
                        () => false,
                    );
                if (loggedIn) {
                    break;
                }
            }
            if (await testSetup.isLoginPage({ page })) {
                throw new Error('Could not log into any account without a password.');
            }
        }
        await page.waitForFunction(
            () => {
                const preloaderGone = document.getElementById('preloader') === null;
                const stReady =
                    typeof (window as unknown as { SillyTavern?: { getContext?: unknown } }).SillyTavern?.getContext ===
                    'function';
                const reactRootReady = document.querySelector('#root [data-testid="st-react-shell"], #chat') !== null;
                return preloaderGone && stReady && reactRootReady;
            },
            undefined,
            { timeout: 45_000 },
        );
    },

    /**
     * Checks if the current page is the login page.
     */
    isLoginPage: async ({ page }: { page: Page }): Promise<boolean> => {
        return (await page.locator('body.login').count()) > 0;
    },
};
