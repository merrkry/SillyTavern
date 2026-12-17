import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function parseArg(flag: string, fallback: string): string {
    const index = process.argv.indexOf(flag);
    if (index !== -1 && process.argv[index + 1]) {
        return process.argv[index + 1];
    }
    return fallback;
}

const frontend = parseArg('--frontend', 'compat');
const port = parseArg('--port', frontend === 'react' ? '18101' : '18100');
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `st-e2e-${frontend}-`));
const dataRoot = path.join(tempRoot, 'data');
const configPath = path.join(tempRoot, 'config.yaml');

fs.mkdirSync(dataRoot, { recursive: true });

// Optionally mount an external extension directory (e.g. JS-Slash-Runner) into the isolated user dataRoot.
const jsrPath = process.env.ST_JSR_PATH;
if (jsrPath && fs.existsSync(jsrPath)) {
    const extTargetDir = path.join(dataRoot, 'default-user', 'extensions');
    fs.mkdirSync(extTargetDir, { recursive: true });
    fs.cpSync(path.resolve(jsrPath), path.join(extTargetDir, 'JS-Slash-Runner'), {
        recursive: true,
        filter: (src) => !src.split(path.sep).includes('.git'),
    });
}

const serverEntry = path.join(rootDir, 'dist/server/cli/server.js');
if (!fs.existsSync(serverEntry)) {
    console.error(`Compiled server not found at ${serverEntry}. Run "pnpm build" first.`);
    process.exit(1);
}

const child = spawn(
    process.execPath,
    [
        serverEntry,
        '--frontend',
        frontend,
        '--port',
        port,
        '--listen',
        'false',
        '--browserLaunchEnabled',
        'false',
        '--dataRoot',
        dataRoot,
        '--configPath',
        configPath,
    ],
    {
        cwd: rootDir,
        stdio: 'inherit',
        env: { ...process.env },
    },
);

let cleanedUp = false;
function cleanup() {
    if (cleanedUp) return;
    cleanedUp = true;
    try {
        fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
        // Ignore best-effort temp cleanup errors
    }
}

function shutdown(signal: NodeJS.Signals) {
    if (!child.killed) {
        child.kill(signal);
    }
    cleanup();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('exit', cleanup);

child.on('exit', (code) => {
    cleanup();
    process.exit(code ?? 0);
});
