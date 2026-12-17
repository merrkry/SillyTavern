import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { Agent, type AgentConnectOpts } from 'agent-base';
import ipMatch, { type IPMatch } from 'ip-matching';
import ipRegex from 'ip-regex';
import ipaddr from 'ipaddr.js';
import { buildConnector, type Dispatcher, Dispatcher1Wrapper, setGlobalDispatcher, Agent as UndiciAgent } from 'undici';
import { filterValidIpPatterns } from './express-common.js';
import { color } from './util.js';

const LOG_HEADER = '[Private Request Filter]';

const privateIpRanges: ReadonlyArray<IPMatch> = [
    // Current network / unspecified (IPv4)
    ipMatch.getMatch('0.0.0.0/8'),
    // Loopback (IPv4)
    ipMatch.getMatch('127.0.0.0/8'),
    // Class A private network
    ipMatch.getMatch('10.0.0.0/8'),
    // Class B private network
    ipMatch.getMatch('172.16.0.0/12'),
    // Class C private network
    ipMatch.getMatch('192.168.0.0/16'),
    // Link-local address (IPv4)
    ipMatch.getMatch('169.254.0.0/16'),
    // Unspecified address (IPv6)
    ipMatch.getMatch('::/128'),
    // Loopback (IPv6)
    ipMatch.getMatch('::1/128'),
    // Unique local address (IPv6)
    ipMatch.getMatch('fc00::/7'),
    // Link-local address (IPv6)
    ipMatch.getMatch('fe80::/10'),
];

export interface PrivateRequestAgentOptions {
    privateAddressWhitelist?: string[];
    logBlocked?: boolean;
    logAllowed?: boolean;
    allowUnresolvedHosts?: boolean;
    enableKeepAlive?: boolean;
}

export interface PrivateRequestFilterOptions extends PrivateRequestAgentOptions {
    listen: boolean;
    enabled: boolean;
    requestProxyEnabled?: boolean;
}

function normalizeIpAddress(address: string): string {
    try {
        const parsed = ipaddr.parse(address);
        if (parsed.kind() === 'ipv6' && parsed instanceof ipaddr.IPv6 && parsed.isIPv4MappedAddress()) {
            return parsed.toIPv4Address().toString();
        }
    } catch {
        // Fall back to original string if ipaddr cannot parse it
    }
    return address;
}

function isIpLiteral(host: string): boolean {
    return ipRegex.v4({ exact: true }).test(host) || ipRegex.v6({ exact: true }).test(host);
}

function logWhitelistEntryWarning(entry: string, message: string): string {
    return `${color.red('Warning')}: Ignoring invalid private whitelist entry ${color.yellow(entry)} - ${message}`;
}

class PrivateAddressPolicy {
    readonly privateAddressWhitelist: ReadonlyArray<IPMatch>;
    readonly logBlocked: boolean;
    readonly logAllowed: boolean;
    readonly allowUnresolvedHosts: boolean;

    constructor(options: PrivateRequestAgentOptions = {}) {
        const whitelistArray = Array.isArray(options.privateAddressWhitelist) ? options.privateAddressWhitelist : [];
        this.privateAddressWhitelist = Object.freeze(
            filterValidIpPatterns(whitelistArray, logWhitelistEntryWarning).map((pattern) => ipMatch.getMatch(pattern)),
        );
        this.allowUnresolvedHosts = options.allowUnresolvedHosts ?? false;
        this.logBlocked = options.logBlocked ?? true;
        this.logAllowed = options.logAllowed ?? false;
    }

    isPrivateIp(address: string): boolean {
        const normalized = normalizeIpAddress(address);
        return privateIpRanges.some((range) => range.matches(normalized) || range.matches(address));
    }

    isAllowedPrivateAddress(address: string): boolean {
        const normalized = normalizeIpAddress(address);
        return this.privateAddressWhitelist.some((match) => match.matches(normalized) || match.matches(address));
    }

