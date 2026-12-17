import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import process from 'node:process';
import util from 'node:util';
import compression from 'compression';
import cookieSession from 'cookie-session';
import cors from 'cors';
import { csrfSync } from 'csrf-sync';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import multer from 'multer';
import open, { apps } from 'open';
import responseTime from 'response-time';
import './core/fetch-patch.js';
import { UPLOADS_DIRECTORY } from './core/constants.js';
import { loadPlugins } from './core/plugin-loader.js';
import initPrivateRequestFilter from './core/private-request-filter.js';
import initRequestProxy from './core/request-proxy.js';
import { serverDirectory } from './core/server-directory.js';
import { EVENT_NAMES, serverEvents } from './core/server-events.js';
import {
    cleanUploads,
    ensurePublicDirectoriesExist,
    getCookieSecret,
    getCookieSessionName,
    getSessionCookieAge,
    getUserDirectoriesList,
    initUserStorage,
    loginPageMiddleware,
    migratePublicOverrides,
    migrateSystemPrompts,
    migrateUserData,
    requireLoginMiddleware,
    setUserDataMiddleware,
    shouldRedirectToLogin,
    verifySecuritySettings,
} from './core/users.js';
import {
    color,
    getConfigValue,
    getSeparator,
    getVersion,
    removeColorFormatting,
    safeReadFileSync,
    setupLogLevel,
    setWindowTitle,
} from './core/util.js';
import accessLoggerMiddleware, { getAccessLogPath, migrateAccessLog } from './middleware/accessLogWriter.js';
import basicAuthMiddleware from './middleware/basicAuth.js';
import cacheBuster from './middleware/cacheBuster.js';
import corsProxyMiddleware from './middleware/corsProxy.js';
import { createFrontendServeMiddleware } from './middleware/frontendServe.js';
import hostWhitelistMiddleware from './middleware/hostWhitelist.js';
import multerMonkeyPatch from './middleware/multerMonkeyPatch.js';
import userCssMiddleware from './middleware/userCss.js';
import getWhitelistMiddleware from './middleware/whitelist.js';
import { diskCache } from './routes/characters.js';
import { checkForNewContent } from './routes/content-manager.js';
import { migrateGroupChatsMetadataFormat } from './routes/groups.js';
import { migrateFlatSecrets } from './routes/secrets.js';
import { init as settingsInit } from './routes/settings.js';
import { init as statsInit, onExit as statsOnExit } from './routes/stats.js';
import { router as usersPublicRouter } from './routes/users-public.js';
import {
    redirectDeprecatedEndpoints,
    ServerStartup,
    type ServerStartupResult,
    setupPrivateEndpoints,
} from './server-startup.js';

util.inspect.defaultOptions.maxArrayLength = null;
util.inspect.defaultOptions.maxStringLength = null;
util.inspect.defaultOptions.depth = 4;

const cliArgs = globalThis.COMMAND_LINE_ARGS;

if (!cliArgs.enableIPv6 && !cliArgs.enableIPv4) {
    console.error("error: You can't disable all internet protocols: at least IPv6 or IPv4 must be enabled.");
    process.exit(1);
}

http.globalAgent = new http.Agent({ keepAlive: cliArgs.enableKeepAlive });
https.globalAgent = new https.Agent({ keepAlive: cliArgs.enableKeepAlive });

export const app = express();
app.use(helmet({ contentSecurityPolicy: false }));
app.use(compression());
app.use(responseTime());

app.use(express.json({ limit: '500mb' }));
app.use(express.urlencoded({ extended: true, limit: '500mb' }));

