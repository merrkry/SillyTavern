import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import type { Response as ExpressResponse } from 'express';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { CHAT_COMPLETION_SOURCES } from '../../src/server/core/constants.js';
import { flattenSchema, forwardFetchResponse } from '../../src/server/core/util.js';

interface MockExpressResponse extends PassThrough {
    statusCode: number;
    statusMessage: string;
}

function createMockExpressResponse(): MockExpressResponse {
    const response = new PassThrough() as MockExpressResponse;
    response.statusCode = 200;
    response.statusMessage = '';
    return response;
}

async function collectResponseBody(response: PassThrough): Promise<string> {
    const chunks: Buffer[] = [];
    response.on('data', (chunk: Buffer | Uint8Array | string) => chunks.push(Buffer.from(chunk)));
    await once(response, 'finish');
    return Buffer.concat(chunks).toString('utf8');
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('flattenSchema', () => {
    test('should return the schema if it is not an object', () => {
        const schema = 'it is not an object';
        expect(flattenSchema(schema, CHAT_COMPLETION_SOURCES.MAKERSUITE)).toBe(schema);
    });

    test('should handle schema with $defs and $ref', () => {
        const schema = {
            $schema: 'http://json-schema.org/draft-07/schema#',
            $defs: {
                a: { type: 'string' },
                b: {
                    type: 'object',
                    properties: {
                        c: { $ref: '#/$defs/a' },
                    },
                },
            },
            properties: {
                d: { $ref: '#/$defs/b' },
            },
        };
        const expected = {
            properties: {
                d: {
                    type: 'object',
                    properties: {
                        c: { type: 'string' },
                    },
                },
            },
        };
        expect(flattenSchema(schema, CHAT_COMPLETION_SOURCES.MAKERSUITE)).toEqual(expected);
    });

    test('should filter unsupported properties for Google API schema', () => {
        const schema = {
            $defs: {
                a: {
                    type: 'string',
                    default: 'test',
                },
            },
            type: 'object',
            properties: {
                b: { $ref: '#/$defs/a' },
                c: { type: 'number' },
            },
            additionalProperties: false,
            exclusiveMinimum: 0,
            propertyNames: {
                pattern: '^[A-Za-z_][A-Za-z0-9_]*$',
            },
        };
        const expected = {
            type: 'object',
            properties: {
                b: {
                    type: 'string',
                },
                c: { type: 'number' },
            },
        };
        expect(flattenSchema(schema, CHAT_COMPLETION_SOURCES.MAKERSUITE)).toEqual(expected);
    });

    test('should not filter properties for non-Google API schema', () => {
        const schema = {
            $defs: {
                a: {
                    type: 'string',
                    default: 'test',
                },
            },
            type: 'object',
            properties: {
                b: { $ref: '#/$defs/a' },
                c: { type: 'number' },
            },
            additionalProperties: false,
            exclusiveMinimum: 0,
            propertyNames: {
                pattern: '^[A-Za-z_][A-Za-z0-9_]*$',
            },
        };
        const expected = {
            type: 'object',
            properties: {
                b: {
                    type: 'string',
                    default: 'test',
                },
                c: { type: 'number' },
            },
            additionalProperties: false,
            exclusiveMinimum: 0,
            propertyNames: {
                pattern: '^[A-Za-z_][A-Za-z0-9_]*$',
            },
        };
        expect(flattenSchema(schema, 'some-other-api')).toEqual(expected);
    });
});

describe('forwardFetchResponse', () => {
    test('should log JSON error bodies and return the original body for non-2xx streaming responses', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const body = JSON.stringify({ error: { message: 'Forbidden by upstream policy' }, detail: 'policy_denied' });
        const response = createMockExpressResponse();
        const bodyPromise = collectResponseBody(response);

        await forwardFetchResponse(
            new Response(body, {
                status: 403,
                statusText: 'Forbidden',
            }),
            response as unknown as ExpressResponse,
        );

        expect(await bodyPromise).toBe(body);
        expect(response.statusCode).toBe(403);
        expect(warnSpy).toHaveBeenCalledWith(`Streaming request failed with status 403 Forbidden: ${body}`);
    });

    test('should log plain text error bodies and return the original body for non-2xx streaming responses', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const body = 'Plain text upstream failure';
        const response = createMockExpressResponse();
        const bodyPromise = collectResponseBody(response);

        await forwardFetchResponse(
            new Response(body, {
                status: 502,
                statusText: 'Bad Gateway',
            }),
            response as unknown as ExpressResponse,
        );

        expect(await bodyPromise).toBe(body);
        expect(response.statusCode).toBe(502);
        expect(warnSpy).toHaveBeenCalledWith(`Streaming request failed with status 502 Bad Gateway: ${body}`);
    });

    test('should stream chunks from a native Web ReadableStream response', async () => {
        vi.spyOn(console, 'info').mockImplementation(() => undefined);
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(encoder.encode('data: chunk1\n\n'));
                controller.enqueue(encoder.encode('data: [DONE]\n\n'));
                controller.close();
            },
        });
        const response = createMockExpressResponse();
        const bodyPromise = collectResponseBody(response);

        await forwardFetchResponse(
            new Response(stream, { status: 200, statusText: 'OK' }),
            response as unknown as ExpressResponse,
        );

        expect(await bodyPromise).toBe('data: chunk1\n\ndata: [DONE]\n\n');
        expect(response.statusCode).toBe(200);
    });

    test('should rewrite upstream 401 status code to 400 to avoid browser Basic Auth reset', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const response = createMockExpressResponse();
        const bodyPromise = collectResponseBody(response);

        await forwardFetchResponse(
            new Response('Unauthorized', { status: 401, statusText: 'Unauthorized' }),
            response as unknown as ExpressResponse,
        );

        expect(await bodyPromise).toBe('Unauthorized');
        expect(response.statusCode).toBe(400);
    });
});
