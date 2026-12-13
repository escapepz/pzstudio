import * as vscode from 'vscode';
import { basename, resolve } from 'path';
import { DevSyncController } from './devsync';
import { t } from './l10n';

export type DevSyncPhase = 'idle' | 'starting' | 'syncing' | 'stopping';

export interface DevSyncState {
    phase: DevSyncPhase;
    projectDir?: string;
    projectTitle?: string;
    startedAt?: number;
    lastError?: string;
}

/**
 * Stops the development sync of one project before a command writes the same
 * output. `haltProject` resolves `true` when this call took a starting or
 * syncing run of that project to idle, and `false` when there was nothing to
 * stop or a stop was already in progress.
 */
export interface DevSyncStopper {
    haltProject(projectFsPath: string): Promise<boolean>;
}

export function devSyncStoppedLine(projectFsPath: string): string {
    return t(
        "Development sync: stopped the run for '{0}' — Build and Clean run with the sync off. Click the status bar to restart it.",
        basename(projectFsPath),
    );
}

function isSameProjectDir(a: string, b: string): boolean {
    const key = (fsPath: string): string => {
        const resolvedPath = resolve(fsPath);
        return process.platform === 'win32'
            ? resolvedPath.toLowerCase()
            : resolvedPath;
    };
    return key(a) === key(b);
}

export class DevSyncStateService implements vscode.Disposable {
    private readonly emitter = new vscode.EventEmitter<DevSyncState>();
    readonly onDidChange: vscode.Event<DevSyncState> = this.emitter.event;

    private current: DevSyncState = { phase: 'idle' };
    private disposed = false;

    get state(): DevSyncState {
        return this.current;
    }

    beginStarting(projectDir: string): void {
        this.set({
            phase: 'starting',
            projectDir,
            startedAt: Date.now(),
        });
    }

    beginSyncing(projectTitle: string): void {
        this.set({ ...this.current, phase: 'syncing', projectTitle });
    }

    beginStopping(): void {
        this.set({ ...this.current, phase: 'stopping' });
    }

    resetToIdle(lastError?: string): void {
        const next: DevSyncState = { phase: 'idle' };
        if (lastError !== undefined) {
            next.lastError = lastError;
        }
        this.set(next);
    }

    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.emitter.dispose();
    }

    private set(next: DevSyncState): void {
        this.current = next;
        this.emitter.fire(next);
    }
}

export class DevSyncManager implements vscode.Disposable, DevSyncStopper {
    private readonly controller: DevSyncController;
    private readonly service: DevSyncStateService;
    readonly onDidChange: vscode.Event<DevSyncState>;
    private stopRequested = false;
    private startPromise: Promise<void> | undefined;

    constructor(controller: DevSyncController, service: DevSyncStateService) {
        this.controller = controller;
        this.service = service;
        this.onDidChange = service.onDidChange;
    }

    get state(): DevSyncState {
        return this.service.state;
    }

    async start(projectDir: string): Promise<void> {
        if (this.service.state.phase !== 'idle') {
            throw new Error(
                'Development sync is already starting or running for this workspace.',
            );
        }
        const projectTitle =
            projectDir.split(/[\\/]/).filter(Boolean).pop() ?? projectDir;
        this.stopRequested = false;
        this.service.beginStarting(projectDir);
        const run = this.settleStart(projectDir, projectTitle);
        this.startPromise = run;
        try {
            await run;
        } finally {
            if (this.startPromise === run) {
                this.startPromise = undefined;
            }
        }
    }

    async stop(): Promise<void> {
        if (this.service.state.phase === 'starting') {
            this.stopRequested = true;
            return;
        }
        if (this.service.state.phase !== 'syncing') {
            return;
        }
        this.service.beginStopping();
        await this.controller.stop();
        this.service.resetToIdle();
    }

    /**
     * Stops the sync and resolves once the manager is idle, so a command can
     * write the output no session still holds. A start still in flight is
     * awaited, not cut short as `dispose()` cuts it; its failure is the watch
     * command's to report.
     */
    async halt(): Promise<void> {
        await this.haltRun();
    }

    async haltProject(projectFsPath: string): Promise<boolean> {
        const { phase, projectDir } = this.service.state;
        if (phase !== 'starting' && phase !== 'syncing') {
            return false;
        }
        if (
            projectDir === undefined ||
            !isSameProjectDir(projectDir, projectFsPath)
        ) {
            return false;
        }
        return this.haltRun();
    }

    async dispose(): Promise<void> {
        if (this.service.state.phase === 'starting') {
            this.stopRequested = true;
            await this.startPromise?.catch(() => undefined);
        }
        await this.stop();
        await this.controller.dispose();
        this.service.dispose();
    }

    private async settleStart(
        projectDir: string,
        projectTitle: string,
    ): Promise<void> {
        try {
            await this.controller.start(projectDir);
        } catch (e) {
            this.stopRequested = false;
            this.service.resetToIdle(
                e instanceof Error ? e.message : String(e),
            );
            throw e;
        }
        if (this.stopRequested) {
            this.stopRequested = false;
            this.service.beginStopping();
            await this.controller.stop();
            this.service.resetToIdle();
            return;
        }
        this.service.beginSyncing(projectTitle);
    }

    /**
     * The halt itself; resolves `true` when this call took a `syncing` run to
     * idle. Of two callers that awaited the same start, only the one whose
     * `stop()` finds the run still `syncing` reports it — the other's stop is
     * a no-op, whatever the first stop's own timing. A stop queued during the
     * start runs before this call resumes, so it is not this call's either.
     */
    private async haltRun(): Promise<boolean> {
        if (this.service.state.phase === 'starting') {
            await this.startPromise?.catch(() => undefined);
        }
        const stopsRun = this.service.state.phase === 'syncing';
        await this.stop();
        return stopsRun;
    }
}
