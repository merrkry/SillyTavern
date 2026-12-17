import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import sanitize from 'sanitize-filename';
import type { UserDirectoryList } from '../../../shared/types.js';
import { asyncHandler } from '../../core/util.js';
import { LocalVectorIndex, type VectorMetadata } from '../../core/vector-store.js';
import { getCohereBatchVector, getCohereVector } from './cohere.js';
import { getMakerSuiteBatchVector, getMakerSuiteVector, getVertexBatchVector, getVertexVector } from './google.js';
import { getNomicAIBatchVector, getNomicAIVector } from './nomicai.js';
import { getOpenAIBatchVector, getOpenAIVector } from './openai.js';

const SOURCES = [
    'openai',
    'togetherai',
    'mistral',
    'electronhub',
    'openrouter',
    'palm',
    'vertexai',
    'cohere',
    'nomicai',
    'chutes',
    'nanogpt',
    'siliconflow',
    'workers_ai',
] as const;

type VectorSource = (typeof SOURCES)[number];

interface SourceSettings {
    model: string;
    request?: Request;
    urlOverride?: string | null;
}

interface VectorInsertItem {
    hash: number;
    text: string;
    index: number;
}

function isValidVectorSource(value: unknown): value is VectorSource {
    return typeof value === 'string' && (SOURCES as readonly string[]).includes(value);
}

function parseVectorSource(req: Request): VectorSource | null {
    const raw = req.body?.source;
    if (typeof raw !== 'string') {
        return null;
    }
    const trimmed = raw.trim();
    return isValidVectorSource(trimmed) ? trimmed : null;
}

/**
 * Gets the vector for the given text from the given source.
 */
async function getVector(
    source: VectorSource,
    sourceSettings: SourceSettings,
    text: string,
    isQuery: boolean,
    directories: UserDirectoryList,
): Promise<number[]> {
    switch (source) {
        case 'nomicai':
            return getNomicAIVector(text, source, directories);
        case 'togetherai':
        case 'mistral':
        case 'openai':
        case 'electronhub':
        case 'openrouter':
        case 'chutes':
        case 'nanogpt':
            return getOpenAIVector(text, source, directories, sourceSettings.model);
        case 'siliconflow':
        case 'workers_ai':
            return getOpenAIVector(text, source, directories, sourceSettings.model, sourceSettings.urlOverride ?? null);
        case 'palm':
            return getMakerSuiteVector(text, sourceSettings.model, sourceSettings.request!);
        case 'vertexai':
            return getVertexVector(text, sourceSettings.model, sourceSettings.request!);
        case 'cohere':
            return getCohereVector(text, isQuery, directories, sourceSettings.model);
    }
}

/**
 * Gets the vector for the given text batch from the given source.
 */
async function getBatchVector(
    source: VectorSource,
    sourceSettings: SourceSettings,
    texts: string[],
    isQuery: boolean,
    directories: UserDirectoryList,
): Promise<number[][]> {
    const batchSize = 10;
    const batches = Array.from({ length: Math.ceil(texts.length / batchSize) }, (_, i) =>
        texts.slice(i * batchSize, i * batchSize + batchSize),
    );

    const results: number[][] = [];
    for (const batch of batches) {
        switch (source) {
            case 'nomicai':
                results.push(...(await getNomicAIBatchVector(batch, source, directories)));
                break;
            case 'togetherai':
            case 'mistral':
            case 'openai':
            case 'electronhub':
            case 'openrouter':
            case 'chutes':
            case 'nanogpt':
                results.push(...(await getOpenAIBatchVector(batch, source, directories, sourceSettings.model)));
                break;
            case 'siliconflow':
            case 'workers_ai':
                results.push(
                    ...(await getOpenAIBatchVector(
                        batch,
                        source,
                        directories,
                        sourceSettings.model,
                        sourceSettings.urlOverride ?? null,
                    )),
                );
                break;
            case 'palm':
                results.push(...(await getMakerSuiteBatchVector(batch, sourceSettings.model, sourceSettings.request!)));
                break;
            case 'vertexai':
                results.push(...(await getVertexBatchVector(batch, sourceSettings.model, sourceSettings.request!)));
                break;
            case 'cohere':
                results.push(...(await getCohereBatchVector(batch, isQuery, directories, sourceSettings.model)));
                break;
        }
    }

    return results;
}

