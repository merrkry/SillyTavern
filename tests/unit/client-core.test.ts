import { describe, expect, it, vi } from 'vitest';
import { computeRegexScriptsSignature, FormatCache, MessageDepthIndex } from '../../src/client/core/format-cache.js';
import { LruCache } from '../../src/client/core/lru-cache.js';
import { formatting_stage, hook_order, MessageFormatterEngine } from '../../src/client/core/message-formatter.js';
import {
    collectActiveExtensionPromptDepths,
    getMaxExtensionPromptDepth,
    populateInjectionPrompts,
} from '../../src/client/core/prompt-injections.js';
import {
    formatReasoningBlock,
    hasVisibleReasoning,
    parseReasoningBlock,
} from '../../src/client/core/reasoning-parser.js';
import {
    CompiledRegexCache,
    executeRegexScript,
    REGEX_PLACEMENT,
    sanitizeRegexMacroValue,
    shouldRunRegexScript,
} from '../../src/client/core/regex-engine.js';
import {
    calculateSmoothStreamDelay,
    NOT_PRIMARY_SWIPE,
    SseFrameParser,
    splitSmoothStreamPayload,
} from '../../src/client/core/sse-parser.js';
import { decodeCustomStyleTags, encodeCustomStyleTags } from '../../src/client/core/style-tags.js';
import { guesstimateTokenCount, TokenCountCache } from '../../src/client/core/token-cache.js';
import {
    addVariableValue,
    evalBooleanRule,
    isFalseBoolean,
    isTrueBoolean,
    readVariable,
    resolveBooleanOperand,
    writeVariable,
} from '../../src/client/core/variable-store.js';
import {
    evaluateSelectiveLogic,
    isValidDelimitedRegex,
    matchWorldInfoKey,
    parseDelimitedRegex,
    WORLD_INFO_LOGIC,
} from '../../src/client/core/world-info-matcher.js';

describe('LruCache', () => {
    it('rejects non-positive maxSize', () => {
        expect(() => new LruCache(0)).toThrow(RangeError);
        expect(() => new LruCache(-5)).toThrow(RangeError);
        expect(() => new LruCache(1.5)).toThrow(RangeError);
    });

    it('evicts the least recently used entry and refreshes recency on get', () => {
        const cache = new LruCache<string, number | null>(2);
        cache.set('a', 1);
        cache.set('b', null);

        // Accessing 'a' makes 'b' the oldest entry; null values must not count as cache misses
        expect(cache.get('b')).toBeNull();
        expect(cache.get('a')).toBe(1);

        cache.set('c', 3);
        expect(cache.has('b')).toBe(false);
        expect(cache.get('a')).toBe(1);
        expect(cache.get('c')).toBe(3);
        expect(cache.size).toBe(2);
    });
});

