/**
 * Strictly typed World Info scanning buffer, timed-effects tracker, decorator parser,
 * and inclusion-group resolver.
 * Pure, DOM-free core engine extracted from `src/client/scripts/world-info.ts`.
 */

import { matchWorldInfoKey, WORLD_INFO_LOGIC } from './world-info-matcher.js';

export const DEFAULT_WEIGHT = 100;
export const MAX_SCAN_DEPTH = 1000;
export const KNOWN_DECORATORS = ['@@activate', '@@dont_activate'] as const;

export const SCAN_STATE = {
    NONE: 0,
    INITIAL: 1,
    RECURSION: 2,
    MIN_ACTIVATIONS: 3,
} as const;

export type ScanState = (typeof SCAN_STATE)[keyof typeof SCAN_STATE];

export type TimedEffectType = 'sticky' | 'cooldown' | 'delay';

export interface WIGlobalScanData {
    trigger: string;
    personaDescription: string;
    characterDescription: string;
    characterPersonality: string;
    characterDepthPrompt: string;
    scenario: string;
    creatorNotes: string;
}

export interface WIScanEntry {
    uid: number | string;
    world?: string;
    hash?: number;
    order?: number;
    scanDepth?: number | null;
    caseSensitive?: boolean | null;
    matchWholeWords?: boolean | null;
    useGroupScoring?: boolean | null;
    matchPersonaDescription?: boolean;
    matchCharacterDescription?: boolean;
    matchCharacterPersonality?: boolean;
    matchCharacterDepthPrompt?: boolean;
    matchScenario?: boolean;
    matchCreatorNotes?: boolean;
    key?: string[];
    keysecondary?: string[];
    selectiveLogic?: number;
    sticky?: number;
    cooldown?: number;
    delay?: number;
    group?: string;
    groupOverride?: boolean;
    groupWeight?: number;
    decorators?: string[];
    content?: string;
}

export interface WITimedEffect {
    hash: number | undefined;
    start: number;
    end: number;
    protected: boolean;
}

export interface TimedWorldInfoBucket {
    sticky: Record<string, WITimedEffect>;
    cooldown: Record<string, WITimedEffect>;
}

export interface TimedWorldInfoMetadataHost {
    timedWorldInfo?: {
        sticky?: Record<string, unknown>;
        cooldown?: Record<string, unknown>;
        [key: string]: unknown;
    };
}

export interface WorldInfoBufferOptions {
    getBaseDepth: () => number;
    getCaseSensitive: () => boolean;
    getMatchWholeWords: () => boolean;
}

export interface WorldInfoInclusionGroupOptions {
    useGroupScoring: boolean;
    comparePriority?: (a: WIScanEntry, b: WIScanEntry) => number;
    random?: () => number;
}

export const defaultGlobalScanData: Readonly<WIGlobalScanData> = Object.freeze({
    trigger: 'normal',
    personaDescription: '',
    characterDescription: '',
    characterPersonality: '',
    characterDepthPrompt: '',
    scenario: '',
    creatorNotes: '',
});

function isKnownDecorator(line: string): boolean {
    const normalized = line.startsWith('@@@') ? line.substring(1) : line;
    return KNOWN_DECORATORS.some((known) => normalized.startsWith(known));
}

/**
 * Extracts leading `@@` / `@@@` decorators from a World Info entry content string.
 */
export function parseWorldInfoDecorators(content: string): [string[], string] {
    if (!content.startsWith('@@')) {
        return [[], content];
    }

    let newContent = content;
    const lines = content.split('\n');
    const decorators: string[] = [];
    let fallbacked = false;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? '';
        if (line.startsWith('@@')) {
            if (line.startsWith('@@@') && !fallbacked) {
                continue;
            }
            if (isKnownDecorator(line)) {
                decorators.push(line.startsWith('@@@') ? line.substring(1) : line);
                fallbacked = false;
            } else {
                fallbacked = true;
            }
        } else {
            newContent = lines.slice(i).join('\n');
            break;
        }
    }

    return [decorators, newContent];
}

/**
 * Scanning buffer for a single World Info evaluation pass.
 * Caches depth slices, composite haystacks (depth + global scan bitmask + recursion/injections),
 * and lazily lowercased strings to avoid O(N * D) repeated allocations during large lorebook scans.
 */
export class WorldInfoBuffer {
    static externalActivations = new Map<string, WIScanEntry>();

