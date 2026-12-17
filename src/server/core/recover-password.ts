import fs from 'node:fs';
import process from 'node:process';
import storage from 'node-persist';
import yaml from 'yaml';
import { getPasswordHash, getPasswordSalt, initUserStorage, toKey, type User } from './users.js';

/**
 * Initializes the storage with the data root specified in the config file.
 */
async function initStorage(configPath: string): Promise<void> {
    const config = yaml.parse(fs.readFileSync(configPath, 'utf8')) as { dataRoot?: string } | null;
    const dataRoot = config?.dataRoot;

    if (!dataRoot) {
        console.error('No "dataRoot" setting found in config.yaml file.');
        process.exit(1);
    }

    await initUserStorage(dataRoot);
}

/**
 * Recovers a user account by enabling it and optionally setting a new password.
 */
export async function recoverPassword(configPath: string, userAccount: string, userPassword?: string): Promise<void> {
    await initStorage(configPath);

    const user = (await storage.get(toKey(userAccount))) as User | undefined;

    if (!user) {
        console.error(`User "${userAccount}" not found.`);
        process.exit(1);
    }

    if (!user.enabled) {
        console.log('User is disabled. Enabling...');
        user.enabled = true;
    }

    if (userPassword) {
        console.log('Setting new password...');
        const salt = getPasswordSalt();
        const passwordHash = getPasswordHash(userPassword, salt);
        user.password = passwordHash;
        user.salt = salt;
    } else {
        console.log('Setting an empty password...');
        user.password = '';
        user.salt = '';
    }

    await storage.setItem(toKey(userAccount), user);
    console.log('User recovered. A program will exit now.');
}
