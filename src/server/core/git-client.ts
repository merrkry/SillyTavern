import fs from 'node:fs';
import git from 'isomorphic-git';
import http from 'isomorphic-git/http/node';
import { type SimpleGit, simpleGit } from 'simple-git';
import { commandExistsSync } from './util.js';

export const GIT_BACKENDS = {
    AUTO: 'auto',
    SYSTEM: 'system',
    BUILTIN: 'builtin',
} as const;

export type GitBackend = (typeof GIT_BACKENDS)[keyof typeof GIT_BACKENDS];
export type ResolvedGitBackend = typeof GIT_BACKENDS.SYSTEM | typeof GIT_BACKENDS.BUILTIN;

export interface GitCloneOptions {
    depth?: number;
    branch?: string;
}

export interface GitClient {
    readonly backend: ResolvedGitBackend;
    clone(url: string, localPath: string, options?: GitCloneOptions): Promise<void>;
}

export interface CreateGitClientOptions {
    backend?: string | null;
}

function resolveBackend(preferredBackend: string | undefined | null): ResolvedGitBackend {
    const normalized = typeof preferredBackend === 'string' ? preferredBackend.trim().toLowerCase() : GIT_BACKENDS.AUTO;
    const backend: GitBackend =
        normalized === GIT_BACKENDS.SYSTEM
            ? GIT_BACKENDS.SYSTEM
            : normalized === GIT_BACKENDS.BUILTIN
              ? GIT_BACKENDS.BUILTIN
              : GIT_BACKENDS.AUTO;
    const systemGitAvailable = commandExistsSync('git');

    if (backend === GIT_BACKENDS.SYSTEM && !systemGitAvailable) {
        throw new Error('System git backend is configured, but no git binary was found in PATH.');
    }

    if (backend === GIT_BACKENDS.SYSTEM || (backend === GIT_BACKENDS.AUTO && systemGitAvailable)) {
        return GIT_BACKENDS.SYSTEM;
    }

    return GIT_BACKENDS.BUILTIN;
}

const SUPPORTED_CLONE_OPTIONS = new Set(['depth', 'branch']);

function normalizeCloneOptions(options: GitCloneOptions = {}): GitCloneOptions {
    for (const key of Object.keys(options)) {
        if (!SUPPORTED_CLONE_OPTIONS.has(key)) {
            throw new Error(`Unsupported clone option: ${key}`);
        }
    }
    return { depth: options.depth, branch: options.branch };
}

export function createGitClient(options: CreateGitClientOptions = {}): GitClient {
    const backend = resolveBackend(options.backend);
    if (backend === GIT_BACKENDS.SYSTEM) {
        return new SimpleGitClient();
    }

    return new IsomorphicGitClient();
}

class SimpleGitClient implements GitClient {
    readonly backend: ResolvedGitBackend = GIT_BACKENDS.SYSTEM;
    private readonly git: SimpleGit;

    constructor() {
        this.git = simpleGit();
    }

    async clone(url: string, localPath: string, options: GitCloneOptions = {}): Promise<void> {
        const { depth, branch } = normalizeCloneOptions(options);
        const cloneOptions: Record<string, string | number | null> = {};

        if (depth !== undefined) {
            cloneOptions['--depth'] = depth;
        }

        if (branch) {
            cloneOptions['--branch'] = branch;
        }

        await this.git.clone(url, localPath, cloneOptions);
    }
}

class IsomorphicGitClient implements GitClient {
    readonly backend: ResolvedGitBackend = GIT_BACKENDS.BUILTIN;

    async clone(url: string, localPath: string, options: GitCloneOptions = {}): Promise<void> {
        const { depth, branch } = normalizeCloneOptions(options);

        await git.clone({
            fs,
            http,
            dir: localPath,
            url,
            depth,
            ref: branch,
            singleBranch: depth !== undefined || Boolean(branch),
        });
    }
}
