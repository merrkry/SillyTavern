import fs from 'node:fs';
import path from 'node:path';
import express, { type RequestHandler } from 'express';
import sanitize from 'sanitize-filename';
import { CheckRepoActions, type SimpleGit, type SimpleGitOptions, simpleGit } from 'simple-git';
import { PUBLIC_DIRECTORIES } from '../core/constants.js';
import { createGitClient } from '../core/git-client.js';
import { asyncHandler, color, getConfigValue, isValidUrl } from '../core/util.js';

const OPTIONS: Partial<SimpleGitOptions> = Object.freeze({ timeout: { block: 5 * 60 * 1000 } });

interface RepoStatus {
    isUpToDate: boolean;
    remoteUrl: string;
}

interface ExtensionManifestInfo {
    version?: string;
    author?: string;
    display_name?: string;
    [key: string]: unknown;
}

/**
 * Extracts extension metadata from its manifest.json file.
 */
async function getManifest(extensionPath: string): Promise<ExtensionManifestInfo> {
    const manifestPath = path.join(extensionPath, 'manifest.json');

    if (!fs.existsSync(manifestPath)) {
        throw new Error(`Manifest file not found at ${manifestPath}`);
    }

    const content = await fs.promises.readFile(manifestPath, 'utf8');
    return JSON.parse(content) as ExtensionManifestInfo;
}

/**
 * Checks if the local git repository is up-to-date with origin.
 * Reuses an existing SimpleGit instance and known branch/commit info when available
 * to avoid duplicate fetches and subprocess calls.
 */
async function checkIfRepoIsUpToDate(
    extensionPath: string,
    git: SimpleGit = simpleGit({ baseDir: extensionPath, ...OPTIONS }),
    knownBranch?: string,
    knownCommitHash?: string,
): Promise<RepoStatus> {
    await git.fetch('origin');
    const currentBranchName = knownBranch ?? (await git.branch()).current;
    const currentCommitHash = knownCommitHash ?? (await git.revparse(['HEAD']));
    const log = await git.log({
        from: currentCommitHash,
        to: `origin/${currentBranchName}`,
    });

    const remotes = await git.getRemotes(true);
    if (remotes.length === 0) {
        return {
            isUpToDate: true,
            remoteUrl: '',
        };
    }

    return {
        isUpToDate: log.total === 0,
        remoteUrl: remotes[0].refs.fetch,
    };
}

export const router = express.Router();

/**
 * Feature flag guard: reject calls to extension endpoints when extensions are disabled.
 */
export const extensionsEnabledFeatureGuard: RequestHandler = (_, response, next) => {
    const enabled = Boolean(getConfigValue('extensions.enabled', true, 'boolean'));
    if (!enabled) {
        response.sendStatus(404);
        return;
    }
    next();
};

router.use(extensionsEnabledFeatureGuard);

/**
 * POST /api/extensions/install - Clone a git repository and validate its manifest.
 */
