import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Cache, MemoryLimitedMap } from '../../src/server/core/cache.js';
import { isPathUnderParent, removeOldBackups, timingSafeStringEqual } from '../../src/server/core/util.js';
import { clearSecretsCache, SECRET_KEYS, SecretManager } from '../../src/server/routes/secrets.js';
import type { UserDirectoryList } from '../../src/shared/types.js';

describe('MemoryLimitedMap O(1) LRU eviction', () => {
    test('evicts the least-recently-used entry rather than the oldest inserted entry', () => {
        // Capacity = 20 bytes (10 UTF-16 chars = two 5-char strings)
        const map = new MemoryLimitedMap(20);
        map.set('a', '12345'); // 10 bytes
        map.set('b', '12345'); // 10 bytes

        // Access 'a' so 'b' becomes the least-recently-used key
        expect(map.get('a')).toBe('12345');

        map.set('c', '12345'); // 10 bytes -> must evict 'b', keeping 'a' and 'c'
        expect(map.has('b')).toBe(false);
        expect(map.has('a')).toBe(true);
        expect(map.has('c')).toBe(true);
        expect(map.totalMemory()).toBe(20);
    });

    test('updates recency and byte accounting when overwriting an existing key', () => {
        const map = new MemoryLimitedMap(20);
        map.set('a', '12345'); // 10 bytes
        map.set('b', '12345'); // 10 bytes

        // Overwrite 'a' with a shorter value -> 'a' becomes MRU, 'b' is LRU
        map.set('a', '12'); // 4 bytes (total = 14 bytes)
        expect(map.totalMemory()).toBe(14);

        // Insert 10-byte 'c' -> needs 4 bytes freed, so 'b' (LRU) is evicted
        map.set('c', '12345');
        expect(map.has('b')).toBe(false);
        expect(map.has('a')).toBe(true);
        expect(map.has('c')).toBe(true);
        expect(map.totalMemory()).toBe(14);
    });

    test('evicts multiple LRU entries to make room for a larger value', () => {
        const map = new MemoryLimitedMap(24);
        map.set('a', '1111'); // 8 bytes
        map.set('b', '2222'); // 8 bytes
        map.set('c', '3333'); // 8 bytes (total 24)
        expect(map.get('a')).toBe('1111'); // order: b, c, a

        map.set('big', '12345678'); // 16 bytes -> must evict b (8) and c (8)
        expect(map.has('b')).toBe(false);
        expect(map.has('c')).toBe(false);
        expect(map.has('a')).toBe(true);
        expect(map.has('big')).toBe(true);
        expect(map.totalMemory()).toBe(24);
    });
});

describe('Cache bounded LRU & TTL behavior', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    test('enforces maxEntries and evicts the least-recently-used entry', () => {
        const cache = new Cache<string>(60_000, 2);
        cache.set('a', 'first');
        cache.set('b', 'second');
        expect(cache.size).toBe(2);

        // Touch 'a' so 'b' is LRU
        expect(cache.get('a')).toBe('first');

        cache.set('c', 'third');
        expect(cache.size).toBe(2);
        expect(cache.get('b')).toBeNull();
        expect(cache.get('a')).toBe('first');
        expect(cache.get('c')).toBe('third');
    });

    test('updating an existing key does not evict another entry', () => {
        const cache = new Cache<string>(60_000, 2);
        cache.set('a', 'v1');
        cache.set('b', 'v2');
        cache.set('a', 'v1-updated');

        expect(cache.size).toBe(2);
        expect(cache.get('a')).toBe('v1-updated');
        expect(cache.get('b')).toBe('v2');
    });

    test('removes expired entries on read and decrements size', () => {
        vi.useFakeTimers();
        const cache = new Cache<string>(100, 10);
        cache.set('ephemeral', 'value');
        expect(cache.size).toBe(1);

        vi.advanceTimersByTime(101);
        expect(cache.get('ephemeral')).toBeNull();
        expect(cache.size).toBe(0);
    });
});

