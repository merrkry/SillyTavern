import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { Tokenizer } from '@agnai/web-tokenizers';
import express, { type Request, type RequestHandler, type Response } from 'express';
import { encoding_for_model, type Tiktoken, type TiktokenModel } from 'tiktoken';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import { serverDirectory } from '../core/server-directory.js';
import { asyncHandler, getArrayBufferSlice, getConfigValue, isValidUrl } from '../core/util.js';

interface SentencePieceProcessorInstance {
    load(modelPath: string): Promise<void>;
    encodeIds(text: string): number[];
    encodePieces(text: string): string[];
    decodeIds(ids: number[]): string;
}

const require = createRequire(import.meta.url);
const { SentencePieceProcessor } = require('@agnai/sentencepiece-js') as {
    SentencePieceProcessor: new () => SentencePieceProcessorInstance;
};

const tokenizersCache: Record<string, Tiktoken> = {};

export const TEXT_COMPLETION_MODELS: readonly string[] = [
    'gpt-3.5-turbo-instruct',
    'gpt-3.5-turbo-instruct-0914',
    'text-davinci-003',
    'text-davinci-002',
    'text-davinci-001',
    'text-curie-001',
    'text-babbage-001',
    'text-ada-001',
    'code-davinci-002',
    'code-davinci-001',
    'code-cushman-002',
    'code-cushman-001',
    'text-davinci-edit-001',
    'code-davinci-edit-001',
    'text-embedding-ada-002',
    'text-similarity-davinci-001',
    'text-similarity-curie-001',
    'text-similarity-babbage-001',
    'text-similarity-ada-001',
    'text-search-davinci-doc-001',
    'text-search-curie-doc-001',
    'text-search-babbage-doc-001',
    'text-search-ada-doc-001',
    'code-search-babbage-code-001',
    'code-search-ada-code-001',
];

const BYTES_PER_TOKEN = 3.35;
const IS_DOWNLOAD_ALLOWED = Boolean(getConfigValue('enableDownloadableTokenizers', true, 'boolean'));
const gunzip = promisify(zlib.gunzip);

function bundledTokenizerPath(fileName: string): string {
    return path.join(serverDirectory, 'src/tokenizers', fileName);
}

function getLastPathSegment(str?: string): string {
    return str?.split('/').pop() || '';
}

/**
 * Guesstimates the token count for a string.
 */
function guesstimate(str: string): number {
    const byteLength = Buffer.byteLength(str, 'utf8');
    return Math.ceil(byteLength / BYTES_PER_TOKEN);
}

/**
 * Gets a path to the tokenizer model. Downloads the model if it's a URL.
 */
async function getPathToTokenizer(model: string, fallbackModel?: string): Promise<string> {
    if (!isValidUrl(model)) {
        return model;
    }

    try {
        const url = new URL(model);

        if (!['https:', 'http:'].includes(url.protocol)) {
            throw new Error('Invalid URL protocol');
        }

        const fileName = url.pathname.split('/').pop();

        if (!fileName) {
            throw new Error('Failed to extract the file name from the URL');
        }

        const cachePath = path.join(globalThis.DATA_ROOT, '_cache');
        if (!fs.existsSync(cachePath)) {
            fs.mkdirSync(cachePath, { recursive: true });
        }

        // If an uncompressed version exists, return it
        const isCompressed = path.extname(fileName) === '.gz';
        const uncompressedName = path.basename(fileName, '.gz');
        const uncompressedPath = path.join(cachePath, uncompressedName);
        if (isCompressed && fs.existsSync(uncompressedPath)) {
            return uncompressedPath;
        }

        const cachedFile = path.join(cachePath, fileName);
        if (fs.existsSync(cachedFile)) {
            if (isCompressed) {
                const compressedBuffer = await fs.promises.readFile(cachedFile);
                const decompressedBuffer = await gunzip(compressedBuffer);
                writeFileAtomicSync(uncompressedPath, decompressedBuffer);
                await fs.promises.unlink(cachedFile);
                return uncompressedPath;
            }
            return cachedFile;
        }

        if (!IS_DOWNLOAD_ALLOWED) {
            throw new Error('Downloading tokenizers is disabled, the model is not cached');
        }

        console.info('Downloading tokenizer model:', model);
        const response = await fetch(model);
        if (!response.ok) {
            throw new Error(`Failed to fetch the model: ${response.status} ${response.statusText}`);
        }

        const arrayBuffer = await response.arrayBuffer();
        if (isCompressed) {
            const decompressedBuffer = await gunzip(Buffer.from(arrayBuffer));
            writeFileAtomicSync(uncompressedPath, decompressedBuffer);
            return uncompressedPath;
        }

        writeFileAtomicSync(cachedFile, Buffer.from(arrayBuffer));
        return cachedFile;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (fallbackModel) {
            console.error(
                `Could not get a tokenizer from ${getLastPathSegment(model)}. Reason: ${message}. Using a fallback model: ${getLastPathSegment(fallbackModel)}.`,
            );
            return fallbackModel;
        }

        throw new Error(`Failed to instantiate a tokenizer and fallback is not provided. Reason: ${message}`, {
            cause: error,
        });
    }
}

