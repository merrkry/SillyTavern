import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import process from 'node:process';
import type { Express } from 'express';
import type { CommandLineArguments } from './core/command-line.js';
import { router as userDataRouter } from './core/users.js';
import { color, getHasIP, urlHostnameToIPv6 } from './core/util.js';
import { router as anthropicRouter } from './routes/anthropic.js';
import { router as assetsRouter } from './routes/assets.js';
import { router as avatarsRouter } from './routes/avatars.js';
import { router as azureRouter } from './routes/azure.js';
import { router as chatCompletionsRouter } from './routes/backends/chat-completions/index.js';
import { router as backgroundsRouter } from './routes/backgrounds.js';
import { router as backupsRouter } from './routes/backups.js';
import { router as charactersRouter } from './routes/characters.js';
import { router as chatsRouter } from './routes/chats.js';
import { router as contentManagerRouter } from './routes/content-manager.js';
import { router as dataMaidRouter } from './routes/data-maid.js';
import { router as extensionsRouter } from './routes/extensions.js';
import { router as filesRouter } from './routes/files.js';
import { router as googleRouter } from './routes/google.js';
import { router as groupsRouter } from './routes/groups.js';
import { router as imageGenRouter } from './routes/image-gen/index.js';
import { router as imageMetadataRouter } from './routes/image-metadata.js';
import { router as imagesRouter } from './routes/images.js';
import { router as minimaxRouter } from './routes/minimax.js';
import { router as movingUIRouter } from './routes/moving-ui.js';
import { router as nanogptRouter } from './routes/nanogpt.js';
import { router as novelAiRouter } from './routes/novelai.js';
import { router as openAiRouter } from './routes/openai.js';
import { router as openRouterRouter } from './routes/openrouter.js';
import { router as presetsRouter } from './routes/presets.js';
import { router as quickRepliesRouter } from './routes/quick-replies.js';
import { router as searchRouter } from './routes/search.js';
import { router as secretsRouter } from './routes/secrets.js';
import { router as settingsRouter } from './routes/settings.js';
import { router as speechRouter } from './routes/speech.js';
import { router as spritesRouter } from './routes/sprites.js';
import { router as statsRouter } from './routes/stats.js';
import { router as themesRouter } from './routes/themes.js';
import { router as thumbnailRouter } from './routes/thumbnails.js';
import { router as tokenizersRouter } from './routes/tokenizers.js';
import { router as translateRouter } from './routes/translate.js';
import { router as usersAdminRouter } from './routes/users-admin.js';
import { router as usersPrivateRouter } from './routes/users-private.js';
import { router as vectorsRouter } from './routes/vectors/index.js';
import { router as volcengineRouter } from './routes/volcengine.js';
import { router as worldInfoRouter } from './routes/worldinfo.js';

export interface ServerStartupResult {
    v6Failed: boolean;
    v4Failed: boolean;
    v6Error?: unknown;
    v4Error?: unknown;
    useIPv6: boolean;
    useIPv4: boolean;
}

