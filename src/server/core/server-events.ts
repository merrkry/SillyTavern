import EventEmitter from 'node:events';
import process from 'node:process';
import type { ServerEventMap } from '../../../index.d.ts';

export const EVENT_NAMES = Object.freeze({
    SERVER_STARTED: 'server-started',
} as const);

export const serverEvents = new EventEmitter<ServerEventMap>();
process.serverEvents = serverEvents;

export default serverEvents;