describe('world-info-matcher', () => {
    it('parses delimited regexes and returns fresh RegExp clones on parseDelimitedRegex', () => {
        expect(isValidDelimitedRegex('/dragon|wyvern/gi')).toBe(true);
        expect(isValidDelimitedRegex('/unescaped/slash/i')).toBe(false);
        expect(isValidDelimitedRegex('/escaped\\/slash/i')).toBe(true);
        expect(isValidDelimitedRegex('plaintext')).toBe(false);

        const r1 = parseDelimitedRegex('/foo/g');
        const r2 = parseDelimitedRegex('/foo/g');
        expect(r1).toBeInstanceOf(RegExp);
        expect(r2).toBeInstanceOf(RegExp);
        expect(r1).not.toBe(r2);

        if (r1 && r2) {
            r1.lastIndex = 5;
            expect(r2.lastIndex).toBe(0);
        }
    });

    it('matches plaintext keys with caseSensitivity and matchWholeWords options', () => {
        const text = 'The Red Dragonfly flew past the dragon.';

        expect(matchWorldInfoKey(text, 'dragon', { caseSensitive: false, matchWholeWords: true })).toBe(true);
        expect(matchWorldInfoKey(text, 'Dragon', { caseSensitive: true, matchWholeWords: true })).toBe(false);
        expect(matchWorldInfoKey(text, 'Dragon', { caseSensitive: true, matchWholeWords: false })).toBe(true);
        expect(matchWorldInfoKey('Dragonfly only', 'dragon', { caseSensitive: false, matchWholeWords: true })).toBe(
            false,
        );
        expect(matchWorldInfoKey(text, 'red dragonfly', { caseSensitive: false, matchWholeWords: true })).toBe(true);
        expect(
            matchWorldInfoKey(text, '/\\bRed\\s+Dragonfly\\b/', { caseSensitive: false, matchWholeWords: false }),
        ).toBe(true);
    });

    it('evaluates all four selective logic modes accurately', () => {
        const present = new Set(['fire', 'ice']);
        const matcher = (k: string) => present.has(k);

        expect(evaluateSelectiveLogic(WORLD_INFO_LOGIC.AND_ANY, ['earth', 'fire'], matcher)).toBe(true);
        expect(evaluateSelectiveLogic(WORLD_INFO_LOGIC.AND_ANY, ['earth', 'wind'], matcher)).toBe(false);

        expect(evaluateSelectiveLogic(WORLD_INFO_LOGIC.AND_ALL, ['fire', 'ice'], matcher)).toBe(true);
        expect(evaluateSelectiveLogic(WORLD_INFO_LOGIC.AND_ALL, ['fire', 'earth'], matcher)).toBe(false);

        expect(evaluateSelectiveLogic(WORLD_INFO_LOGIC.NOT_ANY, ['earth', 'wind'], matcher)).toBe(true);
        expect(evaluateSelectiveLogic(WORLD_INFO_LOGIC.NOT_ANY, ['earth', 'fire'], matcher)).toBe(false);

        expect(evaluateSelectiveLogic(WORLD_INFO_LOGIC.NOT_ALL, ['fire', 'earth'], matcher)).toBe(true);
        expect(evaluateSelectiveLogic(WORLD_INFO_LOGIC.NOT_ALL, ['fire', 'ice'], matcher)).toBe(false);
    });
});

describe('reasoning-parser', () => {
    const xmlTemplate = { prefix: '<think>', suffix: '</think>', separator: '\n' };

    it('parses strict leading reasoning blocks and optionally trims whitespace', () => {
        const raw = '  <think>\n  step 1\n</think>\n\nFinal answer  ';
        const trimmed = parseReasoningBlock(raw, xmlTemplate, { strict: true, trimSpaces: true });
        expect(trimmed).toEqual({ reasoning: 'step 1', content: 'Final answer' });

        const untrimmed = parseReasoningBlock(raw, xmlTemplate, { strict: true, trimSpaces: false });
        expect(untrimmed).toEqual({ reasoning: '\n  step 1\n', content: '\n\nFinal answer  ' });
    });

    it('respects strict vs non-strict matching when text precedes the prefix', () => {
        const mid = 'Intro <think>inner</think> outro';
        expect(parseReasoningBlock(mid, xmlTemplate, { strict: true, trimSpaces: true })).toEqual({
            reasoning: '',
            content: mid,
        });
        expect(parseReasoningBlock(mid, xmlTemplate, { strict: false, trimSpaces: true })).toEqual({
            reasoning: 'inner',
            content: 'Intro  outro',
        });
    });

    it('formats reasoning blocks and detects visible reasoning content', () => {
        expect(formatReasoningBlock('thought', 'reply', xmlTemplate)).toEqual({
            formatted: '<think>thought</think>\nreply',
            contentOnly: 'reply',
        });
        expect(formatReasoningBlock('', 'reply', xmlTemplate)).toEqual({
            formatted: 'reply',
            contentOnly: 'reply',
        });
        expect(hasVisibleReasoning('  \n\t  ')).toBe(false);
        expect(hasVisibleReasoning('actual thought')).toBe(true);
    });
});

