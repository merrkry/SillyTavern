import { LruCache } from './lru-cache.js';

export const DEFAULT_BYTES_PER_TOKEN = 3.35;
export const DEFAULT_MAX_TOKEN_CACHE_ENTRIES = 5000;

const sharedTextEncoder = new TextEncoder();

/**
 * Estimates the token count for a string based on UTF-8 byte length.
 */
export function guesstimateTokenCount(str: string, bytesPerToken = DEFAULT_BYTES_PER_TOKEN): number {
    const byteLength = sharedTextEncoder.encode(String(str ?? '')).length;
    return Math.ceil(byteLength / bytesPerToken);
}

/**
 * Bounded LRU token count cache with dirty-flag tracking and backward-compatible
 * hydration for array-of-tuples, flat-object, and legacy nested-chat-object formats.
 */
export class TokenCountCache {
    readonly #cache: LruCache<string, number>;
    #dirty = false;

    constructor(maxEntries = DEFAULT_MAX_TOKEN_CACHE_ENTRIES) {
        this.#cache = new LruCache<string, number>(maxEntries);
    }

    get size(): number {
        return this.#cache.size;
    }

    get dirty(): boolean {
        return this.#dirty;
    }

    markClean(): void {
        this.#dirty = false;
    }

    markDirty(): void {
        this.#dirty = true;
    }

    get(key: string): number | undefined {
        return this.#cache.get(key);
    }

    set(key: string, value: number, markDirty = true): void {
        if (typeof value !== 'number' || Number.isNaN(value)) {
            return;
        }
        const existing = this.#cache.get(key);
        if (existing === value) {
            return;
        }
        this.#cache.set(key, value);
        if (markDirty) {
            this.#dirty = true;
        }
    }

    clear(): void {
        this.#cache.clear();
        this.#dirty = false;
    }

    serialize(): Array<[string, number]> {
        return Array.from(this.#cache.entries());
    }

    hydrate(stored: unknown): void {
        this.#cache.clear();
        if (Array.isArray(stored)) {
            const start = Math.max(0, stored.length - this.#cache.maxSize);
            for (let i = start; i < stored.length; i++) {
                const entry = stored[i];
                if (
                    Array.isArray(entry) &&
                    typeof entry[0] === 'string' &&
                    typeof entry[1] === 'number' &&
                    !Number.isNaN(entry[1])
                ) {
                    this.set(entry[0], entry[1], false);
                }
            }
        } else if (stored && typeof stored === 'object') {
            for (const [key, value] of Object.entries(stored as Record<string, unknown>)) {
                if (typeof value === 'number' && !Number.isNaN(value)) {
                    this.set(key, value, false);
                } else if (value && typeof value === 'object') {
                    for (const [innerKey, innerValue] of Object.entries(value as Record<string, unknown>)) {
                        if (typeof innerValue === 'number' && !Number.isNaN(innerValue)) {
                            this.set(innerKey, innerValue, false);
                        }
                    }
                }
            }
        }
        this.#dirty = false;
    }
}
