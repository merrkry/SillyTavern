import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function resolveServerDirectory(): string {
    const startDir = import.meta.dirname ?? path.dirname(fileURLToPath(import.meta.url));
    let current = startDir;
    for (let depth = 0; depth < 8; depth++) {
        if (fs.existsSync(path.join(current, 'package.json'))) {
            return current;
        }
        const parent = path.dirname(current);
        if (parent === current) {
            break;
        }
        current = parent;
    }
    return path.resolve(startDir, '../../..');
}

/**
 * The root directory of the SillyTavern repository/package, independent of whether
 * the server is executed from `src/server/` (tsx) or `dist/server/` (compiled JS).
 */
export const serverDirectory: string = resolveServerDirectory();

export default serverDirectory;
