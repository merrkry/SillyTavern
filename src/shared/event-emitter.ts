export type EventListenerFn = (...args: any[]) => any;

/**
 * SillyTavern-compatible async/sync EventEmitter supporting listener priority (`makeFirst`, `makeLast`)
 * and sticky auto-fire events (`APP_READY`, `APP_INITIALIZED`).
 */
export class EventEmitter {
    events: Record<string, EventListenerFn[]> = {};
    private autoFireLastArgs = new Map<string, any[]>();
    private autoFireAfterEmit: Set<string>;

    constructor(autoFireAfterEmit: string[] = []) {
        this.autoFireAfterEmit = new Set(autoFireAfterEmit);
    }

    on(event: string, listener: EventListenerFn): void {
        if (event === undefined) {
            console.trace('EventEmitter: Cannot listen to undefined event');
            return;
        }
        if (!Array.isArray(this.events[event])) {
            this.events[event] = [];
        }
        this.events[event].push(listener);
        if (this.autoFireAfterEmit.has(event) && this.autoFireLastArgs.has(event)) {
            listener.apply(this, this.autoFireLastArgs.get(event)!);
        }
    }

    makeLast(event: string, listener: EventListenerFn): void {
        if (!Array.isArray(this.events[event])) {
            this.events[event] = [];
        }
        const list = this.events[event];
        const idx = list.indexOf(listener);
        if (idx > -1) list.splice(idx, 1);
        list.push(listener);
        if (this.autoFireAfterEmit.has(event) && this.autoFireLastArgs.has(event)) {
            listener.apply(this, this.autoFireLastArgs.get(event)!);
        }
    }

    makeFirst(event: string, listener: EventListenerFn): void {
        if (!Array.isArray(this.events[event])) {
            this.events[event] = [];
        }
        const list = this.events[event];
        const idx = list.indexOf(listener);
        if (idx > -1) list.splice(idx, 1);
        list.unshift(listener);
        if (this.autoFireAfterEmit.has(event) && this.autoFireLastArgs.has(event)) {
            listener.apply(this, this.autoFireLastArgs.get(event)!);
        }
    }

    removeListener(event: string, listener: EventListenerFn): void {
        const list = this.events[event];
        if (Array.isArray(list)) {
            const idx = list.indexOf(listener);
            if (idx > -1) list.splice(idx, 1);
        }
    }

    off(event: string, listener: EventListenerFn): void {
        this.removeListener(event, listener);
    }

    async emit(event: string, ...args: any[]): Promise<void> {
        const tracing = typeof localStorage !== 'undefined' && localStorage.getItem('eventTracing') === 'true';
        if (tracing) {
            console.trace(`Event emitted: ${event}`, args);
        } else {
            console.debug(`Event emitted: ${event}`);
        }

        const list = this.events[event];
        if (Array.isArray(list)) {
            const listeners = list.slice();
            for (const listener of listeners) {
                try {
                    await listener.apply(this, args);
                } catch (err) {
                    console.error(err);
                    console.trace('Error in event listener');
                }
            }
        }

        if (this.autoFireAfterEmit.has(event)) {
            this.autoFireLastArgs.set(event, args);
        }
    }

    emitAndWait(event: string, ...args: any[]): void {
        const tracing = typeof localStorage !== 'undefined' && localStorage.getItem('eventTracing') === 'true';
        if (tracing) {
            console.trace(`Event emitted: ${event}`, args);
        } else {
            console.debug(`Event emitted: ${event}`);
        }

        const list = this.events[event];
        if (Array.isArray(list)) {
            const listeners = list.slice();
            for (const listener of listeners) {
                try {
                    listener.apply(this, args);
                } catch (err) {
                    console.error(err);
                    console.trace('Error in event listener');
                }
            }
        }

        if (this.autoFireAfterEmit.has(event)) {
            this.autoFireLastArgs.set(event, args);
        }
    }

    once(event: string, listener: EventListenerFn): void {
        const wrapper: EventListenerFn = (...args: any[]) => {
            this.removeListener(event, wrapper);
            return listener.apply(this, args);
        };
        this.on(event, wrapper);
    }
}
