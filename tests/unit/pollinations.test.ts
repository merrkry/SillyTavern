import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('../../src/server/routes/secrets.js', () => ({
    readSecret: vi.fn(),
    SECRET_KEYS: {},
}));

describe('Pollinations TTS model aliases', () => {
    let server: http.Server;
    let baseUrl: string;
    const realFetch = globalThis.fetch;
    const outboundFetchMock = vi.fn<typeof fetch>();

    beforeAll(async () => {
        const { router: speechRouter } = await import('../../src/server/routes/speech.js');
        const app = express();
        app.use(express.json());
        app.use('/speech', speechRouter);
        server = app.listen(0, '127.0.0.1');
        await new Promise<void>((resolve) => server.once('listening', resolve));
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;

        vi.spyOn(globalThis, 'fetch').mockImplementation((...args) => {
            const [input] = args;
            const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
            if (url.startsWith(baseUrl)) {
                return realFetch(...args);
            }
            return outboundFetchMock(...args);
        });
    });

    afterAll(async () => {
        vi.restoreAllMocks();
        await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    });

    beforeEach(() => {
        outboundFetchMock.mockReset();
    });

    test.each([undefined, 'openai-audio', 'openai/gpt-audio-mini'])('looks up voices for %s', async (model) => {
        outboundFetchMock.mockResolvedValue(
            new Response(
                JSON.stringify([
                    { name: 'openai/gpt-audio-mini', aliases: ['openai-audio'], voices: ['alloy', 'nova'] },
                ]),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
        );

        const response = await realFetch(`${baseUrl}/speech/pollinations/voices`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model }),
        });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual(['alloy', 'nova']);
        expect(outboundFetchMock).toHaveBeenCalledWith('https://gen.pollinations.ai/text/models');
    });

    test('still accepts catalogs without aliases', async () => {
        outboundFetchMock.mockResolvedValue(
            new Response(JSON.stringify([{ name: 'openai-audio', voices: ['alloy'] }]), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            }),
        );

        const response = await realFetch(`${baseUrl}/speech/pollinations/voices`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
        });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual(['alloy']);
    });
});
