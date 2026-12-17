import fs from 'node:fs';
import { describe, expect, test } from 'vitest';
import { SECRET_KEYS as SERVER_SECRET_KEYS } from '../../src/server/routes/secrets.js';

const indexHtml = fs.readFileSync(new URL('../../src/client/index.html', import.meta.url), 'utf8');
const openaiTs = fs.readFileSync(new URL('../../src/client/scripts/openai.ts', import.meta.url), 'utf8');
const clientSecretsTs = fs.readFileSync(new URL('../../src/client/scripts/secrets.ts', import.meta.url), 'utf8');
const styleCss = fs.readFileSync(new URL('../../public/style.css', import.meta.url), 'utf8');
const inputTags = indexHtml.match(/<input\b[^>]*>/gi) ?? [];

function getInputById(id: string): string | undefined {
    return inputTags.find((tag) => tag.includes(`id="${id}"`));
}

describe('secret inputs', () => {
    test('keeps the proxy access key out of password manager form detection', () => {
        const input = getInputById('openai_proxy_access_key');

        expect(input).toBeDefined();
        expect(input).toContain('type="text"');
        expect(input).toContain('masked-secret');
        expect(input).not.toMatch(/\sform=/i);
        expect(indexHtml).not.toContain('id="openai_proxy_password"');
        expect(openaiTs).not.toContain('#openai_proxy_password');
        expect(openaiTs).toMatch(/proxy_password:\s*\['#openai_proxy_access_key', 'proxy_password'/);
        expect(openaiTs).toMatch(/\$\('#openai_proxy_access_key'\)\.toggleClass\('masked-secret'\)/);
        expect(openaiTs).toMatch(
            /\$\('#openai_proxy_access_key'\)\.on\('copy cut', function \(event\) \{\s*if \(\$\(this\)\.hasClass\('masked-secret'\)\) \{\s*event\.preventDefault\(\);/s,
        );
        expect(styleCss).toMatch(/\.masked-secret\s*\{[^}]*-webkit-text-security:\s*disc;/s);
    });

    test('uses a regular text input for the Azure API key', () => {
        const input = getInputById('api_key_azure_openai');

        expect(input).toBeDefined();
        expect(input).toContain('type="text"');
    });

    test('omits removed local-AI secrets from server and client secret definitions', () => {
        const serverKeyValues = new Set<string>(Object.values(SERVER_SECRET_KEYS));
        const removedLocalSecrets = [
            'api_key_horde',
            'api_key_mancer',
            'api_key_kobold',
            'api_key_oobabooga',
            'api_key_tabby',
            'api_key_llamacpp',
            'api_key_vllm',
            'api_key_ollama',
            'api_key_aphrodite',
            'api_key_infermaticai',
            'api_key_dreamgen',
            'api_key_featherless',
        ];

        for (const removed of removedLocalSecrets) {
            expect(serverKeyValues.has(removed)).toBe(false);
            expect(clientSecretsTs).not.toContain(`'${removed}'`);
        }
    });
});