export class SentencePieceTokenizer {
    #instance?: SentencePieceProcessorInstance;
    #model: string;
    #fallbackModel?: string;

    constructor(model: string, fallbackModel?: string) {
        this.#model = model;
        this.#fallbackModel = fallbackModel;
    }

    async get(): Promise<SentencePieceProcessorInstance | null> {
        if (this.#instance) {
            return this.#instance;
        }

        try {
            const pathToModel = await getPathToTokenizer(this.#model, this.#fallbackModel);
            const instance = new SentencePieceProcessor();
            await instance.load(pathToModel);
            this.#instance = instance;
            console.info('Instantiated the tokenizer for', path.parse(pathToModel).name);
            return this.#instance;
        } catch (error) {
            console.error(`Sentencepiece tokenizer failed to load: ${this.#model}`, error);
            return null;
        }
    }
}

export class WebTokenizer {
    #instance?: Tokenizer;
    #model: string;
    #fallbackModel?: string;

    constructor(model: string, fallbackModel?: string) {
        this.#model = model;
        this.#fallbackModel = fallbackModel;
    }

    async get(): Promise<Tokenizer | null> {
        if (this.#instance) {
            return this.#instance;
        }

        try {
            const pathToModel = await getPathToTokenizer(this.#model, this.#fallbackModel);
            const fileBuffer = await fs.promises.readFile(pathToModel);
            this.#instance = await Tokenizer.fromJSON(getArrayBufferSlice(fileBuffer));
            console.info('Instantiated the tokenizer for', path.parse(pathToModel).name);
            return this.#instance;
        } catch (error) {
            console.error(`Web tokenizer failed to load: ${this.#model}`, error);
            return null;
        }
    }
}

const spp_llama = new SentencePieceTokenizer(bundledTokenizerPath('llama.model'));
const spp_nerd = new SentencePieceTokenizer(bundledTokenizerPath('nerdstash.model'));
const spp_nerd_v2 = new SentencePieceTokenizer(bundledTokenizerPath('nerdstash_v2.model'));
const spp_mistral = new SentencePieceTokenizer(bundledTokenizerPath('mistral.model'));
const spp_yi = new SentencePieceTokenizer(bundledTokenizerPath('yi.model'));
const spp_gemma = new SentencePieceTokenizer(bundledTokenizerPath('gemma.model'));
const spp_jamba = new SentencePieceTokenizer(bundledTokenizerPath('jamba.model'));
const claude_tokenizer = new WebTokenizer(bundledTokenizerPath('claude.json'));
const llama3_tokenizer = new WebTokenizer(bundledTokenizerPath('llama3.json'));
const commandRTokenizer = new WebTokenizer(
    'https://github.com/SillyTavern/SillyTavern-Tokenizers/raw/main/command-r.json.gz',
    bundledTokenizerPath('llama3.json'),
);
const commandATokenizer = new WebTokenizer(
    'https://github.com/SillyTavern/SillyTavern-Tokenizers/raw/main/command-a.json.gz',
    bundledTokenizerPath('llama3.json'),
);
const qwen2Tokenizer = new WebTokenizer(
    'https://github.com/SillyTavern/SillyTavern-Tokenizers/raw/main/qwen2.json.gz',
    bundledTokenizerPath('llama3.json'),
);
const nemoTokenizer = new WebTokenizer(
    'https://github.com/SillyTavern/SillyTavern-Tokenizers/raw/main/nemo.json.gz',
    bundledTokenizerPath('llama3.json'),
);
const deepseekTokenizer = new WebTokenizer(
    'https://github.com/SillyTavern/SillyTavern-Tokenizers/raw/main/deepseek.json.gz',
    bundledTokenizerPath('llama3.json'),
);

export const sentencepieceTokenizers: readonly string[] = [
    'llama',
    'nerdstash',
    'nerdstash_v2',
    'mistral',
    'yi',
    'gemma',
    'jamba',
];

export const webTokenizers: readonly string[] = [
    'claude',
    'llama3',
    'command-r',
    'command-a',
    'qwen2',
    'nemo',
    'deepseek',
];

/**
 * Gets the Sentencepiece tokenizer by the model name.
 * Checks `nerdstash_v2` before `nerdstash` so the v2 prefix is matched accurately.
 */
export function getSentencepieceTokenizer(model: string): SentencePieceTokenizer | null {
    if (model.includes('llama')) {
        return spp_llama;
    }

    if (model.includes('nerdstash_v2')) {
        return spp_nerd_v2;
    }

    if (model.includes('nerdstash')) {
        return spp_nerd;
    }

    if (model.includes('mistral')) {
        return spp_mistral;
    }

    if (model.includes('yi')) {
        return spp_yi;
    }

    if (model.includes('gemma')) {
        return spp_gemma;
    }

    if (model.includes('jamba')) {
        return spp_jamba;
    }

    return null;
}

/** @deprecated Kept as an alias for legacy typo `getSentencepiceTokenizer`. */
export { getSentencepieceTokenizer as getSentencepiceTokenizer };

/**
 * Gets the Web tokenizer by the model name.
 */
export function getWebTokenizer(model: string): WebTokenizer | null {
    if (model.includes('llama3')) {
        return llama3_tokenizer;
    }

    if (model.includes('claude')) {
        return claude_tokenizer;
    }

    if (model.includes('command-r')) {
        return commandRTokenizer;
    }

    if (model.includes('command-a')) {
        return commandATokenizer;
    }

    if (model.includes('qwen2')) {
        return qwen2Tokenizer;
    }

    if (model.includes('nemo')) {
        return nemoTokenizer;
    }

    if (model.includes('deepseek')) {
        return deepseekTokenizer;
    }

    return null;
}

export type ResolvedTokenizer =
    | { kind: 'sentencepiece'; name: string; tokenizer: SentencePieceTokenizer }
    | { kind: 'web'; name: string; tokenizer: WebTokenizer }
    | { kind: 'tiktoken'; model: string }
    | { kind: 'none' };

const NAMED_TOKENIZERS: Record<string, ResolvedTokenizer> = {
    llama: { kind: 'sentencepiece', name: 'llama', tokenizer: spp_llama },
    nerdstash: { kind: 'sentencepiece', name: 'nerdstash', tokenizer: spp_nerd },
    nerdstash_v2: { kind: 'sentencepiece', name: 'nerdstash_v2', tokenizer: spp_nerd_v2 },
    mistral: { kind: 'sentencepiece', name: 'mistral', tokenizer: spp_mistral },
    yi: { kind: 'sentencepiece', name: 'yi', tokenizer: spp_yi },
    gemma: { kind: 'sentencepiece', name: 'gemma', tokenizer: spp_gemma },
    jamba: { kind: 'sentencepiece', name: 'jamba', tokenizer: spp_jamba },
    gpt2: { kind: 'tiktoken', model: 'gpt2' },
    claude: { kind: 'web', name: 'claude', tokenizer: claude_tokenizer },
    llama3: { kind: 'web', name: 'llama3', tokenizer: llama3_tokenizer },
    qwen2: { kind: 'web', name: 'qwen2', tokenizer: qwen2Tokenizer },
    'command-r': { kind: 'web', name: 'command-r', tokenizer: commandRTokenizer },
    'command-a': { kind: 'web', name: 'command-a', tokenizer: commandATokenizer },
    nemo: { kind: 'web', name: 'nemo', tokenizer: nemoTokenizer },
    deepseek: { kind: 'web', name: 'deepseek', tokenizer: deepseekTokenizer },
    none: { kind: 'none' },
};

/**
 * Resolves a model name (from `/openai/*` query/body) to its backing tokenizer implementation.
 */
export function resolveTokenizerForModel(requestModel: string): ResolvedTokenizer {
    const model = getTokenizerModel(requestModel);
    const web = getWebTokenizer(model);
    if (web) {
        return { kind: 'web', name: model, tokenizer: web };
    }

    const sentencepiece = getSentencepieceTokenizer(model);
    if (sentencepiece) {
        return { kind: 'sentencepiece', name: model, tokenizer: sentencepiece };
    }

    return { kind: 'tiktoken', model };
}

function messageToFlatString(msg: Record<string, unknown>): string {
    return Object.values(msg)
        .filter((v) => v !== undefined && v !== null)
        .map((v) => (typeof v === 'string' ? v : JSON.stringify(v)))
        .join('\n\n');
}

async function countSentencepieceTokens(
    tokenizer: SentencePieceTokenizer | null,
    text: string,
): Promise<{ ids: number[]; count: number }> {
    const instance = await tokenizer?.get();

    if (!instance) {
        return {
            ids: [],
            count: guesstimate(text),
        };
    }

    const ids = instance.encodeIds(text);
    return {
        ids,
        count: ids.length,
    };
}

async function countSentencepieceArrayTokens(
    tokenizer: SentencePieceTokenizer,
    array: Array<Record<string, unknown>>,
): Promise<number> {
    const jsonBody = array.flatMap((x) => Object.values(x)).join('\n\n');
    const result = await countSentencepieceTokens(tokenizer, jsonBody);
    return result.count;
}

function getTiktokenChunks(tokenizer: Tiktoken, ids: number[]): string[] {
    const decoder = new TextDecoder();
    const chunks: string[] = [];

    for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        const chunkTextBytes = tokenizer.decode(new Uint32Array([id]));
        const chunkText = decoder.decode(chunkTextBytes);
        chunks.push(chunkText);
    }