/**
 * Extracts settings for the vectorization source from the HTTP request body.
 */
function getSourceSettings(source: VectorSource, request: Request): SourceSettings {
    switch (source) {
        case 'togetherai':
        case 'openai':
        case 'cohere':
            return {
                model: String(request.body.model ?? ''),
            };
        case 'electronhub':
            return {
                model: String(request.body.model || 'text-embedding-3-small'),
            };
        case 'openrouter':
            return {
                model: String(request.body.model || 'openai/text-embedding-3-large'),
            };
        case 'palm':
        case 'vertexai':
            return {
                model: String(request.body.model || 'text-embedding-005'),
                request,
            };
        case 'mistral':
            return {
                model: 'mistral-embed',
            };
        case 'nomicai':
            return {
                model: 'nomic-embed-text-v1.5',
            };
        case 'chutes':
            return {
                model: String(request.body.model || 'chutes-qwen-qwen3-embedding-8b'),
            };
        case 'nanogpt':
            return {
                model: String(request.body.model || 'text-embedding-3-small'),
            };
        case 'siliconflow':
            return {
                model: String(request.body.model || 'Qwen/Qwen3-Embedding-0.6B'),
                urlOverride: request.body.siliconflow_endpoint === 'cn' ? 'https://api.siliconflow.cn/v1' : null,
            };
        case 'workers_ai': {
            const accountId = String(request.body.workers_ai_account_id || '').trim();
            return {
                model: String(request.body.model || '@cf/baai/bge-m3'),
                urlOverride: accountId
                    ? `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1`
                    : null,
            };
        }
    }
}

function getModelScope(sourceSettings: SourceSettings): string {
    return sourceSettings.model || '';
}

async function getIndex(
    directories: UserDirectoryList,
    collectionId: string,
    source: VectorSource,
    sourceSettings: SourceSettings,
): Promise<LocalVectorIndex> {
    const model = getModelScope(sourceSettings);
    const pathToFile = path.join(directories.vectors, sanitize(source), sanitize(collectionId), sanitize(model));
    const store = new LocalVectorIndex(pathToFile);

    if (!(await store.isIndexCreated())) {
        await store.createIndex();
    }

    return store;
}

async function insertVectorItems(
    directories: UserDirectoryList,
    collectionId: string,
    source: VectorSource,
    sourceSettings: SourceSettings,
    items: VectorInsertItem[],
): Promise<void> {
    const store = await getIndex(directories, collectionId, source, sourceSettings);
    const vectors = await getBatchVector(
        source,
        sourceSettings,
        items.map((x) => x.text),
        false,
        directories,
    );

    await store.beginUpdate();

    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const vector = vectors[i];
        await store.upsertItem({ vector, metadata: { hash: item.hash, text: item.text, index: item.index } });
    }

    await store.endUpdate();
}

async function getSavedHashes(
    directories: UserDirectoryList,
    collectionId: string,
    source: VectorSource,
    sourceSettings: SourceSettings,
): Promise<number[]> {
    const store = await getIndex(directories, collectionId, source, sourceSettings);
    const items = await store.listItems();
    return items.map((x) => Number(x.metadata.hash));
}

async function deleteVectorItems(
    directories: UserDirectoryList,
    collectionId: string,
    source: VectorSource,
    sourceSettings: SourceSettings,
    hashes: number[],
): Promise<void> {
    const store = await getIndex(directories, collectionId, source, sourceSettings);
    const items = await store.listItemsByMetadata({ hash: { $in: hashes } });

    await store.beginUpdate();

    for (const item of items) {
        await store.deleteItem(item.id);
    }

    await store.endUpdate();
}

