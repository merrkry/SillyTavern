import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import chalk from 'chalk';
import _ from 'lodash';
import yaml from 'yaml';

let cachedConfig: Record<string, unknown> | null = null;
let configPath: string | null = null;

export const keyToEnv = (key: string): string => `SILLYTAVERN_${String(key).toUpperCase().replace(/\./g, '_')}`;

export function toBoolean(value: unknown): boolean {
    if (typeof value === 'string') {
        const trimmedLower = value.trim().toLowerCase();
        if (trimmedLower === 'true') return true;
        if (trimmedLower === 'false') return false;
    }
    return Boolean(value);
}

export function tryParseJson<T = unknown>(str: string): T | undefined {
    try {
        return JSON.parse(str) as T;
    } catch {
        return undefined;
    }
}

export function setConfigFilePath(configFilePath: string): void {
    const resolved = path.resolve(configFilePath);
    if (configPath !== null && configPath !== resolved) {
        console.error(chalk.red('Config file path already set. Restart the server to change the config file path.'));
    }
    configPath = resolved;
    cachedConfig = null;
}

export function getConfigFilePath(): string | null {
    return configPath;
}

export function resetConfigCache(): void {
    cachedConfig = null;
}

export function getConfig(): Record<string, unknown> {
    if (configPath === null) {
        console.trace();
        console.error(chalk.red('No config file path set. Call setConfigFilePath() first.'));
        process.exit(1);
    }
    if (cachedConfig) {
        return cachedConfig;
    }
    if (!fs.existsSync(configPath)) {
        console.error(chalk.red('No config file found. Please create a config.yaml file from /default/config.yaml.'));
        process.exit(1);
    }

    try {
        const config = yaml.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, unknown>;
        cachedConfig = config ?? {};
        return cachedConfig;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(chalk.red('FATAL: Failed to read config.yaml. Please check the file for syntax errors.'));
        console.error(message);
        process.exit(1);
    }
}

export function getConfigValue<T = any>(
    key: string,
    defaultValue: T = null as T,
    typeConverter: 'number' | 'boolean' | null = null,
): T {
    const readRaw = (): unknown => {
        const envKey = keyToEnv(key);
        if (envKey in process.env) {
            const needsJsonParse = Boolean(defaultValue && typeof defaultValue === 'object');
            const envValue = process.env[envKey] ?? '';
            return needsJsonParse ? (tryParseJson(envValue) ?? defaultValue) : envValue;
        }
        // In test/standalone environments where configPath was not initialized yet, fall back safely
        if (configPath === null) {
            return defaultValue;
        }
        const config = getConfig();
        return _.get(config, key, defaultValue);
    };

    const value = readRaw();
    switch (typeConverter) {
        case 'number': {
            const parsed = Number.parseFloat(String(value));
            return (Number.isNaN(parsed) ? defaultValue : parsed) as T;
        }
        case 'boolean':
            return toBoolean(value) as T;
        default:
            return value as T;
    }
}

export function setConfigValue(_key: string, _value: unknown): void {
    console.trace(chalk.yellow('setConfigValue is deprecated and should not be used.'));
}