describe('prompt-injections', () => {
    const IN_CHAT = 1;
    const roleTypes = { system: 0, user: 1, assistant: 2 } as const;

    it('collects only active IN_CHAT depths and returns -1 when empty', () => {
        expect(collectActiveExtensionPromptDepths({}, IN_CHAT, 10000)).toEqual([]);
        expect(getMaxExtensionPromptDepth({}, IN_CHAT, 10000)).toBe(-1);

        const prompts = {
            a: { position: IN_CHAT, depth: 4, value: 'note' },
            b: { position: 0, depth: 99, value: 'in-prompt ignored' },
            c: { position: IN_CHAT, depth: 2, value: '' },
            d: { position: IN_CHAT, depth: 1, value: 'recent' },
            e: { position: IN_CHAT, depth: 50000, value: 'capped' },
        };
        expect(collectActiveExtensionPromptDepths(prompts, IN_CHAT, 10000)).toEqual([1, 4, 10000]);
        expect(getMaxExtensionPromptDepth(prompts, IN_CHAT, 10000)).toBe(10000);
    });

    it('injects PromptManager prompts even when zero extension prompts exist', async () => {
        const getExt = vi.fn().mockResolvedValue('');
        // Reversed conversation: depth 0 is the latest message ('M2'), depth 1 is 'M1'
        const reversed = [
            { role: 'assistant', content: 'M2' },
            { role: 'user', content: 'M1' },
        ];
        const result = await populateInjectionPrompts(
            [{ role: 'system', content: 'Injected at depth 1', injection_depth: 1, injection_order: 100 }],
            reversed,
            {},
            { maxDepth: 10000, inChatPosition: IN_CHAT, roleTypes, getExtensionPrompt: getExt },
        );

        expect(getExt).not.toHaveBeenCalled();
        expect(result).toEqual([
            { role: 'user', content: 'M1' },
            { role: 'system', content: 'Injected at depth 1', injected: true },
            { role: 'assistant', content: 'M2' },
        ]);
    });

    it('merges PromptManager and extension prompts respecting order and role priority', async () => {
        const getExt = vi.fn(async (depth: number, roleType: number) =>
            depth === 0 && roleType === roleTypes.system ? 'Ext Sys' : '',
        );
        const reversed = [{ role: 'user', content: 'Hello' }];
        const result = await populateInjectionPrompts(
            [
                { role: 'system', content: 'PM Order 100', injection_depth: 0, injection_order: 100 },
                { role: 'user', content: 'PM Order 200', injection_depth: 0, injection_order: 200 },
            ],
            reversed,
            { ext1: { position: IN_CHAT, depth: 0, value: 'Ext Sys', role: roleTypes.system } },
            { maxDepth: 10000, inChatPosition: IN_CHAT, roleTypes, getExtensionPrompt: getExt },
        );

        expect(result).toEqual([
            { role: 'user', content: 'Hello' },
            { role: 'system', content: 'PM Order 100\nExt Sys', injected: true },
            { role: 'user', content: 'PM Order 200', injected: true },
        ]);
    });
});

describe('format-cache and MessageDepthIndex', () => {
    it('computes non-system message depths in O(1) and updates after invalidation', () => {
        const index = new MessageDepthIndex();
        const chat = [
            { is_system: false }, // 0 -> 2 non-system after
            { is_system: true }, // 1 -> undefined (system)
            { is_system: false }, // 2 -> 1 non-system after
            { is_system: false }, // 3 -> 0 non-system after
        ];

        expect(index.getDepth(chat, 0)).toBe(2);
        expect(index.getDepth(chat, 1)).toBeUndefined();
        expect(index.getDepth(chat, 2)).toBe(1);
        expect(index.getDepth(chat, 3)).toBe(0);
        expect(index.getDepth(chat, 99)).toBeUndefined();

        chat[2].is_system = true;
        index.invalidate();
        expect(index.getDepth(chat, 0)).toBe(1);
        expect(index.getDepth(chat, 2)).toBeUndefined();
    });

    it('marks dynamic regex macros as non-cacheable while caching static/name macros', () => {
        const staticSig = computeRegexScriptsSignature(
            [{ findRegex: '/foo/g', replaceString: '{{char}}', placement: [2], markdownOnly: true }],
            2,
            0,
            false,
        );
        expect(staticSig.cacheable).toBe(true);
        expect(staticSig.usesNames).toBe(true);

        const dynamicSig = computeRegexScriptsSignature(
            [{ findRegex: '/foo/g', replaceString: '{{random::a::b}}', placement: [2], markdownOnly: true }],
            2,
            0,
            false,
        );
        expect(dynamicSig.cacheable).toBe(false);

        const fc = new FormatCache(2);
        fc.set('k1', '<p>1</p>');
        fc.set('k2', '<p>2</p>');
        fc.set('k3', '<p>3</p>');
        expect(fc.get('k1')).toBeUndefined();
        expect(fc.get('k3')).toBe('<p>3</p>');
    });
});