    raiseError(message: string, log = true): never {
        if (log) {
            console.error(color.red(LOG_HEADER), message);
        }
        throw new Error(message);
    }

    validateIpAddress(ip: string): string {
        if (!this.isPrivateIp(ip)) {
            return ip;
        }

        if (this.isAllowedPrivateAddress(ip)) {
            if (this.logAllowed) {
                console.info(color.green(LOG_HEADER), 'Allowed request to private IP address:', color.blue(ip));
            }
            return ip;
        }

        return this.raiseError(`Blocked request to private IP address: ${ip}`, this.logBlocked);
    }

    async resolveAndValidateHost(
        rawHost: string | undefined,
    ): Promise<{ resolvedIp: string | null; isLiteral: boolean }> {
        const host = rawHost ? rawHost.replace(/^\[|\]$/g, '') : '';
        if (!host) {
            return this.raiseError('No host specified in request options', true);
        }

        if (isIpLiteral(host)) {
            return { resolvedIp: this.validateIpAddress(host), isLiteral: true };
        }

        let address = '';
        try {
            address = (await dns.promises.lookup(host)).address;
        } catch {
            address = '';
        }

        if (!address) {
            if (this.allowUnresolvedHosts) {
                return { resolvedIp: null, isLiteral: false };
            }
            return this.raiseError(
                `Unable to resolve host: ${host}. Set privateAddressWhitelist.allowUnresolvedHosts to true to bypass this check.`,
                true,
            );
        }

        return { resolvedIp: this.validateIpAddress(address), isLiteral: false };
    }
}

/**
 * Custom HTTP/HTTPS agent that blocks requests to private IP addresses unless explicitly whitelisted.
 */
export class PrivateRequestAgent extends Agent {
    readonly policy: PrivateAddressPolicy;

    get privateAddressWhitelist(): ReadonlyArray<IPMatch> {
        return this.policy.privateAddressWhitelist;
    }

    get logBlocked(): boolean {
        return this.policy.logBlocked;
    }

    get logAllowed(): boolean {
        return this.policy.logAllowed;
    }

    get allowUnresolvedHosts(): boolean {
        return this.policy.allowUnresolvedHosts;
    }

    constructor(
        options: PrivateRequestAgentOptions = {
            privateAddressWhitelist: [],
            logBlocked: true,
            logAllowed: false,
            allowUnresolvedHosts: false,
            enableKeepAlive: false,
        },
    ) {
        super({ keepAlive: options.enableKeepAlive });
        this.policy = new PrivateAddressPolicy(options);
    }

    async connect(_req: http.ClientRequest, options: AgentConnectOpts): Promise<net.Socket | tls.TLSSocket> {
        const { resolvedIp } = await this.policy.resolveAndValidateHost(options.host);
        if (resolvedIp) {
            options.host = resolvedIp;
        }
        if (options.secureEndpoint) {
            return tls.connect(options);
        }
        return net.connect(options);
    }
}

/**
 * Creates an undici Agent that enforces the same private-IP SSRF policy at TCP/TLS connection time,
 * preventing DNS rebinding and filtering redirect hops for native `fetch` requests.
 */
function createUndiciPrivateAgent(policy: PrivateAddressPolicy, enableKeepAlive = false): UndiciAgent {
    const defaultConnector = buildConnector({ keepAlive: enableKeepAlive });

    return new UndiciAgent({
        connect(options, callback) {
            const rawHostname = options.hostname;
            const cleanHostname = rawHostname ? rawHostname.replace(/^\[|\]$/g, '') : '';

            policy.resolveAndValidateHost(cleanHostname).then(
                ({ resolvedIp, isLiteral }) => {
                    if (resolvedIp) {
                        defaultConnector(
                            {
                                ...options,
                                hostname: resolvedIp,
                                servername: options.servername || (isLiteral ? undefined : cleanHostname),
                            },
                            callback,
                        );
                    } else {
                        defaultConnector(options, callback);
                    }
                },
                (error: unknown) => {
                    callback(error instanceof Error ? error : new Error(String(error)), null);
                },
            );
        },
    });
}