async function queryCollection(
    directories: UserDirectoryList,
    collectionId: string,
    source: VectorSource,
    sourceSettings: SourceSettings,
    searchText: string,
    topK: number,
    threshold: number,
): Promise<{ hashes: number[]; metadata: VectorMetadata[] }> {
    const store = await getIndex(directories, collectionId, source, sourceSettings);
    const vector = await getVector(source, sourceSettings, searchText, true, directories);

    const result = await store.queryItems(vector, topK);
    const metadata = result.filter((x) => x.score >= threshold).map((x) => x.item.metadata);
    const hashes = result.map((x) => Number(x.item.metadata.hash));
    return { metadata, hashes };
}

async function multiQueryCollection(
    directories: UserDirectoryList,
    collectionIds: string[],
    source: VectorSource,
    sourceSettings: SourceSettings,
    searchText: string,
    topK: number,
    threshold: number,
): Promise<Record<string, { hashes: number[]; metadata: VectorMetadata[] }>> {
    const vector = await getVector(source, sourceSettings, searchText, true, directories);
    const results: Array<{
        collectionId: string;
        result: Awaited<ReturnType<LocalVectorIndex['queryItems']>>[number];
    }> = [];

    for (const collectionId of collectionIds) {
        const store = await getIndex(directories, collectionId, source, sourceSettings);
        const result = await store.queryItems(vector, topK);
        results.push(...result.map((entry) => ({ collectionId, result: entry })));
    }

    const sortedResults = results
        .toSorted((a, b) => b.result.score - a.result.score)
        .filter((x) => x.result.score >= threshold)
        .slice(0, topK);

    const groupedResults: Record<string, { hashes: number[]; metadata: VectorMetadata[] }> = {};
    for (const entry of sortedResults) {
        if (!groupedResults[entry.collectionId]) {
            groupedResults[entry.collectionId] = { hashes: [], metadata: [] };
        }

        groupedResults[entry.collectionId].hashes.push(Number(entry.result.item.metadata.hash));
        groupedResults[entry.collectionId].metadata.push(entry.result.item.metadata);
    }

    return groupedResults;
}

/**
 * Regenerates the index if it is corrupted on disk.
 */
async function regenerateCorruptedIndexErrorHandler(req: Request, res: Response, error: unknown): Promise<unknown> {
    if (error instanceof SyntaxError && !req.query.regenerated) {
        const collectionId = req.body.collectionId ? String(req.body.collectionId) : '';
        const source = parseVectorSource(req);

        if (collectionId && source) {
            const sourceSettings = getSourceSettings(source, req);
            const index = await getIndex(req.user.directories, collectionId, source, sourceSettings);
            const exists = await index.isIndexCreated();

            if (exists) {
                console.warn(`Corrupted index detected at ${index.folderPath}, regenerating...`);
                await index.deleteIndex();
                return res.redirect(307, `${req.originalUrl}?regenerated=true`);
            }
        }
    }

    console.error(error);
    return res.sendStatus(500);
}

export const router = express.Router();

router.post(
    '/query',
    asyncHandler(async (req, res) => {
        try {
            if (!req.body.collectionId || !req.body.searchText) {
                return res.sendStatus(400);
            }

            const source = parseVectorSource(req);
            if (!source) {
                return res.status(400).send('Invalid or missing vector source');
            }

            const collectionId = String(req.body.collectionId);
            const searchText = String(req.body.searchText);
            const topK = Number(req.body.topK) || 10;
            const threshold = Number(req.body.threshold) || 0.0;
            const sourceSettings = getSourceSettings(source, req);

            const results = await queryCollection(
                req.user.directories,
                collectionId,
                source,
                sourceSettings,
                searchText,
                topK,
                threshold,
            );
            return res.json(results);
        } catch (error) {
            return regenerateCorruptedIndexErrorHandler(req, res, error);
        }
    }),
);