export function redirectDeprecatedEndpoints(app: Express): void {
    const redirect = (src: string, destination: string) => {
        app.use(src, (_req, res) => {
            console.warn(`API endpoint ${src} is deprecated; use ${destination} instead`);
            res.redirect(308, destination);
        });
    };

    redirect('/createcharacter', '/api/characters/create');
    redirect('/renamecharacter', '/api/characters/rename');
    redirect('/editcharacter', '/api/characters/edit');
    redirect('/editcharacterattribute', '/api/characters/edit-attribute');
    redirect('/v2/editcharacterattribute', '/api/characters/merge-attributes');
    redirect('/deletecharacter', '/api/characters/delete');
    redirect('/getcharacters', '/api/characters/all');
    redirect('/getonecharacter', '/api/characters/get');
    redirect('/getallchatsofcharacter', '/api/characters/chats');
    redirect('/importcharacter', '/api/characters/import');
    redirect('/dupecharacter', '/api/characters/duplicate');
    redirect('/exportcharacter', '/api/characters/export');
    redirect('/savechat', '/api/chats/save');
    redirect('/getchat', '/api/chats/get');
    redirect('/renamechat', '/api/chats/rename');
    redirect('/delchat', '/api/chats/delete');
    redirect('/exportchat', '/api/chats/export');
    redirect('/importgroupchat', '/api/chats/group/import');
    redirect('/importchat', '/api/chats/import');
    redirect('/getgroupchat', '/api/chats/group/get');
    redirect('/deletegroupchat', '/api/chats/group/delete');
    redirect('/savegroupchat', '/api/chats/group/save');
    redirect('/getgroups', '/api/groups/all');
    redirect('/creategroup', '/api/groups/create');
    redirect('/editgroup', '/api/groups/edit');
    redirect('/deletegroup', '/api/groups/delete');
    redirect('/getworldinfo', '/api/worldinfo/get');
    redirect('/deleteworldinfo', '/api/worldinfo/delete');
    redirect('/importworldinfo', '/api/worldinfo/import');
    redirect('/editworldinfo', '/api/worldinfo/edit');
    redirect('/getstats', '/api/stats/get');
    redirect('/recreatestats', '/api/stats/recreate');
    redirect('/updatestats', '/api/stats/update');
    redirect('/getbackgrounds', '/api/backgrounds/all');
    redirect('/delbackground', '/api/backgrounds/delete');
    redirect('/renamebackground', '/api/backgrounds/rename');
    redirect('/downloadbackground', '/api/backgrounds/upload');
    redirect('/savetheme', '/api/themes/save');
    redirect('/getuseravatars', '/api/avatars/get');
    redirect('/deleteuseravatar', '/api/avatars/delete');
    redirect('/uploaduseravatar', '/api/avatars/upload');
    redirect('/deletequickreply', '/api/quick-replies/delete');
    redirect('/savequickreply', '/api/quick-replies/save');
    redirect('/uploadimage', '/api/images/upload');
    redirect('/listimgfiles/:folder', '/api/images/list/:folder');
    redirect('/api/content/import', '/api/content/importURL');
    redirect('/savemovingui', '/api/moving-ui/save');
    redirect('/api/serpapi/search', '/api/search/serpapi');
    redirect('/api/serpapi/visit', '/api/search/visit');
    redirect('/api/serpapi/transcript', '/api/search/transcript');
}

export function setupPrivateEndpoints(app: Express): void {
    app.use('/', userDataRouter);
    app.use('/api/users', usersPrivateRouter);
    app.use('/api/users', usersAdminRouter);
    app.use('/api/moving-ui', movingUIRouter);
    app.use('/api/images', imagesRouter);
    app.use('/api/quick-replies', quickRepliesRouter);
    app.use('/api/avatars', avatarsRouter);
    app.use('/api/themes', themesRouter);
    app.use('/api/openai', openAiRouter);
    app.use('/api/google', googleRouter);
    app.use('/api/anthropic', anthropicRouter);
    app.use('/api/tokenizers', tokenizersRouter);
    app.use('/api/presets', presetsRouter);
    app.use('/api/secrets', secretsRouter);
    app.use('/thumbnail', thumbnailRouter);
    app.use('/api/novelai', novelAiRouter);
    app.use('/api/extensions', extensionsRouter);
    app.use('/api/assets', assetsRouter);
    app.use('/api/files', filesRouter);
    app.use('/api/characters', charactersRouter);
    app.use('/api/chats', chatsRouter);
    app.use('/api/groups', groupsRouter);
    app.use('/api/worldinfo', worldInfoRouter);
    app.use('/api/stats', statsRouter);
    app.use('/api/backgrounds', backgroundsRouter);
    app.use('/api/sprites', spritesRouter);
    app.use('/api/content', contentManagerRouter);
    app.use('/api/settings', settingsRouter);
    app.use('/api/sd', imageGenRouter);
    app.use('/api/vector', vectorsRouter);
    app.use('/api/translate', translateRouter);
    app.use('/api/search', searchRouter);
    app.use('/api/openrouter', openRouterRouter);
    app.use('/api/nanogpt', nanogptRouter);
    app.use('/api/backends/chat-completions', chatCompletionsRouter);
    app.use('/api/speech', speechRouter);
    app.use('/api/azure', azureRouter);
    app.use('/api/volcengine', volcengineRouter);
    app.use('/api/minimax', minimaxRouter);
    app.use('/api/data-maid', dataMaidRouter);
    app.use('/api/backups', backupsRouter);
    app.use('/api/image-metadata', imageMetadataRouter);
}