describe('TokenCountCache and guesstimateTokenCount', () => {
    it('tracks dirty flag, ignores NaN, and hydrates tuple + legacy nested formats', () => {
        const cache = new TokenCountCache(3);
        expect(cache.dirty).toBe(false);

        cache.set('a', Number.NaN);
        expect(cache.size).toBe(0);
        expect(cache.dirty).toBe(false);

        cache.set('a', 10);
        expect(cache.dirty).toBe(true);
        cache.markClean();

        // Setting the same value does not re-dirty
        cache.set('a', 10);
        expect(cache.dirty).toBe(false);

        cache.hydrate({
            chat1: { k1: 5, k2: 6 },
            k3: 7,
            k4: 8,
        });
        expect(cache.dirty).toBe(false);
        expect(cache.size).toBe(3);
        expect(cache.get('k1')).toBeUndefined();
        expect(cache.get('k4')).toBe(8);

        const serialized = cache.serialize();
        const restored = new TokenCountCache(3);
        restored.hydrate(serialized);
        expect(restored.get('k4')).toBe(8);
        expect(guesstimateTokenCount('hello world')).toBeGreaterThan(0);
    });
});

describe('regex-engine', () => {
    it('filters scripts by mode, edit flag, placement, and depth bounds', () => {
        const script = {
            findRegex: '/hello/gi',
            placement: [REGEX_PLACEMENT.AI_OUTPUT],
            markdownOnly: true,
            runOnEdit: false,
            minDepth: 1,
            maxDepth: 5,
        };

        expect(shouldRunRegexScript(script, REGEX_PLACEMENT.AI_OUTPUT, { isMarkdown: true, depth: 2 })).toBe(true);
        expect(shouldRunRegexScript(script, REGEX_PLACEMENT.AI_OUTPUT, { isMarkdown: false, depth: 2 })).toBe(false);
        expect(
            shouldRunRegexScript(script, REGEX_PLACEMENT.AI_OUTPUT, { isMarkdown: true, isEdit: true, depth: 2 }),
        ).toBe(false);
        expect(shouldRunRegexScript(script, REGEX_PLACEMENT.AI_OUTPUT, { isMarkdown: true, depth: 0 })).toBe(false);
        expect(shouldRunRegexScript(script, REGEX_PLACEMENT.AI_OUTPUT, { isMarkdown: true, depth: 6 })).toBe(false);
        expect(shouldRunRegexScript(script, REGEX_PLACEMENT.USER_INPUT, { isMarkdown: true, depth: 2 })).toBe(false);
    });

    it('preserves $0 alongside numbered and named capture groups and applies trimStrings', () => {
        const cache = new CompiledRegexCache(16);
        const out = executeRegexScript(
            {
                findRegex: '/\\[(?<tag>\\w+):(\\w+)\\]/g',
                replaceString: '$2|{{match}}|$<tag>',
                trimStrings: ['_'],
            },
            'prefix [hero:a_b] suffix',
            {
                substituteFind: (pattern) => pattern,
                compileRegex: (pattern) => cache.get(pattern),
                substituteTrim: (v) => v,
                substituteReplace: (v) => v,
            },
        );

        expect(out).toBe('prefix ab|[hero:ab]|hero suffix');
        expect(sanitizeRegexMacroValue('a.b\nc$')).toBe('a\\.b\\nc\\$');
    });
});