router.post(
    '/install',
    asyncHandler(async (request, response) => {
        try {
            const { url, global: isGlobal, branch } = request.body ?? {};

            if (isGlobal && !request.user.profile.admin) {
                console.error(
                    `User ${request.user.profile.handle} does not have permission to install global extensions.`,
                );
                return response.status(403).send('Forbidden: No permission to install global extensions.');
            }

            if (typeof url !== 'string' || !isValidUrl(url)) {
                return response.status(400).send('Bad Request: A valid URL is required in the request body.');
            }

            const parsedUrl = new URL(url);
            if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
                return response
                    .status(400)
                    .send('Bad Request: Only HTTP and HTTPS protocols are supported for the Extension URL.');
            }

            const gitBackend = getConfigValue<string>('git.backend', 'auto');
            const git = createGitClient({ backend: gitBackend });

            const userExtensionsDir = path.join(request.user.directories.extensions);
            if (!fs.existsSync(userExtensionsDir)) {
                fs.mkdirSync(userExtensionsDir, { recursive: true });
            }

            if (!fs.existsSync(PUBLIC_DIRECTORIES.globalExtensions)) {
                fs.mkdirSync(PUBLIC_DIRECTORIES.globalExtensions, { recursive: true });
            }

            const basePath = isGlobal ? PUBLIC_DIRECTORIES.globalExtensions : request.user.directories.extensions;
            const extensionNameSanitized = sanitize(path.basename(parsedUrl.pathname, '.git'));
            if (!extensionNameSanitized) {
                return response
                    .status(400)
                    .send(
                        'Could not determine the extension name from the URL. Please provide a valid git repository URL.',
                    );
            }

            const extensionPath = path.join(basePath, extensionNameSanitized);
            const folderName = path.basename(extensionPath);

            if (fs.existsSync(extensionPath)) {
                return response.status(409).send(`Directory already exists at ${extensionPath}`);
            }

            const cloneOptions: { depth: number; branch?: string } = { depth: 1 };
            if (typeof branch === 'string' && branch) {
                cloneOptions.branch = branch;
            }
            await git.clone(parsedUrl.href, extensionPath, cloneOptions);
            console.info(
                `Extension has been cloned to ${extensionPath} from ${parsedUrl.href} at ${cloneOptions.branch || '(default)'} branch`,
            );

            try {
                const manifest = await getManifest(extensionPath);
                if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
                    throw new Error('Manifest is not a valid JSON object.');
                }
                const { version, author, display_name } = manifest;
                return response.send({ version, author, display_name, extensionPath, folderName });
            } catch (manifestError) {
                await fs.promises.rm(extensionPath, { recursive: true, force: true });
                throw manifestError;
            }
        } catch (error) {
            console.error('Importing extension failed', error);
            return response.status(500).send('Internal Server Error. Check the server logs for more details.');
        }
    }),
);

/**
 * POST /api/extensions/update - Pull the latest updates for an installed extension.
 */
router.post(
    '/update',
    asyncHandler(async (request, response) => {
        try {
            if (typeof request.body?.extensionName !== 'string') {
                return response.status(400).send('Bad Request: A valid extensionName is required in the request body.');
            }

            const { extensionName, global: isGlobal } = request.body;
            const extensionNameSanitized = sanitize(extensionName);
            if (!extensionNameSanitized) {
                return response.status(400).send('Bad Request: A valid extensionName is required in the request body.');
            }

            if (isGlobal && !request.user.profile.admin) {
                console.error(
                    `User ${request.user.profile.handle} does not have permission to update global extensions.`,
                );
                return response.status(403).send('Forbidden: No permission to update global extensions.');
            }

            const basePath = isGlobal ? PUBLIC_DIRECTORIES.globalExtensions : request.user.directories.extensions;
            const extensionPath = path.join(basePath, extensionNameSanitized);

            if (!fs.existsSync(extensionPath)) {
                return response.status(404).send(`Directory does not exist at ${extensionPath}`);
            }

            if (!fs.existsSync(path.join(extensionPath, '.git'))) {
                return response.send({
                    shortCommitHash: '',
                    extensionPath,
                    isUpToDate: true,
                    remoteUrl: '',
                });
            }

            const git = simpleGit({ baseDir: extensionPath, ...OPTIONS });
            const isRepo = await git.checkIsRepo(CheckRepoActions.IS_REPO_ROOT);
            if (!isRepo) {
                throw new Error(`Directory is not a Git repository at ${extensionPath}`);
            }

            const currentBranch = await git.branch();
            const { isUpToDate, remoteUrl } = await checkIfRepoIsUpToDate(extensionPath, git, currentBranch.current);
            if (!isUpToDate) {
                await git.pull('origin', currentBranch.current);
                console.info(`Extension has been updated at ${extensionPath}`);
            } else {
                console.info(`Extension is up to date at ${extensionPath}`);
            }

            const fullCommitHash = await git.revparse(['HEAD']);
            const shortCommitHash = fullCommitHash.slice(0, 7);

            return response.send({ shortCommitHash, extensionPath, isUpToDate, remoteUrl });
        } catch (error) {
            console.error('Updating extension failed', error);
            return response.status(500).send('Internal Server Error. Check the server logs for more details.');
        }
    }),
);

