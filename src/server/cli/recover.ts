import process from 'node:process';
import { setConfigFilePath } from '../core/util.js';

const userAccount = process.argv[2];
const userPassword = process.argv[3];
const configPath = './config.yaml';

if (!userAccount) {
    console.error('A tool for recovering lost SillyTavern accounts. Uses a "dataRoot" setting from config.yaml file.');
    console.error('Usage: pnpm recover [account] (password)');
    process.exit(1);
}

setConfigFilePath(configPath);
const { recoverPassword } = await import('../core/recover-password.js');
await recoverPassword(configPath, userAccount, userPassword);
