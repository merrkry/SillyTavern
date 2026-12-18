import { describe, expect, it } from 'vitest';
import {
    encodeAngleBrackets,
    ensureMessageMediaArray,
    escapeReasoningDelimiters,
    fixMarkdown,
    formatGenerationTimerDisplay,
    resolveMediaDisplay,
    resolveMediaIndex,
    stripCharacterNamePrefix,
    unescapeCodeBlockEntities,
    wrapQuotedText,
} from '../../src/client/core/message-pipeline.js';

describe('message-pipeline core', () => {
    it('fixes markdown spacing in one pass and balances odd asterisks/quotes on display', () => {
        expect(fixMarkdown('example * text* * harder problem *', false)).toBe('example *text* *harder problem*');
        expect(fixMarkdown('unclosed *italic\nand "quote', true)).toBe('unclosed *italic*\nand "quote"');
        expect(fixMarkdown('unclosed *italic', false)).toBe('unclosed *italic');
    });

    it('encodes angle brackets while preserving markdown blockquotes', () => {
        expect(encodeAngleBrackets('> quote\n<script>a > b</script>', true)).toBe(
            '> quote\n&lt;script&gt;a &gt; b&lt;/script&gt;',
        );
        expect(encodeAngleBrackets('<b>x</b>', false)).toBe('&lt;b&gt;x&lt;/b&gt;');
    });

    it('escapes reasoning delimiters, wraps dialogue quotes safely, and unescapes code entities without greedy bleed', () => {
        expect(escapeReasoningDelimiters('<think>abc</think>', '<think>', '</think>')).toBe(
            '&lt;think&gt;abc&lt;/think&gt;',
        );

        const quoted = wrapQuotedText(
            '<a href="https://example.com">link</a> "Hello" `code "stay"` 「こんにちは」',
            false,
        );
        expect(quoted).toBe(
            '<a href="https://example.com">link</a> <q>"Hello"</q> `code "stay"` <q>「こんにちは」</q>',
        );

        // Regression test: &amp; between two <code> spans on the same line must stay escaped!
        const html = '<code>a &amp; b</code> Tom &amp; Jerry <code>c &amp; d</code>';
        expect(unescapeCodeBlockEntities(html)).toBe('<code>a & b</code> Tom &amp; Jerry <code>c & d</code>');

        expect(stripCharacterNamePrefix('Alice: hello\nAlice: again', 'Alice')).toBe(' hello\n again');
    });

    it('migrates legacy media fields to arrays and resolves display/index safely', () => {
        const mes: { extra: Record<string, unknown> } = {
            extra: {
                file: 'doc.txt',
                image_swipes: ['img1.png', 'img2.png'],
                image: 'img2.png',
                video: 'clip.mp4',
            },
        };

        ensureMessageMediaArray(mes);
        expect(mes.extra.files).toEqual(['doc.txt']);
        expect(mes.extra.media).toEqual([
            { type: 'image', url: 'img1.png' },
            { type: 'image', url: 'img2.png' },
            { type: 'video', url: 'clip.mp4' },
        ]);
        expect(resolveMediaDisplay(mes)).toBe('gallery');
        expect(resolveMediaIndex(mes)).toBe(1);
        expect(resolveMediaIndex({ extra: { media: [], media_index: 99 } })).toBe(0);
    });

    it('formats generation timers with TTFT, reasoning duration, and token rate', () => {
        const res = formatGenerationTimerDisplay(2.5, '10:00:00', '10:00:02', 100, 500, 250);
        expect(res.timerValue).toBe('2.5s');
        expect(res.timerTitle).toContain('Time to first token: 0.25 seconds');
        expect(res.timerTitle).toContain('Time to think: 0.5 seconds');
        expect(res.timerTitle).toContain('Token rate: 40.000 t/s');

        expect(formatGenerationTimerDisplay(-1, 'a', 'b').timerValue).toBe('');
    });
});
