import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import writeFileAtomic from 'write-file-atomic';

export interface VectorMetadata {
    hash: number;
    text: string;
    index: number;
    [key: string]: unknown;
}

export interface VectorItem {
    id: string;
    metadata: VectorMetadata;
    vector: number[];
    norm: number;
}

export interface VectorQueryResult {
    item: VectorItem;
    score: number;
}

interface IndexDiskFormat {
    version: number;
    metadata_config: Record<string, unknown>;
    items: VectorItem[];
}

function computeNorm(vector: number[]): number {
    let sum = 0;
    for (let i = 0; i < vector.length; i++) {
        sum += vector[i] * vector[i];
    }
    return Math.sqrt(sum);
}

function dotProduct(a: number[], b: number[]): number {
    const len = Math.min(a.length, b.length);
    let sum = 0;
    for (let i = 0; i < len; i++) {
        sum += a[i] * b[i];
    }
    return sum;
}

/**
 * Pure TypeScript cosine-similarity vector index compatible with Vectra's on-disk `index.json` format.
 * Eliminates the `vectra` dependency (and its transitive `openai` SDK) while keeping existing vector data readable.
 */
export class LocalVectorIndex {
    readonly folderPath: string;
    private readonly indexPath: string;
    private data: IndexDiskFormat | null = null;
    private pendingData: IndexDiskFormat | null = null;

    constructor(folderPath: string) {
        this.folderPath = folderPath;
        this.indexPath = path.join(folderPath, 'index.json');
    }

    async isIndexCreated(): Promise<boolean> {
        try {
            await fs.promises.access(this.indexPath);
            return true;
        } catch {
            return false;
        }
    }

    async createIndex(): Promise<void> {
        await fs.promises.mkdir(this.folderPath, { recursive: true });
        const empty: IndexDiskFormat = { version: 1, metadata_config: {}, items: [] };
        await writeFileAtomic(this.indexPath, JSON.stringify(empty), 'utf8');
        this.data = empty;
    }

    async deleteIndex(): Promise<void> {
        this.data = null;
        this.pendingData = null;
        await fs.promises.rm(this.folderPath, { recursive: true, force: true });
    }

    private async load(): Promise<IndexDiskFormat> {
        if (this.pendingData) {
            return this.pendingData;
        }
        if (this.data) {
            return this.data;
        }
        const raw = await fs.promises.readFile(this.indexPath, 'utf8');
        const parsed = JSON.parse(raw) as IndexDiskFormat;
        if (!Array.isArray(parsed.items)) {
            parsed.items = [];
        }
        this.data = parsed;
        return parsed;
    }

    async beginUpdate(): Promise<void> {
        const current = await this.load();
        this.pendingData = structuredClone(current);
    }

    async endUpdate(): Promise<void> {
        if (!this.pendingData) {
            return;
        }
        await fs.promises.mkdir(this.folderPath, { recursive: true });
        await writeFileAtomic(this.indexPath, JSON.stringify(this.pendingData), 'utf8');
        this.data = this.pendingData;
        this.pendingData = null;
    }

    async upsertItem(input: { id?: string; vector: number[]; metadata: VectorMetadata }): Promise<VectorItem> {
        const target = this.pendingData ?? (await this.load());
        const id = input.id ?? crypto.randomUUID();
        const item: VectorItem = {
            id,
            vector: input.vector,
            norm: computeNorm(input.vector),
            metadata: input.metadata,
        };
        const existingIdx = target.items.findIndex((x) => x.id === id);
        if (existingIdx >= 0) {
            target.items[existingIdx] = item;
        } else {
            target.items.push(item);
        }
        return item;
    }

    async deleteItem(id: string): Promise<void> {
        const target = this.pendingData ?? (await this.load());
        target.items = target.items.filter((x) => x.id !== id);
    }

    async listItems(): Promise<VectorItem[]> {
        const current = await this.load();
        return current.items;
    }

    async listItemsByMetadata(filter: { hash?: { $in?: number[] } }): Promise<VectorItem[]> {
        const current = await this.load();
        if (filter.hash?.$in) {
            const set = new Set(filter.hash.$in.map(Number));
            return current.items.filter((item) => set.has(Number(item.metadata.hash)));
        }
        return current.items;
    }

    async queryItems(vector: number[], topK: number): Promise<VectorQueryResult[]> {
        const current = await this.load();
        const queryNorm = computeNorm(vector);
        if (queryNorm === 0) {
            return [];
        }

        const scored: VectorQueryResult[] = [];
        for (const item of current.items) {
            const itemNorm = item.norm || computeNorm(item.vector);
            if (itemNorm === 0) continue;
            const score = dotProduct(vector, item.vector) / (queryNorm * itemNorm);
            scored.push({ item, score });
        }

        scored.sort((a, b) => b.score - a.score);
        return scored.slice(0, topK);
    }
}