describe('style-tags', () => {
    it('scopes class selectors, strips @import, blocks external URLs when disabled, and escapes </style>', () => {
        const input =
            '<style>@import url("https://evil.example/a.css"); .card:has(.inner) { color: red; background: url("https://evil.example/bg.png"); }</style>';
        const encoded = encodeCustomStyleTags(input);
        expect(encoded).toContain('<custom-style>');

        const blocked = decodeCustomStyleTags(encoded, { prefix: '.mes_text ', mediaAllowed: false });
        expect(blocked).toContain('.mes_text .custom-card:has(.custom-inner)');
        expect(blocked).toContain('color: red');
        expect(blocked).not.toContain('@import');
        expect(blocked).not.toContain('evil.example');

        const allowed = decodeCustomStyleTags(encoded, { prefix: '.mes_text ', mediaAllowed: true });
        expect(allowed).toContain('evil.example/bg.png');

        const breakoutInput = `<custom-style>${encodeURIComponent('.a { content: "</style>"; }')}</custom-style>`;
        const escaped = decodeCustomStyleTags(breakoutInput, { prefix: '.mes_text ', mediaAllowed: false });
        expect(escaped).toContain('<\\/style>');
    });
});

describe('sse-parser', () => {
    it('parses chunked CRLF/LF SSE frames, ignores comment lines, and tracks lastEventId', () => {
        const parser = new SseFrameParser();
        const firstBatch = parser.push(
            ': OPENROUTER PROCESSING\r\n:data:ignored\r\nid: 42\r\nevent: delta\r\ndata: line1\r\ndata: line2\r\n\r\ndata: partial',
        );
        expect(firstBatch).toEqual([
            {
                type: 'delta',
                data: 'line1\nline2',
                lastEventId: '42',
            },
        ]);

        const secondBatch = parser.push(' tail\n\n');
        expect(secondBatch).toEqual([
            {
                type: 'message',
                data: 'partial tail',
                lastEventId: '42',
            },
        ]);

        // Trailing buffered frame without final double newline is emitted on flush()
        expect(parser.push('data: final')).toEqual([]);
        expect(parser.flush()).toEqual([
            {
                type: 'message',
                data: 'final',
                lastEventId: '42',
            },
        ]);
    });

    it('splits OpenAI, Claude, and Gemini payloads per character without mutating the input', () => {
        const openaiPayload = {
            id: 'cmpl-1',
            choices: [{ index: 0, delta: { reasoning_content: 'hi', content: '!' } }],
        };
        const openaiChunks = [...splitSmoothStreamPayload(openaiPayload)];
        expect(openaiChunks.map((c) => c.chunk)).toEqual(['h', 'i']);
        expect(openaiChunks.every((c) => c.reasoning === true)).toBe(true);
        const firstChoices = openaiChunks[0]?.data.choices as Array<{ delta: { content: string } }> | undefined;
        const secondChoices = openaiChunks[1]?.data.choices as Array<{ delta: { content: string } }> | undefined;
        expect(firstChoices?.[0]?.delta.content).toBe('');
        expect(secondChoices?.[0]?.delta.content).toBe('!');
        expect(openaiPayload.choices[0]?.delta.reasoning_content).toBe('hi');

        const geminiPayload = {
            candidates: [
                {
                    index: 0,
                    content: {
                        parts: [
                            { text: 'ab', thought: true },
                            { text: 'c', thought: false },
                        ],
                    },
                },
            ],
        };
        const geminiChunks = [...splitSmoothStreamPayload(geminiPayload)];
        expect(geminiChunks.map((c) => ({ chunk: c.chunk, reasoning: c.reasoning }))).toEqual([
            { chunk: 'a', reasoning: true },
            { chunk: 'b\n\n', reasoning: true },
            { chunk: 'c', reasoning: false },
        ]);
        expect(geminiPayload.candidates[0]?.content.parts[0]?.text).toBe('ab');

        // Non-primary OpenAI swipe throws with NOT_PRIMARY_SWIPE cause
        let caughtCause: unknown;
        try {
            Array.from(splitSmoothStreamPayload({ choices: [{ index: 1, delta: { content: 'x' } }] }));
        } catch (error) {
            caughtCause = error instanceof Error ? error.cause : undefined;
        }
        expect(caughtCause).toBe(NOT_PRIMARY_SWIPE);

        expect(calculateSmoothStreamDelay('', 50)).toBe(0);
        expect(calculateSmoothStreamDelay('.', 50)).toBeGreaterThan(calculateSmoothStreamDelay('a', 50));
    });
});

