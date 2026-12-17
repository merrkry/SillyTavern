import path from 'node:path';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

// biome-ignore lint/suspicious/noControlCharactersInRegex: intentionally blocking null bytes in filenames
export const forbiddenRegExp: RegExp = path.sep === '/' ? /[/\x00]/ : /[/\x00\\]/; // oxlint-disable-line no-control-regex

/**
 * Checks if a value has a callable toString method.
 */
function hasToString(value: unknown): value is { toString(): string } {
    return value != null && typeof (value as { toString?: unknown }).toString === 'function';
}

/**
 * Gets a middleware function that validates the specified field in the request body.
 */
export function getFileNameValidationFunction(fieldName: string): RequestHandler {
    return function validateAvatarUrlMiddleware(req: Request, res: Response, next: NextFunction): void {
        const body = req.body as Record<string, unknown> | undefined;
        if (body && typeof body === 'object' && fieldName in body) {
            const fieldValue = body[fieldName];
            if (typeof fieldValue === 'string' || hasToString(fieldValue)) {
                if (forbiddenRegExp.test(String(fieldValue))) {
                    console.error('An error occurred while validating the request body', {
                        handle: req.user?.profile?.handle,
                        path: req.originalUrl,
                        field: fieldName,
                        value: fieldValue,
                    });
                    res.sendStatus(400);
                    return;
                }
            }
        }

        next();
    };
}

const avatarUrlValidationFunction: RequestHandler = getFileNameValidationFunction('avatar_url');
export default avatarUrlValidationFunction;
