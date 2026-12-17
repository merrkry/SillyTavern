import http from 'node:http';
import https from 'node:https';
import process from 'node:process';
import { ProxyAgent } from 'proxy-agent';
import { EnvHttpProxyAgent, setGlobalDispatcher, ProxyAgent as UndiciProxyAgent } from 'undici';
import { color, isValidUrl } from './util.js';

const LOG_HEADER = '[Request Proxy]';

export interface ProxySettings {
    enabled: boolean;
    url: string;
    bypass?: string[];
    enableKeepAlive?: boolean;
    privateRequestFilterEnabled?: boolean;
}

/**
 * Initialize request proxy for both Node http/https global agents and undici's global dispatcher (native fetch).
 */
export default function initRequestProxy({
    enabled,
    url,
    bypass,
    enableKeepAlive,
    privateRequestFilterEnabled,
}: ProxySettings): void {
    try {
        if (!enabled) {
            return;
        }

        if (privateRequestFilterEnabled) {
            console.warn(
                color.yellow(LOG_HEADER),
                'Warning: Request proxy is enabled while private request filter is also enabled. Only URLs that BYPASS the request proxy will be checked.',
            );
            console.warn(
                color.yellow(LOG_HEADER),
                'To ensure all requests are properly filtered, disable the request proxy.',
            );
        }

        if (!url) {
            console.error(color.red(LOG_HEADER), 'No proxy URL provided');
            return;
        }

        if (!isValidUrl(url)) {
            console.error(color.red(LOG_HEADER), 'Invalid proxy URL provided');
            return;
        }

        // ProxyAgent uses proxy-from-env under the hood
        process.env.all_proxy = url;

        const hasBypass = Array.isArray(bypass) && bypass.length > 0;
        if (hasBypass) {
            process.env.no_proxy = bypass.join(',');
        }

        const httpAgent = http.globalAgent;
        const httpsAgent = https.globalAgent;

        const proxyAgent = new ProxyAgent({ httpAgent, httpsAgent, keepAlive: enableKeepAlive });

        http.globalAgent = proxyAgent;
        https.globalAgent = proxyAgent as unknown as https.Agent;

        // Configure undici global dispatcher so native fetch() also uses the HTTP/HTTPS proxy
        const parsedUrl = new URL(url);
        if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') {
            const dispatcher = hasBypass
                ? new EnvHttpProxyAgent({
                      httpProxy: url,
                      httpsProxy: url,
                      noProxy: bypass.join(','),
                  })
                : new UndiciProxyAgent({ uri: url });
            setGlobalDispatcher(dispatcher);
        } else {
            console.warn(
                color.yellow(LOG_HEADER),
                `Native fetch proxy via undici supports http/https proxy URLs; protocol "${parsedUrl.protocol}" will only apply to Node http/https agents.`,
            );
        }

        console.info();
        console.info(color.green(LOG_HEADER), 'Proxy URL is used:', color.blue(url));
        console.info();
    } catch (error) {
        console.error(color.red(LOG_HEADER), 'Failed to initialize request proxy:', error);
    }
}