router.post(
    '/branches',
    asyncHandler(async (request, response) => {
        try {
            if (typeof request.body?.extensionName !== 'string') {
                return response.status(400).send('Bad Request: A valid extensionName is required in the request body.');
            }

            const { extensionName, global: isGlobal } = request.body;
            const extensionNameSanitized = sanitize(extensionName);
            if (!extensionNameSanitized) {
                return response.status(400).send('Bad Request: A valid extensionName is required in the request body.');
            }

            if (isGlobal && !request.user.profile.admin) {
                console.error(
                    `User ${request.user.profile.handle} does not have permission to list branches of global extensions.`,
                );
                return response.status(403).send('Forbidden: No permission to list branches of global extensions.');
            }

            const basePath = isGlobal ? PUBLIC_DIRECTORIES.globalExtensions : request.user.directories.extensions;
            const extensionPath = path.join(basePath, extensionNameSanitized);

            if (!fs.existsSync(extensionPath)) {
                return response.status(404).send(`Directory does not exist at ${extensionPath}`);
            }

            const git = simpleGit({ baseDir: extensionPath, ...OPTIONS });
            const isShallow = (await git.revparse(['--is-shallow-repository'])) === 'true';
            if (isShallow) {
                console.info(`Unshallowing the repository at ${extensionPath}`);
                await git.fetch('origin', ['--unshallow']);
            }

            await git.remote(['set-branches', 'origin', '*']);
            await git.fetch('origin');
            const localBranches = await git.branchLocal();
            const remoteBranches = await git.branch(['-r', '--list', 'origin/*']);
            const result = [...Object.values(localBranches.branches), ...Object.values(remoteBranches.branches)].map(
                (b) => ({ current: b.current, commit: b.commit, name: b.name, label: b.label }),
            );

            return response.send(result);
        } catch (error) {
            console.error('Getting branches failed', error);
            return response.status(500).send('Internal Server Error. Check the server logs for more details.');
        }
    }),
);

router.post(
    '/switch',
    asyncHandler(async (request, response) => {
        try {
            if (typeof request.body?.extensionName !== 'string') {
                return response.status(400).send('Bad Request: A valid extensionName is required in the request body.');
            }

            const { extensionName, branch, global: isGlobal } = request.body;
            const extensionNameSanitized = sanitize(extensionName);
            if (!extensionNameSanitized || typeof branch !== 'string' || !branch) {
                return response
                    .status(400)
                    .send('Bad Request: A valid extensionName and branch are required in the request body.');
            }

            if (isGlobal && !request.user.profile.admin) {
                console.error(
                    `User ${request.user.profile.handle} does not have permission to switch branches of global extensions.`,
                );
                return response.status(403).send('Forbidden: No permission to switch branches of global extensions.');
            }

            const basePath = isGlobal ? PUBLIC_DIRECTORIES.globalExtensions : request.user.directories.extensions;
            const extensionPath = path.join(basePath, extensionNameSanitized);

            if (!fs.existsSync(extensionPath)) {
                return response.status(404).send(`Directory does not exist at ${extensionPath}`);
            }

            const git = simpleGit({ baseDir: extensionPath, ...OPTIONS });
            const branches = await git.branchLocal();

            if (branch.startsWith('origin/')) {
                const localBranch = branch.replace('origin/', '');
                if (branches.all.includes(localBranch)) {
                    console.info(`Branch ${localBranch} already exists locally, checking it out`);
                    await git.checkout(localBranch);
                    return response.sendStatus(204);
                }

                console.info(`Branch ${localBranch} does not exist locally, creating it from ${branch}`);
                await git.checkoutBranch(localBranch, branch);
                return response.sendStatus(204);
            }

            if (!branches.all.includes(branch)) {
                console.error(`Branch ${branch} does not exist locally`);
                return response.status(404).send(`Branch ${branch} does not exist locally`);
            }

            const currentBranch = await git.branch();
            if (currentBranch.current === branch) {
                console.info(`Branch ${branch} is already checked out`);
                return response.sendStatus(204);
            }

            await git.checkout(branch);
            console.info(`Checked out branch ${branch} at ${extensionPath}`);

            return response.sendStatus(204);
        } catch (error) {
            console.error('Switching branches failed', error);
            return response.status(500).send('Internal Server Error. Check the server logs for more details.');
        }
    }),
);

