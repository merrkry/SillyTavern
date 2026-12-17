import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import color from 'chalk';
import _ from 'lodash';
import yaml from 'yaml';
import { serverDirectory } from './server-directory.js';
import { keyToEnv, setConfigFilePath, stringToBool } from './util.js';

interface KeyMigrationEntry {
    oldKey: string;
    newKey: string;
    migrate: (value: any) => any;
    remove?: boolean;
}

interface MigratedKeyRecord {
    oldKey: string;
    newKey?: string;
    oldValue?: unknown;
    newValue: unknown;
}

const keyMigrationMap: ReadonlyArray<KeyMigrationEntry> = [
    {
        oldKey: 'disableThumbnails',
        newKey: 'thumbnails.enabled',
        migrate: (value) => !value,
    },
    {
        oldKey: 'thumbnailsQuality',
        newKey: 'thumbnails.quality',
        migrate: (value) => value,
    },
    {
        oldKey: 'avatarThumbnailsPng',
        newKey: 'thumbnails.format',
        migrate: (value) => (value ? 'png' : 'jpg'),
    },
    {
        oldKey: 'disableChatBackup',
        newKey: 'backups.chat.enabled',
        migrate: (value) => !value,
    },
    {
        oldKey: 'numberOfBackups',
        newKey: 'backups.common.numberOfBackups',
        migrate: (value) => value,
    },
    {
        oldKey: 'maxTotalChatBackups',
        newKey: 'backups.chat.maxTotalBackups',
        migrate: (value) => value,
    },
    {
        oldKey: 'chatBackupThrottleInterval',
        newKey: 'backups.chat.throttleInterval',
        migrate: (value) => value,
    },
    {
        oldKey: 'enableExtensions',
        newKey: 'extensions.enabled',
        migrate: (value) => value,
    },
    {
        oldKey: 'enableExtensionsAutoUpdate',
        newKey: 'extensions.autoUpdate',
        migrate: (value) => value,
    },
    {
        oldKey: 'minLogLevel',
        newKey: 'logging.minLogLevel',
        migrate: (value) => value,
    },
    {
        oldKey: 'cardsCacheCapacity',
        newKey: 'performance.memoryCacheCapacity',
        migrate: (value) => `${value}mb`,
    },
    {
        oldKey: 'cookieSecret',
        newKey: 'cookieSecret',
        migrate: () => undefined,
        remove: true,
    },
    {
        oldKey: 'autorun',
        newKey: 'browserLaunch.enabled',
        migrate: (value) => value,
    },
    {
        oldKey: 'autorunHostname',
        newKey: 'browserLaunch.hostname',
        migrate: (value) => value,
    },
    {
        oldKey: 'autorunPortOverride',
        newKey: 'browserLaunch.port',
        migrate: (value) => value,
    },
    {
        oldKey: 'avoidLocalhost',
        newKey: 'browserLaunch.avoidLocalhost',
        migrate: (value) => value,
    },
    {
        oldKey: 'autheliaAuth',
        newKey: 'sso.autheliaAuth',
        migrate: (value) => value,
    },
    {
        oldKey: 'authentikAuth',
        newKey: 'sso.authentikAuth',
        migrate: (value) => value,
    },
];

/**
 * Gets all keys from an object recursively.
 */
function getAllKeys(obj: unknown, prefix = ''): string[] {
    if (typeof obj !== 'object' || Array.isArray(obj) || obj === null) {
        return [];
    }

    const record = obj as Record<string, unknown>;
    return _.flatMap(Object.keys(record), (key) => {
        const newPrefix = prefix ? `${prefix}.${key}` : key;
        const value = record[key];
        if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
            return getAllKeys(value, newPrefix);
        }
        return [newPrefix];
    });
}

/**
 * Compares the current config.yaml with the default config.yaml and adds any missing values.
 */
export function addMissingConfigValues(configPath: string): void {
    try {
        const defaultConfig = yaml.parse(
            fs.readFileSync(path.join(serverDirectory, './default/config.yaml'), 'utf8'),
        ) as Record<string, unknown>;

        if (!fs.existsSync(configPath)) {
            console.warn(
                color.yellow(
                    `Warning: config.yaml not found at ${configPath}. Creating a new one with default values.`,
                ),
            );
            fs.writeFileSync(configPath, yaml.stringify(defaultConfig));
            return;
        }

        let config = (yaml.parse(fs.readFileSync(configPath, 'utf8')) ?? {}) as Record<string, unknown>;

        // Migrate old keys to new keys
        const migratedKeys: MigratedKeyRecord[] = [];
        for (const { oldKey, newKey, migrate, remove } of keyMigrationMap) {
            // Migrate environment variables
            const oldEnvKey = keyToEnv(oldKey);
            const newEnvKey = keyToEnv(newKey);
            if (process.env[oldEnvKey] && !process.env[newEnvKey]) {
                const oldValue = process.env[oldEnvKey];
                const newValue = migrate(stringToBool(oldValue));
                if (newValue !== undefined) {
                    process.env[newEnvKey] = String(newValue);
                }
                delete process.env[oldEnvKey];
                console.warn(
                    color.yellow(
                        `Warning: Using a deprecated environment variable: ${oldEnvKey}. Please use ${newEnvKey} instead.`,
                    ),
                );
                console.log(
                    `Redirecting ${color.blue(oldEnvKey)}=${oldValue} -> ${color.blue(newEnvKey)}=${String(newValue)}`,
                );
            }

            if (_.has(config, oldKey)) {
                if (remove) {
                    _.unset(config, oldKey);
                    migratedKeys.push({
                        oldKey,
                        newValue: undefined,
                    });
                    continue;
                }

                const oldValue: unknown = _.get(config, oldKey);
                const newValue: unknown = migrate(oldValue);
                _.set(config, newKey, newValue);
                _.unset(config, oldKey);

                migratedKeys.push({
                    oldKey,
                    newKey,
                    oldValue,
                    newValue,
                });
            }
        }

        const originalKeys = getAllKeys(config);
        config = _.defaultsDeep(config, defaultConfig) as Record<string, unknown>;
        const updatedKeys = getAllKeys(config);
        const addedKeys = _.difference(updatedKeys, originalKeys);

        if (addedKeys.length === 0 && migratedKeys.length === 0) {
            return;
        }

        if (addedKeys.length > 0) {
            console.log('Adding missing config values to config.yaml:', addedKeys);
        }

        if (migratedKeys.length > 0) {
            console.log('Migrating config values in config.yaml:', migratedKeys);
        }

        fs.writeFileSync(configPath, yaml.stringify(config));
    } catch (error) {
        console.warn(color.yellow('Could not add missing config values to config.yaml'), error);
    }
}

/**
 * Performs early initialization tasks before the server starts.
 */
export function initConfig(configPath: string): void {
    console.log('Using config path:', color.green(configPath));
    setConfigFilePath(configPath);
    addMissingConfigValues(configPath);
}
