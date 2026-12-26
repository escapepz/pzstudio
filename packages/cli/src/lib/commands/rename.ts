import { join } from 'path';
import {
    existsSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'fs';
import { expect } from '../expect';
import { CliError } from '../errors';
import { CliUsageError } from '../parser';
import { addHelp } from '../help';
import { registerCommand } from '../registry';
import { isValidModId } from '@pzstudio/core';
import {
    collectRewritableFiles,
    projectDir,
    readProjectConfig,
    updateExperimentalScripts,
    updateProjectConfig,
} from '../helper';
import { engineIo, info, log, warn } from '../logger';
import { confirmDestructive } from '../interaction';
import { hasFlag } from '../args';

addHelp(
    'rename',
    `Rename a mod id in your project (folder + project.json key).

    The mod's "name" field is left untouched — this renames the id only.

    Usages:
        pzstudio rename <oldModId> <newModId> - Rename a mod id in your project.
        pzstudio rename <oldModId> <newModId> --yes - Skip the confirmation prompt (required in non-interactive sessions).
        pzstudio rename <oldModId> <newModId> --dry-run - Preview what would be renamed without changing anything.`,
);

function collectSubdirectoriesCarryingOldId(
    root: string,
    oldModId: string,
): string[] {
    const paths: string[] = [];
    const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isSymbolicLink() || !entry.isDirectory()) {
                continue;
            }
            const childPath = join(dir, entry.name);
            walk(childPath);
            if (entry.name.includes(oldModId)) {
                paths.push(childPath);
            }
        }
    };
    walk(root);
    return paths;
}

export function rewriteModIdTokens(
    content: string,
    oldModId: string,
    newModId: string,
): string {
    const escaped = oldModId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const token = new RegExp(`(?<![\\w\\\\/-])${escaped}(?![\\w-])`, 'g');
    return content.replace(token, () => newModId);
}

export function rewriteModIdTokensInFile(
    file: string,
    oldModId: string,
    newModId: string,
): boolean {
    const content = readFileSync(file, 'utf-8');
    const rewritten = rewriteModIdTokens(content, oldModId, newModId);
    if (rewritten === content) {
        return false;
    }

    const tempPath = `${file}.tmp`;
    try {
        writeFileSync(tempPath, rewritten, { encoding: 'utf-8' });
        renameSync(tempPath, file);
    } catch (_e) {
        rmSync(tempPath, { force: true });
        writeFileSync(file, rewritten, { encoding: 'utf-8' });
    }
    return true;
}

function warnSubdirectoriesCarryingOldId(
    paths: string[],
    oldModId: string,
): void {
    for (const path of paths) {
        warn(
            `subdirectory '${path}' still carries the old mod id '${oldModId}'`,
        );
    }
}

function moveModFolder(
    oldPath: string,
    newPath: string,
    oldModId: string,
    newModId: string,
): void {
    try {
        renameSync(oldPath, newPath);
    } catch (e) {
        const code = (e as NodeJS.ErrnoException | undefined)?.code;
        if (code !== 'EPERM' && code !== 'EBUSY') throw e;
        throw new CliError(
            `Cannot rename '${oldModId}' to '${newModId}': the folder is in use by another program (the game, Steam, or Explorer).`,
            { tryHint: 'Close it and try again.' },
        );
    }
}

function moveModFolderBack(
    newPath: string,
    oldPath: string,
    oldModId: string,
): void {
    try {
        renameSync(newPath, oldPath);
        warn(
            `Moved the mod folder back to '${oldPath}': project.json could not be written.`,
        );
    } catch (_e) {
        warn(
            `Failed to move '${newPath}' back to '${oldPath}'; project.json still lists '${oldModId}' — move the folder back by hand.`,
        );
    }
}

