import fs from 'node:fs';
import path from 'node:path';
import envPaths from 'env-paths';
import ipRegex from 'ip-regex';
import { hideBin } from 'yargs/helpers';
import yargs from 'yargs/yargs';
import type { FrontendMode } from '../../shared/constants.js';
import { initConfig } from './config-init.js';
import { color, getConfigValue, stringToBool } from './util.js';

export interface ServerStartupResult {
    v6Failed?: boolean;
    v4Failed?: boolean;
    v6Error?: unknown;
    v4Error?: unknown;
    useIPv6: boolean;
    useIPv4: boolean;
}

export interface CommandLineArguments {
    configPath: string;
    dataRoot: string;
    port: number;
    frontend: FrontendMode;
    listen: boolean;
    listenAddressIPv6: string;
    listenAddressIPv4: string;
    enableIPv4: boolean | string;
    enableIPv6: boolean | string;
    dnsPreferIPv6: boolean;
    heartbeatInterval: number;
    browserLaunchEnabled: boolean;
    browserLaunchHostname: string;
    browserLaunchPort: number;
    browserLaunchAvoidLocalhost: boolean;
    enableCorsProxy: boolean;
    disableCsrf: boolean;
    ssl: boolean;
    certPath: string;
    keyPath: string;
    keyPassphrase: string;
    whitelistMode: boolean;
    basicAuthMode: boolean;
    enableKeepAlive: boolean;
    requestProxyEnabled: boolean;
    requestProxyUrl: string;
    requestProxyBypass: string[];
    getIPv4ListenUrl: () => URL;
    getIPv6ListenUrl: () => URL;
    getBrowserLaunchHostname: (result: Pick<ServerStartupResult, 'useIPv6' | 'useIPv4'>) => Promise<string>;
    getBrowserLaunchUrl: (hostname: string) => URL;
}

const FRONTEND_MODES: readonly FrontendMode[] = ['compat', 'react'];

function parseBoolOrAuto(value: unknown): boolean | string | null {
    if (value === null || value === undefined) {
        return null;
    }
    if (typeof value === 'boolean') {
        return value;
    }
    return stringToBool(String(value));
}

/**
 * Provides a command line arguments parser.
 */
export class CommandLineParser {
    private readonly booleanAutoOptions: ReadonlyArray<boolean | string> = [true, false, 'auto'];

    /**
     * Gets the default configuration values.
     */
    getDefaultConfig(isGlobal: boolean): Readonly<CommandLineArguments> {
        const appPaths = envPaths('SillyTavern', { suffix: '' });
        const configPath = isGlobal ? path.join(appPaths.data, 'config.yaml') : './config.yaml';
        const dataPath = isGlobal ? path.join(appPaths.data, 'data') : './data';
        return Object.freeze({
            configPath,
            dataRoot: dataPath,
            port: 8000,
            frontend: 'compat' as FrontendMode,
            listen: false,
            listenAddressIPv6: '[::]',
            listenAddressIPv4: '0.0.0.0',
            enableIPv4: true,
            enableIPv6: false,
            dnsPreferIPv6: false,
            heartbeatInterval: 0,
            browserLaunchEnabled: false,
            browserLaunchHostname: 'auto',
            browserLaunchPort: -1,
            browserLaunchAvoidLocalhost: false,
            enableCorsProxy: false,
            disableCsrf: false,
            ssl: false,
            certPath: 'certs/cert.pem',
            keyPath: 'certs/privkey.pem',
            keyPassphrase: '',
            whitelistMode: true,
            basicAuthMode: false,
            enableKeepAlive: false,
            requestProxyEnabled: false,
            requestProxyUrl: '',
            requestProxyBypass: [],
            getIPv4ListenUrl: () => {
                throw new Error('getIPv4ListenUrl is not implemented');
            },
            getIPv6ListenUrl: () => {
                throw new Error('getIPv6ListenUrl is not implemented');
            },
            getBrowserLaunchHostname: async () => {
                throw new Error('getBrowserLaunchHostname is not implemented');
            },
            getBrowserLaunchUrl: () => {
                throw new Error('getBrowserLaunchUrl is not implemented');
            },
        });
    }

