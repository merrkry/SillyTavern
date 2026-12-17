import bytes from 'bytes';

interface CacheEntry<T> {
    value: T;
    expiry: number;
}

/**
 * Bounded TTL memory cache with LRU eviction on maxEntries overflow.
 */
export class Cache<T = any> {
    private cache = new Map<string, CacheEntry<T>>();
    private readonly ttl: number;
    private readonly maxEntries: number;

    constructor(ttl: number, maxEntries = 10_000) {
        this.ttl = ttl;
        this.maxEntries = maxEntries;
    }

    get(key: string): T | null {
        const entry = this.cache.get(key);
        if (!entry) {
            return null;
        }
        if (entry.expiry > Date.now()) {
            // Refresh recency for LRU
            this.cache.delete(key);
            this.cache.set(key, entry);
            return entry.value;
        }
        this.cache.delete(key);
        return null;
    }

    set(key: string, value: T): void {
        if (this.cache.has(key)) {
            this.cache.delete(key);
        } else if (this.cache.size >= this.maxEntries) {
            const oldestKey = this.cache.keys().next().value;
            if (oldestKey !== undefined) {
                this.cache.delete(oldestKey);
            }
        }
        this.cache.set(key, {
            value,
            expiry: Date.now() + this.ttl,
        });
    }

    remove(key: string): void {
        this.cache.delete(key);
    }

    clear(): void {
        this.cache.clear();
    }

    get size(): number {
        return this.cache.size;
    }
}

/**
 * Memory-bounded O(1) LRU map for string values using Map insertion order.
 */
export class MemoryLimitedMap {
    private readonly maxMemory: number;
    private currentMemory = 0;
    private readonly map = new Map<string, string>();

    constructor(cacheCapacity: string | number) {
        this.maxMemory = typeof cacheCapacity === 'number' ? cacheCapacity : (bytes.parse(cacheCapacity) ?? 0);
    }

    static estimateStringSize(str: string | undefined): number {
        return str ? str.length * 2 : 0;
    }

    set(key: string, value: string): void {
        if (this.maxMemory <= 0 || typeof key !== 'string' || typeof value !== 'string') {
            return;
        }

        const newValueSize = MemoryLimitedMap.estimateStringSize(value);
        if (newValueSize > this.maxMemory) {
            return;
        }

        const existing = this.map.get(key);
        if (existing !== undefined) {
            this.currentMemory -= MemoryLimitedMap.estimateStringSize(existing);
            this.map.delete(key);
        }

        while (this.currentMemory + newValueSize > this.maxMemory && this.map.size > 0) {
            const oldestKey = this.map.keys().next().value;
            if (oldestKey === undefined) break;
            const oldestValue = this.map.get(oldestKey);
            this.map.delete(oldestKey);
            this.currentMemory -= MemoryLimitedMap.estimateStringSize(oldestValue);
        }

        if (this.currentMemory + newValueSize > this.maxMemory) {
            return;
        }

        this.map.set(key, value);
        this.currentMemory += newValueSize;
    }

    get(key: string): string | undefined {
        const value = this.map.get(key);
        if (value !== undefined) {
            // Promote to most-recently-used in O(1)
            this.map.delete(key);
            this.map.set(key, value);
        }
        return value;
    }

    has(key: string): boolean {
        return this.map.has(key);
    }

    delete(key: string): boolean {
        const value = this.map.get(key);
        if (value === undefined) {
            return false;
        }
        this.map.delete(key);
        this.currentMemory -= MemoryLimitedMap.estimateStringSize(value);
        return true;
    }

    clear(): void {
        this.map.clear();
        this.currentMemory = 0;
    }

    size(): number {
        return this.map.size;
    }

    totalMemory(): number {
        return this.currentMemory;
    }

    keys(): MapIterator<string> {
        return this.map.keys();
    }

    values(): MapIterator<string> {
        return this.map.values();
    }

    forEach(callback: (value: string, key: string, map: this) => void): void {
        this.map.forEach((value, key) => {
            callback(value, key, this);
        });
    }

    [Symbol.iterator](): MapIterator<[string, string]> {
        return this.map[Symbol.iterator]();
    }
}