// CORS Settings
const corsEnabled = getConfigValue('cors.enabled', true, 'boolean');
if (corsEnabled) {
    const corsOrigin = getConfigValue('cors.origin', 'null');
    const corsMethods = getConfigValue('cors.methods', ['OPTIONS']);
    const corsAllowedHeaders = getConfigValue('cors.allowedHeaders', []);
    const corsExposedHeaders = getConfigValue('cors.exposedHeaders', []);
    const corsCredentials = getConfigValue('cors.credentials', false, 'boolean');
    const corsMaxAge = getConfigValue('cors.maxAge', null, 'number');

    const corsOptions: cors.CorsOptions = {
        origin: corsOrigin,
        methods: corsMethods,
        credentials: corsCredentials,
    };
    if (Array.isArray(corsAllowedHeaders) && corsAllowedHeaders.length > 0) {
        corsOptions.allowedHeaders = corsAllowedHeaders;
    }
    if (Array.isArray(corsExposedHeaders) && corsExposedHeaders.length > 0) {
        corsOptions.exposedHeaders = corsExposedHeaders;
    }
    if (corsMaxAge !== null && Number.isInteger(corsMaxAge)) {
        corsOptions.maxAge = corsMaxAge;
    }
    app.use(cors(corsOptions));
}

if (cliArgs.listen && cliArgs.basicAuthMode) {
    app.use(basicAuthMiddleware);
}

if (cliArgs.whitelistMode) {
    const whitelistMiddleware = await getWhitelistMiddleware();
    app.use(whitelistMiddleware);
}

app.use(hostWhitelistMiddleware);

if (cliArgs.listen) {
    app.use(accessLoggerMiddleware());
}

app.use(
    cookieSession({
        name: getCookieSessionName(),
        sameSite: 'lax',
        httpOnly: true,
        maxAge: getSessionCookieAge(),
        secret: getCookieSecret(globalThis.DATA_ROOT),
    }),
);

app.use(setUserDataMiddleware);

// CSRF Protection
if (!cliArgs.disableCsrf) {
    const csrfSyncProtection = csrfSync({
        getTokenFromState: (req) => {
            if (!req.session) {
                console.error('(CSRF error) getTokenFromState: Session object not initialized');
                return;
            }
            return req.session.csrfToken;
        },
        getTokenFromRequest: (req) => req.headers['x-csrf-token']?.toString(),
        storeTokenInState: (req, token) => {
            if (!req.session) {
                console.error('(CSRF error) storeTokenInState: Session object not initialized');
                return;
            }
            req.session.csrfToken = token;
        },
        skipCsrfProtection: (req) => (cliArgs.enableCorsProxy ? req.path.startsWith('/proxy/') : false),
        size: 32,
    });

    app.get('/csrf-token', (req, res) => {
        res.json({ token: csrfSyncProtection.generateToken(req) });
    });

    csrfSyncProtection.invalidCsrfTokenError.message = color.red(
        'Invalid CSRF token. Please refresh the page and try again.',
    );
    csrfSyncProtection.invalidCsrfTokenError.stack = undefined;

    app.use(csrfSyncProtection.csrfSynchronisedProtection);
} else {
    console.warn('\nCSRF protection is disabled. This will make your server vulnerable to CSRF attacks.\n');
    app.get('/csrf-token', (_req, res) => {
        res.json({ token: 'disabled' });
    });
}

// Frontend serving (compat or react build) + static fallback to public/
const frontendServe = createFrontendServeMiddleware(cliArgs.frontend);

app.get('/', cacheBuster.middleware, (request, response) => {
    if (shouldRedirectToLogin(request)) {
        const query = request.url.split('?')[1];
        const redirectUrl = query ? `/login?${query}` : '/login';
        return response.redirect(redirectUrl);
    }
    return response.sendFile(frontendServe.indexHtmlPath);
});

app.get('/callback/:source?', (request, response) => {
    const source = request.params.source;
    const query = request.url.split('?')[1];
    const searchParams = new URLSearchParams();
    if (source) searchParams.set('source', source);
    if (query) searchParams.set('query', query);
    return response.redirect(307, `/?${searchParams.toString()}`);
});

app.get('/login', loginPageMiddleware);

app.use(userCssMiddleware);
app.use(frontendServe.middleware);
app.use(express.static(path.join(serverDirectory, 'public'), { index: false }));

// Public API
app.use('/api/users', usersPublicRouter);

// Everything below requires authentication
app.use(requireLoginMiddleware);
app.post('/api/ping', (request, response) => {
    if (request.query.extend && request.session) {
        request.session.touch = Date.now();
    }
    response.sendStatus(204);
});

if (cliArgs.enableCorsProxy) {
    app.use('/proxy/:url(*)', corsProxyMiddleware);
} else {
    app.use('/proxy/:url(*)', (_req, res) => {
        const message = 'CORS proxy is disabled. Enable it in config.yaml or use the --corsProxy flag.';
        console.log(message);
        res.status(404).send(message);
    });
}