    readonly #globalScanData: WIGlobalScanData;
    readonly #options: WorldInfoBufferOptions;
    readonly #depthBuffer: string[] = [];
    readonly #recurseBuffer: string[] = [];
    readonly #injectBuffer: string[] = [];
    readonly #depthSliceCache = new Map<number, string>();
    readonly #haystackCache = new Map<string, { raw: string; lower: string | null }>();
    readonly #fallbackLowerCache = new Map<string, string>();
    #lastHaystack: { raw: string; lower: string | null } | null = null;
    #joinedInject: string | null = null;
    #joinedRecurse: string | null = null;
    #skew = 0;
    readonly #startDepth = 0;

    constructor(
        messages: string[],
        globalScanData: WIGlobalScanData = defaultGlobalScanData,
        options: WorldInfoBufferOptions = {
            getBaseDepth: () => 2,
            getCaseSensitive: () => false,
            getMatchWholeWords: () => false,
        },
    ) {
        this.#globalScanData = globalScanData;
        this.#options = options;
        this.#initDepthBuffer(messages);
    }

    #initDepthBuffer(messages: string[]): void {
        for (let depth = 0; depth < MAX_SCAN_DEPTH; depth++) {
            const msg = messages[depth];
            if (msg) {
                this.#depthBuffer[depth] = msg.trim();
            }
            if (depth === messages.length - 1) {
                break;
            }
        }
    }

    #getLowerHaystack(haystack: string): string {
        if (!haystack) {
            return '';
        }

        if (this.#lastHaystack && haystack === this.#lastHaystack.raw) {
            if (this.#lastHaystack.lower === null) {
                this.#lastHaystack.lower = haystack.toLowerCase();
            }
            return this.#lastHaystack.lower;
        }

        let lower = this.#fallbackLowerCache.get(haystack);
        if (lower === undefined) {
            lower = haystack.toLowerCase();
            this.#fallbackLowerCache.set(haystack, lower);
        }
        return lower;
    }

    get(entry: WIScanEntry, scanState: number): string {
        let depth = entry.scanDepth ?? this.getDepth();
        if (depth <= this.#startDepth) {
            return '';
        }

        if (depth < 0) {
            console.error(`[WI] Invalid WI scan depth ${depth}. Must be >= 0`);
            return '';
        }

        if (depth > MAX_SCAN_DEPTH) {
            console.warn(`[WI] Invalid WI scan depth ${depth}. Truncating to ${MAX_SCAN_DEPTH}`);
            depth = MAX_SCAN_DEPTH;
        }

        const effectiveDepth = Math.min(depth, this.#depthBuffer.length);
        const globalScan = this.#globalScanData;
        const globalMask =
            (entry.matchPersonaDescription && globalScan.personaDescription ? 1 : 0) |
            (entry.matchCharacterDescription && globalScan.characterDescription ? 2 : 0) |
            (entry.matchCharacterPersonality && globalScan.characterPersonality ? 4 : 0) |
            (entry.matchCharacterDepthPrompt && globalScan.characterDepthPrompt ? 8 : 0) |
            (entry.matchScenario && globalScan.scenario ? 16 : 0) |
            (entry.matchCreatorNotes && globalScan.creatorNotes ? 32 : 0);
        const includeRecurse = this.#recurseBuffer.length > 0 && scanState !== SCAN_STATE.MIN_ACTIVATIONS;
        const cacheKey = `${effectiveDepth}:${globalMask}:${includeRecurse ? 1 : 0}`;

        let cached = this.#haystackCache.get(cacheKey);
        if (!cached) {
            const matcher = '\x01';
            const joiner = `\n${matcher}`;

            let result = this.#depthSliceCache.get(effectiveDepth);
            if (result === undefined) {
                result = matcher + this.#depthBuffer.slice(this.#startDepth, effectiveDepth).join(joiner);
                this.#depthSliceCache.set(effectiveDepth, result);
            }

            if (globalMask & 1) {
                result += joiner + globalScan.personaDescription;
            }
            if (globalMask & 2) {
                result += joiner + globalScan.characterDescription;
            }
            if (globalMask & 4) {
                result += joiner + globalScan.characterPersonality;
            }
            if (globalMask & 8) {
                result += joiner + globalScan.characterDepthPrompt;
            }
            if (globalMask & 16) {
                result += joiner + globalScan.scenario;
            }
            if (globalMask & 32) {
                result += joiner + globalScan.creatorNotes;
            }

            if (this.#injectBuffer.length > 0) {
                if (this.#joinedInject === null) {
                    this.#joinedInject = joiner + this.#injectBuffer.join(joiner);
                }
                result += this.#joinedInject;
            }

            if (includeRecurse) {
                if (this.#joinedRecurse === null) {
                    this.#joinedRecurse = joiner + this.#recurseBuffer.join(joiner);
                }
                result += this.#joinedRecurse;
            }

            cached = { raw: result, lower: null };
            this.#haystackCache.set(cacheKey, cached);
        }

        this.#lastHaystack = cached;
        return cached.raw;
    }

    matchKeys(haystack: string, needle: string, entry: WIScanEntry): boolean {
        return matchWorldInfoKey(
            haystack,
            needle,
            {
                caseSensitive: Boolean(entry.caseSensitive ?? this.#options.getCaseSensitive()),
                matchWholeWords: Boolean(entry.matchWholeWords ?? this.#options.getMatchWholeWords()),
            },
            (text) => this.#getLowerHaystack(text),
        );
    }

    addRecurse(message: string): void {
        this.#recurseBuffer.push(message);
        this.#joinedRecurse = null;
        this.#haystackCache.clear();
        this.#lastHaystack = null;
    }

    addInject(message: string): void {
        this.#injectBuffer.push(message);
        this.#joinedInject = null;
        this.#haystackCache.clear();
        this.#lastHaystack = null;
    }

    hasRecurse(): boolean {
        return this.#recurseBuffer.length > 0;
    }

    advanceScan(): void {
        this.#skew++;
    }

    getDepth(): number {
        return this.#options.getBaseDepth() + this.#skew;
    }

    getExternallyActivated(entry: WIScanEntry): WIScanEntry | undefined {
        return WorldInfoBuffer.externalActivations.get(`${entry.world}.${entry.uid}`);
    }

    resetExternalEffects(): void {
        WorldInfoBuffer.externalActivations = new Map();
    }

    getScore(entry: WIScanEntry, scanState: number): number {
        const bufferState = this.get(entry, scanState);
        let numberOfPrimaryKeys = 0;
        let numberOfSecondaryKeys = 0;
        let primaryScore = 0;
        let secondaryScore = 0;

        if (Array.isArray(entry.key)) {
            numberOfPrimaryKeys = entry.key.length;
            for (const key of entry.key) {
                if (this.matchKeys(bufferState, key, entry)) {
                    primaryScore++;
                }
            }
        }

        if (Array.isArray(entry.keysecondary)) {
            numberOfSecondaryKeys = entry.keysecondary.length;
            for (const key of entry.keysecondary) {
                if (this.matchKeys(bufferState, key, entry)) {
                    secondaryScore++;
                }
            }
        }

        if (!numberOfPrimaryKeys) {
            return 0;
        }

        if (numberOfSecondaryKeys > 0) {
            switch (entry.selectiveLogic) {
                case WORLD_INFO_LOGIC.AND_ANY:
                    return primaryScore + secondaryScore;
                case WORLD_INFO_LOGIC.AND_ALL:
                    return secondaryScore === numberOfSecondaryKeys ? primaryScore + secondaryScore : primaryScore;
                default:
                    break;
            }
        }

        return primaryScore;
    }
}

/**
 * Timed-effects state manager (`sticky`, `cooldown`, `delay`) for World Info entries.
 * Indexes entries by hash and tracks active effect hashes in Sets for O(1) lookup.
 */
export class WorldInfoTimedEffects {
    readonly #chat: string[];
    readonly #entries: WIScanEntry[];
    readonly #entriesByHash = new Map<string, WIScanEntry>();
    readonly #metadata: TimedWorldInfoBucket;
    readonly #isDryRun: boolean;
    readonly #buffer: Record<TimedEffectType, WIScanEntry[]> = {
        sticky: [],
        cooldown: [],
        delay: [],
    };
    readonly #activeHashes: Record<TimedEffectType, Set<number | undefined>> = {
        sticky: new Set(),
        cooldown: new Set(),
        delay: new Set(),
    };

    constructor(chat: string[], entries: WIScanEntry[], metadataHost: TimedWorldInfoMetadataHost, isDryRun = false) {
        this.#chat = chat;
        this.#entries = entries;
        this.#isDryRun = isDryRun;
        this.#metadata = this.#ensureMetadata(metadataHost);

        for (const entry of entries) {
            const hashKey = String(entry.hash);
            if (!this.#entriesByHash.has(hashKey)) {
                this.#entriesByHash.set(hashKey, entry);
            }
        }
    }

    #ensureMetadata(host: TimedWorldInfoMetadataHost): TimedWorldInfoBucket {
        if (!host.timedWorldInfo || typeof host.timedWorldInfo !== 'object') {
            host.timedWorldInfo = {};
        }

        for (const type of ['sticky', 'cooldown'] as const) {
            const rawBucket = host.timedWorldInfo[type];
            if (!rawBucket || typeof rawBucket !== 'object') {
                host.timedWorldInfo[type] = {};
            } else {
                for (const [key, value] of Object.entries(rawBucket)) {
                    if (!value || typeof value !== 'object') {
                        delete rawBucket[key];
                    }
                }
            }
        }

        return host.timedWorldInfo as unknown as TimedWorldInfoBucket;
    }

    #getEntryKey(entry: WIScanEntry): string {
        return `${entry.world}.${entry.uid}`;
    }

    #getEntryTimedEffect(type: TimedEffectType, entry: WIScanEntry, isProtected: boolean): WITimedEffect {
        return {
            hash: entry.hash,
            start: this.#chat.length,
            end: this.#chat.length + Number(entry[type]),
            protected: Boolean(isProtected),
        };
    }

    #recordActive(type: TimedEffectType, entry: WIScanEntry): void {
        this.#buffer[type].push(entry);
        this.#activeHashes[type].add(entry.hash);
    }

    #onStickyEnded(entry: WIScanEntry): void {
        if (!entry.cooldown) {
            return;
        }

        const key = this.#getEntryKey(entry);
        const effect = this.#getEntryTimedEffect('cooldown', entry, true);
        this.#metadata.cooldown[key] = effect;
        console.log(
            `[WI] Adding cooldown entry ${key} on ended sticky: start=${effect.start}, end=${effect.end}, protected=${effect.protected}`,
        );
        this.#recordActive('cooldown', entry);
    }

    #checkTimedEffectOfType(type: 'sticky' | 'cooldown', onEnded: (entry: WIScanEntry) => void): void {
        const bucket = this.#metadata[type];
        const effects = Object.entries(bucket);

        for (const [key, value] of effects) {
            console.log(`[WI] Processing ${type} entry ${key}`, value);
            const entry = this.#entriesByHash.get(String(value.hash));

            if (this.#chat.length <= Number(value.start) && !value.protected) {
                console.log(`[WI] Removing ${type} entry ${key} from timedWorldInfo: chat not advanced`, value);
                delete bucket[key];
                continue;
            }

            if (!entry) {
                if (this.#chat.length >= Number(value.end)) {
                    console.log(
                        `[WI] Removing ${type} entry from timedWorldInfo: entry not found and interval passed`,
                        entry,
                    );
                    delete bucket[key];
                }
                continue;
            }

            if (!entry[type]) {
                console.log(`[WI] Removing ${type} entry from timedWorldInfo: entry not ${type}`, entry);
                delete bucket[key];
                continue;
            }

            if (this.#chat.length >= Number(value.end)) {
                console.log(`[WI] Removing ${type} entry from timedWorldInfo: ${type} interval passed`, entry);
                delete bucket[key];
                onEnded(entry);
                continue;
            }

            this.#recordActive(type, entry);
            console.log(`[WI] Timed effect "${type}" applied to entry`, entry);
        }
    }

    #checkDelayEffect(): void {
        for (const entry of this.#entries) {
            if (!entry.delay) {
                continue;
            }

            if (this.#chat.length < entry.delay) {
                this.#recordActive('delay', entry);
                console.log('[WI] Timed effect "delay" applied to entry', entry);
            }
        }
    }

    checkTimedEffects(): void {
        if (!this.#isDryRun) {
            this.#checkTimedEffectOfType('sticky', (entry) => this.#onStickyEnded(entry));
            this.#checkTimedEffectOfType('cooldown', (entry) => {
                console.debug('[WI] Cooldown ended for entry', entry.uid);
            });
        }
        this.#checkDelayEffect();
    }

    getEffectMetadata(type: string, entry: WIScanEntry): WITimedEffect | null | undefined {
        if (!this.isValidEffectType(type) || type === 'delay') {
            return null;
        }

        const key = this.#getEntryKey(entry);
        return this.#metadata[type][key];
    }

    #setTimedEffectOfType(type: 'sticky' | 'cooldown', entry: WIScanEntry): void {
        if (!entry[type]) {
            return;
        }

        const key = this.#getEntryKey(entry);
        if (!this.#metadata[type][key]) {
            const effect = this.#getEntryTimedEffect(type, entry, false);
            this.#metadata[type][key] = effect;
            console.log(
                `[WI] Adding ${type} entry ${key}: start=${effect.start}, end=${effect.end}, protected=${effect.protected}`,
            );
        }
    }

    setTimedEffects(activatedEntries: Iterable<WIScanEntry>): void {
        if (this.#isDryRun) {
            return;
        }
        for (const entry of activatedEntries) {
            this.#setTimedEffectOfType('sticky', entry);
            this.#setTimedEffectOfType('cooldown', entry);
        }
    }

    setTimedEffect(type: string, entry: WIScanEntry, newState: boolean): void {
        if (!this.isValidEffectType(type)) {
            return;
        }
        if (this.#isDryRun && type !== 'delay') {
            return;
        }
        if (type === 'delay') {
            return;
        }

        const key = this.#getEntryKey(entry);
        delete this.#metadata[type][key];

        if (newState) {
            const effect = this.#getEntryTimedEffect(type, entry, false);
            this.#metadata[type][key] = effect;
            console.log(
                `[WI] Adding ${type} entry ${key}: start=${effect.start}, end=${effect.end}, protected=${effect.protected}`,
            );
        }
    }

    isValidEffectType(type: string): type is TimedEffectType {
        if (typeof type !== 'string') {
            return false;
        }
        const normalized = type.trim().toLowerCase();
        return normalized === 'sticky' || normalized === 'cooldown' || normalized === 'delay';
    }

    isEffectActive(type: string, entry: WIScanEntry): boolean {
        if (!this.isValidEffectType(type)) {
            return false;
        }

        return this.#activeHashes[type].has(entry.hash);
    }

    cleanUp(): void {
        for (const type of ['sticky', 'cooldown', 'delay'] as const) {
            this.#buffer[type].length = 0;
            this.#activeHashes[type].clear();
        }
    }
}

