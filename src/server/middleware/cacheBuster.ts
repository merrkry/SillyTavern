import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { DEFAULT_USER } from '../core/constants.js';
import { getConfigValue } from '../core/util.js';

const MAX_CACHE_BUSTER_KEYS = 10_000;

/**
 * Sets the Clear-Site-Data header to bust the browser cache.
 */
export class CacheBuster {
    /**
     * Handles/User-Agents that have already been busted.
     */
    #keys = new Set<string>();

    /**
     * User agent regex to match against requests.
     */
    #userAgentRegex: RegExp | null = null;

    /**
     * Whether the cache buster is enabled.
     */
    #isEnabled = false;

    constructor() {
        this.#isEnabled = Boolean(getConfigValue('cacheBuster.enabled', false, 'boolean'));
        const userAgentPattern = getConfigValue<string>('cacheBuster.userAgentPattern', '');
        if (userAgentPattern) {
            try {
                this.#userAgentRegex = new RegExp(userAgentPattern, 'i');
            } catch {
                console.error('[Cache Buster] Invalid user agent pattern:', userAgentPattern);
            }
        }
    }

    /**
     * Check if the cache should be busted for the given request.
     */
    shouldBust(request: Request, response: Response): boolean {
        // If disabled with config, don't do anything
        if (!this.#isEnabled) {
            return false;
        }

        // If response headers are already sent or response is ended
        if (response.headersSent || response.writableEnded) {
            console.warn('[Cache Buster] Response ended or headers already sent');
            return false;
        }

        // Check if the user agent matches the configured pattern
        const userAgent = request.headers['user-agent'] || '';

        // Bust cache for all requests if no pattern is set
        if (!this.#userAgentRegex) {
            return true;
        }

        return this.#userAgentRegex.test(userAgent);
    }

    /**
     * Middleware to bust the browser cache for the current user.
     */
    #middleware(request: Request, response: Response, next: NextFunction): void {
        const handle = request.user?.profile?.handle || DEFAULT_USER.handle;
        const userAgent = request.headers['user-agent'] || '';
        const hash = crypto.createHash('sha256').update(userAgent).digest('hex');
        const key = `${handle}-${hash}`;

        if (this.#keys.has(key)) {
            // Refresh recency so active clients are not evicted first
            this.#keys.delete(key);
            this.#keys.add(key);
            next();
            return;
        }

        if (this.#keys.size >= MAX_CACHE_BUSTER_KEYS) {
            const oldestKey = this.#keys.values().next().value;
            if (oldestKey !== undefined) {
                this.#keys.delete(oldestKey);
            }
        }

        this.#keys.add(key);
        this.bust(request, response);
        next();
    }

    /**
     * Middleware to bust the browser cache for the current user.
     */
    get middleware(): RequestHandler {
        return this.#middleware.bind(this);
    }

    /**
     * Bust the cache for the given response.
     */
    bust(request: Request, response: Response): void {
        if (this.shouldBust(request, response)) {
            response.setHeader('Clear-Site-Data', '"cache"');
        }
    }
}

// Export a single instance for the entire application
const instance = new CacheBuster();
export default instance;
