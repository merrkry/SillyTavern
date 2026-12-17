import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readAllChunks, tryParse } from '../../../src/server/core/util.js';

export interface MockServerOptions {
    host?: string;
    port?: number;
}

interface ChatCompletionRequestBody {
    model?: string;
    max_tokens?: number;
    messages?: Array<{ role?: string; content?: unknown }>;
}

export class MockServer {
    host: string;
    port: number;
    server?: http.Server;

    constructor({ host, port }: MockServerOptions = {}) {
        this.host = host ?? '127.0.0.1';
        this.port = port ?? 3000;
    }

    handleChatCompletions(jsonBody: ChatCompletionRequestBody | undefined) {
        const messages = jsonBody?.messages;
        const lastMessage = messages?.[messages.length - 1];
        return {
            choices: [
                {
                    finish_reason: 'stop',
                    index: 0,
                    message: {
                        role: 'assistant',
                        reasoning_content: `${jsonBody?.model}\n${messages?.length}\n${jsonBody?.max_tokens}`,
                        content: String(lastMessage?.content ?? 'No prompt messages.'),
                    },
                },
            ],
            created: 0,
            model: jsonBody?.model,
        };
    }

    async start(): Promise<void> {
        return new Promise((resolve, reject) => {
            this.server = http.createServer(async (req, res) => {
                try {
                    const chunks = await readAllChunks(req);
                    const jsonBody = tryParse<ChatCompletionRequestBody>(Buffer.concat(chunks).toString('utf8'));
                    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
                        const mockResponse = this.handleChatCompletions(jsonBody);
                        res.writeHead(200, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify(mockResponse));
                    } else {
                        res.writeHead(404);
                        res.end();
                    }
                } catch {
                    res.writeHead(500);
                    res.end();
                }
            });

            this.server.on('error', (err) => {
                reject(err);
            });

            this.server.listen(this.port, this.host, () => {
                const address = this.server?.address();
                if (address && typeof address === 'object') {
                    this.port = (address as AddressInfo).port;
                }
                resolve();
            });
        });
    }

    async stop(): Promise<void> {
        return new Promise((resolve, reject) => {
            if (!this.server) {
                reject(new Error('Server is not running.'));
                return;
            }
            this.server.closeAllConnections();
            this.server.close((err?: NodeJS.ErrnoException) => {
                if (err && err.code !== 'ERR_SERVER_NOT_RUNNING') {
                    reject(err);
                    return;
                }
                resolve();
            });
        });
    }
}