describe('timingSafeStringEqual', () => {
    test('returns true for identical ASCII, empty, and multi-byte UTF-8 strings', () => {
        expect(timingSafeStringEqual('', '')).toBe(true);
        expect(timingSafeStringEqual('secret-token-123', 'secret-token-123')).toBe(true);
        expect(timingSafeStringEqual('密码🔐测试', '密码🔐测试')).toBe(true);
    });

    test('returns false for different strings of equal or unequal byte length', () => {
        expect(timingSafeStringEqual('secret-token-123', 'secret-token-124')).toBe(false);
        expect(timingSafeStringEqual('secret', 'secret2')).toBe(false);
        expect(timingSafeStringEqual('secret2', 'secret')).toBe(false);
        expect(timingSafeStringEqual('', 'a')).toBe(false);
        // Same JS string length (1) but different UTF-8 byte lengths (1 byte vs 2 bytes)
        expect(timingSafeStringEqual('a', 'é')).toBe(false);
    });
});

describe('removeOldBackups', () => {
    let tmpDir: string;

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-remove-backups-'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    function writeBackup(name: string, mtimeSec: number) {
        const filePath = path.join(tmpDir, name);
        fs.writeFileSync(filePath, name);
        fs.utimesSync(filePath, mtimeSec, mtimeSec);
    }

    test('deletes oldest matching backups beyond limit and preserves unrelated files', () => {
        writeBackup('chat_alice_1.jsonl', 1000);
        writeBackup('chat_alice_2.jsonl', 2000);
        writeBackup('chat_alice_3.jsonl', 3000);
        writeBackup('chat_alice_4.jsonl', 4000);
        writeBackup('chat_bob_1.jsonl', 500);

        const statSpy = vi.spyOn(fs, 'statSync');
        removeOldBackups(tmpDir, 'chat_alice_', 2);

        // Pre-stats each matching file once (4 files, not O(N log N))
        expect(statSpy).toHaveBeenCalledTimes(4);

        const remaining = fs.readdirSync(tmpDir).toSorted();
        expect(remaining).toEqual(['chat_alice_3.jsonl', 'chat_alice_4.jsonl', 'chat_bob_1.jsonl']);
    });

    test('does nothing when directory is missing or file count is within limit', () => {
        expect(() => removeOldBackups(path.join(tmpDir, 'does-not-exist'), 'chat_', 2)).not.toThrow();

        writeBackup('chat_alice_1.jsonl', 1000);
        writeBackup('chat_alice_2.jsonl', 2000);
        removeOldBackups(tmpDir, 'chat_alice_', 2);
        expect(fs.readdirSync(tmpDir).toSorted()).toEqual(['chat_alice_1.jsonl', 'chat_alice_2.jsonl']);
    });
});

describe('isPathUnderParent prefix-collision safety', () => {
    test('rejects sibling directories sharing a string prefix with parent', () => {
        expect(isPathUnderParent('/data/user', '/data/user2/file.txt')).toBe(false);
        expect(isPathUnderParent('/data/user', '/data/user-backup')).toBe(false);
        expect(isPathUnderParent('/data/user', '/data/user_other/secret.json')).toBe(false);
    });

    test('handles nested traversals and normalized child paths safely', () => {
        expect(isPathUnderParent('/data/user', '/data/user')).toBe(true);
        expect(isPathUnderParent('/data/user', '/data/user/chats/a.jsonl')).toBe(true);
        expect(isPathUnderParent('/data/user', '/data/user/chats/../settings.json')).toBe(true);
        expect(isPathUnderParent('/data/user', '/data/user/chats/../../other/settings.json')).toBe(false);
        expect(isPathUnderParent('/data/user', '/data')).toBe(false);
    });
});

