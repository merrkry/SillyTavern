import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { CheckRepoActions, simpleGit } from 'simple-git';
import { createGitClient } from '../core/git-client.js';
import { serverDirectory } from '../core/server-directory.js';
import { color } from '../core/util.js';

process.chdir(serverDirectory);
const pluginsPath = './plugins';
const gitBackend = process.env.SILLYTAVERN_GIT_BACKEND || 'auto';

const command = process.argv[2];

if (!command) {
    console.log('Usage: pnpm plugins:update | pnpm plugins:install <plugin-git-url>');
    process.exit(1);
}

async function updatePlugins(): Promise<void> {
    const directories = fs
        .readdirSync(pluginsPath, { withFileTypes: true })
        .filter((dirent) => dirent.isDirectory() || dirent.isSymbolicLink())
        .filter((dirent) => !dirent.name.startsWith('.'))
        .map((dirent) => dirent.name);

    console.log(`Found ${color.cyan(directories.length)} directories in ./plugins`);

    for (const directory of directories) {
        try {
            console.log(`Updating plugin ${color.green(directory)}...`);
            const pluginPath = path.join(pluginsPath, directory);
            const pluginRepo = simpleGit(pluginPath);

            const isRepo = await pluginRepo.checkIsRepo(CheckRepoActions.IS_REPO_ROOT);
            if (!isRepo) {
                console.log(`Directory ${color.yellow(directory)} is not a Git repository`);
                continue;
            }

            await pluginRepo.fetch();
            const commitHash = await pluginRepo.revparse(['HEAD']);
            const trackingBranch = await pluginRepo.revparse(['--abbrev-ref', '@{u}']);
            const log = await pluginRepo.log({ from: commitHash, to: trackingBranch });

            if (log.total === 0) {
                console.log(`Plugin ${color.blue(directory)} is already up to date`);
                continue;
            }

            await pluginRepo.pull();
            const latestCommit = await pluginRepo.revparse(['HEAD']);
            console.log(`Plugin ${color.green(directory)} updated to commit ${color.cyan(latestCommit)}`);
        } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            console.error(color.red(`Failed to update plugin ${directory}: ${msg}`));
        }
    }

    console.log(color.magenta('All plugins updated!'));
}

async function installPlugin(pluginName: string | undefined): Promise<void> {
    if (!pluginName) {
        console.error(color.red('Please provide a plugin Git URL.'));
        process.exit(1);
    }
    try {
        const pluginPath = path.join(pluginsPath, path.basename(pluginName, '.git'));
        if (fs.existsSync(pluginPath)) {
            console.log(color.yellow(`Directory already exists at ${pluginPath}`));
            return;
        }
        await createGitClient({ backend: gitBackend }).clone(pluginName, pluginPath, { depth: 1 });
        console.log(`Plugin ${color.green(pluginName)} installed to ${color.cyan(pluginPath)}`);
    } catch (error) {
        console.error(color.red(`Failed to install plugin ${pluginName}`), error);
    }
}

if (command === 'update') {
    console.log(color.magenta('Updating all plugins'));
    await updatePlugins();
} else if (command === 'install') {
    const pluginName = process.argv[3];
    console.log('Installing a new plugin', color.green(pluginName));
    await installPlugin(pluginName);
}
