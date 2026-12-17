import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { getIpAddress } from '../core/express-common.js';
import { color, getConfigValue } from '../core/util.js';

const MAX_KNOWN_IPS = 10_000;

const enableAccessLog = Boolean(getConfigValue('logging.enableAccessLog', true, 'boolean'));

const knownIPs = new Set<string>();

export const getAccessLogPath = (): string => path.join(globalThis.DATA_ROOT, 'access.log');

export function migrateAccessLog(): void {
    try {
        if (!fs.existsSync('access.log')) {
            return;
        }
        const logPath = getAccessLogPath();
        if (fs.existsSync(logPath)) {
            return;
        }
        fs.renameSync('access.log', logPath);
        console.log(color.yellow('Migrated access.log to new location:'), logPath);
    } catch (error) {
        console.error('Failed to migrate access log:', error);
        console.info('Please move access.log to the data directory manually.');
    }
}

/**
 * Creates middleware for logging access and new connections.
 */
export default function accessLoggerMiddleware(): RequestHandler {
    return function accessLogger(req: Request, _res: Response, next: NextFunction): void {
        const clientIp = getIpAddress(req, true);
        const userAgent = req.headers['user-agent'];

        if (knownIPs.has(clientIp)) {
            // Refresh recency so active clients are not evicted first
            knownIPs.delete(clientIp);
            knownIPs.add(clientIp);
        } else {
            if (knownIPs.size >= MAX_KNOWN_IPS) {
                const oldestIp = knownIPs.values().next().value;
                if (oldestIp !== undefined) {
                    knownIPs.delete(oldestIp);
                }
            }
            knownIPs.add(clientIp);

            // Write to access log if enabled
            if (enableAccessLog) {
                console.info(color.yellow(`New connection from ${clientIp}; User Agent: ${userAgent}\n`));
                const logPath = getAccessLogPath();
                const timestamp = new Date().toISOString();
                const log = `${timestamp} ${clientIp} ${userAgent}\n`;

                fs.appendFile(logPath, log, (err) => {
                    if (err) {
                        console.error('Failed to write access log:', err);
                    }
                });
            }
        }

        next();
    };
}