describe('SecretManager caching and invalidation', () => {
    let tmpDir: string;
    let directories: UserDirectoryList;

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-secrets-'));
        const backups = path.join(tmpDir, 'backups');
        fs.mkdirSync(backups, { recursive: true });
        directories = { root: tmpDir, backups } as UserDirectoryList;
        clearSecretsCache();
    });

    afterEach(() => {
        clearSecretsCache();
        vi.restoreAllMocks();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('serves repeated reads from cache without re-reading disk when mtime is unchanged', () => {
        const manager = new SecretManager(directories);
        manager.writeSecret(SECRET_KEYS.OPENAI, 'sk-test-1234567890', 'Primary');

        const readSpy = vi.spyOn(fs, 'readFileSync');
        expect(manager.readSecret(SECRET_KEYS.OPENAI)).toBe('sk-test-1234567890');
        expect(manager.readSecret(SECRET_KEYS.OPENAI)).toBe('sk-test-1234567890');
        expect(readSpy).not.toHaveBeenCalled();

        // Explicit cache invalidation forces a fresh disk read
        clearSecretsCache(manager.filePath);
        expect(manager.readSecret(SECRET_KEYS.OPENAI)).toBe('sk-test-1234567890');
        expect(readSpy).toHaveBeenCalledTimes(1);
    });

    test('invalidates cache automatically when secrets.json changes on disk with a newer mtime', () => {
        const manager = new SecretManager(directories);
        const id = manager.writeSecret(SECRET_KEYS.CLAUDE, 'sk-ant-initial', 'Initial');
        expect(manager.readSecret(SECRET_KEYS.CLAUDE)).toBe('sk-ant-initial');

        // Simulate external modification with bumped mtime
        const externalPayload = {
            [SECRET_KEYS.CLAUDE]: [{ id, value: 'sk-ant-external', label: 'External', active: true }],
        };
        fs.writeFileSync(manager.filePath, JSON.stringify(externalPayload), 'utf8');
        const futureSec = Date.now() / 1000 + 60;
        fs.utimesSync(manager.filePath, futureSec, futureSec);

        expect(manager.readSecret(SECRET_KEYS.CLAUDE)).toBe('sk-ant-external');
    });

    test('isolates cached data against caller mutation and maintains consistency across rotate, rename, delete', () => {
        const manager = new SecretManager(directories);
        const firstId = manager.writeSecret(SECRET_KEYS.OPENAI, 'sk-first-secret-111', 'First');
        const secondId = manager.writeSecret(SECRET_KEYS.OPENAI, 'sk-second-secret-222', 'Second');

        // Active secret should be the most recently written one
        expect(manager.readSecret(SECRET_KEYS.OPENAI)).toBe('sk-second-secret-222');

        // Mutating the returned object from getAllSecrets() must not corrupt the cache
        const snapshot = manager.getAllSecrets();
        snapshot[SECRET_KEYS.OPENAI][0].value = 'CORRUPTED';
        expect(manager.readSecret(SECRET_KEYS.OPENAI, firstId)).toBe('sk-first-secret-111');

        // Rotate back to firstId and rename it
        manager.rotateSecret(SECRET_KEYS.OPENAI, firstId);
        manager.renameSecret(SECRET_KEYS.OPENAI, firstId, 'Renamed First');
        expect(manager.readSecret(SECRET_KEYS.OPENAI)).toBe('sk-first-secret-111');
        expect(manager.getSecretState()[SECRET_KEYS.OPENAI]?.find((s) => s.id === firstId)?.label).toBe(
            'Renamed First',
        );

        // Delete active secret -> remaining secret becomes active automatically
        manager.deleteSecret(SECRET_KEYS.OPENAI, firstId);
        expect(manager.readSecret(SECRET_KEYS.OPENAI)).toBe('sk-second-secret-222');

        // Delete last remaining secret -> key disappears
        manager.deleteSecret(SECRET_KEYS.OPENAI, secondId);
        expect(manager.readSecret(SECRET_KEYS.OPENAI)).toBe('');
        expect(manager.getSecretState()[SECRET_KEYS.OPENAI]).toBeNull();
    });

    test('masks non-exportable secrets while keeping exportable URL keys visible', () => {
        const manager = new SecretManager(directories);
        expect(manager.getMaskedValue('short', SECRET_KEYS.OPENAI)).toBe('**********');
        expect(manager.getMaskedValue('sk-1234567890xyz', SECRET_KEYS.OPENAI)).toBe('*******xyz');
        expect(manager.getMaskedValue('http://127.0.0.1:5000/translate', SECRET_KEYS.LIBRE_URL)).toBe(
            'http://127.0.0.1:5000/translate',
        );
    });
});
