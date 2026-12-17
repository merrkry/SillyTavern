import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type CharXAsset, type CharXStorageCategory, persistCharXAssets } from '../../src/server/core/charx.js';

function asset(storageCategory: CharXStorageCategory, baseName: string): CharXAsset {
    return {
        type: storageCategory,
        zipPath: `assets/${baseName}.png`,
        storageCategory,
        baseName,
        ext: 'png',
        name: baseName,
    };
}

function buffers(assets: CharXAsset[]): Map<string, Buffer> {
    return new Map(assets.map((x) => [x.zipPath, Buffer.from('new')]));
}

function listFiles(dir: string): string[] {
    return fs
        .readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((x) => x.isFile())
        .map((x) => x.name)
        .toSorted();
}

describe('persistCharXAssets', () => {
    let tmpDir: string;
    let directories: { characters: string; userImages: string };

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-charx-'));
        directories = {
            characters: path.join(tmpDir, 'characters'),
            userImages: path.join(tmpDir, 'user', 'images'),
        };
        fs.mkdirSync(directories.characters, { recursive: true });
        fs.mkdirSync(directories.userImages, { recursive: true });
        fs.writeFileSync(path.join(directories.characters, 'seraphina.png'), 'card');
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('stores assets in folders named after the character', () => {
        const assets = [asset('sprite', 'joy'), asset('background', 'forest'), asset('misc', 'map')];

        const summary = persistCharXAssets(assets, buffers(assets), directories, 'Alice');

        expect(summary).toEqual({ sprites: 1, backgrounds: 1, misc: 1 });
        expect(fs.existsSync(path.join(directories.characters, 'Alice', 'joy.png'))).toBe(true);
        expect(fs.existsSync(path.join(directories.characters, 'Alice', 'backgrounds', 'forest.png'))).toBe(true);
        expect(fs.existsSync(path.join(directories.userImages, 'Alice', 'map.png'))).toBe(true);
        expect(fs.readFileSync(path.join(directories.characters, 'seraphina.png'), 'utf8')).toBe('card');
    });

    test.each(['', '.', '..', 'a/b', '../a', undefined, null])(
        'stores nothing when the character name is %p',
        (name) => {
            const assets = [asset('sprite', 'joy'), asset('background', 'forest'), asset('misc', 'map')];

            const summary = persistCharXAssets(assets, buffers(assets), directories, name);

            expect(summary).toEqual({ sprites: 0, backgrounds: 0, misc: 0 });
            expect(listFiles(tmpDir)).toEqual(['seraphina.png']);
            expect(fs.readFileSync(path.join(directories.characters, 'seraphina.png'), 'utf8')).toBe('card');
        },
    );
});
