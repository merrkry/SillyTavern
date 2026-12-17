import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { LocalVectorIndex, type VectorMetadata } from '../../src/server/core/vector-store.js';

function meta(hash: number, text: string, index: number): VectorMetadata {
    return { hash, text, index };
}

describe('LocalVectorIndex', () => {
    let tmpDir: string;
    let indexDir: string;

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-vector-store-'));
        indexDir = path.join(tmpDir, 'collection');
    });

    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('manages index lifecycle (isIndexCreated, createIndex, deleteIndex)', async () => {
        const index = new LocalVectorIndex(indexDir);
        expect(await index.isIndexCreated()).toBe(false);

        await index.createIndex();
        expect(await index.isIndexCreated()).toBe(true);

        const raw = JSON.parse(fs.readFileSync(path.join(indexDir, 'index.json'), 'utf8')) as {
            version: number;
            metadata_config: Record<string, unknown>;
            items: unknown[];
        };
        expect(raw).toEqual({ version: 1, metadata_config: {}, items: [] });

        await index.deleteIndex();
        expect(await index.isIndexCreated()).toBe(false);
        expect(fs.existsSync(indexDir)).toBe(false);
    });

    test('persists transactional upserts and overwrites existing IDs on endUpdate', async () => {
        const index = new LocalVectorIndex(indexDir);
        await index.createIndex();

        await index.beginUpdate();
        const first = await index.upsertItem({
            id: 'item-1',
            vector: [3, 4],
            metadata: meta(101, 'first text', 0),
        });
        const generated = await index.upsertItem({
            vector: [0, 1],
            metadata: meta(102, 'second text', 1),
        });
        // Update same ID within the same transaction
        await index.upsertItem({
            id: 'item-1',
            vector: [6, 8],
            metadata: meta(101, 'updated first text', 0),
        });
        await index.endUpdate();

        expect(first.norm).toBeCloseTo(5, 6);
        expect(generated.id).toBeTruthy();

        // Reload from disk using a brand-new instance
        const reloaded = new LocalVectorIndex(indexDir);
        const items = await reloaded.listItems();
        expect(items).toHaveLength(2);

        const updatedFirst = items.find((x) => x.id === 'item-1');
        expect(updatedFirst?.metadata.text).toBe('updated first text');
        expect(updatedFirst?.norm).toBeCloseTo(10, 6);
    });

    test('orders queryItems by descending cosine similarity and respects topK', async () => {
        const index = new LocalVectorIndex(indexDir);
        await index.createIndex();

        await index.beginUpdate();
        await index.upsertItem({ id: 'exact-scaled', vector: [10, 0], metadata: meta(1, 'same dir', 0) });
        await index.upsertItem({ id: 'diagonal', vector: [1, 1], metadata: meta(2, '45 deg', 1) });
        await index.upsertItem({ id: 'orthogonal', vector: [0, 5], metadata: meta(3, '90 deg', 2) });
        await index.upsertItem({ id: 'opposite', vector: [-3, 0], metadata: meta(4, '180 deg', 3) });
        await index.upsertItem({ id: 'zero', vector: [0, 0], metadata: meta(5, 'zero vec', 4) });
        await index.endUpdate();

        const top3 = await index.queryItems([1, 0], 3);
        expect(top3.map((r) => r.item.id)).toEqual(['exact-scaled', 'diagonal', 'orthogonal']);
        expect(top3[0].score).toBeCloseTo(1, 6);
        expect(top3[1].score).toBeCloseTo(Math.SQRT1_2, 6);
        expect(top3[2].score).toBeCloseTo(0, 6);

        const allValid = await index.queryItems([1, 0], 10);
        // Zero-norm stored items are skipped
        expect(allValid.map((r) => r.item.id)).toEqual(['exact-scaled', 'diagonal', 'orthogonal', 'opposite']);
        expect(allValid[3].score).toBeCloseTo(-1, 6);

        // Zero-norm query returns empty list
        expect(await index.queryItems([0, 0], 5)).toEqual([]);
    });

    test('filters with listItemsByMetadata and removes entries with deleteItem', async () => {
        const index = new LocalVectorIndex(indexDir);
        await index.createIndex();

        await index.beginUpdate();
        await index.upsertItem({ id: 'a', vector: [1, 0], metadata: meta(111, 'alpha', 0) });
        await index.upsertItem({ id: 'b', vector: [0, 1], metadata: meta(222, 'beta', 1) });
        await index.upsertItem({ id: 'c', vector: [1, 1], metadata: meta(333, 'gamma', 2) });
        await index.endUpdate();

        const matched = await index.listItemsByMetadata({ hash: { $in: [111, 333] } });
        expect(matched.map((x) => x.id).toSorted()).toEqual(['a', 'c']);

        const all = await index.listItemsByMetadata({});
        expect(all).toHaveLength(3);

        await index.beginUpdate();
        await index.deleteItem('b');
        await index.endUpdate();

        const reloaded = new LocalVectorIndex(indexDir);
        const remaining = await reloaded.listItems();
        expect(remaining.map((x) => x.id).toSorted()).toEqual(['a', 'c']);
    });

    test('reads legacy Vectra index.json files cleanly, including items missing precomputed norms', async () => {
        fs.mkdirSync(indexDir, { recursive: true });
        const vectraDiskPayload = {
            version: 1,
            metadata_config: { indexed: ['hash'] },
            items: [
                {
                    id: 'vectra-1',
                    metadata: { hash: 9001, text: 'legacy with norm', index: 0 },
                    vector: [0, 2],
                    norm: 2,
                },
                {
                    id: 'vectra-2',
                    metadata: { hash: 9002, text: 'legacy without norm', index: 1 },
                    vector: [3, 0],
                    norm: 0,
                },
            ],
        };
        fs.writeFileSync(path.join(indexDir, 'index.json'), JSON.stringify(vectraDiskPayload), 'utf8');

        const index = new LocalVectorIndex(indexDir);
        expect(await index.isIndexCreated()).toBe(true);

        const byHash = await index.listItemsByMetadata({ hash: { $in: [9002] } });
        expect(byHash).toHaveLength(1);
        expect(byHash[0].id).toBe('vectra-2');

        const results = await index.queryItems([1, 0], 2);
        expect(results[0].item.id).toBe('vectra-2');
        expect(results[0].score).toBeCloseTo(1, 6);
        expect(results[1].item.id).toBe('vectra-1');
        expect(results[1].score).toBeCloseTo(0, 6);
    });
});
