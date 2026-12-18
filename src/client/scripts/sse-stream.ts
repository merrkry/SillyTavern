import {
    calculateSmoothStreamDelay,
    NOT_PRIMARY_SWIPE,
    SseFrameParser,
    splitSmoothStreamPayload,
} from '../core/sse-parser.js';
import { power_user } from './power-user.js';
import { delay } from './utils.js';

/**
 * A stream which handles Server-Sent Events from a binary ReadableStream like you get from the fetch API.
 */
class EventSourceStream {
    readable: ReadableStream<MessageEvent>;
    writable: WritableStream<BufferSource>;

    constructor() {
        const decoder = new TextDecoderStream('utf-8');
        const parser = new SseFrameParser();

        const sseStream = new TransformStream<string, MessageEvent>({
            transform(chunk, controller) {
                for (const event of parser.push(chunk)) {
                    controller.enqueue(
                        new MessageEvent(event.type, {
                            data: event.data,
                            lastEventId: event.lastEventId,
                        }),
                    );
                }
            },
            flush(controller) {
                for (const event of parser.flush()) {
                    controller.enqueue(
                        new MessageEvent(event.type, {
                            data: event.data,
                            lastEventId: event.lastEventId,
                        }),
                    );
                }
            },
        });

        decoder.readable.pipeThrough(sseStream);

        this.readable = sseStream.readable;
        this.writable = decoder.writable;
    }
}

/**
 * Like the default one, but multiplies the events by the number of letters in the event data.
 */
export class SmoothEventSourceStream extends EventSourceStream {
    constructor() {
        super();
        let lastStr = '';
        const transformStream = new TransformStream<MessageEvent, MessageEvent>({
            async transform(event, controller) {
                const data = event.data;
                try {
                    const hasFocus = document.hasFocus();

                    if (data === '[DONE]') {
                        lastStr = '';
                        controller.enqueue(event);
                        return;
                    }

                    const json: unknown = JSON.parse(data);
                    if (!json) {
                        lastStr = '';
                        controller.enqueue(event);
                        return;
                    }

                    for (const parsed of splitSmoothStreamPayload(json)) {
                        if (!(power_user.smooth_streaming_no_think && parsed.reasoning) && hasFocus) {
                            await delay(calculateSmoothStreamDelay(lastStr, power_user.smooth_streaming_speed));
                        }
                        controller.enqueue(new MessageEvent(event.type, { data: JSON.stringify(parsed.data) }));
                        lastStr = parsed.chunk;
                    }
                } catch (error) {
                    if (error instanceof Error && error.cause !== NOT_PRIMARY_SWIPE) {
                        console.debug('Smooth Streaming parsing error', error);
                    }
                    controller.enqueue(event);
                }
            },
        });

        this.readable = this.readable.pipeThrough(transformStream);
    }
}

export function getEventSourceStream(): EventSourceStream {
    if (power_user.smooth_streaming) {
        return new SmoothEventSourceStream();
    }

    return new EventSourceStream();
}

export default EventSourceStream;
