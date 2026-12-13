import * as vscode from 'vscode';
import { ExecutePZCommand } from '../util/execute';
import { asProjectNode } from '../providers/projectExplorer';
import {
    readProjectSummary,
    resolveProjectDirResult,
    warnNoProject,
} from '../util/project';
import { basename } from 'path';
import { confirmBeforeRun, disableConfirmBeforeRun } from '../util/confirm';
import type { DevSyncStopper } from '../util/devSyncState';

export function registerBuildCommand(
    execute: ExecutePZCommand,
    stopper?: DevSyncStopper,
): vscode.Disposable {
    return vscode.commands.registerCommand(
        'pzstudio.build',
        async (node?: unknown) => {
            const nodeDir = asProjectNode(node)?.projectDir;
            const resolved = nodeDir
                ? { status: 'resolved' as const, dir: nodeDir }
                : await resolveProjectDirResult('build');

            if (resolved.status !== 'resolved') {
                if (resolved.status === 'no-project') {
                    warnNoProject('build');
                }
                return;
            }
            const dir = resolved.dir;

            const { title } = await readProjectSummary(dir);
            const decision = await confirmBeforeRun(
                'build',
                title ?? basename(dir.fsPath),
            );
            if (decision === 'cancel') {
                return;
            }
            if (decision === 'never') {
                await disableConfirmBeforeRun(dir.fsPath);
            }

            await stopper?.haltProject(dir.fsPath);
            await execute('build', [], undefined, { projectDir: dir.fsPath });
        },
    );
}
