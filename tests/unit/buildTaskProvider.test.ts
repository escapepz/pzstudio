'use strict';

import { describe, it, expect, vi, beforeEach } from 'vitest';
import path from 'path';

vi.mock('vscode', async () => {
    const { createVscodeMock } = await import('../helpers/vscode-mock');
    return createVscodeMock();
});
vi.mock('@pzstudio/cli/api', () => ({
    runCLI: vi.fn(async () => {}),
    setProjectDir: vi.fn(),
    setLogger: vi.fn(),
    setVsCodeSettings: vi.fn(),
    resolveModInfoTargets: vi.fn(() => []),
}));

import * as vscode from 'vscode';
import {
    configurationStore,
    defaultGetConfiguration,
} from '../helpers/vscode-mock';
import { withEngineLock } from '../../packages/cli/src/lib/invocation';
import {
    BuildTaskProvider,
    PZ_TASK_TYPE,
} from '../../packages/vscode-extension/src/providers/buildTaskProvider';
import type { DevSyncStopper } from '../../packages/vscode-extension/src/util/devSyncState';

const asMock = <T>(fn: unknown) => fn as unknown as import('vitest').Mock<T>;

interface StudioStub {
    run: import('vitest').Mock;
}

function studioStub(implementation?: () => Promise<void>): StudioStub {
    return { run: vi.fn(implementation ?? (async () => {})) };
}

const TaskCtor = vscode.Task as unknown as new (
    definition: unknown,
    scope: unknown,
    name: string,
    source: string,
    execution: unknown,
) => {
    definition: unknown;
    name: string;
    execution: { callback: () => Thenable<unknown> };
};

