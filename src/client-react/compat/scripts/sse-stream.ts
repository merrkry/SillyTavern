import { useAppStore } from '../../stores/useAppStore.js';
import { delay } from './utils.js';

class EventSourceStream {
    readable: ReadableStream<MessageEvent>;
    writable: WritableStream<BufferSource>;

    constructor() {
        const decoder = new TextDecoderStream('utf-8');
        let streamBuffer = '';
        let lastEventId = '';

        const processChunk = (controller: TransformStreamDefaultController<MessageEvent>) => {
            const events = streamBuffer.split(/\r\n\r\n|\r\r|\n\n/g);
            if (events.length === 0) return;
            streamBuffer = events.pop() ?? '';

            for (const eventChunk of events) {
                let eventType = '';
                let eventData = '';
                const lines = eventChunk.split(/\n|\r|\r\n/g);
                for (const line of lines) {
                    const lineMatch = /([^:]+)(?:: ?(.*))?/.exec(line);
                    if (!lineMatch) continue;
                    const field = lineMatch[1];
                    const value = lineMatch[2] || '';
                    if (field === 'event') {
                        eventType = value;
                    } else if (field === 'data') {
                        eventData += `${value}\n`;
                    } else if (field === 'id' && !value.includes('\0')) {
                        lastEventId = value;
                    }
                }
                if (!eventData) continue;
                if (eventData.endsWith('\n')) {
                    eventData = eventData.slice(0, -1);
                }
                controller.enqueue(new MessageEvent(eventType || 'message', { data: eventData, lastEventId }));
            }
        };

        const sseStream = new TransformStream<string, MessageEvent>({
            transform(chunk, controller) {
                streamBuffer += chunk;
                processChunk(controller);
            },
        });

        decoder.readable.pipeThrough(sseStream);
        this.readable = sseStream.readable;
        this.writable = decoder.writable;
    }
}

export class SmoothEventSourceStream extends EventSourceStream {
    constructor() {
        super();
        const transformStream = new TransformStream<MessageEvent, MessageEvent>({
            async transform(event, controller) {
                if (typeof document !== 'undefined' && document.hasFocus()) {
                    const speed = Number(useAppStore.getState().power_user?.smooth_streaming_speed ?? 50);
                    const waitMs = Math.max(1, (100 - speed) * 0.25);
                    await delay(waitMs);
                }
                controller.enqueue(event);
            },
        });
        this.readable = this.readable.pipeThrough(transformStream);
    }
}

export function getEventSourceStream(): EventSourceStream {
    if (useAppStore.getState().power_user?.smooth_streaming) {
        return new SmoothEventSourceStream();
    }
    return new EventSourceStream();
}

export default EventSourceStream;