    /**
     * Parses command line arguments.
     * Arguments that are not provided will be filled with config values.
     */
    parse(args: string[]): CommandLineArguments {
        const cliArguments = yargs(hideBin(args))
            .usage(
                'Usage: <your-start-script> [options]\nOptions that are not provided will be filled with config values.',
            )
            .option('global', {
                type: 'boolean',
                default: null as boolean | null,
                describe: 'Use global data and config paths instead of the server directory',
            })
            .option('configPath', {
                type: 'string',
                default: null as string | null,
                describe: 'Path to the config file (only for standalone mode)',
            })
            .option('frontend', {
                type: 'string',
                choices: FRONTEND_MODES,
                describe: 'Frontend implementation to serve ("compat" or "react")',
            })
            .option('enableIPv6', {
                type: 'string',
                default: null as string | null,
                describe: 'Enables IPv6 protocol',
            })
            .option('enableIPv4', {
                type: 'string',
                default: null as string | null,
                describe: 'Enables IPv4 protocol',
            })
            .option('port', {
                type: 'number',
                default: null as number | null,
                describe: 'Sets the server listening port',
            })
            .option('dnsPreferIPv6', {
                type: 'boolean',
                default: null as boolean | null,
                describe:
                    "Prefers IPv6 for DNS\nYou should probably have the enabled if you're on an IPv6 only network",
            })
            .option('browserLaunchEnabled', {
                type: 'boolean',
                default: null as boolean | null,
                describe: 'Automatically launch SillyTavern in the browser',
            })
            .option('browserLaunchHostname', {
                type: 'string',
                default: null as string | null,
                describe:
                    "Sets the browser launch hostname, best left on 'auto'.\nUse values like 'localhost', 'st.example.com'",
            })
            .option('browserLaunchPort', {
                type: 'number',
                default: null as number | null,
                describe:
                    'Overrides the port for browser launch with open your browser with this port and ignore what port the server is running on. -1 is use server port',
            })
            .option('browserLaunchAvoidLocalhost', {
                type: 'boolean',
                default: null as boolean | null,
                describe:
                    "Avoids using 'localhost' for browser launch in auto mode.\nUse if you don't have 'localhost' in your hosts file",
            })
            .option('listen', {
                type: 'boolean',
                default: null as boolean | null,
                describe: 'Whether to listen on all network interfaces',
            })
            .option('listenAddressIPv6', {
                type: 'string',
                default: null as string | null,
                describe: 'Specific IPv6 address to listen to',
            })
            .option('listenAddressIPv4', {
                type: 'string',
                default: null as string | null,
                describe: 'Specific IPv4 address to listen to',
            })
            .option('corsProxy', {
                type: 'boolean',
                default: null as boolean | null,
                describe: 'Enables CORS proxy',
            })
            .option('disableCsrf', {
                type: 'boolean',
                default: null as boolean | null,
                describe: 'Disables CSRF protection - NOT RECOMMENDED',
            })
            .option('ssl', {
                type: 'boolean',
                default: null as boolean | null,
                describe: 'Enables SSL',
            })
            .option('certPath', {
                type: 'string',
                default: null as string | null,
                describe: 'Path to SSL certificate file',
            })
            .option('keyPath', {
                type: 'string',
                default: null as string | null,
                describe: 'Path to SSL private key file',
            })
            .option('keyPassphrase', {
                type: 'string',
                default: null as string | null,
                describe: 'Passphrase for the SSL private key',
            })
            .option('whitelist', {
                type: 'boolean',
                default: null as boolean | null,
                describe: 'Enables whitelist mode',
            })
            .option('dataRoot', {
                type: 'string',
                default: null as string | null,
                describe: 'Root directory for data storage (only for standalone mode)',
            })
            .option('basicAuthMode', {
                type: 'boolean',
                default: null as boolean | null,
                describe: 'Enables basic authentication',
            })
            .option('enableKeepAlive', {
                type: 'boolean',
                default: null as boolean | null,
                describe: 'Enable HTTP/HTTPS keep-alive globally',
            })
            .option('requestProxyEnabled', {
                type: 'boolean',
                default: null as boolean | null,
                describe: 'Enables a use of proxy for outgoing requests',
            })
            .option('requestProxyUrl', {
                type: 'string',
                default: null as string | null,
                describe: 'Request proxy URL (HTTP or SOCKS protocols)',
            })
            .option('requestProxyBypass', {
                type: 'array',
                describe: 'Request proxy bypass list (space separated list of hosts)',
            })
            .option('heartbeatInterval', {
                type: 'number',
                default: null as number | null,
                describe: 'Interval in seconds to write a heartbeat file. 0 to disable.',
            })
            /* DEPRECATED options */
            .option('autorun', {
                type: 'boolean',
                default: null as boolean | null,
                describe: 'DEPRECATED: Use "browserLaunchEnabled" instead.',
            })
            .option('autorunHostname', {
                type: 'string',
                default: null as string | null,
                describe: 'DEPRECATED: Use "browserLaunchHostname" instead.',
            })
            .option('autorunPortOverride', {
                type: 'number',
                default: null as number | null,
                describe: 'DEPRECATED: Use "browserLaunchPort" instead.',
            })
            .option('avoidLocalhost', {
                type: 'boolean',
                default: null as boolean | null,
                describe: 'DEPRECATED: Use "browserLaunchAvoidLocalhost" instead.',
            })
            .parseSync();

        const isGlobal = globalThis.FORCE_GLOBAL_MODE ?? cliArguments.global ?? false;
        const defaultConfig = this.getDefaultConfig(isGlobal);

        if (isGlobal && cliArguments.configPath) {
            console.warn(color.yellow('Warning: "--configPath" argument is ignored in global mode'));
        }

        if (isGlobal && cliArguments.dataRoot) {
            console.warn(color.yellow('Warning: "--dataRoot" argument is ignored in global mode'));
        }

        const configPath = isGlobal ? defaultConfig.configPath : (cliArguments.configPath ?? defaultConfig.configPath);
        if (isGlobal && !fs.existsSync(path.dirname(configPath))) {
            fs.mkdirSync(path.dirname(configPath), { recursive: true });
        }
        initConfig(configPath);

        const dataRoot = isGlobal
            ? defaultConfig.dataRoot
            : (cliArguments.dataRoot ?? getConfigValue<string>('dataRoot', defaultConfig.dataRoot));
        try {
            if (!fs.existsSync(dataRoot)) {
                fs.mkdirSync(dataRoot, { recursive: true });
            }
        } catch (err) {
            console.warn(
                color.yellow(
                    `Warning: Failed to create data root directory at ${dataRoot}. Please make sure the path is correct and writable.`,
                ),
                err,
            );
        }

        const rawFrontend = cliArguments.frontend ?? getConfigValue<string>('frontend', defaultConfig.frontend);
        let frontend: FrontendMode = defaultConfig.frontend;
        if (rawFrontend === 'compat' || rawFrontend === 'react') {
            frontend = rawFrontend;
        } else {
            console.warn(
                color.red('`frontend` option invalid'),
                '\n use:',
                FRONTEND_MODES,
                '\n setting to:',
                defaultConfig.frontend,
            );
        }

        const result: CommandLineArguments = {
            configPath,
            dataRoot,
            port: cliArguments.port ?? getConfigValue<number>('port', defaultConfig.port, 'number'),
            frontend,
            listen: cliArguments.listen ?? getConfigValue<boolean>('listen', defaultConfig.listen, 'boolean'),
            listenAddressIPv6:
                cliArguments.listenAddressIPv6 ??
                getConfigValue<string>('listenAddress.ipv6', defaultConfig.listenAddressIPv6),
            listenAddressIPv4:
                cliArguments.listenAddressIPv4 ??
                getConfigValue<string>('listenAddress.ipv4', defaultConfig.listenAddressIPv4),
            enableIPv4:
                parseBoolOrAuto(cliArguments.enableIPv4) ??
                parseBoolOrAuto(getConfigValue('protocol.ipv4', defaultConfig.enableIPv4)) ??
                defaultConfig.enableIPv4,
            enableIPv6:
                parseBoolOrAuto(cliArguments.enableIPv6) ??
                parseBoolOrAuto(getConfigValue('protocol.ipv6', defaultConfig.enableIPv6)) ??
                defaultConfig.enableIPv6,
            dnsPreferIPv6:
                cliArguments.dnsPreferIPv6 ??
                getConfigValue<boolean>('dnsPreferIPv6', defaultConfig.dnsPreferIPv6, 'boolean'),
            heartbeatInterval:
                cliArguments.heartbeatInterval ??
                getConfigValue<number>('heartbeatInterval', defaultConfig.heartbeatInterval, 'number'),
            browserLaunchEnabled:
                cliArguments.browserLaunchEnabled ??
                cliArguments.autorun ??
                getConfigValue<boolean>('browserLaunch.enabled', defaultConfig.browserLaunchEnabled, 'boolean'),
            browserLaunchHostname:
                cliArguments.browserLaunchHostname ??
                cliArguments.autorunHostname ??
                getConfigValue<string>('browserLaunch.hostname', defaultConfig.browserLaunchHostname),
            browserLaunchPort:
                cliArguments.browserLaunchPort ??
                cliArguments.autorunPortOverride ??
                getConfigValue<number>('browserLaunch.port', defaultConfig.browserLaunchPort, 'number'),
            browserLaunchAvoidLocalhost:
                cliArguments.browserLaunchAvoidLocalhost ??
                cliArguments.avoidLocalhost ??
                getConfigValue<boolean>(
                    'browserLaunch.avoidLocalhost',
                    defaultConfig.browserLaunchAvoidLocalhost,
                    'boolean',
                ),
            enableCorsProxy:
                cliArguments.corsProxy ??
                getConfigValue<boolean>('enableCorsProxy', defaultConfig.enableCorsProxy, 'boolean'),
            disableCsrf:
                cliArguments.disableCsrf ??
                getConfigValue<boolean>('disableCsrfProtection', defaultConfig.disableCsrf, 'boolean'),
            ssl: cliArguments.ssl ?? getConfigValue<boolean>('ssl.enabled', defaultConfig.ssl, 'boolean'),
            certPath: cliArguments.certPath ?? getConfigValue<string>('ssl.certPath', defaultConfig.certPath),
            keyPath: cliArguments.keyPath ?? getConfigValue<string>('ssl.keyPath', defaultConfig.keyPath),
            keyPassphrase:
                cliArguments.keyPassphrase ?? getConfigValue<string>('ssl.keyPassphrase', defaultConfig.keyPassphrase),
            whitelistMode:
                cliArguments.whitelist ??
                getConfigValue<boolean>('whitelistMode', defaultConfig.whitelistMode, 'boolean'),
            basicAuthMode:
                cliArguments.basicAuthMode ??
                getConfigValue<boolean>('basicAuthMode', defaultConfig.basicAuthMode, 'boolean'),
            enableKeepAlive:
                cliArguments.enableKeepAlive ??
                getConfigValue<boolean>('enableKeepAlive', defaultConfig.enableKeepAlive, 'boolean'),
            requestProxyEnabled:
                cliArguments.requestProxyEnabled ??
                getConfigValue<boolean>('requestProxy.enabled', defaultConfig.requestProxyEnabled, 'boolean'),
            requestProxyUrl:
                cliArguments.requestProxyUrl ??
                getConfigValue<string>('requestProxy.url', defaultConfig.requestProxyUrl),
            requestProxyBypass: cliArguments.requestProxyBypass
                ? cliArguments.requestProxyBypass.map(String)
                : getConfigValue<string[]>('requestProxy.bypass', [...defaultConfig.requestProxyBypass]),
            getIPv4ListenUrl: function () {
                const isValid = ipRegex.v4({ exact: true }).test(this.listenAddressIPv4);
                return new URL(
                    (this.ssl ? 'https://' : 'http://') +
                        (this.listen ? (isValid ? this.listenAddressIPv4 : '0.0.0.0') : '127.0.0.1') +
                        `:${this.port}`,
                );
            },
            getIPv6ListenUrl: function () {
                const isValid = ipRegex.v6({ exact: true }).test(this.listenAddressIPv6);
                return new URL(
                    (this.ssl ? 'https://' : 'http://') +
                        (this.listen ? (isValid ? this.listenAddressIPv6 : '[::]') : '[::1]') +
                        `:${this.port}`,
                );
            },
            getBrowserLaunchHostname: async function ({ useIPv6, useIPv4 }) {
                if (this.browserLaunchHostname === 'auto') {
                    if (useIPv6 && useIPv4) {
                        return this.browserLaunchAvoidLocalhost ? '[::1]' : 'localhost';
                    }

                    if (useIPv6) {
                        return '[::1]';
                    }

                    if (useIPv4) {
                        return '127.0.0.1';
                    }
                }

                return this.browserLaunchHostname;
            },
            getBrowserLaunchUrl: function (hostname: string) {
                const browserLaunchPort = this.browserLaunchPort >= 0 ? this.browserLaunchPort : this.port;
                return new URL(`${this.ssl ? 'https://' : 'http://'}${hostname}:${browserLaunchPort}`);
            },
        };

        if (!this.booleanAutoOptions.includes(result.enableIPv6)) {
            console.warn(
                color.red('`protocol: ipv6` option invalid'),
                '\n use:',
                this.booleanAutoOptions,
                '\n setting to:',
                defaultConfig.enableIPv6,
            );
            result.enableIPv6 = defaultConfig.enableIPv6;
        }

        if (!this.booleanAutoOptions.includes(result.enableIPv4)) {
            console.warn(
                color.red('`protocol: ipv4` option invalid'),
                '\n use:',
                this.booleanAutoOptions,
                '\n setting to:',
                defaultConfig.enableIPv4,
            );
            result.enableIPv4 = defaultConfig.enableIPv4;
        }

        return result;
    }
}
