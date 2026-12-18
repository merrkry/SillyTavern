import { describe, expect, it } from 'vitest';
import {
    ChatCompletion,
    ChatMessageBase,
    calculateImageTokenCost,
    IdentifierNotFoundError,
    MessageCollection,
    TokenBudgetExceededError,
    TokenHandler,
} from '../../src/client/core/chat-completion.js';
import { migrateLegacyPromptSettings, Prompt, PromptCollection } from '../../src/client/core/prompt-collection.js';

describe('chat-completion core', () => {
    it('tracks per-category token counts and totals in TokenHandler', async () => {
        const handler = new TokenHandler(async () => 12);
        await handler.countAsync({ role: 'system', content: 'hi' }, false, 'prompt');
        await handler.countAsync({ role: 'user', content: 'yo' }, false, 'conversation');
        expect(handler.getTokensForIdentifier('prompt')).toBe(12);
        expect(handler.getTotal()).toBe(24);

        handler.uncount(4, 'conversation');
        expect(handler.getTokensForIdentifier('conversation')).toBe(8);

        handler.resetCounts();
        expect(handler.getTotal()).toBe(0);
    });

    it('enforces token budget, manages nested collections, and squashes consecutive system messages', async () => {
        const completion = new ChatCompletion();
        completion.setTokenBudget(100, 20); // budget = 80

        const sys1 = new ChatMessageBase('system', 'Rule 1', 'main');
        sys1.tokens = 10;
        const sys2 = new ChatMessageBase('system', 'Rule 2', 'charDescription');
        sys2.tokens = 15;
        const sysExcluded = new ChatMessageBase('system', '[Start a new Chat]', 'newChat');
        sysExcluded.tokens = 5;
        const userMsg = new ChatMessageBase('user', 'Hello', 'chat0');
        userMsg.tokens = 20;

        completion.add(new MessageCollection('systemGroup', sys1, sys2));
        completion.add(new MessageCollection('chatHistory', sysExcluded));
        completion.insertAtEnd(userMsg, 'chatHistory');

        expect(completion.tokenBudget).toBe(30);
        expect(completion.getTotalTokenCount()).toBe(50);

        // Over-budget insertion throws TokenBudgetExceededError
        const huge = new ChatMessageBase('user', 'huge', 'chat1');
        huge.tokens = 50;
        expect(() => completion.insertAtEnd(huge, 'chatHistory')).toThrow(TokenBudgetExceededError);
        expect(() => completion.findMessageIndex('missing')).toThrow(IdentifierNotFoundError);

        await completion.squashSystemMessages();
        const payload = completion.getChat();
        expect(payload).toEqual([
            { role: 'system', content: 'Rule 1\nRule 2' },
            { role: 'system', content: '[Start a new Chat]' },
            { role: 'user', content: 'Hello' },
        ]);
        expect(completion.getTotalTokenCount()).toBe(50);
    });

    it('computes OpenAI Vision image token costs', () => {
        expect(calculateImageTokenCost(1024, 1024, 'low')).toBe(85);
        expect(calculateImageTokenCost(400, 400, 'auto')).toBe(85);
        expect(calculateImageTokenCost(1024, 1024, 'high')).toBe(765);
    });
});

describe('prompt-collection core', () => {
    it('manages Prompt instances, overrides, and migrates legacy preset fields', () => {
        const p1 = new Prompt({ identifier: 'main', role: 'system', content: 'A' });
        const p2 = new Prompt({ identifier: 'jailbreak', role: 'system', content: 'B' });
        const collection = new PromptCollection(p1);
        collection.add(p2);
        expect(collection.has('main')).toBe(true);
        expect(collection.index('jailbreak')).toBe(1);

        const pOverride = new Prompt({ identifier: 'main', role: 'system', content: 'A2' });
        collection.override(pOverride, 0);
        expect(collection.get('main')?.content).toBe('A2');
        expect(collection.overriddenPrompts).toEqual(['main']);

        const legacy: Record<string, unknown> = {
            main_prompt: 'Custom Main',
            jailbreak_prompt: 'Custom JB',
        };
        const defaults = [
            { identifier: 'main', content: 'Default Main' },
            { identifier: 'nsfw', content: '' },
            { identifier: 'jailbreak', content: '' },
        ];
        expect(migrateLegacyPromptSettings(legacy, defaults, 'Default')).toBe(false);
        expect(migrateLegacyPromptSettings(legacy, defaults, 'MyPreset')).toBe(true);
        expect(legacy.main_prompt).toBeUndefined();
        expect(
            (legacy.prompts as Array<{ identifier: string; content: string }>).find((p) => p.identifier === 'main')
                ?.content,
        ).toBe('Custom Main');
    });
});