router.post(
    '/move',
    asyncHandler(async (request, response) => {
        try {
            if (typeof request.body?.extensionName !== 'string') {
                return response.status(400).send('Bad Request: A valid extensionName is required in the request body.');
            }

            const { extensionName, source, destination } = request.body;
            const extensionNameSanitized = sanitize(extensionName);
            if (!extensionNameSanitized || !source || !destination) {
                return response
                    .status(400)
                    .send(
                        'Bad Request: A valid extensionName, source, and destination are required in the request body.',
                    );
            }

            if (!request.user.profile.admin) {
                console.error(`User ${request.user.profile.handle} does not have permission to move extensions.`);
                return response.status(403).send('Forbidden: No permission to move extensions.');
            }

            const sourceDirectory =
                source === 'global' ? PUBLIC_DIRECTORIES.globalExtensions : request.user.directories.extensions;
            const destinationDirectory =
                destination === 'global' ? PUBLIC_DIRECTORIES.globalExtensions : request.user.directories.extensions;
            const sourcePath = path.join(sourceDirectory, extensionNameSanitized);
            const destinationPath = path.join(destinationDirectory, extensionNameSanitized);

            if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isDirectory()) {
                console.error(`Source directory does not exist at ${sourcePath}`);
                return response.status(404).send('Source directory does not exist.');
            }

            if (fs.existsSync(destinationPath)) {
                console.error(`Destination directory already exists at ${destinationPath}`);
                return response.status(409).send('Destination directory already exists.');
            }

            if (source === destination) {
                console.error('Source and destination directories are the same');
                return response.status(409).send('Source and destination directories are the same.');
            }

            fs.cpSync(sourcePath, destinationPath, { recursive: true, force: true });
            fs.rmSync(sourcePath, { recursive: true, force: true });
            console.info(`Extension has been moved from ${sourcePath} to ${destinationPath}`);

            return response.sendStatus(204);
        } catch (error) {
            console.error('Moving extension failed', error);
            return response.status(500).send('Internal Server Error. Check the server logs for more details.');
        }
    }),
);

/**
 * POST /api/extensions/version - Get current git commit hash, branch, and update status.
 */
router.post(
    '/version',
    asyncHandler(async (request, response) => {
        try {
            if (typeof request.body?.extensionName !== 'string') {
                return response.status(400).send('Bad Request: A valid extensionName is required in the request body.');
            }

            const { extensionName, global: isGlobal } = request.body;
            const extensionNameSanitized = sanitize(extensionName);
            if (!extensionNameSanitized) {
                return response.status(400).send('Bad Request: A valid extensionName is required in the request body.');
            }

            const basePath = isGlobal ? PUBLIC_DIRECTORIES.globalExtensions : request.user.directories.extensions;
            const extensionPath = path.join(basePath, extensionNameSanitized);

            if (!fs.existsSync(extensionPath)) {
                return response.status(404).send(`Directory does not exist at ${extensionPath}`);
            }

            const git = simpleGit({ baseDir: extensionPath, ...OPTIONS });
            let currentCommitHash: string;
            try {
                const isRepo = await git.checkIsRepo(CheckRepoActions.IS_REPO_ROOT);
                if (!isRepo) {
                    throw new Error(`Directory is not a Git repository at ${extensionPath}`);
                }
                currentCommitHash = await git.revparse(['HEAD']);
            } catch {
                // Not a git repo, has no commits yet, or is a bare repo
                return response.send({ currentBranchName: '', currentCommitHash: '', isUpToDate: true, remoteUrl: '' });
            }

            const currentBranch = await git.branch();
            const currentBranchName = currentBranch.current;
            console.debug(extensionNameSanitized, currentBranchName, currentCommitHash);

            // Single fetch via checkIfRepoIsUpToDate reusing the git client and resolved HEAD/branch
            const { isUpToDate, remoteUrl } = await checkIfRepoIsUpToDate(
                extensionPath,
                git,
                currentBranchName,
                currentCommitHash,
            );

            return response.send({ currentBranchName, currentCommitHash, isUpToDate, remoteUrl });
        } catch (error) {
            console.error('Getting extension version failed', error);
            return response.status(500).send('Internal Server Error. Check the server logs for more details.');
        }
    }),
);