// File uploads
const uploadsPath = path.join(cliArgs.dataRoot, UPLOADS_DIRECTORY);
app.use(multer({ dest: uploadsPath, limits: { fieldSize: 500 * 1024 * 1024 } }).single('avatar'));
app.use(multerMonkeyPatch);

app.get('/version', async (_req, response) => {
    const data = await getVersion();
    response.send(data);
});

redirectDeprecatedEndpoints(app);
setupPrivateEndpoints(app);

async function preSetupTasks(): Promise<void> {
    const version = await getVersion();

    console.log();
    console.log(`SillyTavern ${version.pkgVersion} (frontend: ${color.cyan(cliArgs.frontend)})`);
    if (version.gitBranch && version.commitDate) {
        const date = new Date(version.commitDate);
        const localDate = date.toLocaleString('en-US', { timeZoneName: 'short' });
        console.log(`Running '${version.gitBranch}' (${version.gitRevision}) - ${localDate}`);
    }
    console.log();

    const directories = await getUserDirectoriesList();
    await migrateGroupChatsMetadataFormat(directories);
    await checkForNewContent(directories);
    await diskCache.verify(directories);
    migrateFlatSecrets(directories);
    cleanUploads();
    migrateAccessLog();

    await settingsInit();
    await statsInit();

    const pluginsDirectory = path.join(serverDirectory, 'plugins');
    const cleanupPlugins = await loadPlugins(app, pluginsDirectory);
    const consoleTitle = process.title;

    let isExiting = false;
    const exitProcess = async () => {
        if (isExiting) return;
        isExiting = true;
        await statsOnExit();
        if (typeof cleanupPlugins === 'function') {
            await cleanupPlugins();
        }
        diskCache.dispose();
        setWindowTitle(consoleTitle);
        process.exit();
    };

    process.on('SIGINT', exitProcess);
    process.on('SIGTERM', exitProcess);
    process.on('uncaughtException', (err) => {
        console.error('Uncaught exception:', err);
        exitProcess();
    });

    const requestFilterOptions = {
        listen: cliArgs.listen,
        enabled: !!getConfigValue('privateAddressWhitelist.enabled', false, 'boolean'),
        privateAddressWhitelist: getConfigValue('privateAddressWhitelist.allowedRanges', ['127.0.0.0/8', '::1/128']),
        logBlocked: !!getConfigValue('privateAddressWhitelist.log.blockedRequests', true, 'boolean'),
        logAllowed: !!getConfigValue('privateAddressWhitelist.log.allowedRequests', false, 'boolean'),
        allowUnresolvedHosts: !!getConfigValue('privateAddressWhitelist.allowUnresolvedHosts', false, 'boolean'),
        enableKeepAlive: cliArgs.enableKeepAlive,
        requestProxyEnabled: !!cliArgs.requestProxyEnabled,
    };
    initPrivateRequestFilter(requestFilterOptions);

    initRequestProxy({
        enabled: cliArgs.requestProxyEnabled,
        url: cliArgs.requestProxyUrl,
        bypass: cliArgs.requestProxyBypass,
        enableKeepAlive: cliArgs.enableKeepAlive,
        privateRequestFilterEnabled: requestFilterOptions.enabled,
    });
}

