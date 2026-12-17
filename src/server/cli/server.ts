#!/usr/bin/env node
import process from 'node:process';
import { CommandLineParser } from '../core/command-line.js';
import { serverDirectory } from '../core/server-directory.js';

console.log(
    `Node version: ${process.version}. Running in ${process.env.NODE_ENV} environment. Server directory: ${serverDirectory}`,
);

const cliArgs = new CommandLineParser().parse(process.argv);
globalThis.DATA_ROOT = cliArgs.dataRoot;
globalThis.COMMAND_LINE_ARGS = cliArgs;
process.chdir(serverDirectory);

try {
    await import('../server-main.js');
} catch (error) {
    console.error('A critical error has occurred while starting the server:', error);
    process.exit(1);
}
