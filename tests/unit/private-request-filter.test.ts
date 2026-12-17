import http from 'node:http';
import https from 'node:https';
import type net from 'node:net';
import type tls from 'node:tls';
import type { AgentConnectOpts } from 'agent-base';
import { type Dispatcher, request as undiciRequest } from 'undici';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    netConnect: vi.fn(() => ({ type: 'net-socket' }) as unknown as net.Socket),
    tlsConnect: vi.fn(() => ({ type: 'tls-socket' }) as unknown as tls.TLSSocket),
    lookup: vi.fn(),
    undiciConnector: vi.fn((_options: Record<string, unknown>, callback: (err: Error | null, socket: null) => void) => {
        callback(new Error('CONNECTOR_REACHED'), null);
    }),
    setGlobalDispatcher: vi.fn(),
}));

vi.mock('node:net', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:net')>();
    return {
        ...actual,
        default: {
            ...actual,
            connect: mocks.netConnect,
        },
        connect: mocks.netConnect,
    };
});

vi.mock('node:tls', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:tls')>();
    return {
        ...actual,
        default: {
            ...actual,
            connect: mocks.tlsConnect,
        },
        connect: mocks.tlsConnect,
    };
});

vi.mock('node:dns', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:dns')>();
    return {
        ...actual,
        default: {
            ...actual,
            promises: {
                ...actual.promises,
                lookup: mocks.lookup,
            },
        },
        promises: {
            ...actual.promises,
            lookup: mocks.lookup,
        },
    };
});

vi.mock('undici', async (importOriginal) => {
    const actual = await importOriginal<typeof import('undici')>();
    return {
        ...actual,
        buildConnector: vi.fn(() => mocks.undiciConnector),
        setGlobalDispatcher: mocks.setGlobalDispatcher,
    };
});

vi.mock('../../src/server/core/util.js', () => ({
    color: {
        red: (text: string) => text,
        green: (text: string) => text,
        blue: (text: string) => text,
        yellow: (text: string) => text,
    },
}));

vi.mock('../../src/server/core/express-common.js', () => ({
    filterValidIpPatterns: (patterns: string[]) => patterns,
}));

type FilterModule = typeof import('../../src/server/core/private-request-filter.js');
let initPrivateRequestFilter: FilterModule['default'];
let getUntrustedRequestAgent: FilterModule['getUntrustedRequestAgent'];
let getUntrustedDispatcher: FilterModule['getUntrustedDispatcher'];
let originalHttpGlobalAgent: http.Agent;
let originalHttpsGlobalAgent: https.Agent;

beforeAll(async () => {
    ({
        default: initPrivateRequestFilter,
        getUntrustedRequestAgent,
        getUntrustedDispatcher,
    } = await import('../../src/server/core/private-request-filter.js'));
    originalHttpGlobalAgent = http.globalAgent;
    originalHttpsGlobalAgent = https.globalAgent;
});

