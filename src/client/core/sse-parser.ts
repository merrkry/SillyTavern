/**
 * Strictly typed Server-Sent Events (SSE) frame parser and smooth-streaming payload splitter.
 * Pure, DOM-free core module extracted from `src/client/scripts/sse-stream.ts`.
 */

/** Symbol attached as `Error.cause` when an SSE chunk belongs to a non-primary swipe/choice index. */
export const NOT_PRIMARY_SWIPE = Symbol('not_primary_swipe');

export interface ParsedSseEvent {
    type: string;
    data: string;
    lastEventId: string;
}

export interface SmoothStreamChunk {
    data: Record<string, unknown>;
    chunk: string;
    reasoning?: boolean;
}

const EVENT_BOUNDARY_REGEX = /\r\n\r\n|\r\r|\n\n/g;
const LINE_BOUNDARY_REGEX = /\r\n|\n|\r/g;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Stateful WHATWG-compliant SSE frame parser.
 * Handles CRLF/CR/LF boundaries, comment lines starting with `:`, multi-line `data:` concatenation,
 * and `lastEventId` tracking across arbitrary UTF-8 stream chunks.
 */
export class SseFrameParser {
    #buffer = '';
    #lastEventId = '';

    get lastEventId(): string {
        return this.#lastEventId;
    }

    push(chunk: string): ParsedSseEvent[] {
        if (!chunk) {
            return [];
        }
        this.#buffer += chunk;
        const rawFrames = this.#buffer.split(EVENT_BOUNDARY_REGEX);
        this.#buffer = rawFrames.pop() ?? '';
        return this.#parseFrames(rawFrames);
    }

    flush(): ParsedSseEvent[] {
        if (!this.#buffer) {
            return [];
        }
        const remaining = this.#buffer;
        this.#buffer = '';
        return this.#parseFrames([remaining]);
    }

    #parseFrames(frames: string[]): ParsedSseEvent[] {
        const events: ParsedSseEvent[] = [];
        for (const frame of frames) {
            const parsed = this.#parseFrame(frame);
            if (parsed) {
                events.push(parsed);
            }
        }
        return events;
    }

    #parseFrame(frame: string): ParsedSseEvent | null {
        let eventType = '';
        let eventData = '';

        const lines = frame.split(LINE_BOUNDARY_REGEX);
        for (const line of lines) {
            // WHATWG SSE spec: lines starting with ':' are comments and must be ignored.
            if (!line || line.startsWith(':')) {
                continue;
            }

            const colonIndex = line.indexOf(':');
            const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
            let value = colonIndex === -1 ? '' : line.slice(colonIndex + 1);
            if (value.startsWith(' ')) {
                value = value.slice(1);
            }

            switch (field) {
                case 'event':
                    eventType = value;
                    break;
                case 'data':
                    eventData += `${value}\n`;
                    break;
                case 'id':
                    if (!value.includes('\0')) {
                        this.#lastEventId = value;
                    }
                    break;
                default:
                    break;
            }
        }

        // WHATWG SSE spec: dispatch only when the data buffer is non-empty.
        if (eventData === '') {
            return null;
        }

        if (eventData.endsWith('\n')) {
            eventData = eventData.slice(0, -1);
        }

        return {
            type: eventType || 'message',
            data: eventData,
            lastEventId: this.#lastEventId,
        };
    }
}

/**
 * Calculates per-character delay in milliseconds for smooth streaming.
 */
export function calculateSmoothStreamDelay(character: string, smoothStreamingSpeed: number): number {
    if (!character) {
        return 0;
    }

    const speedFactor = Math.max(100 - smoothStreamingSpeed, 1);
    const defaultDelayMs = speedFactor * 0.4;
    const punctuationDelayMs = defaultDelayMs * 25;

    if (character === ',' || character === '\n') {
        return punctuationDelayMs / 2;
    }

    if (character === '.' || character === '!' || character === '?') {
        return punctuationDelayMs;
    }

    return defaultDelayMs;
}

/**
 * Splits a single provider SSE JSON payload into per-character smooth-streaming chunks.
 * Uses targeted shallow object copies instead of per-character `structuredClone`.
 */
