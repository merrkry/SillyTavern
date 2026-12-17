import { expect, test } from '@playwright/test';
import { testSetup } from '../helpers/test-utils.js';

test.describe('Compat Frontend Performance Regressions', () => {
    test.beforeEach(testSetup.awaitST);

    test('windows #chat DOM nodes on long conversations', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { chat, addOneMessage, newAssistantChat } = await import('/script.js');

            // Dismiss any first-run popup
            for (let i = 0; i < 5; i++) {
                const ok = document.querySelector('.popup:popover-open .popup-button-ok, dialog[open] .popup-button-ok') as HTMLElement | null;
                if (!ok) break;
                ok.click();
                await new Promise((r) => setTimeout(r, 150));
            }

            await newAssistantChat({ temporary: true });
            const count = 220;
            for (let i = 0; i < count; i++) {
                const msg = {
                    name: i % 2 === 0 ? 'User' : 'Assistant',
                    is_user: i % 2 === 0,
                    is_system: false,
                    send_date: new Date().toISOString(),
                    mes: `Windowed message #${i}`,
                    extra: {},
                };
                chat.push(msg);
                await addOneMessage(msg, { scroll: false });
            }

            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

            const domCount = document.querySelectorAll('#chat .mes').length;
            const lastMesId = document.querySelector('#chat .mes:last-of-type')?.getAttribute('mesid');
            return {
                chatLen: chat.length,
                domCount,
                lastMesId: lastMesId ? Number(lastMesId) : -1,
            };
        });

        expect(result.chatLen).toBeGreaterThanOrEqual(220);
        // ChatWindow evicts oldest messages beyond maxRendered (default ~100-120)
        expect(result.domCount).toBeGreaterThan(0);
        expect(result.domCount).toBeLessThan(150);
        expect(result.lastMesId).toBe(result.chatLen - 1);
    });

    test('uses async batch tokenization without synchronous XHR', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { getTokenCountAsync, getTokenCountBatchAsync } = await import('/scripts/tokenizers.js');

            let syncXhrCalled = false;
            const origOpen = XMLHttpRequest.prototype.open;
            XMLHttpRequest.prototype.open = function (
                method: string,
                url: string | URL,
                asyncFlag?: boolean,
                user?: string | null,
                password?: string | null,
            ) {
                if (asyncFlag === false) {
                    syncXhrCalled = true;
                }
                return origOpen.call(this, method, url, asyncFlag ?? true, user ?? null, password ?? null);
            };

            try {
                const single = await getTokenCountAsync('Hello world, testing async tokenization!');
                const batch = await getTokenCountBatchAsync(['First text block', 'Second text block', 'Third text block']);
                return { syncXhrCalled, single, batch };
            } finally {
                XMLHttpRequest.prototype.open = origOpen;
            }
        });

        expect(result.syncXhrCalled).toBe(false);
        expect(result.single).toBeGreaterThan(0);
        expect(result.batch).toHaveLength(3);
        for (const count of result.batch) {
            expect(count).toBeGreaterThan(0);
        }
    });
});