    return chunks;
}

function getWebTokenizersChunks(tokenizer: Tokenizer, ids: number[]): string[] {
    const chunks: string[] = [];

    for (let i = 0, lastProcessed = 0; i < ids.length; i++) {
        const chunkIds = ids.slice(lastProcessed, i + 1);
        const chunkText = tokenizer.decode(new Int32Array(chunkIds));
        if (chunkText === '\uFFFD') {
            continue;
        }
        chunks.push(chunkText);
        lastProcessed = i + 1;
    }

    return chunks;
}

/**
 * Gets the tokenizer model by the model name.
 */
export function getTokenizerModel(requestModel: string): string {
    if (
        requestModel === 'o1' ||
        requestModel.includes('o1-preview') ||
        requestModel.includes('o1-mini') ||
        requestModel.includes('o3-mini')
    ) {
        return 'o1';
    }

    if (
        requestModel.includes('gpt-5') ||
        requestModel.includes('gpt-6-astra') ||
        requestModel.includes('o3') ||
        requestModel.includes('o4-mini')
    ) {
        return 'o1';
    }

    if (requestModel.includes('gpt-4o') || requestModel.includes('chatgpt-4o-latest')) {
        return 'gpt-4o';
    }

    if (requestModel.includes('gpt-4.1') || requestModel.includes('gpt-4.5')) {
        return 'gpt-4o';
    }

    if (requestModel.includes('gpt-4-32k')) {
        return 'gpt-4-32k';
    }

    if (requestModel.includes('gpt-4')) {
        return 'gpt-4';
    }

    if (requestModel.includes('gpt-3.5-turbo-0301')) {
        return 'gpt-3.5-turbo-0301';
    }

    if (requestModel.includes('gpt-3.5-turbo')) {
        return 'gpt-3.5-turbo';
    }

    if (TEXT_COMPLETION_MODELS.includes(requestModel)) {
        return requestModel;
    }

    if (requestModel.includes('claude')) {
        return 'claude';
    }

    if (requestModel.includes('llama3') || requestModel.includes('llama-3')) {
        return 'llama3';
    }

    if (requestModel.includes('llama')) {
        return 'llama';
    }

    if (requestModel.includes('mistral')) {
        return 'mistral';
    }

    if (requestModel.includes('yi')) {
        return 'yi';
    }

    if (requestModel.includes('deepseek')) {
        return 'deepseek';
    }

    if (requestModel.includes('gemma') || requestModel.includes('gemini') || requestModel.includes('learnlm')) {
        return 'gemma';
    }

    if (requestModel.includes('jamba')) {
        return 'jamba';
    }

    if (requestModel.includes('qwen2')) {
        return 'qwen2';
    }

    if (requestModel.includes('command-r')) {
        return 'command-r';
    }

    if (requestModel.includes('command-a')) {
        return 'command-a';
    }

    if (requestModel.includes('nemo')) {
        return 'nemo';
    }

    return 'gpt-3.5-turbo';
}

export function getTiktokenTokenizer(model: string): Tiktoken {
    if (tokenizersCache[model]) {
        return tokenizersCache[model];
    }

    const tokenizer = encoding_for_model(model as TiktokenModel);
    console.info('Instantiated the tokenizer for', model);
    tokenizersCache[model] = tokenizer;
    return tokenizer;
}

/**
 * Counts the tokens for the given messages using the WebTokenizer.
 */
export function countWebTokenizerTokens(
    tokenizer: Tokenizer | null | undefined,
    messages: Array<Record<string, unknown>>,
): number {
    const jsonBody = messages.flatMap((x) => Object.values(x)).join('\n\n');

    if (!tokenizer) {
        return guesstimate(jsonBody);
    }

    return tokenizer.encode(jsonBody).length;
}

function countTiktokenMessages(
    tokenizer: Tiktoken,
    messages: Array<Record<string, unknown>>,
    queryModel: string,
): number {
    const is0301 = queryModel.includes('gpt-3.5-turbo-0301');
    const tokensPerName = is0301 ? -1 : 1;
    const tokensPerMessage = is0301 ? 4 : 3;
    const tokensPadding = 3;

    let numTokens = 0;

    for (const msg of messages) {
        try {
            numTokens += tokensPerMessage;
            for (const [key, value] of Object.entries(msg)) {
                if (typeof value !== 'string') {
                    if (value === undefined || value === null) {
                        continue;
                    }
                    numTokens += tokenizer.encode(String(value)).length;
                } else {
                    numTokens += tokenizer.encode(value).length;
                }
                if (key === 'name') {
                    numTokens += tokensPerName;
                }
            }
        } catch {
            console.warn('Error tokenizing message:', msg);
        }
    }

    numTokens += tokensPadding;

    // NB: Since 2023-10-14, the GPT-3.5 Turbo 0301 model shoves in 7-9 extra tokens to every message.
    if (is0301) {
        numTokens += 9;
    }

    return numTokens;
}

function createSentencepieceEncodingHandler(tokenizer: SentencePieceTokenizer): RequestHandler {
    return asyncHandler(async (request, response) => {
        try {
            if (!request.body) {
                return response.sendStatus(400);
            }

            const text = String(request.body.text || '');
            const instance = await tokenizer?.get();
            const { ids, count } = await countSentencepieceTokens(tokenizer, text);
            const chunks = instance?.encodePieces(text);
            return response.send({ ids, count, chunks });
        } catch (error) {
            console.error(error);
            return response.send({ ids: [], count: 0, chunks: [] });
        }
    });
}

function createSentencepieceDecodingHandler(tokenizer: SentencePieceTokenizer): RequestHandler {
    return asyncHandler(async (request, response) => {
        try {
            if (!request.body) {
                return response.sendStatus(400);
            }

            const ids: number[] = Array.isArray(request.body.ids) ? request.body.ids : [];
            const instance = await tokenizer?.get();
            if (!instance) throw new Error('Failed to load the Sentencepiece tokenizer');
            const chunks = ids.map((id) => instance.decodeIds([id]));
            const text = chunks.join('');
            return response.send({ text, chunks });
        } catch (error) {
            console.error(error);
            return response.send({ text: '', chunks: [] });
        }
    });
}

function createTiktokenEncodingHandler(modelId: string): RequestHandler {
    return asyncHandler(async (request, response) => {
        try {
            if (!request.body) {
                return response.sendStatus(400);
            }

            const text = String(request.body.text || '');
            const tokenizer = getTiktokenTokenizer(modelId);
            const tokens = Array.from(tokenizer.encode(text));
            const chunks = getTiktokenChunks(tokenizer, tokens);
            return response.send({ ids: tokens, count: tokens.length, chunks });
        } catch (error) {
            console.error(error);
            return response.send({ ids: [], count: 0, chunks: [] });
        }
    });
}

function createTiktokenDecodingHandler(modelId: string): RequestHandler {
    return asyncHandler(async (request, response) => {
        try {
            if (!request.body) {
                return response.sendStatus(400);
            }

            const ids: number[] = Array.isArray(request.body.ids) ? request.body.ids : [];
            const tokenizer = getTiktokenTokenizer(modelId);
            const textBytes = tokenizer.decode(new Uint32Array(ids));
            const text = new TextDecoder().decode(textBytes);
            return response.send({ text });
        } catch (error) {
            console.error(error);
            return response.send({ text: '' });
        }
    });
}

function createWebTokenizerEncodingHandler(tokenizer: WebTokenizer): RequestHandler {
    return asyncHandler(async (request, response) => {
        try {
            if (!request.body) {
                return response.sendStatus(400);
            }

            const text = String(request.body.text || '');
            const instance = await tokenizer?.get();
            if (!instance) throw new Error('Failed to load the Web tokenizer');
            const tokens = Array.from(instance.encode(text));
            const chunks = getWebTokenizersChunks(instance, tokens);
            return response.send({ ids: tokens, count: tokens.length, chunks });
        } catch (error) {
            console.error(error);
            return response.send({ ids: [], count: 0, chunks: [] });
        }
    });
}

function createWebTokenizerDecodingHandler(tokenizer: WebTokenizer): RequestHandler {
    return asyncHandler(async (request, response) => {
        try {
            if (!request.body) {
                return response.sendStatus(400);
            }

            const ids: number[] = Array.isArray(request.body.ids) ? request.body.ids : [];
            const instance = await tokenizer?.get();
            if (!instance) throw new Error('Failed to load the Web tokenizer');
            const chunks = getWebTokenizersChunks(instance, ids);
            const text = instance.decode(new Int32Array(ids));
            return response.send({ text, chunks });
        } catch (error) {
            console.error(error);
            return response.send({ text: '', chunks: [] });
        }
    });
}

async function handleCountBatch(
    resolved: ResolvedTokenizer,
    queryModel: string,
    req: Request,
    res: Response,
): Promise<Response> {
    const body = req.body as {
        texts?: unknown;
        messages?: unknown;
    } | null;

    if (!body || (!Array.isArray(body.texts) && !Array.isArray(body.messages))) {
        return res.status(400).send({ error: 'Request body must include a texts or messages array' });
    }

    const isMessages = Array.isArray(body.messages);
    const texts: string[] = isMessages
        ? (body.messages as Array<Record<string, unknown>>).map((m) =>
              m && typeof m === 'object' ? messageToFlatString(m) : String(m ?? ''),
          )
        : (body.texts as unknown[]).map((t) => String(t ?? ''));

    if (resolved.kind === 'none') {
        return res.send({ counts: texts.map((t) => guesstimate(t)) });
    }

    if (resolved.kind === 'sentencepiece') {
        const instance = await resolved.tokenizer.get();
        const counts = texts.map((text) => {
            if (!instance) {
                return guesstimate(text);
            }
            try {
                return instance.encodeIds(text).length;
            } catch {
                return guesstimate(text);
            }
        });
        return res.send({ counts });
    }

    if (resolved.kind === 'web') {
        const instance = await resolved.tokenizer.get();
        const counts = texts.map((text) => {
            if (!instance) {
                return guesstimate(text);
            }
            try {
                return instance.encode(text).length;
            } catch {
                return guesstimate(text);
            }
        });
        return res.send({ counts });
    }

    const tokenizer = getTiktokenTokenizer(resolved.model);
    if (isMessages) {
        const messages = body.messages as Array<Record<string, unknown>>;
        const counts = messages.map((msg) => {
            try {
                return countTiktokenMessages(tokenizer, [msg], queryModel || resolved.model);
            } catch {
                return guesstimate(JSON.stringify(msg));
            }
        });
        return res.send({ counts });
    }

    const counts = texts.map((text) => {
        try {
            return tokenizer.encode(text).length;
        } catch {
            return guesstimate(text);
        }
    });
    return res.send({ counts });
}

export const router = express.Router();

router.post('/llama/encode', createSentencepieceEncodingHandler(spp_llama));
router.post('/nerdstash/encode', createSentencepieceEncodingHandler(spp_nerd));
router.post('/nerdstash_v2/encode', createSentencepieceEncodingHandler(spp_nerd_v2));
router.post('/mistral/encode', createSentencepieceEncodingHandler(spp_mistral));
router.post('/yi/encode', createSentencepieceEncodingHandler(spp_yi));
router.post('/gemma/encode', createSentencepieceEncodingHandler(spp_gemma));
router.post('/jamba/encode', createSentencepieceEncodingHandler(spp_jamba));
router.post('/gpt2/encode', createTiktokenEncodingHandler('gpt2'));
router.post('/claude/encode', createWebTokenizerEncodingHandler(claude_tokenizer));
router.post('/llama3/encode', createWebTokenizerEncodingHandler(llama3_tokenizer));
router.post('/qwen2/encode', createWebTokenizerEncodingHandler(qwen2Tokenizer));
router.post('/command-r/encode', createWebTokenizerEncodingHandler(commandRTokenizer));
router.post('/command-a/encode', createWebTokenizerEncodingHandler(commandATokenizer));
router.post('/nemo/encode', createWebTokenizerEncodingHandler(nemoTokenizer));
router.post('/deepseek/encode', createWebTokenizerEncodingHandler(deepseekTokenizer));

router.post('/llama/decode', createSentencepieceDecodingHandler(spp_llama));
router.post('/nerdstash/decode', createSentencepieceDecodingHandler(spp_nerd));
router.post('/nerdstash_v2/decode', createSentencepieceDecodingHandler(spp_nerd_v2));
router.post('/mistral/decode', createSentencepieceDecodingHandler(spp_mistral));
router.post('/yi/decode', createSentencepieceDecodingHandler(spp_yi));
router.post('/gemma/decode', createSentencepieceDecodingHandler(spp_gemma));
router.post('/jamba/decode', createSentencepieceDecodingHandler(spp_jamba));
router.post('/gpt2/decode', createTiktokenDecodingHandler('gpt2'));
router.post('/claude/decode', createWebTokenizerDecodingHandler(claude_tokenizer));
router.post('/llama3/decode', createWebTokenizerDecodingHandler(llama3_tokenizer));
router.post('/qwen2/decode', createWebTokenizerDecodingHandler(qwen2Tokenizer));
router.post('/command-r/decode', createWebTokenizerDecodingHandler(commandRTokenizer));
router.post('/command-a/decode', createWebTokenizerDecodingHandler(commandATokenizer));
router.post('/nemo/decode', createWebTokenizerDecodingHandler(nemoTokenizer));
router.post('/deepseek/decode', createWebTokenizerDecodingHandler(deepseekTokenizer));

router.post('/none/encode', (request, response) => {
    if (!request.body) {
        return response.sendStatus(400);
    }
    const text = String(request.body.text || '');
    return response.send({ ids: [], count: guesstimate(text), chunks: [] });
});

router.post('/none/decode', (request, response) => {
    if (!request.body) {
        return response.sendStatus(400);
    }
    return response.send({ text: '', chunks: [] });
});

router.post(
    '/openai/encode',
    asyncHandler(async (req, res, next) => {
        try {
            const queryModel = String(req.query.model || '');
            const resolved = resolveTokenizerForModel(queryModel);

            switch (resolved.kind) {
                case 'web':
                    return createWebTokenizerEncodingHandler(resolved.tokenizer)(req, res, next);
                case 'sentencepiece':
                    return createSentencepieceEncodingHandler(resolved.tokenizer)(req, res, next);
                case 'tiktoken':
                    return createTiktokenEncodingHandler(resolved.model)(req, res, next);
                case 'none':
                    return res.send({ ids: [], count: guesstimate(String(req.body?.text || '')), chunks: [] });
            }
        } catch (error) {
            console.error(error);
            return res.send({ ids: [], count: 0, chunks: [] });
        }
    }),
);

router.post(
    '/openai/decode',
    asyncHandler(async (req, res, next) => {
        try {
            const queryModel = String(req.query.model || '');
            const resolved = resolveTokenizerForModel(queryModel);

            switch (resolved.kind) {
                case 'web':
                    return createWebTokenizerDecodingHandler(resolved.tokenizer)(req, res, next);
                case 'sentencepiece':
                    return createSentencepieceDecodingHandler(resolved.tokenizer)(req, res, next);
                case 'tiktoken':
                    return createTiktokenDecodingHandler(resolved.model)(req, res, next);
                case 'none':
                    return res.send({ text: '', chunks: [] });
            }
        } catch (error) {
            console.error(error);
            return res.send({ text: '' });
        }
    }),
);

router.post(
    '/openai/count',
    asyncHandler(async (req, res) => {
        try {
            if (!req.body) return res.sendStatus(400);

            const queryModel = String(req.query.model || '');
            const resolved = resolveTokenizerForModel(queryModel);
            const messages = Array.isArray(req.body) ? (req.body as Array<Record<string, unknown>>) : [];

            if (resolved.kind === 'web') {
                const instance = await resolved.tokenizer.get();
                if (!instance) throw new Error(`Failed to load the ${resolved.name} tokenizer`);
                const numTokens = countWebTokenizerTokens(instance, messages);
                return res.send({ token_count: numTokens });
            }

            if (resolved.kind === 'sentencepiece') {
                const numTokens = await countSentencepieceArrayTokens(resolved.tokenizer, messages);
                return res.send({ token_count: numTokens });
            }

            if (resolved.kind === 'none') {
                return res.send({ token_count: guesstimate(JSON.stringify(req.body)) });
            }

            const tokenizer = getTiktokenTokenizer(resolved.model);
            const numTokens = countTiktokenMessages(tokenizer, messages, queryModel);
            return res.send({ token_count: numTokens });
        } catch (error) {
            console.error('An error counting tokens, using fallback estimation method', error);
            const jsonBody = JSON.stringify(req.body);
            const numTokens = guesstimate(jsonBody);
            return res.send({ token_count: numTokens });
        }
    }),
);

router.post(
    '/openai/count-batch',
    asyncHandler(async (req, res) => {
        try {
            const queryModel = String(req.body?.model ?? req.query.model ?? '');
            const resolved = resolveTokenizerForModel(queryModel);
            return await handleCountBatch(resolved, queryModel, req, res);
        } catch (error) {
            console.error('Error in /openai/count-batch:', error);
            const items: unknown[] = Array.isArray(req.body?.messages)
                ? req.body.messages
                : Array.isArray(req.body?.texts)
                  ? req.body.texts
                  : [];
            return res.send({
                counts: items.map((item) => guesstimate(typeof item === 'string' ? item : JSON.stringify(item))),
            });
        }
    }),
);

router.post(
    '/:tokenizer/count-batch',
    asyncHandler(async (req, res) => {
        try {
            const tokenizerName = String(req.params.tokenizer || '');
            const queryModel = String(req.body?.model ?? req.query.model ?? '');

            const resolved: ResolvedTokenizer | undefined =
                tokenizerName === 'openai' ? resolveTokenizerForModel(queryModel) : NAMED_TOKENIZERS[tokenizerName];

            if (!resolved) {
                return res.status(400).send({ error: `Unknown tokenizer: ${tokenizerName}` });
            }

            return await handleCountBatch(resolved, queryModel, req, res);
        } catch (error) {
            console.error('Error in /:tokenizer/count-batch:', error);
            const items: unknown[] = Array.isArray(req.body?.messages)
                ? req.body.messages
                : Array.isArray(req.body?.texts)
                  ? req.body.texts
                  : [];
            return res.send({
                counts: items.map((item) => guesstimate(typeof item === 'string' ? item : JSON.stringify(item))),
            });
        }
    }),
);
