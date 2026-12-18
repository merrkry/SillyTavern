import { describe, expect, it } from 'vitest';
import {
    countOccurrences,
    deepMerge,
    escapeHtml,
    escapeRegex,
    extractAllWords,
    formatTime,
    getStringHash,
    getUniqueName,
    humanFileSize,
    incrementString,
    isDataURL,
    isDigitsOnly,
    isSubsetOf,
    isUuid,
    isValidUrl,
    normalizeArray,
    onlyUnique,
    onlyUniqueJson,
    parseStringArray,
    regexFromString,
    sanitizeSelector,
    splitRecursive,
    stringFormat,
    stringToRange,
    trimToEndSentence,
    trimToStartSentence,
} from '../../src/client/core/text-utils.js';

describe('text-utils core', () => {
    it('handles object merge, HTML/regex/selector escaping, and validation helpers', () => {
        expect(deepMerge({ a: { b: 1, c: 2 } }, { a: { c: 3, d: 4 } })).toEqual({ a: { b: 1, c: 3, d: 4 } });
        expect(escapeHtml(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
        expect(sanitizeSelector('foo bar/baz!')).toBe('foo_bar_baz_');
        expect(escapeRegex('a.b+c?')).toBe('a\\.b\\+c\\?');
        expect(isValidUrl('https://example.com')).toBe(true);
        expect(isValidUrl('not a url')).toBe(false);
        expect(isUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
        expect(isUuid('not-a-uuid')).toBe(false);
        expect(isDigitsOnly('12345')).toBe(true);
        expect(isDigitsOnly('12a45')).toBe(false);
        expect(isDataURL('data:image/png;base64,AAAA')).toBe(true);
        expect(isDataURL('https://example.com/a.png')).toBe(false);
    });

    it('parses ranges, deduplicates arrays, hashes deterministically, and formats strings/sizes', () => {
        expect(stringToRange('2-5', 0, 10)).toEqual({ start: 2, end: 5 });
        expect(stringToRange('5-2', 0, 10)).toBeNull();
        expect([1, 2, 1, 3].filter(onlyUnique)).toEqual([1, 2, 3]);
        expect([{ a: 1 }, { a: 2 }, { a: 1 }].filter(onlyUniqueJson)).toEqual([{ a: 1 }, { a: 2 }]);
        expect(normalizeArray([' a ', '', 'a', 'b'])).toEqual(['a', 'b']);
        expect(getStringHash('SillyTavern')).toBe(getStringHash('SillyTavern'));
        expect(getStringHash('SillyTavern')).not.toBe(getStringHash('SillyTavern', 1));
        expect(getUniqueName('Card', (name) => name === 'Card' || name === 'Card (1)')).toBe('Card (2)');
        expect(isSubsetOf([1, 2, 3, 4], [2, 4])).toBe(true);
        expect(incrementString('Copy 9')).toBe('Copy 10');
        expect(stringFormat('Hello {0}, score {1}!', 'Alice', 99)).toBe('Hello Alice, score 99!');
        expect(humanFileSize(1536, false, 1)).toBe('1.5 KiB');
        expect(formatTime(125)).toBe('2:05');
    });

    it('trims sentences, counts occurrences, parses string arrays, splits recursively, and parses regexes', () => {
        expect(trimToEndSentence('Hello world! Trailing fragment')).toBe('Hello world!');
        expect(trimToStartSentence('Leading! Second sentence.')).toBe('Second sentence.');
        expect(trimToStartSentence('Line 1\nLine 2')).toBe('Line 2');
        expect(countOccurrences('ababa', 'aba')).toBe(2);
        expect(countOccurrences('hello', 'l')).toBe(2);
        expect(parseStringArray('["a", 2]')).toEqual(['a', '2']);
        expect(parseStringArray('x, y, , z')).toEqual(['x', 'y', 'z']);
        expect(splitRecursive('Hello world foo bar', 11)).toEqual(['Hello world', 'foo bar']);
        expect(extractAllWords('Hello, World 123!')).toEqual(['hello', 'world', '123']);
        expect(regexFromString('/foo\\d+/gi')?.test('FOO42')).toBe(true);
    });
});