export function* splitSmoothStreamPayload(json: unknown): Generator<SmoothStreamChunk> {
    if (!isRecord(json)) {
        throw new Error('Unknown event data format');
    }

    // Cohere v2 stream delta
    if (
        isRecord(json.delta) &&
        isRecord(json.delta.message) &&
        (json.type === 'tool-plan-delta' || json.type === 'content-delta')
    ) {
        const content = isRecord(json.delta.message.content) ? json.delta.message.content : null;
        const text = content && typeof content.text === 'string' ? content.text : '';
        for (let i = 0; i < text.length; i++) {
            const ch = text[i] ?? '';
            yield {
                data: { ...json, delta: { message: { content: { text: ch } } } },
                chunk: ch,
            };
        }
        return;
    }

    // Anthropic Claude text delta
    if (isRecord(json.delta) && typeof json.delta.text === 'string') {
        const text = json.delta.text;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i] ?? '';
            yield {
                data: { ...json, delta: { text: ch } },
                chunk: ch,
            };
        }
        return;
    }

    // Anthropic Claude thinking/reasoning delta
    if (isRecord(json.delta) && typeof json.delta.thinking === 'string') {
        const thinking = json.delta.thinking;
        for (let i = 0; i < thinking.length; i++) {
            const ch = thinking[i] ?? '';
            yield {
                data: { ...json, delta: { thinking: ch } },
                chunk: ch,
                reasoning: true,
            };
        }
        return;
    }

    // Google AI Studio / VertexAI candidates
    if (Array.isArray(json.candidates)) {
        const firstCandidate = json.candidates[0];
        const firstParts =
            isRecord(firstCandidate) && isRecord(firstCandidate.content) && Array.isArray(firstCandidate.content.parts)
                ? firstCandidate.content.parts
                : null;
        const isNotPrimary = isRecord(firstCandidate) && Number(firstCandidate.index) > 0;
        if (isNotPrimary || json.candidates.length === 0) {
            return;
        }
        const hasToolCalls = firstParts?.some((part) => isRecord(part) && Boolean(part.functionCall)) ?? false;
        const hasInlineData = firstParts?.some((part) => isRecord(part) && Boolean(part.inlineData)) ?? false;
        if (hasToolCalls || hasInlineData) {
            yield { data: json, chunk: '' };
            return;
        }

        if (isRecord(firstCandidate) && isRecord(firstCandidate.content)) {
            for (const candidate of json.candidates) {
                if (!isRecord(candidate) || !isRecord(candidate.content) || !Array.isArray(candidate.content.parts)) {
                    continue;
                }
                const parts = candidate.content.parts;
                for (let j = 0; j < parts.length; j++) {
                    const part = parts[j];
                    if (!isRecord(part) || typeof part.text !== 'string') {
                        continue;
                    }
                    const text = part.text;
                    const moreThanOnePart = parts.length > 1;
                    const isNotLastPart = j !== parts.length - 1;
                    const reasoning = Boolean(part.thought);
                    for (let k = 0; k < text.length; k++) {
                        const isLastSymbol = k === text.length - 1;
                        const addNewline = moreThanOnePart && isNotLastPart && isLastSymbol;
                        const ch = (text[k] ?? '') + (addNewline ? '\n\n' : '');
                        const candidateClone: Record<string, unknown> = {
                            ...firstCandidate,
                            content: {
                                ...firstCandidate.content,
                                parts: [{ ...part, text: ch }],
                            },
                        };
                        yield {
                            data: { ...json, candidates: [candidateClone] },
                            chunk: ch,
                            reasoning,
                        };
                    }
                }
            }
        }
        return;
    }

    // NovelAI token stream
    if (typeof json.token === 'string' && json.token.length > 0) {
        const token = json.token;
        for (let i = 0; i < token.length; i++) {
            const ch = token[i] ?? '';
            yield {
                data: { ...json, token: ch },
                chunk: ch,
            };
        }
        return;
    }

    // Generic raw content stream
    if (typeof json.content === 'string' && json.content.length > 0 && json.object !== 'chat.completion.chunk') {
        if (Number(json.index) > 0) {
            throw new Error('Not a primary swipe', { cause: NOT_PRIMARY_SWIPE });
        }
        const content = json.content;
        for (let i = 0; i < content.length; i++) {
            const ch = content[i] ?? '';
            yield {
                data: { ...json, content: ch },
                chunk: ch,
            };
        }
        return;
    }

    // OpenAI-compatible choices array
    if (Array.isArray(json.choices)) {
        const firstChoice = json.choices[0];
        const isNotPrimary = isRecord(firstChoice) && Number(firstChoice.index) > 0;
        if (isNotPrimary || json.choices.length === 0 || !isRecord(firstChoice)) {
            throw new Error('Not a primary swipe', { cause: NOT_PRIMARY_SWIPE });
        }

        if (typeof firstChoice.text === 'string' && firstChoice.text.length > 0) {
            for (let j = 0; j < firstChoice.text.length; j++) {
                const ch = firstChoice.text[j] ?? '';
                yield {
                    data: { ...json, choices: [{ ...firstChoice, text: ch }] },
                    chunk: ch,
                };
            }
            return;
        }

        if (typeof firstChoice.thinking === 'string' && firstChoice.thinking.length > 0) {
            for (let j = 0; j < firstChoice.thinking.length; j++) {
                const ch = firstChoice.thinking[j] ?? '';
                yield {
                    data: { ...json, choices: [{ ...firstChoice, thinking: ch }] },
                    chunk: ch,
                    reasoning: true,
                };
            }
            return;
        }

        if (isRecord(firstChoice.delta)) {
            const delta = firstChoice.delta;
            if (typeof delta.text === 'string' && delta.text.length > 0) {
                for (let j = 0; j < delta.text.length; j++) {
                    const ch = delta.text[j] ?? '';
                    yield {
                        data: { ...json, choices: [{ ...firstChoice, delta: { ...delta, text: ch } }] },
                        chunk: ch,
                    };
                }
                return;
            }

            if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
                const text = delta.reasoning_content;
                for (let j = 0; j < text.length; j++) {
                    const ch = text[j] ?? '';
                    const isLastSymbol = j === text.length - 1;
                    yield {
                        data: {
                            ...json,
                            choices: [
                                {
                                    ...firstChoice,
                                    delta: {
                                        ...delta,
                                        reasoning_content: ch,
                                        content: isLastSymbol ? delta.content : '',
                                    },
                                },
                            ],
                        },
                        chunk: ch,
                        reasoning: true,
                    };
                }
                return;
            }

            if (typeof delta.reasoning === 'string' && delta.reasoning.length > 0) {
                const text = delta.reasoning;
                for (let j = 0; j < text.length; j++) {
                    const ch = text[j] ?? '';
                    const isLastSymbol = j === text.length - 1;
                    yield {
                        data: {
                            ...json,
                            choices: [
                                {
                                    ...firstChoice,
                                    delta: {
                                        ...delta,
                                        reasoning: ch,
                                        content: isLastSymbol ? delta.content : '',
                                    },
                                },
                            ],
                        },
                        chunk: ch,
                        reasoning: true,
                    };
                }
                return;
            }

            if (typeof delta.content === 'string' && delta.content.length > 0) {
                for (let j = 0; j < delta.content.length; j++) {
                    const ch = delta.content[j] ?? '';
                    yield {
                        data: { ...json, choices: [{ ...firstChoice, delta: { ...delta, content: ch } }] },
                        chunk: ch,
                    };
                }
                return;
            }

            if (Array.isArray(delta.content) && delta.content.length > 0) {
                const firstContentItem = delta.content[0];
                if (
                    isRecord(firstContentItem) &&
                    Array.isArray(firstContentItem.thinking) &&
                    firstContentItem.thinking.length > 0
                ) {
                    const firstThinking = firstContentItem.thinking[0];
                    if (
                        isRecord(firstThinking) &&
                        typeof firstThinking.text === 'string' &&
                        firstThinking.text.length > 0
                    ) {
                        const text = firstThinking.text;
                        for (let j = 0; j < text.length; j++) {
                            const ch = text[j] ?? '';
                            const restContent = delta.content.slice(1);
                            const restThinking = firstContentItem.thinking.slice(1);
                            yield {
                                data: {
                                    ...json,
                                    choices: [
                                        {
                                            ...firstChoice,
                                            delta: {
                                                ...delta,
                                                content: [
                                                    {
                                                        ...firstContentItem,
                                                        thinking: [{ ...firstThinking, text: ch }, ...restThinking],
                                                    },
                                                    ...restContent,
                                                ],
                                            },
                                        },
                                    ],
                                },
                                chunk: ch,
                                reasoning: true,
                            };
                        }
                        return;
                    }
                }
            }
        } else if (isRecord(firstChoice.message)) {
            const message = firstChoice.message;
            if (typeof message.content === 'string' && message.content.length > 0) {
                for (let j = 0; j < message.content.length; j++) {
                    const ch = message.content[j] ?? '';
                    yield {
                        data: { ...json, choices: [{ ...firstChoice, message: { ...message, content: ch } }] },
                        chunk: ch,
                    };
                }
                return;
            }
        }
    }

    throw new Error('Unknown event data format');
}