router.post(
    '/query-multi',
    asyncHandler(async (req, res) => {
        try {
            if (!Array.isArray(req.body.collectionIds) || !req.body.searchText) {
                return res.sendStatus(400);
            }

            const source = parseVectorSource(req);
            if (!source) {
                return res.status(400).send('Invalid or missing vector source');
            }

            const collectionIds = req.body.collectionIds.map((x: unknown) => String(x));
            const searchText = String(req.body.searchText);
            const topK = Number(req.body.topK) || 10;
            const threshold = Number(req.body.threshold) || 0.0;
            const sourceSettings = getSourceSettings(source, req);

            const results = await multiQueryCollection(
                req.user.directories,
                collectionIds,
                source,
                sourceSettings,
                searchText,
                topK,
                threshold,
            );
            return res.json(results);
        } catch (error) {
            return regenerateCorruptedIndexErrorHandler(req, res, error);
        }
    }),
);

router.post(
    '/insert',
    asyncHandler(async (req, res) => {
        try {
            if (!Array.isArray(req.body.items) || !req.body.collectionId) {
                return res.sendStatus(400);
            }

            const source = parseVectorSource(req);
            if (!source) {
                return res.status(400).send('Invalid or missing vector source');
            }

            const collectionId = String(req.body.collectionId);
            const items: VectorInsertItem[] = req.body.items.map(
                (x: { hash: number; text: string; index: number }) => ({
                    hash: x.hash,
                    text: x.text,
                    index: x.index,
                }),
            );
            const sourceSettings = getSourceSettings(source, req);

            await insertVectorItems(req.user.directories, collectionId, source, sourceSettings, items);
            return res.sendStatus(200);
        } catch (error) {
            return regenerateCorruptedIndexErrorHandler(req, res, error);
        }
    }),
);

router.post(
    '/list',
    asyncHandler(async (req, res) => {
        try {
            if (!req.body.collectionId) {
                return res.sendStatus(400);
            }

            const source = parseVectorSource(req);
            if (!source) {
                return res.status(400).send('Invalid or missing vector source');
            }

            const collectionId = String(req.body.collectionId);
            const sourceSettings = getSourceSettings(source, req);

            const hashes = await getSavedHashes(req.user.directories, collectionId, source, sourceSettings);
            return res.json(hashes);
        } catch (error) {
            return regenerateCorruptedIndexErrorHandler(req, res, error);
        }
    }),
);

router.post(
    '/delete',
    asyncHandler(async (req, res) => {
        try {
            if (!Array.isArray(req.body.hashes) || !req.body.collectionId) {
                return res.sendStatus(400);
            }

            const source = parseVectorSource(req);
            if (!source) {
                return res.status(400).send('Invalid or missing vector source');
            }

            const collectionId = String(req.body.collectionId);
            const hashes = req.body.hashes.map((x: unknown) => Number(x));
            const sourceSettings = getSourceSettings(source, req);

            await deleteVectorItems(req.user.directories, collectionId, source, sourceSettings, hashes);
            return res.sendStatus(200);
        } catch (error) {
            return regenerateCorruptedIndexErrorHandler(req, res, error);
        }
    }),
);

router.post(
    '/purge-all',
    asyncHandler(async (req, res) => {
        try {
            for (const source of SOURCES) {
                const sourcePath = path.join(req.user.directories.vectors, sanitize(source));
                if (!fs.existsSync(sourcePath)) {
                    continue;
                }
                await fs.promises.rm(sourcePath, { recursive: true });
                console.info(`Deleted vector source store at ${sourcePath}`);
            }

            return res.sendStatus(200);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);

router.post(
    '/purge',
    asyncHandler(async (req, res) => {
        try {
            if (!req.body.collectionId) {
                return res.sendStatus(400);
            }

            const collectionId = String(req.body.collectionId);

            for (const source of SOURCES) {
                const sourcePath = path.join(req.user.directories.vectors, sanitize(source), sanitize(collectionId));
                if (!fs.existsSync(sourcePath)) {
                    continue;
                }
                await fs.promises.rm(sourcePath, { recursive: true });
                console.info(`Deleted vector index at ${sourcePath}`);
            }

            return res.sendStatus(200);
        } catch (error) {
            console.error(error);
            return res.sendStatus(500);
        }
    }),
);
