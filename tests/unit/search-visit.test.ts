import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

// secrets.ts reads this config value at module load. The env var override takes
// precedence over config.yaml, so the search router imports without a config file.
process.env.SILLYTAVERN_ALLOWKEYSEXPOSURE = 'false';

let getUntrustedDispatcher: typeof import('../../src/server/core/private-request-filter.js').getUntrustedDispatcher;
let server: http.Server;
let baseUrl: string;
const realFetch = globalThis.fetch;
const outboundFetchMock = vi.fn<typeof fetch>();

beforeAll(async () => {
    const { router } = await import('../../src/server/routes/search.js');
    ({ getUntrustedDispatcher } = await import('../../src/server/core/private-request-filter.js'));

    const app = express();
    app.use(express.json());
    app.use('/api/search', router);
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
    outboundFetchMock.mockResolvedValue(
        new Response('<html>ok</html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
        }),
    );
});

function visit(url: string | undefined) {
    return realFetch(`${baseUrl}/api/search/visit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
    });
}

describe('POST /api/search/visit URL validation', () => {
    const rejectedUrls: Array<[string, string | undefined]> = [
        ['missing url', undefined],
        ['empty url', ''],
        ['relative url', '/etc/passwd'],
        ['ftp protocol', 'ftp://example.com/'],
        ['file protocol', 'file:///etc/passwd'],
        ['non-standard port', 'http://example.com:8080/'],
        ['literal IPv4 loopback', 'http://127.0.0.1/'],
        ['literal IPv4 private', 'http://10.0.0.1/'],
        ['literal IPv4 metadata service', 'http://169.254.169.254/'],
        ['hex IPv4 form', 'http://0x7f000001/'],
        ['octal IPv4 form', 'http://0177.0.0.1/'],
        ['decimal IPv4 form', 'http://2130706433/'],
        ['bracketed IPv6 loopback', 'http://[::1]/'],
        ['bracketed IPv6 link-local', 'http://[fe80::1]/'],
        ['localhost', 'http://localhost/'],
        ['localhost subdomain', 'http://sub.localhost/'],
        ['https localhost', 'https://localhost/'],
    ];

    for (const [label, url] of rejectedUrls) {
        test(`rejects ${label} with 400 before any request is made`, async () => {
            const response = await visit(url);
            expect(response.status).toBe(400);
            expect(outboundFetchMock).not.toHaveBeenCalled();
        });
    }

    const allowedUrls: Array<[string, string]> = [
        ['public http url', 'http://example.com/'],
        ['public https url', 'https://example.com/some/page?query=1'],
    ];

    for (const [label, url] of allowedUrls) {
        test(`passes ${label} to fetch through the untrusted dispatcher`, async () => {
            const response = await visit(url);
            expect(response.status).toBe(200);
            expect(await response.text()).toBe('<html>ok</html>');
            expect(outboundFetchMock).toHaveBeenCalledTimes(1);
            expect(outboundFetchMock).toHaveBeenCalledWith(
                url,
                expect.objectContaining({
                    dispatcher: getUntrustedDispatcher(),
                }),
            );
            expect(getUntrustedDispatcher()).toBeDefined();
        });
    }
});
