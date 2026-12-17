import { expect, test } from '@playwright/test';
import { testSetup } from '../helpers/test-utils.js';

test.describe('React 19 Frontend', () => {
    test('boots cleanly, renders shell, and syncs messages with plugin bridge', async ({ page }) => {
        const pageErrors: string[] = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));

        await testSetup.awaitST({ page });
        await expect(page).toHaveTitle(/SillyTavern/);

        // Verify core React layout and hidden legacy DOM mirrors exist
        await expect(page.locator('#chat')).toBeVisible();
        await expect(page.locator('#send_textarea')).toBeVisible();

        // Add a message via the live SillyTavern bridge and verify React renders it
        const bridgeSync = await page.evaluate(async () => {
            const script = await import('/script.js');
            const ctx = (
                window as unknown as { SillyTavern: { getContext: () => Record<string, unknown> } }
            ).SillyTavern.getContext();

            const msg = {
                name: 'Tester',
                is_user: true,
                is_system: false,
                send_date: new Date().toISOString(),
                mes: 'Hello from React E2E bridge!',
                extra: {},
            };
            await script.addOneMessage(msg);
            return {
                scriptChatLen: script.chat.length,
                ctxChatLen: (ctx.chat as unknown[]).length,
                lastMes: script.chat[script.chat.length - 1]?.mes,
            };
        });

        expect(bridgeSync.scriptChatLen).toBeGreaterThanOrEqual(1);
        expect(bridgeSync.ctxChatLen).toBe(bridgeSync.scriptChatLen);
        expect(bridgeSync.lastMes).toBe('Hello from React E2E bridge!');
        await expect(page.locator('#chat')).toContainText('Hello from React E2E bridge!');
        expect(pageErrors).toEqual([]);
    });

    test('virtualizes long chats so DOM node count stays bounded', async ({ page }) => {
        await testSetup.awaitST({ page });

        const metrics = await page.evaluate(async () => {
            const script = await import('/script.js');
            const baseCount = script.chat.length;
            const totalToAdd = 400;

            for (let i = 0; i < totalToAdd; i++) {
                script.chat.push({
                    name: i % 2 === 0 ? 'User' : 'Assistant',
                    is_user: i % 2 === 0,
                    is_system: false,
                    send_date: new Date().toISOString(),
                    mes: `Virtualized message #${i}: The quick brown fox jumps over the lazy dog.`,
                    extra: {},
                });
            }
            // Trigger one bridge update to sync React store
            await script.addOneMessage({
                name: 'Assistant',
                is_user: false,
                is_system: false,
                send_date: new Date().toISOString(),
                mes: 'Final virtualized message',
                extra: {},
            });

            // Wait two animation frames for TanStack Virtual layout pass
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

            const renderedMesNodes = document.querySelectorAll('#chat .mes').length;
            return {
                chatLength: script.chat.length,
                expectedMinLength: baseCount + totalToAdd + 1,
                renderedMesNodes,
            };
        });

        expect(metrics.chatLength).toBeGreaterThanOrEqual(metrics.expectedMinLength);
        expect(metrics.renderedMesNodes).toBeGreaterThan(0);
        expect(metrics.renderedMesNodes).toBeLessThan(80);
    });

    test('switches drawer panels without runtime errors', async ({ page }) => {
        const pageErrors: string[] = [];
        page.on('pageerror', (err) => pageErrors.push(err.message));

        await testSetup.awaitST({ page });

        // Click through top navigation buttons if visible
        const navButtons = page.locator('header button');
        const count = await navButtons.count();
        expect(count).toBeGreaterThan(0);

        for (let i = 0; i < Math.min(count, 8); i++) {
            const btn = navButtons.nth(i);
            if (await btn.isVisible()) {
                await btn.click({ timeout: 2000 }).catch(() => {});
            }
        }

        expect(pageErrors).toEqual([]);
    });
});