/**
 * POST /api/extensions/delete - Delete an installed extension directory.
 */
router.post(
    '/delete',
    asyncHandler(async (request, response) => {
        try {
            if (typeof request.body?.extensionName !== 'string') {
                return response.status(400).send('Bad Request: A valid extensionName is required in the request body.');
            }

            const { extensionName, global: isGlobal } = request.body;
            const extensionNameSanitized = sanitize(extensionName);
            if (!extensionNameSanitized) {
                return response.status(400).send('Bad Request: A valid extensionName is required in the request body.');
            }

            if (isGlobal && !request.user.profile.admin) {
                console.error(
                    `User ${request.user.profile.handle} does not have permission to delete global extensions.`,
                );
                return response.status(403).send('Forbidden: No permission to delete global extensions.');
            }

            const basePath = isGlobal ? PUBLIC_DIRECTORIES.globalExtensions : request.user.directories.extensions;
            const extensionPath = path.join(basePath, extensionNameSanitized);

            if (!fs.existsSync(extensionPath)) {
                return response.status(404).send(`Directory does not exist at ${extensionPath}`);
            }

            await fs.promises.rm(extensionPath, { recursive: true });
            console.info(`Extension has been deleted at ${extensionPath}`);

            return response.send(`Extension has been deleted at ${extensionPath}`);
        } catch (error) {
            console.error('Deleting extension failed', error);
            return response.status(500).send('Internal Server Error. Check the server logs for more details.');
        }
    }),
);

function hasExtensionManifest(parentDirectory: string, folder: string): boolean {
    const manifestExists = fs.existsSync(path.join(parentDirectory, folder, 'manifest.json'));
    if (!manifestExists) {
        console.warn(
            color.yellow(
                `Extension folder "${path.join(parentDirectory, folder)}" has no manifest.json and was skipped. Remove the folder to get rid of this warning.`,
            ),
        );
    }
    return manifestExists;
}

/**
 * GET /api/extensions/discover - Discover built-in, local, and global extensions.
 */
router.get(
    '/discover',
    asyncHandler((request, response) => {
        const userExtensionsDir = path.join(request.user.directories.extensions);
        if (!fs.existsSync(userExtensionsDir)) {
            fs.mkdirSync(userExtensionsDir, { recursive: true });
        }

        if (!fs.existsSync(PUBLIC_DIRECTORIES.globalExtensions)) {
            fs.mkdirSync(PUBLIC_DIRECTORIES.globalExtensions, { recursive: true });
        }

        const builtInExtensions = fs
            .readdirSync(PUBLIC_DIRECTORIES.extensions)
            .filter((f) => fs.statSync(path.join(PUBLIC_DIRECTORIES.extensions, f)).isDirectory())
            .filter((f) => f !== 'third-party')
            .filter((f) => hasExtensionManifest(PUBLIC_DIRECTORIES.extensions, f))
            .map((f) => ({ type: 'system' as const, name: f }));

        const userExtensions = fs
            .readdirSync(userExtensionsDir)
            .filter((f) => fs.statSync(path.join(userExtensionsDir, f)).isDirectory())
            .filter((f) => hasExtensionManifest(userExtensionsDir, f))
            .map((f) => ({ type: 'local' as const, name: `third-party/${f}` }));

        const globalExtensions = fs
            .readdirSync(PUBLIC_DIRECTORIES.globalExtensions)
            .filter((f) => fs.statSync(path.join(PUBLIC_DIRECTORIES.globalExtensions, f)).isDirectory())
            .filter((f) => hasExtensionManifest(PUBLIC_DIRECTORIES.globalExtensions, f))
            .map((f) => ({ type: 'global' as const, name: `third-party/${f}` }))
            .filter((f) => !userExtensions.some((e) => e.name === f.name));

        const allExtensions = [...builtInExtensions, ...userExtensions, ...globalExtensions];
        console.debug('Extensions available for', request.user.profile.handle, allExtensions);

        return response.send(allExtensions);
    }),
);