export class ServerStartup {
    private readonly app: Express;
    private readonly cliArgs: CommandLineArguments;

    constructor(app: Express, cliArgs: CommandLineArguments) {
        this.app = app;
        this.cliArgs = cliArgs;
    }

    private fatal(message: string): never {
        console.error(color.red(message));
        process.exit(1);
    }

    private isAddressInUseError(error: unknown): error is NodeJS.ErrnoException {
        return (
            typeof error === 'object' &&
            error !== null &&
            'code' in error &&
            (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
        );
    }

    private getListenAddress(url: URL, ipVersion: number): string {
        const host = ipVersion === 6 ? urlHostnameToIPv6(url.hostname) : url.hostname;
        return `${host}:${Number(url.port || (this.cliArgs.ssl ? 443 : 80))}`;
    }

    private getAddressInUseMessage(url: URL, ipVersion: number): string {
        const listenAddress = this.getListenAddress(url, ipVersion);
        return `Address ${listenAddress} is already in use. Another SillyTavern instance may already be running. Stop the other process or change "port" in config.yaml.`;
    }

    private verifySslOptions(): void {
        if (!this.cliArgs.ssl) return;
        if (!this.cliArgs.certPath)
            this.fatal('Error: SSL certificate path is required when using HTTPS. Check your config');
        if (!this.cliArgs.keyPath) this.fatal('Error: SSL key path is required when using HTTPS. Check your config');
        if (!fs.existsSync(this.cliArgs.certPath)) this.fatal('Error: SSL certificate path does not exist');
        if (!fs.existsSync(this.cliArgs.keyPath)) this.fatal('Error: SSL key path does not exist');
    }

    private createHttpsServer(url: URL, ipVersion: number): Promise<void> {
        this.verifySslOptions();
        return new Promise((resolve, reject) => {
            const sslOptions: https.ServerOptions = {
                cert: fs.readFileSync(this.cliArgs.certPath),
                key: fs.readFileSync(this.cliArgs.keyPath),
                passphrase: String(this.cliArgs.keyPassphrase ?? ''),
            };
            const server = https.createServer(sslOptions, this.app);
            server.on('error', reject);
            server.on('listening', resolve);

            const host = ipVersion === 6 ? urlHostnameToIPv6(url.hostname) : url.hostname;
            server.listen({ host, port: Number(url.port || 443), ipv6Only: true });
        });
    }

    private createHttpServer(url: URL, ipVersion: number): Promise<void> {
        return new Promise((resolve, reject) => {
            const server = http.createServer(this.app);
            server.on('error', reject);
            server.on('listening', resolve);

            const host = ipVersion === 6 ? urlHostnameToIPv6(url.hostname) : url.hostname;
            server.listen({ host, port: Number(url.port || 80), ipv6Only: true });
        });
    }

    private async startHTTPorHTTPS(useIPv6: boolean, useIPv4: boolean): Promise<[boolean, boolean, unknown, unknown]> {
        let v6Failed = false;
        let v4Failed = false;
        let v6Error: unknown;
        let v4Error: unknown;

        const createFunc = this.cliArgs.ssl ? this.createHttpsServer.bind(this) : this.createHttpServer.bind(this);

        if (useIPv6) {
            try {
                await createFunc(this.cliArgs.getIPv6ListenUrl(), 6);
            } catch (error) {
                console.error('Warning: failed to start server on IPv6');
                if (this.isAddressInUseError(error)) {
                    console.error(this.getAddressInUseMessage(this.cliArgs.getIPv6ListenUrl(), 6));
                } else {
                    console.error(error);
                }
                v6Failed = true;
                v6Error = error;
            }
        }

        if (useIPv4) {
            try {
                await createFunc(this.cliArgs.getIPv4ListenUrl(), 4);
            } catch (error) {
                console.error('Warning: failed to start server on IPv4');
                if (this.isAddressInUseError(error)) {
                    console.error(this.getAddressInUseMessage(this.cliArgs.getIPv4ListenUrl(), 4));
                } else {
                    console.error(error);
                }
                v4Failed = true;
                v4Error = error;
            }
        }

        return [v6Failed, v4Failed, v6Error, v4Error];
    }

    private handleServerListenFail({
        v6Failed,
        v4Failed,
        v6Error,
        v4Error,
        useIPv6,
        useIPv4,
    }: ServerStartupResult): void {
        if (v6Failed && !useIPv4) {
            if (this.isAddressInUseError(v6Error)) {
                this.fatal(
                    'Error: Startup aborted because IPv6 is the only enabled protocol and its listen port is already in use.',
                );
            }
            this.fatal('Error: Failed to start server on IPv6 and IPv4 disabled');
        }
        if (v4Failed && !useIPv6) {
            if (this.isAddressInUseError(v4Error)) {
                this.fatal(
                    'Error: Startup aborted because IPv4 is the only enabled protocol and its listen port is already in use.',
                );
            }
            this.fatal('Error: Failed to start server on IPv4 and IPv6 disabled');
        }
        if (v6Failed && v4Failed) {
            if (this.isAddressInUseError(v6Error) && this.isAddressInUseError(v4Error)) {
                this.fatal(
                    'Error: Failed to start server because the configured IPv6 and IPv4 listen ports are already in use.',
                );
            }
            this.fatal('Error: Failed to start server on both IPv6 and IPv4');
        }
    }

    async start(): Promise<ServerStartupResult> {
        let useIPv6 = this.cliArgs.enableIPv6 === true;
        let useIPv4 = this.cliArgs.enableIPv4 === true;

        if (this.cliArgs.enableIPv6 === 'auto' || this.cliArgs.enableIPv4 === 'auto') {
            const ipQuery = await getHasIP();
            const hasIPv6 = this.cliArgs.listen ? ipQuery.hasIPv6Any : ipQuery.hasIPv6Local;
            if (this.cliArgs.enableIPv6 === 'auto') {
                useIPv6 = hasIPv6;
            }
            if (hasIPv6) {
                console.log(useIPv6 ? color.green('IPv6 support detected') : 'IPv6 support detected (but disabled)');
            }

            const hasIPv4 = this.cliArgs.listen ? ipQuery.hasIPv4Any : ipQuery.hasIPv4Local;
            if (this.cliArgs.enableIPv4 === 'auto') {
                useIPv4 = hasIPv4;
            }
            if (hasIPv4) {
                console.log(useIPv4 ? color.green('IPv4 support detected') : 'IPv4 support detected (but disabled)');
            }

            if (this.cliArgs.enableIPv6 === 'auto' && this.cliArgs.enableIPv4 === 'auto' && !hasIPv6 && !hasIPv4) {
                this.fatal('Both IPv6 and IPv4 are not detected');
            }
        }

        if (!useIPv6 && !useIPv4) {
            this.fatal('Both IPv6 and IPv4 are disabled or not detected');
        }

        const [v6Failed, v4Failed, v6Error, v4Error] = await this.startHTTPorHTTPS(useIPv6, useIPv4);
        const result: ServerStartupResult = { v6Failed, v4Failed, v6Error, v4Error, useIPv6, useIPv4 };
        this.handleServerListenFail(result);
        return result;
    }
}
