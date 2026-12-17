import path from 'node:path';
import process from 'node:process';
import { addMissingConfigValues } from '../core/config-init.js';

try {
    addMissingConfigValues(path.join(process.cwd(), './config.yaml'));
} catch (error) {
    console.error(error);
}
