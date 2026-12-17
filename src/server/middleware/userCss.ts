import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

/**
 * Express middleware that serves a user-defined CSS file from the data directory if it exists.
 */
export function userCssMiddleware(req: Request, res: Response, next: NextFunction): void {
    if (req.method === 'GET' && req.path === '/css/user.css') {
        const userCssPath = path.resolve(path.join(globalThis.DATA_ROOT, '_css', 'user.css'));
        if (fs.existsSync(userCssPath)) {
            res.sendFile(userCssPath);
            return;
        }
    }
    next();
}

export default userCssMiddleware;