describe('variable-store', () => {
    it('reads, writes, indexes, and adds numeric, string, and JSON array variables', () => {
        const store: Record<string, unknown> = {};
        writeVariable(store, 'count', '10');
        expect(readVariable(store, 'count')).toBe(10);

        expect(addVariableValue(store, 'count', '5')).toEqual({ value: 15, updated: true });
        expect(readVariable(store, 'count')).toBe(15);

        writeVariable(store, 'bag', 'apple', { index: 0 });
        expect(readVariable(store, 'bag', { index: 0 })).toBe('apple');
        expect(addVariableValue(store, 'bag', 'banana')).toEqual({
            value: ['apple', 'banana'],
            updated: true,
        });

        writeVariable(store, 'obj', '42', { index: 'score', as: 'number' }, (v, type) =>
            type === 'number' ? Number(v) : v,
        );
        expect(readVariable(store, 'obj', { index: 'score' })).toBe(42);
    });

    it('resolves boolean operands and evaluates unary, numeric, and string rules', () => {
        const lookup = {
            hasScope: (k: string) => k === 'scoped',
            getScope: () => 20,
            hasLocal: (k: string) => k === 'localFlag',
            getLocal: () => 'on',
            hasGlobal: (k: string) => k === 'globalText',
            getGlobal: () => 'Hello World',
        };

        expect(resolveBooleanOperand('42', lookup)).toBe(42);
        expect(resolveBooleanOperand('scoped', lookup)).toBe(20);
        expect(resolveBooleanOperand('localFlag', lookup)).toBe('on');
        expect(resolveBooleanOperand('globalText', lookup)).toBe('Hello World');
        expect(resolveBooleanOperand('literal', lookup)).toBe('literal');

        expect(isTrueBoolean('TRUE')).toBe(true);
        expect(isFalseBoolean('Off')).toBe(true);
        expect(evalBooleanRule(undefined, 'on', undefined)).toBe(true);
        expect(evalBooleanRule('not', 'off', undefined)).toBe(true);
        expect(evalBooleanRule('gt', 10, 5)).toBe(true);
        expect(evalBooleanRule('in', 12345, 234)).toBe(true);
        expect(evalBooleanRule('in', 'Hello World', 'world')).toBe(true);
        expect(evalBooleanRule('nin', 'Hello', 'xyz')).toBe(true);
    });
});

describe('MessageFormatterEngine', () => {
    it('maintains stable priority order, isolates hook failures, and freezes context', () => {
        const engine = new MessageFormatterEngine();
        const base = {
            ch_name: 'Alice',
            isSystem: false,
            isUser: false,
            messageId: 1,
            isReasoning: false,
        };

        expect(() => engine.addHook('nope' as unknown as () => string)).toThrow(TypeError);
        expect(() => engine.addHook((async (m: string) => m) as unknown as () => string)).toThrow(TypeError);
        expect(() =>
            engine.addHook((m) => m, { stage: 'invalid' as unknown as typeof formatting_stage.AFTER_MARKDOWN }),
        ).toThrow(RangeError);

        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

        engine.addHook((m) => `${m}[late]`, { stage: formatting_stage.AFTER_REGEX, order: hook_order.LATE });
        engine.addHook(
            (m, ctx) => {
                expect(Object.isFrozen(ctx)).toBe(true);
                expect(ctx.stage).toBe(formatting_stage.AFTER_REGEX);
                return `${m}[early1]`;
            },
            { stage: formatting_stage.AFTER_REGEX, order: hook_order.EARLY },
        );
        engine.addHook((m) => `${m}[early2]`, { stage: formatting_stage.AFTER_REGEX, order: hook_order.EARLY });
        engine.addHook(
            () => {
                throw new Error('boom');
            },
            { stage: formatting_stage.AFTER_REGEX, order: hook_order.NORMAL },
        );
        engine.addHook((() => 123) as unknown as () => string, {
            stage: formatting_stage.AFTER_REGEX,
            order: hook_order.NORMAL,
        });

        const output = engine.runStage(formatting_stage.AFTER_REGEX, 'msg', base);
        expect(output).toBe('msg[early1][early2][late]');
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(errSpy).toHaveBeenCalledTimes(1);

        warnSpy.mockRestore();
        errSpy.mockRestore();
    });
});