async function postSetupTasks(result: ServerStartupResult): Promise<void> {
    const browserLaunchHostname = await cliArgs.getBrowserLaunchHostname(result);
    const browserLaunchUrl = cliArgs.getBrowserLaunchUrl(browserLaunchHostname);
    const browserLaunchApp = String(getConfigValue('browserLaunch.browser', 'default') ?? '');

    if (cliArgs.browserLaunchEnabled) {
        try {
            const validBrowsers: Record<string, string | readonly string[]> =
                process.platform === 'android'
                    ? {}
                    : {
                          firefox: apps.firefox,
                          chrome: apps.chrome,
                          edge: apps.edge,
                          brave: apps.brave,
                      };
            const appName = validBrowsers[browserLaunchApp.trim().toLowerCase()];
            const openOptions = appName ? { app: { name: appName } } : {};

            console.log(`Launching in a browser: ${browserLaunchApp}...`);
            await open(browserLaunchUrl.toString(), openOptions);
        } catch (error) {
            console.error('Failed to launch the browser. Open the URL manually.', error);
        }
    }

    if (cliArgs.heartbeatInterval > 0) {
        const intervalMs = cliArgs.heartbeatInterval * 1000;
        const heartbeatPath = path.join(globalThis.DATA_ROOT, 'heartbeat.json');
        console.log(
            `Heartbeat enabled. Updating ${color.green(heartbeatPath)} every ${cliArgs.heartbeatInterval} seconds`,
        );

        const writeHeartbeat = () => {
            try {
                fs.writeFileSync(heartbeatPath, JSON.stringify({ timestamp: Date.now() }));
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                console.error(`Failed to write heartbeat file at ${color.green(heartbeatPath)}:`, msg);
            }
        };

        writeHeartbeat();
        setInterval(writeHeartbeat, intervalMs).unref();
    }

    setWindowTitle('SillyTavern WebServer');

    let logListen = 'SillyTavern is listening on';
    if (result.useIPv6 && !result.v6Failed) {
        logListen += color.green(` IPv6: ${cliArgs.getIPv6ListenUrl().host}`);
    }
    if (result.useIPv4 && !result.v4Failed) {
        logListen += color.green(` IPv4: ${cliArgs.getIPv4ListenUrl().host}`);
    }

    const goToLog = `Go to: ${color.blue(browserLaunchUrl)} to open SillyTavern`;
    const plainGoToLog = removeColorFormatting(goToLog);

    console.log(logListen);
    if (cliArgs.listen) {
        console.log();
        console.log(
            'To limit connections to internal localhost only ([::1] or 127.0.0.1), change the setting in config.yaml to "listen: false".',
        );
        console.log(
            'Check the "access.log" file in the data directory to inspect incoming connections:',
            color.green(getAccessLogPath()),
        );
    }
    console.log(`\n${getSeparator(plainGoToLog.length)}\n`);
    console.log(goToLog);
    console.log(`\n${getSeparator(plainGoToLog.length)}\n`);

    setupLogLevel();
    serverEvents.emit(EVENT_NAMES.SERVER_STARTED, { url: browserLaunchUrl });
}

function apply404AndErrorMiddleware(): void {
    const notFoundWebpage = safeReadFileSync(path.join(globalThis.DATA_ROOT, '_errors', 'url-not-found.html')) ?? '';
    app.use((_req, res) => {
        res.status(404).send(notFoundWebpage);
    });
    app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
        const status =
            typeof err === 'object' &&
            err !== null &&
            'status' in err &&
            typeof (err as { status: unknown }).status === 'number'
                ? (err as { status: number }).status
                : typeof err === 'object' &&
                    err !== null &&
                    'statusCode' in err &&
                    typeof (err as { statusCode: unknown }).statusCode === 'number'
                  ? (err as { statusCode: number }).statusCode
                  : 500;
        const message = err instanceof Error ? err.message : 'Internal Server Error';
        if (status >= 500) {
            console.error('Unhandled Express route error:', err);
        }
        if (!res.headersSent) {
            res.status(status).send(status >= 500 ? 'Internal Server Error' : message);
        }
    });
}

function setDnsResolutionOrder(): void {
    try {
        if (cliArgs.dnsPreferIPv6) {
            dns.setDefaultResultOrder('ipv6first');
            console.log('Preferring IPv6 for DNS resolution');
        } else {
            dns.setDefaultResultOrder('ipv4first');
            console.log('Preferring IPv4 for DNS resolution');
        }
    } catch {
        console.warn('Failed to set DNS resolution order.');
    }
}

initUserStorage(globalThis.DATA_ROOT)
    .then(setDnsResolutionOrder)
    .then(ensurePublicDirectoriesExist)
    .then(migrateUserData)
    .then(migrateSystemPrompts)
    .then(migratePublicOverrides)
    .then(verifySecuritySettings)
    .then(preSetupTasks)
    .then(apply404AndErrorMiddleware)
    .then(() => new ServerStartup(app, cliArgs).start())
    .then(postSetupTasks);
