/// <reference types="multer" />
import { Buffer } from 'node:buffer';
import type { NextFunction, Request, Response } from 'express';

/**
 * Decodes a file name from Latin1 to UTF-8.
 */
function decodeFileName(str: string): string {
    return Buffer.from(str, 'latin1').toString('utf-8');
}

/**
 * Middleware to decode file names from Latin1 to UTF-8.
 * See: https://github.com/expressjs/multer/issues/1104
 */
export default function multerMonkeyPatch(req: Request, _res: Response, next: NextFunction): void {
    try {
        if (req.file) {
            req.file.originalname = decodeFileName(req.file.originalname);
        }

        next();
    } catch (error) {
        console.error('Error in multerMonkeyPatch:', error);
        next();
    }
}
