import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
    getSentencepieceTokenizer,
    resolveTokenizerForModel,
    router as tokenizersRouter,
} from '../../src/server/routes/tokenizers.js';

describe('tokenizers resolution, batch parity, and removed remote routes', () => {
    let server: http.Server;
    let baseUrl: string;

    beforeAll(async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/tokenizers', tokenizersRouter);
        server = app.listen(0, '127.0.0.1');
        await new Promise<void>((resolve) => server.once('listening', resolve));
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
    });

    afterAll(async () => {
        await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    });

    describe('nerdstash_v2 vs nerdstash resolution', () => {
        test('resolves nerdstash_v2 to a distinct SentencePieceTokenizer instance from nerdstash', () => {
            const v1 = getSentencepieceTokenizer('nerdstash');
            const v2 = getSentencepieceTokenizer('nerdstash_v2');
            const prefixedV2 = getSentencepieceTokenizer('novelai-nerdstash_v2-custom');

            expect(v1).not.toBeNull();
            expect(v2).not.toBeNull();
            expect(v2).not.toBe(v1);
            expect(prefixedV2).toBe(v2);
        });

        test('encodes with both bundled nerdstash and nerdstash_v2 SentencePiece models', async () => {
            const sample = 'The quick brown fox jumps over the lazy dog, 12345!';

            const [v1Res, v2Res] = await Promise.all([
                fetch(`${baseUrl}/api/tokenizers/nerdstash/encode`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ text: sample }),
                }),
                fetch(`${baseUrl}/api/tokenizers/nerdstash_v2/encode`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ text: sample }),
                }),
            ]);

            expect(v1Res.status).toBe(200);
            expect(v2Res.status).toBe(200);

            const v1Json = (await v1Res.json()) as { ids: number[]; count: number };
            const v2Json = (await v2Res.json()) as { ids: number[]; count: number };

            expect(v1Json.count).toBeGreaterThan(0);
            expect(v2Json.count).toBeGreaterThan(0);
            expect(v1Json.ids).toHaveLength(v1Json.count);
            expect(v2Json.ids).toHaveLength(v2Json.count);
            // Distinct vocabularies must not return identical token IDs for the same text
            expect(v2Json.ids).not.toEqual(v1Json.ids);
        });
    });

    describe('POST /api/tokenizers/openai/count-batch parity', () => {
        const sampleMessages = [
            { role: 'system', content: 'You are a concise assistant.' },
            { role: 'user', name: 'Alice', content: 'Hello! Can you summarize token counting?' },
            { role: 'assistant', content: 'Sure, here is a short summary with numbers: 42, 1024.' },
        ];

        test.each(['gpt-4o', 'gpt-3.5-turbo', 'gpt-3.5-turbo-0301', 'claude-sonnet-4', 'llama-2-7b'])(
            'matches single /openai/count for each message with model=%s',
            async (model) => {
                const batchRes = await fetch(`${baseUrl}/api/tokenizers/openai/count-batch`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ model, messages: sampleMessages }),
                });
                expect(batchRes.status).toBe(200);
                const { counts } = (await batchRes.json()) as { counts: number[] };
                expect(counts).toHaveLength(sampleMessages.length);

                const singleCounts: number[] = [];
                for (const message of sampleMessages) {
                    const singleRes = await fetch(
                        `${baseUrl}/api/tokenizers/openai/count?model=${encodeURIComponent(model)}`,
                        {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify([message]),
                        },
                    );
                    expect(singleRes.status).toBe(200);
                    const { token_count } = (await singleRes.json()) as { token_count: number };
                    singleCounts.push(token_count);
                }

                expect(counts).toEqual(singleCounts);
            },
        );

        test('matches single /openai/encode count for each text in a texts batch', async () => {
            const texts = ['Hello world', 'SillyTavern TypeScript refactor', ''];
            const batchRes = await fetch(`${baseUrl}/api/tokenizers/openai/count-batch?model=gpt-4o`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ texts }),
            });
            expect(batchRes.status).toBe(200);
            const { counts } = (await batchRes.json()) as { counts: number[] };

            const singleCounts: number[] = [];
            for (const text of texts) {
                const encodeRes = await fetch(`${baseUrl}/api/tokenizers/openai/encode?model=gpt-4o`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ text }),
                });
                expect(encodeRes.status).toBe(200);
                const { count } = (await encodeRes.json()) as { count: number };
                singleCounts.push(count);
            }

            expect(counts).toEqual(singleCounts);
        });

        test('supports named /:tokenizer/count-batch and rejects invalid payloads or unknown tokenizers', async () => {
            const namedRes = await fetch(`${baseUrl}/api/tokenizers/nerdstash_v2/count-batch`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ texts: ['Hello world', 'Another prompt'] }),
            });
            expect(namedRes.status).toBe(200);
            const namedJson = (await namedRes.json()) as { counts: number[] };
            expect(namedJson.counts).toHaveLength(2);
            expect(namedJson.counts.every((c) => c > 0)).toBe(true);

            const unknownRes = await fetch(`${baseUrl}/api/tokenizers/does-not-exist/count-batch`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ texts: ['hi'] }),
            });
            expect(unknownRes.status).toBe(400);

            const badBodyRes = await fetch(`${baseUrl}/api/tokenizers/openai/count-batch`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model: 'gpt-4o' }),
            });
            expect(badBodyRes.status).toBe(400);
        });

        test('resolves known model families to the expected tokenizer kind', () => {
            expect(resolveTokenizerForModel('gpt-4o')).toEqual({ kind: 'tiktoken', model: 'gpt-4o' });
            expect(resolveTokenizerForModel('claude-3-7-sonnet').kind).toBe('web');
            expect(resolveTokenizerForModel('gemini-2.5-pro').kind).toBe('sentencepiece');
        });
    });

    describe('removed remote local tokenizer routes', () => {
        test('does not register any /remote tokenizer routes on the router', () => {
            const registeredPaths = tokenizersRouter.stack
                .map((layer: { route?: { path?: string } }) => layer.route?.path)
                .filter((routePath): routePath is string => typeof routePath === 'string');

            expect(registeredPaths.some((p) => p.includes('remote'))).toBe(false);
        });

        test.each([
            '/api/tokenizers/remote/encode',
            '/api/tokenizers/remote/decode',
            '/api/tokenizers/remote/kobold/encode',
            '/api/tokenizers/remote/textgenerationwebui/encode',
            '/api/tokenizers/remote/llamacpp/encode',
            '/api/tokenizers/remote/vllm/encode',
            '/api/tokenizers/remote/aphrodite/encode',
            '/api/tokenizers/remote/tabby/encode',
            '/api/tokenizers/remote/ollama/encode',
        ])('returns 404 for removed route %s', async (routePath) => {
            const response = await fetch(`${baseUrl}${routePath}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text: 'hello' }),
            });
            expect(response.status).toBe(404);
        });
    });
});