describe('BuildTaskProvider', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (
            vscode.workspace as unknown as { workspaceFolders: unknown }
        ).workspaceFolders = [folder('proj')];
        asMock(vscode.workspace.fs.stat).mockImplementation(
            async (uri: { path: string }) => {
                if (uri.path.endsWith('project.json')) {
                    return { type: vscode.FileType.File };
                }
                throw new Error('ENOENT');
            },
        );
        asMock(vscode.window.withProgress).mockImplementation(
            async (_o: unknown, task: () => unknown) => task(),
        );
        asMock(vscode.workspace.fs.readDirectory).mockResolvedValue([]);
        // The clean task asks for confirmation; a test that does not care
        // about the answer confirms here.
        asMock(vscode.window.showWarningMessage).mockResolvedValue('Clean');
        asMock(vscode.workspace.getConfiguration).mockImplementation(
            () =>
                ({
                    get: vi.fn(
                        (_key: string, defaultValue?: unknown) => defaultValue,
                    ),
                    inspect: vi.fn(() => undefined),
                    update: vi.fn(),
                }) as never,
        );
    });

    const folder = (name: string) => ({
        uri: new (vscode.Uri as unknown as new (parts: string[]) => vscode.Uri)(
            [name],
        ),
        name,
    });

    it('provides the four default tasks', () => {
        const tasks = new BuildTaskProvider(studioStub()).provideTasks();
        expect(tasks.map((t) => (t as { name: string }).name)).toEqual([
            'pzstudio: build (production)',
            'pzstudio: build (development)',
            'pzstudio: build (both)',
            'pzstudio: clean',
        ]);
        expect(
            tasks.every(
                (t) =>
                    (t as { definition: { type: string } }).definition.type ===
                    PZ_TASK_TYPE,
            ),
        ).toBe(true);
    });

    it('resolves hand-declared tasks with a valid target', () => {
        const provider = new BuildTaskProvider(studioStub());
        const task = provider.resolveTask({
            definition: { type: PZ_TASK_TYPE, target: 'development' },
        } as never) as { name: string } | undefined;

        expect(task?.name).toBe('pzstudio: build (development)');
    });

    it('ignores tasks with an unknown target', () => {
        const provider = new BuildTaskProvider(studioStub());
        expect(
            provider.resolveTask({
                definition: { type: PZ_TASK_TYPE, target: 'bogus' },
            } as never),
        ).toBeUndefined();
    });

    async function startTask(
        target: string,
        studio: StudioStub,
        onBuildSuccess?: () => void,
        stopper?: DevSyncStopper,
    ) {
        const provider = new BuildTaskProvider(
            studio as never,
            onBuildSuccess,
            stopper,
        );
        provider.provideTasks();
        const task = new TaskCtor(
            { type: PZ_TASK_TYPE, target },
            vscode.TaskScope.Workspace,
            'x',
            PZ_TASK_TYPE,
            new vscode.CustomExecution(async () => ({}) as never),
        );
        const resolved = provider.resolveTask(task as never) as {
            execution: { callback: () => Thenable<unknown> };
        };
        const terminal = (await resolved.execution.callback()) as {
            open: () => void;
        };
        const writes: string[] = [];
        const emitterInstance = (
            terminal as unknown as {
                writeEmitter: { fire: (v: string) => void };
            }
        ).writeEmitter;
        asMock(emitterInstance.fire).mockImplementation((v: string) => {
            writes.push(v);
        });
        const closeFire = asMock(
            (terminal as unknown as { closeEmitter: { fire: () => void } })
                .closeEmitter.fire,
        );
        terminal.open();
        const done = vi.waitFor(() => {
            expect(
                writes.some((w) =>
                    /completed\.|failed:|skipped:|cancelled\./.test(w),
                ),
            ).toBe(true);
        });
        return { writes, done, closeFire };
    }

    async function runTask(
        target: string,
        studio: StudioStub,
        onBuildSuccess?: () => void,
        stopper?: DevSyncStopper,
    ) {
        const { writes, done } = await startTask(
            target,
            studio,
            onBuildSuccess,
            stopper,
        );
        await done;
        return writes;
    }

    it('runs build through the host instance with the production flag', async () => {
        const studio = studioStub();
        const writes = await runTask('production', studio);

        expect(studio.run).toHaveBeenCalledTimes(1);
        expect(studio.run).toHaveBeenCalledWith('build', [], {
            flags: ['--production'],
            projectDir: path.sep + path.join('proj'),
        });
        const { runCLI, setProjectDir } =
            (await import('@pzstudio/cli/api')) as {
                runCLI: import('vitest').Mock;
                setProjectDir: import('vitest').Mock;
            };
        expect(runCLI).not.toHaveBeenCalled();
        expect(setProjectDir).not.toHaveBeenCalled();
        expect(writes.join('')).toContain('pzstudio build started...');
        expect(writes.join('')).toContain('pzstudio build completed.');
    });

    it('runs build through the host instance with the development flag', async () => {
        const studio = studioStub();
        const writes = await runTask('development', studio);

        expect(studio.run).toHaveBeenCalledWith('build', [], {
            flags: ['--development'],
            projectDir: path.sep + path.join('proj'),
        });
        expect(writes.join('')).toContain('pzstudio build completed.');
    });

    it('runs build through the host instance with the both flag', async () => {
        const studio = studioStub();
        const writes = await runTask('both', studio);

        expect(studio.run).toHaveBeenCalledWith('build', [], {
            flags: ['--both'],
            projectDir: path.sep + path.join('proj'),
        });
        expect(writes.join('')).toContain('pzstudio build completed.');
    });

    it('runs clean without branch flags', async () => {
        const studio = studioStub();
        const writes = await runTask('clean', studio);

        expect(studio.run).toHaveBeenCalledWith('clean', [], {
            flags: [],
            projectDir: path.sep + path.join('proj'),
        });
        expect(writes.join('')).toContain('pzstudio clean completed.');
    });

    const CONFIGURED_TARGETS = [
        'default',
        'production',
        'development',
        'both',
    ] as const;
    const TASK_BUILD_TARGETS = ['production', 'development', 'both'] as const;
    const TARGET_FLAG: Record<(typeof TASK_BUILD_TARGETS)[number], string> = {
        production: '--production',
        development: '--development',
        both: '--both',
    };

    function withConfiguredTarget(target: string, verbose = false) {
        asMock(vscode.workspace.getConfiguration).mockImplementation(
            () =>
                ({
                    get: vi.fn(
                        (key: string) =>
                            ({
                                'build.target': target,
                                verbose: verbose || undefined,
                            })[key],
                    ),
                    inspect: vi.fn(() => undefined),
                    update: vi.fn(),
                }) as never,
        );
    }

    describe.each(CONFIGURED_TARGETS)(
        'with pzstudio.build.target=%s',
        (configured) => {
            beforeEach(() => {
                withConfiguredTarget(configured);
            });

            it.each(TASK_BUILD_TARGETS)(
                'task %s runs build with exactly one target flag',
                async (taskTarget) => {
                    const studio = studioStub();
                    await runTask(taskTarget, studio);

                    expect(studio.run).toHaveBeenCalledTimes(1);
                    expect(studio.run).toHaveBeenCalledWith('build', [], {
                        flags: [TARGET_FLAG[taskTarget]],
                        projectDir: path.sep + path.join('proj'),
                    });
                },
            );

            it('task clean runs clean with no build-target flag', async () => {
                const studio = studioStub();
                await runTask('clean', studio);

                expect(studio.run).toHaveBeenCalledWith('clean', [], {
                    flags: [],
                    projectDir: path.sep + path.join('proj'),
                });
            });
        },
    );

    it('keeps --verbose alongside the overriding task target', async () => {
        withConfiguredTarget('production', true);
        const studio = studioStub();
        await runTask('development', studio);

        expect(studio.run).toHaveBeenCalledWith('build', [], {
            flags: ['--verbose', '--development'],
            projectDir: path.sep + path.join('proj'),
        });
    });

    it('reports a skip when there is no project', async () => {
        (
            vscode.workspace as unknown as { workspaceFolders: unknown }
        ).workspaceFolders = [];
        const studio = studioStub();
        const writes = await runTask('production', studio);
        expect(writes.join('')).toContain('skipped: no PZ project');
        expect(studio.run).not.toHaveBeenCalled();
    });

    it('reports run failures through the terminal', async () => {
        const studio = studioStub(async () => {
            throw new Error('boom');
        });
        const writes = await runTask('production', studio);
        expect(writes.join('')).toContain('pzstudio build failed: boom');
    });

    it('notifies onBuildSuccess once after a successful build task', async () => {
        const studio = studioStub();
        const onBuildSuccess = vi.fn();
        const writes = await runTask('production', studio, onBuildSuccess);

        expect(onBuildSuccess).toHaveBeenCalledTimes(1);
        expect(writes.join('')).toContain('pzstudio build completed.');
    });

    it('does not notify onBuildSuccess for a clean task', async () => {
        const studio = studioStub();
        const onBuildSuccess = vi.fn();
        const writes = await runTask('clean', studio, onBuildSuccess);

        expect(onBuildSuccess).not.toHaveBeenCalled();
        expect(writes.join('')).toContain('pzstudio clean completed.');
    });

    describe('UX-05 resource-scoped flags', () => {
        const UriCtor = vscode.Uri as unknown as new (
            parts: string[],
        ) => vscode.Uri;

        beforeEach(() => {
            configurationStore.reset();
            asMock(vscode.workspace.getConfiguration).mockImplementation(
                defaultGetConfiguration as never,
            );
        });

        function withSingleFolderProject(values: Record<string, unknown>) {
            const folder = new UriCtor(['proj']);
            (
                vscode.workspace as unknown as { workspaceFolders: unknown }
            ).workspaceFolders = [{ uri: folder, name: 'proj' }];
            configurationStore.folders[folder.fsPath] = { ...values };
        }

        it('carries folder-scoped --verbose alongside the task target', async () => {
            withSingleFolderProject({
                'pzstudio.verbose': true,
                'pzstudio.build.target': 'production',
            });
            const studio = studioStub();
            await runTask('development', studio);

            expect(studio.run).toHaveBeenCalledWith('build', [], {
                flags: ['--verbose', '--development'],
                projectDir: path.sep + path.join('proj'),
            });
        });

        it('keeps the task target above the folder-level target with one flag', async () => {
            withSingleFolderProject({
                'pzstudio.build.target': 'production',
            });
            const studio = studioStub();
            await runTask('development', studio);

            expect(studio.run).toHaveBeenCalledWith('build', [], {
                flags: ['--development'],
                projectDir: path.sep + path.join('proj'),
            });
        });
    });

    it('has no task-specific busy guard: concurrent tasks both dispatch', async () => {
        const studio = studioStub();
        const first = await startTask('production', studio);
        const second = await startTask('production', studio);
        await Promise.all([first.done, second.done]);

        expect(studio.run).toHaveBeenCalledTimes(2);
        expect(asMock(vscode.window.showWarningMessage)).not.toHaveBeenCalled();
    });

    it('queues a task behind an in-flight engine invocation and completes FIFO without deadlock', async () => {
        const events: string[] = [];
        let releaseA!: () => void;
        const gateA = new Promise<void>((r) => {
            releaseA = r;
        });

        const opA = withEngineLock(async () => {
            events.push('a:start');
            await gateA;
            events.push('a:end');
        });
        try {
            await vi.waitFor(() => expect(events).toContain('a:start'));

            const studio: StudioStub = {
                run: vi.fn(() =>
                    withEngineLock(async () => {
                        events.push('task:start');
                        events.push('task:end');
                    }),
                ),
            };

            const { writes, done } = await startTask('production', studio);

            await vi.waitFor(() => expect(studio.run).toHaveBeenCalledTimes(1));
            expect(events).toEqual(['a:start']);
            expect(writes.join('')).toContain('pzstudio build started...');
            expect(writes.join('')).not.toContain('completed.');

            releaseA();
            await done;
            await opA;

            expect(events).toEqual([
                'a:start',
                'a:end',
                'task:start',
                'task:end',
            ]);
            expect(writes.join('')).toContain('pzstudio build completed.');
        } finally {
            releaseA();
            await Promise.allSettled([opA]);
        }
    });

    const SYNC_STOPPED =
        "Development sync: stopped the run for 'proj' — Build and Clean run with the sync off. Click the status bar to restart it.";

    it.each(['clean', 'production'])(
        'task %s halts the development sync before studio.run',
        async (target) => {
            const command = target === 'clean' ? 'clean' : 'build';
            const order: string[] = [];
            const stopper: DevSyncStopper = {
                haltProject: vi.fn(async () => {
                    order.push('halt');
                    return true;
                }),
            };
            const studio = studioStub(async () => {
                order.push('run');
            });

            const writes = await runTask(target, studio, undefined, stopper);

            expect(order).toEqual(['halt', 'run']);
            expect(asMock(stopper.haltProject)).toHaveBeenCalledWith(
                path.sep + path.join('proj'),
            );
            expect(writes).toEqual([
                `pzstudio ${command} started...\r\n`,
                `${SYNC_STOPPED}\r\n`,
                `pzstudio ${command} completed.\r\n`,
            ]);
        },
    );

    it('prints no sync line when no development sync was running', async () => {
        const stopper: DevSyncStopper = {
            haltProject: vi.fn(async () => false),
        };
        const studio = studioStub();

        const writes = await runTask('clean', studio, undefined, stopper);

        expect(asMock(stopper.haltProject)).toHaveBeenCalledTimes(1);
        expect(studio.run).toHaveBeenCalledTimes(1);
        expect(writes).toEqual([
            'pzstudio clean started...\r\n',
            'pzstudio clean completed.\r\n',
        ]);
    });

    describe('clean task confirmation (ext S5)', () => {
        const PROJ = path.sep + path.join('proj');
        const NEVER = "Don't Ask Again";
        const ask = () => asMock(vscode.window.showWarningMessage);

        function withWorkshop(workshop: Record<string, unknown>) {
            asMock(vscode.workspace.fs.readFile).mockResolvedValue(
                new TextEncoder().encode(JSON.stringify({ workshop })),
            );
        }

        function answering(answer: string | undefined, onAsk?: () => void) {
            ask().mockImplementation(async () => {
                onAsk?.();
                return answer;
            });
        }

        async function confirmedClean(workshop: Record<string, unknown>) {
            withWorkshop(workshop);
            const order: string[] = [];
            answering('Clean', () => order.push('confirm'));
            const stopper: DevSyncStopper = {
                haltProject: vi.fn(async () => {
                    order.push('halt');
                    return true;
                }),
            };
            const studio = studioStub(async () => {
                order.push('run');
            });
            const writes = await runTask('clean', studio, undefined, stopper);
            return { order, studio, writes };
        }

        it('confirm: asks with the project title, then halts the sync, then runs clean', async () => {
            const { order, studio, writes } = await confirmedClean({
                title: 'My Mod',
            });

            expect(ask()).toHaveBeenCalledTimes(1);
            expect(ask()).toHaveBeenCalledWith(
                expect.stringContaining(
                    "Clean build output of project 'My Mod'?",
                ),
                { modal: true },
                'Clean',
                NEVER,
            );
            expect(order).toEqual(['confirm', 'halt', 'run']);
            expect(studio.run).toHaveBeenCalledWith('clean', [], {
                flags: [],
                projectDir: PROJ,
            });
            expect(writes).toEqual([
                'pzstudio clean started...\r\n',
                `${SYNC_STOPPED}\r\n`,
                'pzstudio clean completed.\r\n',
            ]);
        });

        it('confirm: asks with the folder name when the project has no title', async () => {
            await confirmedClean({ id: 'mymod' });

            expect(ask()).toHaveBeenCalledTimes(1);
            expect(ask()).toHaveBeenCalledWith(
                expect.stringContaining(
                    "Clean build output of project 'proj'?",
                ),
                { modal: true },
                'Clean',
                NEVER,
            );
        });

        it('cancel: clean does not run, the sync is not halted, one cancel line is written and the task closes', async () => {
            answering(undefined);
            const stopper: DevSyncStopper = {
                haltProject: vi.fn(async () => true),
            };
            const studio = studioStub();

            const { writes, done, closeFire } = await startTask(
                'clean',
                studio,
                undefined,
                stopper,
            );
            await done;

            expect(studio.run).not.toHaveBeenCalled();
            expect(stopper.haltProject).not.toHaveBeenCalled();
            expect(ask()).toHaveBeenCalledTimes(1);
            expect(writes).toEqual([
                'pzstudio clean started...\r\n',
                'pzstudio clean cancelled.\r\n',
            ]);
            expect(closeFire).toHaveBeenCalledTimes(1);
        });

        it("never: disables the confirmation for that project's folder, then runs clean", async () => {
            configurationStore.reset();
            configurationStore.folders[PROJ] = {};
            const updates: Array<[unknown, string, unknown, unknown]> = [];
            asMock(vscode.workspace.getConfiguration).mockImplementation(
                (section?: string, resource?: unknown) => {
                    const conf = defaultGetConfiguration(section, resource);
                    const original = conf.update.bind(conf);
                    conf.update = (
                        key: string,
                        value: unknown,
                        target?: number,
                    ) => {
                        updates.push([resource, key, value, target]);
                        return original(key, value, target);
                    };
                    return conf as never;
                },
            );
            answering(NEVER);
            const studio = studioStub();

            const writes = await runTask('clean', studio);

            expect(ask()).toHaveBeenCalledTimes(1);
            expect(updates).toContainEqual([
                expect.objectContaining({ fsPath: PROJ }),
                'confirmBeforeRun',
                false,
                vscode.ConfigurationTarget.WorkspaceFolder,
            ]);
            expect(
                configurationStore.folders[PROJ]['pzstudio.confirmBeforeRun'],
            ).toBe(false);
            expect(studio.run).toHaveBeenCalledWith('clean', [], {
                flags: [],
                projectDir: PROJ,
            });
            expect(writes).toEqual([
                'pzstudio clean started...\r\n',
                'pzstudio clean completed.\r\n',
            ]);
        });

        it.each(TASK_BUILD_TARGETS)(
            'never asks for the build target %s',
            async (target) => {
                answering(undefined);
                const studio = studioStub();

                await runTask(target, studio);

                expect(ask()).not.toHaveBeenCalled();
                expect(studio.run).toHaveBeenCalledTimes(1);
            },
        );
    });
});