export function renameCmd(oldModId: string, newModId: string) {
    const projectPath = projectDir();
    const projectConfig = readProjectConfig(undefined, true, engineIo());

    if (!projectConfig) {
        throw new CliError('No pzstudio project found.');
    }

    expect('param [oldModId]', oldModId, 'string');
    expect('param [newModId]', newModId, 'string');

    if (!projectConfig.mods[oldModId]) {
        throw new CliError(`Mod '${oldModId}' does not exist!`, {
            tryHint: `Run 'pzstudio list' to see the mods of this project.`,
        });
    }

    if (!isValidModId(newModId)) {
        throw new CliUsageError(
            `Invalid mod id '${newModId}' for command [rename]: it must be a safe folder name (no path separators, drive colon or reserved device names).`,
        );
    }

    if (oldModId === newModId) {
        throw new CliError(
            `Cannot rename '${oldModId}': the new id is the same as the old id.`,
        );
    }

    if (oldModId.toLowerCase() === newModId.toLowerCase()) {
        throw new CliError(
            `Cannot rename '${oldModId}' to '${newModId}': the names differ only by letter case, which Windows and default macOS file systems treat as the same folder.`,
            {
                tryHint:
                    'Rename it in two steps, for example mymod → mymod_tmp → MyMod.',
            },
        );
    }

    if (
        projectConfig.mods[newModId] ||
        existsSync(join(projectPath, newModId))
    ) {
        throw new Error(`A mod with id '${newModId}' already exists!`);
    }

    const oldPath = join(projectPath, oldModId);
    const newPath = join(projectPath, newModId);
    const folderExists = existsSync(oldPath);
    if (!folderExists && !existsSync(newPath)) {
        throw new Error(
            `Mod folder '${oldModId}' was not found on disk. Remove it from project.json instead (edit the file directly) or restore the folder before renaming.`,
        );
    }

    if (hasFlag('dry-run')) {
        if (folderExists) {
            log(`Would: rename folder '${oldPath}' to '${newPath}'`);
            log(
                `Would: rewrite occurrences of '${oldModId}' in the folder's text files with '${newModId}' (whole tokens only; path and URL segments are left alone)`,
            );
            log(
                `Would: rewrite a reference to a file named '${oldModId}.<ext>' while the file keeps its name`,
            );
            for (const path of collectSubdirectoriesCarryingOldId(
                oldPath,
                oldModId,
            )) {
                log(
                    `Would warn: subdirectory '${path}' still carries the old mod id '${oldModId}'`,
                );
            }
        }
        log(
            `Would: rename the project.json mods key '${oldModId}' to '${newModId}'`,
        );
        log('No files were changed.');
        return;
    }

    confirmDestructive(
        'rename',
        [oldModId, newModId],
        `Rename mod '${oldModId}' to '${newModId}' (folder + project.json key)?`,
    );

    info(`- Renaming mod '${oldModId}' to '${newModId}'...`);
    moveModFolder(oldPath, newPath, oldModId, newModId);

    projectConfig.mods[newModId] = projectConfig.mods[oldModId];
    delete projectConfig.mods[oldModId];
    if (projectConfig.excludes.includes(oldModId)) {
        projectConfig.excludes = projectConfig.excludes.map((id) =>
            id === oldModId ? newModId : id,
        );
    }
    try {
        updateProjectConfig(join(projectPath, 'project.json'), projectConfig);
    } catch (e) {
        moveModFolderBack(newPath, oldPath, oldModId);
        throw e;
    }

    for (const file of collectRewritableFiles(newPath)) {
        if (rewriteModIdTokensInFile(file, oldModId, newModId)) {
            log(`- Updated file ${file} with new mod id '${newModId}'`);
        }
    }

    warnSubdirectoriesCarryingOldId(
        collectSubdirectoriesCarryingOldId(newPath, oldModId),
        oldModId,
    );

    log(`- Mod '${oldModId}' updated to '${newModId}' in project.json!`);

    updateExperimentalScripts('renameMod', projectPath, oldModId, newModId);
}

registerCommand({
    name: 'rename',
    summary: 'Rename a mod id from your project.',
    positionals: [
        { name: 'oldModId', required: true },
        { name: 'newModId', required: true },
    ],
    flags: [{ name: 'dry-run' }],
    run: (ctx) => renameCmd(ctx.positionals[0], ctx.positionals[1]),
});