function defaultComparePriority(a: WIScanEntry, b: WIScanEntry): number {
    return (b.order ?? 0) - (a.order ?? 0);
}

/**
 * Resolves World Info inclusion groups in place on `newEntries`:
 * 1) Sticky entries win over non-sticky entries; cooldown/delayed entries are evicted.
 * 2) When group scoring is enabled, lower-scoring entries are removed.
 * 3) Previously activated groups deactivate remaining entries; `groupOverride` breaks ties by order;
 *    otherwise weighted random selection picks one winner.
 * Safely guards against double removal when an entry belongs to multiple groups.
 */
export function filterWorldInfoInclusionGroups<T extends WIScanEntry>(
    newEntries: T[],
    allActivatedEntries: Map<string, T>,
    buffer: Pick<WorldInfoBuffer, 'getScore'>,
    scanState: number,
    timedEffects: Pick<WorldInfoTimedEffects, 'isEffectActive'>,
    options: WorldInfoInclusionGroupOptions,
): void {
    console.debug('[WI] --- INCLUSION GROUP CHECKS ---');

    const grouped: Record<string, T[]> = {};
    for (const item of newEntries) {
        if (!item.group) {
            continue;
        }
        for (const groupName of item.group.split(/,\s*/)) {
            if (!groupName) {
                continue;
            }
            const bucket = grouped[groupName];
            if (bucket) {
                bucket.push(item);
            } else {
                grouped[groupName] = [item];
            }
        }
    }

    const groupEntries = Object.entries(grouped);
    if (groupEntries.length === 0) {
        console.debug('[WI] No inclusion groups found');
        return;
    }

    const removeEntry = (entry: T): void => {
        const index = newEntries.indexOf(entry);
        if (index !== -1) {
            newEntries.splice(index, 1);
        }
    };

    const removeAllBut = (group: T[], chosen: T | null, logging = true): void => {
        for (const entry of group) {
            if (entry === chosen) {
                continue;
            }
            if (logging) {
                console.debug(
                    `[WI] Entry ${entry.uid}`,
                    `removed as loser from inclusion group '${entry.group ?? ''}'`,
                    entry,
                );
            }
            removeEntry(entry);
        }
    };

    // Pass 1: timed effects (sticky winners + cooldown/delay eviction)
    const hasStickyMap = new Map<string, boolean>();
    for (const [key, group] of groupEntries) {
        hasStickyMap.set(key, false);

        const stickyEntries = group.filter((entry) => timedEffects.isEffectActive('sticky', entry));
        if (stickyEntries.length > 0) {
            const stickySet = new Set(stickyEntries);
            for (const entry of group) {
                if (stickySet.has(entry)) {
                    continue;
                }
                console.debug(
                    `[WI] Entry ${entry.uid}`,
                    `removed as a non-sticky loser from inclusion group '${key}'`,
                    entry,
                );
                removeEntry(entry);
            }
            hasStickyMap.set(key, true);
        }

        const cooldownEntries = group.filter((entry) => timedEffects.isEffectActive('cooldown', entry));
        if (cooldownEntries.length > 0) {
            console.debug(
                `[WI] Inclusion group '${key}' has entries on cooldown. They will be removed.`,
                cooldownEntries,
            );
            for (const entry of cooldownEntries) {
                removeEntry(entry);
            }
        }

        const delayEntries = group.filter((entry) => timedEffects.isEffectActive('delay', entry));
        if (delayEntries.length > 0) {
            console.debug(`[WI] Inclusion group '${key}' has entries with delay. They will be removed.`, delayEntries);
            for (const entry of delayEntries) {
                removeEntry(entry);
            }
        }
    }

    // Pass 2: group scoring
    for (const [key, group] of groupEntries) {
        if (!options.useGroupScoring && !group.some((entry) => entry.useGroupScoring)) {
            console.debug(`[WI] Skipping group scoring for group '${key}'`);
            continue;
        }

        if (hasStickyMap.get(key)) {
            console.debug(`[WI] Skipping group scoring check, group '${key}' has sticky entries`);
            continue;
        }

        const scores = group.map((entry) => buffer.getScore(entry, scanState));
        const maxScore = Math.max(...scores);
        console.debug(`[WI] Group '${key}' max score:`, maxScore);

        for (let i = 0; i < group.length; i++) {
            const entry = group[i];
            if (!entry) {
                continue;
            }
            const isScored = entry.useGroupScoring ?? options.useGroupScoring;
            if (!isScored) {
                continue;
            }
            if ((scores[i] ?? 0) < maxScore) {
                console.debug(`[WI] Entry ${entry.uid}`, `removed as score loser from inclusion group '${key}'`, entry);
                removeEntry(entry);
                group.splice(i, 1);
                scores.splice(i, 1);
                i--;
            }
        }
    }

    // Pass 3: prior activation check, groupOverride priority, and weighted random tie-break
    const activatedGroups = new Set<string>();
    for (const activated of allActivatedEntries.values()) {
        if (activated.group) {
            activatedGroups.add(activated.group);
        }
    }

    const comparePriority = options.comparePriority ?? defaultComparePriority;
    const random = options.random ?? Math.random;

    for (const [key, group] of groupEntries) {
        console.debug(`[WI] Checking inclusion group '${key}' with ${group.length} entries`, group);

        if (hasStickyMap.get(key)) {
            console.debug(`[WI] Skipping inclusion group check, group '${key}' has sticky entries`);
            continue;
        }

        if (activatedGroups.has(key)) {
            console.debug(`[WI] Skipping inclusion group check, group '${key}' was already activated`);
            removeAllBut(group, null, false);
            continue;
        }

        if (group.length <= 1) {
            console.debug('[WI] Skipping inclusion group check, only one entry');
            continue;
        }

        const prios = group.filter((entry) => entry.groupOverride).toSorted(comparePriority);
        if (prios.length > 0) {
            const prioWinner = prios[0] ?? null;
            console.debug(
                `[WI] Entry ${prioWinner?.uid}`,
                `activated as prio winner from inclusion group '${key}'`,
                prioWinner,
            );
            removeAllBut(group, prioWinner);
            continue;
        }

        const totalWeight = group.reduce((acc, item) => acc + (item.groupWeight ?? DEFAULT_WEIGHT), 0);
        const rollValue = random() * totalWeight;
        let currentWeight = 0;
        let winner: T | null = null;

        for (const entry of group) {
            currentWeight += entry.groupWeight ?? DEFAULT_WEIGHT;
            if (rollValue <= currentWeight) {
                console.debug(
                    `[WI] Entry ${entry.uid}`,
                    `activated as roll winner from inclusion group '${key}'`,
                    entry,
                );
                winner = entry;
                break;
            }
        }

        if (!winner) {
            console.debug(`[WI] Failed to activate inclusion group '${key}', no winner found`);
            continue;
        }

        removeAllBut(group, winner);
    }
}
