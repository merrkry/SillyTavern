/**
 * O(1) bounded Least-Recently-Used (LRU) cache backed by a JavaScript Map.
 * Safe for storing `null` values (distinguishes `undefined` cache miss from stored `null`).
 */
export class LruCache<K, V> {
    readonly #maxSize: number;
    readonly #map = new Map<K, V>();

    constructor(maxSize: number) {
        if (!Number.isInteger(maxSize) || maxSize < 1) {
            throw new RangeError(`LruCache maxSize must be a positive integer, got ${maxSize}`);
        }
        this.#maxSize = maxSize;
    }

    get maxSize(): number {
        return this.#maxSize;
    }

    get size(): number {
        return this.#map.size;
    }

    has(key: K): boolean {
        return this.#map.has(key);
    }

    get(key: K): V | undefined {
        if (!this.#map.has(key)) {
            return undefined;
        }
        const value = this.#map.get(key) as V;
        this.#map.delete(key);
        this.#map.set(key, value);
        return value;
    }

    set(key: K, value: V): void {
        if (this.#map.has(key)) {
            this.#map.delete(key);
        } else if (this.#map.size >= this.#maxSize) {
            const oldest = this.#map.keys().next();
            if (!oldest.done) {
                this.#map.delete(oldest.value);
            }
        }
        this.#map.set(key, value);
    }

    delete(key: K): boolean {
        return this.#map.delete(key);
    }

    clear(): void {
        this.#map.clear();
    }

    entries(): IterableIterator<[K, V]> {
        return this.#map.entries();
    }
}
