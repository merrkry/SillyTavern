import express from 'express';
import { CHAT_COMPLETION_SOURCES } from '../../../core/constants.js';
import { getPromptNames, PROMPT_PROCESSING_TYPE, postProcessPrompt } from '../../../core/prompt-converters.js';
import { asyncHandler, flattenSchema } from '../../../core/util.js';
import {
    getSentencepieceTokenizer,
    getTiktokenTokenizer,
    getTokenizerModel,
    getWebTokenizer,
    sentencepieceTokenizers,
    webTokenizers,
} from '../../tokenizers.js';
import { multimodalModelsRouter } from './multimodal.js';
import {
    sendAI21Request,
    sendAimlapiRequest,
    sendAzureOpenAIRequest,
    sendChutesRequest,
    sendClaudeRequest,
    sendCohereRequest,
    sendDeepSeekRequest,
    sendElectronHubRequest,
    sendGenericOpenAIRequest,
    sendMakerSuiteRequest,
    sendMinimaxRequest,
    sendMistralAIRequest,
    sendXaiRequest,
} from './providers.js';
import { handleStatusRequest } from './status.js';

export const router = express.Router();

router.post('/status', asyncHandler(handleStatusRequest));

function getEntryTokens(text: string, encode: (value: string) => Uint32Array): Uint32Array {
    if (text.trim().startsWith('[') && text.trim().endsWith(']')) {
        try {
            const json = JSON.parse(text);
            if (Array.isArray(json) && json.every((x) => typeof x === 'number')) {
                return new Uint32Array(json);
            }
        } catch {
            // ignore
        }
    }

    return encode(text);
}

router.post(
    '/bias',
    asyncHandler(async (request, response) => {
        if (!request.body || !Array.isArray(request.body)) {
            return response.sendStatus(400);
        }

        try {
            const result: Record<number, unknown> = {};
            const model = getTokenizerModel(String(request.query.model || ''));

            // no bias for claude
            if (model === 'claude') {
                return response.send(result);
            }

            let encodeFunction: (text: string) => Uint32Array;

            if (sentencepieceTokenizers.includes(model)) {
                const tokenizer = getSentencepieceTokenizer(model);
                const instance = await tokenizer?.get();
                if (!instance) {
                    console.error('Tokenizer not initialized:', model);
                    return response.send({});
                }
                encodeFunction = (text: string) => new Uint32Array(instance.encodeIds(text));
            } else if (webTokenizers.includes(model)) {
                const tokenizer = getWebTokenizer(model);
                const instance = await tokenizer?.get();
                if (!instance) {
                    console.warn('Tokenizer not initialized:', model);
                    return response.send({});
                }
                encodeFunction = (text: string) => new Uint32Array(instance.encode(text));
            } else {
                const tokenizer = getTiktokenTokenizer(model);
                encodeFunction = tokenizer.encode.bind(tokenizer);
            }

            for (const entry of request.body) {
                if (!entry?.text) {
                    continue;
                }

                try {
                    const tokens = getEntryTokens(String(entry.text), encodeFunction);

                    for (const token of tokens) {
                        result[token] = entry.value;
                    }
                } catch {
                    console.warn('Tokenizer failed to encode:', entry.text);
                }
            }

            return response.send(result);
        } catch (error) {
            console.error(error);
            return response.send({});
        }
    }),
);

router.post(
    '/generate',
    asyncHandler(async (request, response) => {
        try {
            if (!request.body) return response.status(400).send({ error: true });

            const postProcessingType = request.body.custom_prompt_post_processing;
            if (Array.isArray(request.body.messages) && postProcessingType) {
                console.info('Applying custom prompt post-processing of type', postProcessingType);
                request.body.messages = postProcessPrompt(
                    request.body.messages,
                    postProcessingType,
                    getPromptNames(request),
                );
            }

            if (request.body.json_schema?.value) {
                request.body.json_schema.value = flattenSchema(
                    request.body.json_schema.value,
                    request.body.chat_completion_source,
                );
            }

            switch (request.body.chat_completion_source) {
                case CHAT_COMPLETION_SOURCES.CLAUDE:
                    return await sendClaudeRequest(request, response);
                case CHAT_COMPLETION_SOURCES.AI21:
                    return await sendAI21Request(request, response);
                case CHAT_COMPLETION_SOURCES.MAKERSUITE:
                    return await sendMakerSuiteRequest(request, response);
                case CHAT_COMPLETION_SOURCES.VERTEXAI:
                    return await sendMakerSuiteRequest(request, response);
                case CHAT_COMPLETION_SOURCES.MISTRALAI:
                    return await sendMistralAIRequest(request, response);
                case CHAT_COMPLETION_SOURCES.COHERE:
                    return await sendCohereRequest(request, response);
                case CHAT_COMPLETION_SOURCES.DEEPSEEK:
                    return await sendDeepSeekRequest(request, response);
                case CHAT_COMPLETION_SOURCES.AIMLAPI:
                    return await sendAimlapiRequest(request, response);
                case CHAT_COMPLETION_SOURCES.XAI:
                    return await sendXaiRequest(request, response);
                case CHAT_COMPLETION_SOURCES.CHUTES:
                    return await sendChutesRequest(request, response);
                case CHAT_COMPLETION_SOURCES.MINIMAX:
                    return await sendMinimaxRequest(request, response);
                case CHAT_COMPLETION_SOURCES.ELECTRONHUB:
                    return await sendElectronHubRequest(request, response);
                case CHAT_COMPLETION_SOURCES.AZURE_OPENAI:
                    return await sendAzureOpenAIRequest(request, response);
                default:
                    return await sendGenericOpenAIRequest(request, response);
            }
        } catch (error: any) {
            console.error('Generation failed', error);
            const message =
                error?.code === 'ECONNREFUSED'
                    ? `Connection refused: ${error.message}`
                    : error?.message || 'Unknown error occurred';

            if (!response.headersSent) {
                return response.status(502).send({ error: { message, ...error } });
            }
            if (!response.writableEnded) {
                response.end();
            }
            return;
        }
    }),
);

router.use('/multimodal-models', multimodalModelsRouter);

router.post(
    '/process',
    asyncHandler(async (request, response) => {
        try {
            if (!Array.isArray(request.body.messages)) {
                return response.status(400).send({ error: 'Invalid messages format' });
            }

            if (!(Object.values(PROMPT_PROCESSING_TYPE) as unknown[]).includes(request.body.type)) {
                return response.status(400).send({ error: 'Unknown processing type' });
            }

            const messages = postProcessPrompt(request.body.messages, request.body.type, getPromptNames(request));
            return response.send({ messages });
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    }),
);