/**
 * Whether requests to untrusted URLs should follow the global agent/dispatcher chain instead of the strict one:
 * either the private request filter is enabled (using the user's configured whitelist),
 * or a request proxy owns outbound routing and a direct connection would bypass it.
 */
let untrustedFilteringDelegated = false;

let strictAgent: PrivateRequestAgent | null = null;
let strictDispatcher: Dispatcher | null = null;

/**
 * Get the HTTP/HTTPS agent to use for outbound requests to untrusted, user-supplied URLs.
 * Returns undefined when the global agent chain already handles these requests.
 */
export function getUntrustedRequestAgent(): PrivateRequestAgent | undefined {
    if (untrustedFilteringDelegated) {
        return undefined;
    }
    if (!strictAgent) {
        strictAgent = new PrivateRequestAgent({
            privateAddressWhitelist: [],
            logBlocked: true,
            logAllowed: false,
            allowUnresolvedHosts: false,
            enableKeepAlive: false,
        });
    }
    return strictAgent;
}

/**
 * Get the undici Dispatcher to pass to native `fetch(url, { dispatcher })` for untrusted, user-supplied URLs.
 * Wraps the undici v8 Agent in Dispatcher1Wrapper so it works with both Node's global `fetch` and `undici.fetch`.
 * Returns undefined when the global dispatcher chain already handles these requests.
 */
export function getUntrustedDispatcher(): Dispatcher | undefined {
    if (untrustedFilteringDelegated) {
        return undefined;
    }
    if (!strictDispatcher) {
        const strictPolicy = new PrivateAddressPolicy({
            privateAddressWhitelist: [],
            logBlocked: true,
            logAllowed: false,
            allowUnresolvedHosts: false,
            enableKeepAlive: false,
        });
        strictDispatcher = new Dispatcher1Wrapper(createUndiciPrivateAgent(strictPolicy, false));
    }
    return strictDispatcher;
}

/**
 * Initialize the private request filter by replacing both the Node `http`/`https` global agents
 * and the undici global dispatcher (used by native `fetch`) with SSRF-filtering agents.
 */
export default function initPrivateRequestFilter({
    listen,
    enabled,
    privateAddressWhitelist,
    logBlocked,
    logAllowed,
    allowUnresolvedHosts,
    enableKeepAlive,
    requestProxyEnabled,
}: PrivateRequestFilterOptions): void {
    untrustedFilteringDelegated = !!enabled || !!requestProxyEnabled;

    if (!enabled) {
        if (listen) {
            console.warn();
            console.warn(
                color.yellow(
                    'Warning: listen is enabled but private request filter is disabled. This may expose your server to SSRF attacks.',
                ),
            );
            console.warn(
                color.blue(
                    'To enable, provide trusted addresses in privateAddressWhitelist.allowedRanges and set privateAddressWhitelist.enabled to true in config.yaml and restart the server.',
                ),
            );
        }
        return;
    }

    const agent = new PrivateRequestAgent({
        privateAddressWhitelist,
        logBlocked,
        logAllowed,
        allowUnresolvedHosts,
        enableKeepAlive,
    });

    http.globalAgent = agent;
    https.globalAgent = agent as unknown as https.Agent;

    const undiciAgent = createUndiciPrivateAgent(agent.policy, Boolean(enableKeepAlive));
    setGlobalDispatcher(undiciAgent);

    console.info();
    console.info(color.green(LOG_HEADER), 'Enabled');
    if (agent.privateAddressWhitelist.length > 0) {
        console.info(
            color.green(LOG_HEADER),
            'Allowed private addresses:',
            color.blue(agent.privateAddressWhitelist.join(', ')),
        );
    }
    console.info();
}
