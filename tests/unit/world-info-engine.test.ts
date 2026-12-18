import { describe, expect, it } from 'vitest';
import {
    defaultGlobalScanData,
    filterWorldInfoInclusionGroups,
    parseWorldInfoDecorators,
    SCAN_STATE,
    type TimedWorldInfoMetadataHost,
    type WIScanEntry,
    WorldInfoBuffer,
    WorldInfoTimedEffects,
} from '../../src/client/core/world-info-engine.js';
import { WORLD_INFO_LOGIC } from '../../src/client/core/world-info-matcher.js';

describe('world-info-engine', () => {
    it('parses known decorators and fallback @@@ lines', () => {
        const [decorators, body] = parseWorldInfoDecorators('@@unknown\n@@@activate\nBody line 1\nBody line 2');
        expect(decorators).toEqual(['@@activate']);
        expect(body).toBe('Body line 1\nBody line 2');

        const [ignoredFallback, body2] = parseWorldInfoDecorators('@@activate\n@@@dont_activate\nHello');
        expect(ignoredFallback).toEqual(['@@activate']);
        expect(body2).toBe('Hello');

        expect(parseWorldInfoDecorators('Plain content')).toEqual([[], 'Plain content']);
    });

    it('scans depth slices, global scan fields, recursion/injections, and scores entries', () => {
        const buffer = new WorldInfoBuffer(
            ['Newest mentions Dragon', 'Older mentions Sword', 'Deepest mentions Relic'],
            {
                ...defaultGlobalScanData,
                characterDescription: 'Guardian of Citadel',
            },
            {
                getBaseDepth: () => 2,
                getCaseSensitive: () => false,
                getMatchWholeWords: () => true,
            },
        );

        const entry: WIScanEntry = {
            uid: 1,
            world: 'main',
            key: ['dragon', 'citadel'],
            keysecondary: ['sword'],
            selectiveLogic: WORLD_INFO_LOGIC.AND_ANY,
            matchCharacterDescription: true,
        };

        const haystack = buffer.get(entry, SCAN_STATE.INITIAL);
        expect(buffer.matchKeys(haystack, 'dragon', entry)).toBe(true);
        expect(buffer.matchKeys(haystack, 'citadel', entry)).toBe(true);
        expect(buffer.matchKeys(haystack, 'relic', entry)).toBe(false);
        expect(buffer.getScore(entry, SCAN_STATE.INITIAL)).toBe(3);

        buffer.addRecurse('Recursed Phoenix');
        expect(buffer.matchKeys(buffer.get(entry, SCAN_STATE.RECURSION), 'phoenix', entry)).toBe(true);
        // MIN_ACTIVATIONS must exclude recursion buffer
        expect(buffer.matchKeys(buffer.get(entry, SCAN_STATE.MIN_ACTIVATIONS), 'phoenix', entry)).toBe(false);

        buffer.advanceScan();
        expect(buffer.matchKeys(buffer.get(entry, SCAN_STATE.INITIAL), 'relic', entry)).toBe(true);
    });

    it('tracks sticky -> cooldown transitions and delay with O(1) hash lookup', () => {
        const metadataHost: TimedWorldInfoMetadataHost = {};
        const entry: WIScanEntry = {
            uid: 7,
            world: 'lore',
            hash: 123456,
            sticky: 2,
            cooldown: 3,
            delay: 2,
        };

        // Message count 1 < delay 2 -> delayed
        const step1 = new WorldInfoTimedEffects(['m1'], [entry], metadataHost, false);
        step1.checkTimedEffects();
        expect(step1.isEffectActive('delay', entry)).toBe(true);
        step1.setTimedEffects([entry]);
        expect(step1.getEffectMetadata('sticky', entry)).toEqual({
            hash: 123456,
            start: 1,
            end: 3,
            protected: false,
        });

        // Message count 2 -> sticky active, no longer delayed
        const step2 = new WorldInfoTimedEffects(['m1', 'm2'], [entry], metadataHost, false);
        step2.checkTimedEffects();
        expect(step2.isEffectActive('delay', entry)).toBe(false);
        expect(step2.isEffectActive('sticky', entry)).toBe(true);

        // Message count 3 -> sticky ends and triggers protected cooldown immediately
        const step3 = new WorldInfoTimedEffects(['m1', 'm2', 'm3'], [entry], metadataHost, false);
        step3.checkTimedEffects();
        expect(step3.isEffectActive('sticky', entry)).toBe(false);
        expect(step3.isEffectActive('cooldown', entry)).toBe(true);
        expect(step3.getEffectMetadata('cooldown', entry)?.protected).toBe(true);
    });

    it('resolves inclusion groups without corrupting unrelated entries on multi-group removal', () => {
        const entryA: WIScanEntry = { uid: 1, world: 'w', hash: 1, group: 'g1, g2', order: 10, key: ['a'] };
        const entryB: WIScanEntry = { uid: 2, world: 'w', hash: 2, group: 'g1', groupOverride: true, order: 50 };
        const entryC: WIScanEntry = { uid: 3, world: 'w', hash: 3, group: 'g2', groupOverride: true, order: 60 };
        const unrelatedTail: WIScanEntry = { uid: 99, world: 'w', hash: 99, order: 1 };

        // entryA loses in g1 (removed) and is also checked in g2 (must NOT splice(-1, 1) unrelatedTail!)
        const newEntries = [entryA, entryB, entryC, unrelatedTail];
        const buffer = new WorldInfoBuffer(['a'], defaultGlobalScanData);
        const timedEffects = new WorldInfoTimedEffects(['a'], newEntries, {}, true);

        filterWorldInfoInclusionGroups(newEntries, new Map(), buffer, SCAN_STATE.INITIAL, timedEffects, {
            useGroupScoring: false,
            random: () => 0.5,
        });

        expect(newEntries.map((e) => e.uid)).toEqual([2, 3, 99]);
    });
});