beforeEach(() => {
    mocks.netConnect.mockClear();
    mocks.tlsConnect.mockClear();
    mocks.lookup.mockReset();
    mocks.undiciConnector.mockClear();
    mocks.setGlobalDispatcher.mockClear();
    http.globalAgent = originalHttpGlobalAgent;
    https.globalAgent = originalHttpsGlobalAgent;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterAll(() => {
    http.globalAgent = originalHttpGlobalAgent;
    https.globalAgent = originalHttpsGlobalAgent;
    vi.restoreAllMocks();
});

function initAgent({
    privateAddressWhitelist = [] as string[],
    allowUnresolvedHosts = false,
    enabled = true,
    requestProxyEnabled = false,
} = {}) {
    initPrivateRequestFilter({
        listen: false,
        enabled,
        privateAddressWhitelist,
        logBlocked: false,
        logAllowed: false,
        allowUnresolvedHosts,
        requestProxyEnabled,
    });

    return http.globalAgent as InstanceType<FilterModule['PrivateRequestAgent']>;
}

const dummyReq = {} as http.ClientRequest;

describe('private request filter', () => {
    test('allows direct private IP requests only when whitelisted', async () => {
        const agent = initAgent({ privateAddressWhitelist: ['127.0.0.0/8'] });
        await agent.connect(dummyReq, { host: '127.0.0.1', secureEndpoint: false } as AgentConnectOpts);

        expect(mocks.netConnect).toHaveBeenCalledWith(expect.objectContaining({ host: '127.0.0.1' }));

        const blockedAgent = initAgent({ privateAddressWhitelist: [] });
        await expect(
            blockedAgent.connect(dummyReq, { host: '127.0.0.1', secureEndpoint: false } as AgentConnectOpts),
        ).rejects.toThrow('Blocked request to private IP address: 127.0.0.1');
    });

    test('resolves hostnames and blocks when DNS returns private IP', async () => {
        mocks.lookup.mockResolvedValue({ address: '192.168.1.8' });
        const agent = initAgent();

        await expect(
            agent.connect(dummyReq, { host: 'example.com', secureEndpoint: false } as AgentConnectOpts),
        ).rejects.toThrow('Blocked request to private IP address: 192.168.1.8');
        expect(mocks.netConnect).not.toHaveBeenCalled();
    });

    test('connects to resolved public IP to avoid hostname re-resolution', async () => {
        mocks.lookup.mockResolvedValue({ address: '93.184.216.34' });
        const agent = initAgent();

        await agent.connect(dummyReq, { host: 'example.com', secureEndpoint: false } as AgentConnectOpts);

        expect(mocks.lookup).toHaveBeenCalledWith('example.com');
        expect(mocks.netConnect).toHaveBeenCalledWith(expect.objectContaining({ host: '93.184.216.34' }));
    });

    test('handles unresolved hosts according to allowUnresolvedHosts setting', async () => {
        mocks.lookup.mockRejectedValue(new Error('lookup failed'));
        const blockedAgent = initAgent({ allowUnresolvedHosts: false });

        await expect(
            blockedAgent.connect(dummyReq, { host: 'missing-host.local', secureEndpoint: false } as AgentConnectOpts),
        ).rejects.toThrow(
            'Unable to resolve host: missing-host.local. Set privateAddressWhitelist.allowUnresolvedHosts to true to bypass this check.',
        );
        expect(mocks.netConnect).not.toHaveBeenCalled();

        const allowedAgent = initAgent({ allowUnresolvedHosts: true });
        await allowedAgent.connect(dummyReq, { host: 'missing-host.local', secureEndpoint: false } as AgentConnectOpts);
        expect(mocks.netConnect).toHaveBeenCalledWith(expect.objectContaining({ host: 'missing-host.local' }));
    });

    test('uses tls.connect for secure endpoints', async () => {
        mocks.lookup.mockResolvedValue({ address: '93.184.216.34' });
        const agent = initAgent();
        await agent.connect(dummyReq, { host: 'example.com', secureEndpoint: true } as AgentConnectOpts);
        expect(mocks.lookup).toHaveBeenCalledWith('example.com');
        expect(mocks.tlsConnect).toHaveBeenCalledWith(expect.objectContaining({ host: '93.184.216.34' }));
        expect(mocks.netConnect).not.toHaveBeenCalled();
    });

    test('configures the global undici dispatcher with the same private address whitelist', async () => {
        initAgent({ enabled: true, privateAddressWhitelist: ['127.0.0.0/8'] });
        expect(mocks.setGlobalDispatcher).toHaveBeenCalledTimes(1);

        const globalDispatcher = mocks.setGlobalDispatcher.mock.calls[0][0] as Dispatcher;
        await expect(undiciRequest('http://10.0.0.1/', { dispatcher: globalDispatcher })).rejects.toThrow(
            'Blocked request to private IP address: 10.0.0.1',
        );
        expect(mocks.undiciConnector).not.toHaveBeenCalled();

        await expect(undiciRequest('http://127.0.0.1/', { dispatcher: globalDispatcher })).rejects.toThrow(
            'CONNECTOR_REACHED',
        );
        expect(mocks.undiciConnector).toHaveBeenCalledWith(
            expect.objectContaining({ hostname: '127.0.0.1' }),
            expect.any(Function),
        );
    });
});

describe('untrusted request agent', () => {
    test('returns undefined when the private request filter is enabled', () => {
        initAgent({ enabled: true });
        expect(getUntrustedRequestAgent()).toBeUndefined();
    });

    test('returns undefined when a request proxy owns outbound routing', () => {
        initAgent({ enabled: false, requestProxyEnabled: true });
        expect(getUntrustedRequestAgent()).toBeUndefined();
    });

    test('returns the same strict agent instance when the filter is disabled', () => {
        initAgent({ enabled: false });
        const agent = getUntrustedRequestAgent();
        expect(agent).toBeDefined();
        expect(getUntrustedRequestAgent()).toBe(agent);
    });

    test('blocks private addresses even when the configured whitelist allows them', async () => {
        initAgent({ enabled: false, privateAddressWhitelist: ['127.0.0.0/8', '::1/128'] });
        const agent = getUntrustedRequestAgent()!;

        await expect(
            agent.connect(dummyReq, { host: '127.0.0.1', secureEndpoint: false } as AgentConnectOpts),
        ).rejects.toThrow('Blocked request to private IP address: 127.0.0.1');
        await expect(
            agent.connect(dummyReq, { host: '::1', secureEndpoint: false } as AgentConnectOpts),
        ).rejects.toThrow('Blocked request to private IP address: ::1');
        expect(mocks.netConnect).not.toHaveBeenCalled();
    });

    test('blocks hostnames that resolve to private addresses', async () => {
        initAgent({ enabled: false });
        mocks.lookup.mockResolvedValue({ address: '192.168.1.8' });
        const agent = getUntrustedRequestAgent()!;

        await expect(
            agent.connect(dummyReq, { host: 'internal.example.com', secureEndpoint: false } as AgentConnectOpts),
        ).rejects.toThrow('Blocked request to private IP address: 192.168.1.8');
        expect(mocks.netConnect).not.toHaveBeenCalled();
    });

    test('blocks unresolvable hostnames', async () => {
        initAgent({ enabled: false });
        mocks.lookup.mockRejectedValue(new Error('lookup failed'));
        const agent = getUntrustedRequestAgent()!;

        await expect(
            agent.connect(dummyReq, { host: 'missing-host.local', secureEndpoint: false } as AgentConnectOpts),
        ).rejects.toThrow('Unable to resolve host: missing-host.local');
        expect(mocks.netConnect).not.toHaveBeenCalled();
    });

    test('connects public hostnames to their resolved IP for both http and https', async () => {
        initAgent({ enabled: false });
        mocks.lookup.mockResolvedValue({ address: '93.184.216.34' });
        const agent = getUntrustedRequestAgent()!;

        await agent.connect(dummyReq, { host: 'example.com', secureEndpoint: false } as AgentConnectOpts);
        expect(mocks.netConnect).toHaveBeenCalledWith(expect.objectContaining({ host: '93.184.216.34' }));

        await agent.connect(dummyReq, { host: 'example.com', secureEndpoint: true } as AgentConnectOpts);
        expect(mocks.tlsConnect).toHaveBeenCalledWith(expect.objectContaining({ host: '93.184.216.34' }));
    });
});

describe('untrusted dispatcher', () => {
    test('returns undefined when the private request filter is enabled', () => {
        initAgent({ enabled: true });
        expect(getUntrustedDispatcher()).toBeUndefined();
    });

    test('returns undefined when a request proxy owns outbound routing', () => {
        initAgent({ enabled: false, requestProxyEnabled: true });
        expect(getUntrustedDispatcher()).toBeUndefined();
    });

    test('returns the same strict dispatcher instance when the filter is disabled', () => {
        initAgent({ enabled: false });
        const dispatcher = getUntrustedDispatcher();
        expect(dispatcher).toBeDefined();
        expect(getUntrustedDispatcher()).toBe(dispatcher);
    });

    test('blocks private IPv4 and IPv6 literals even when configured whitelist allows them', async () => {
        initAgent({ enabled: false, privateAddressWhitelist: ['127.0.0.0/8', '::1/128'] });
        const dispatcher = getUntrustedDispatcher()!;

        await expect(undiciRequest('http://127.0.0.1/', { dispatcher })).rejects.toThrow(
            'Blocked request to private IP address: 127.0.0.1',
        );
        await expect(undiciRequest('http://[::1]/', { dispatcher })).rejects.toThrow(
            'Blocked request to private IP address: ::1',
        );
        expect(mocks.undiciConnector).not.toHaveBeenCalled();
    });

    test('blocks hostnames resolving to private or IPv4-mapped private IPv6 addresses', async () => {
        initAgent({ enabled: false });
        const dispatcher = getUntrustedDispatcher()!;

        mocks.lookup.mockResolvedValueOnce({ address: '192.168.1.8' });
        await expect(undiciRequest('http://internal.example.com/', { dispatcher })).rejects.toThrow(
            'Blocked request to private IP address: 192.168.1.8',
        );

        mocks.lookup.mockResolvedValueOnce({ address: '::ffff:127.0.0.1' });
        await expect(undiciRequest('http://mapped.example.com/', { dispatcher })).rejects.toThrow(
            'Blocked request to private IP address: ::ffff:127.0.0.1',
        );

        expect(mocks.undiciConnector).not.toHaveBeenCalled();
    });

    test('blocks unresolvable hostnames', async () => {
        initAgent({ enabled: false });
        mocks.lookup.mockRejectedValue(new Error('lookup failed'));
        const dispatcher = getUntrustedDispatcher()!;

        await expect(undiciRequest('http://missing-host.local/', { dispatcher })).rejects.toThrow(
            'Unable to resolve host: missing-host.local',
        );
        expect(mocks.undiciConnector).not.toHaveBeenCalled();
    });

    test('pins resolved public IP and preserves TLS servername for https', async () => {
        initAgent({ enabled: false });
        mocks.lookup.mockResolvedValue({ address: '93.184.216.34' });
        const dispatcher = getUntrustedDispatcher()!;

        await expect(undiciRequest('https://example.com/resource', { dispatcher })).rejects.toThrow(
            'CONNECTOR_REACHED',
        );
        expect(mocks.lookup).toHaveBeenCalledWith('example.com');
        expect(mocks.undiciConnector).toHaveBeenCalledWith(
            expect.objectContaining({
                hostname: '93.184.216.34',
                servername: 'example.com',
            }),
            expect.any(Function),
        );
    });
});
