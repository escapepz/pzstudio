import path from 'path';
import fs from 'fs';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
    RealEnvWorkspace,
    hasLegacyTemplates,
    type RealEnvResult,
} from '../helpers/real-env';

/**
 * Real-environment contract for project.json validation failures, exercised
 * through the spawned binary: a project that fails validation is refused
 * with exit 1, the message names the failing field, and stdout carries no
 * data — a `--json` command prints no envelope when no result exists.
 */
describe('real env: validation contract', () => {
    let workspace: RealEnvWorkspace;

    beforeEach(() => {
        workspace = new RealEnvWorkspace();
    });

    afterEach(async () => {
        await workspace.cleanup();
    });

    function writeProjectWithModInfoTypo(): void {
        workspace.write(
            'project.json',
            JSON.stringify({
                workshop: { title: 'T', visibility: 'public', tags: [] },
                mods: {
                    mod1: {
                        name: 'Mod 1',
                        description: 'Desc',
                        build: { modInfo: 'skip ' },
                    },
                },
                excludes: [],
                schemaVersion: 2,
            }),
        );
        workspace.write('mod1/42/mod.info', 'id=mod1\nname=Mod 1');
    }

    function expectModInfoTypoReported(result: RealEnvResult): void {
        expect(result.exitCode).toBe(1);
        expect(result.stdout.trim()).toBe('');
        expect(result.stderr).toContain('Validation failed for project.json');
        expect(result.stderr).toContain('build.modInfo');
        expect(result.stderr).toContain(
            'must be one of: auto, skip, auto-if-missing',
        );
        expect(result.stderr).toContain('(received "skip ")');
        expect(result.stderr).toContain(
            'it differs from its trimmed form only',
        );
    }

    it('build --json with a typo in build.modInfo exits 1, keeps stdout empty and names the field', async () => {
        writeProjectWithModInfoTypo();

        expectModInfoTypoReported(await workspace.run(['build', '--json']));
    });

    it('list --json with a typo in build.modInfo exits 1, keeps stdout empty and names the field', async () => {
        writeProjectWithModInfoTypo();

        expectModInfoTypoReported(await workspace.run(['list', '--json']));
    });
});

/**
 * Real-environment contract for a mod id that is not a safe folder name,
 * exercised through the spawned binary. The two `..` cases nest the project
 * in a sub-folder of the throwaway workspace, so `..` addresses a sandbox
 * folder and never the shared temp directory, should a refusal ever fail.
 */
describe('real env: unsafe mod ids', () => {
    let workspace: RealEnvWorkspace;

    beforeEach(() => {
        workspace = new RealEnvWorkspace();
    });

    afterEach(async () => {
        await workspace.cleanup();
    });

    const sandboxedProject = path.join('sandbox', 'project');

    function writeSandboxedProject(mods: Record<string, object>): {
        configPath: string;
        configBefore: Buffer;
    } {
        workspace.write(
            path.join(sandboxedProject, 'project.json'),
            JSON.stringify({
                workshop: { title: 'T', visibility: 'public', tags: [] },
                mods,
                excludes: [],
                schemaVersion: 2,
            }),
        );
        const configPath = workspace.path(
            path.join(sandboxedProject, 'project.json'),
        );
        return { configPath, configBefore: fs.readFileSync(configPath) };
    }

    it('pzstudio delete .. refuses and leaves the parent intact', async () => {
        const { configPath, configBefore } = writeSandboxedProject({
            '..': { name: 'Parent', description: 'Desc' },
        });
        workspace.write(path.join('sandbox', 'sentinel.txt'), 'sentinel');

        const result = await workspace.run(['delete', '..', '--yes'], {
            cwd: workspace.path(sandboxedProject),
        });

        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain('Validation failed for project.json');
        expect(workspace.read(path.join('sandbox', 'sentinel.txt'))).toBe(
            'sentinel',
        );
        expect(fs.readFileSync(configPath).equals(configBefore)).toBe(true);
    });

    it('pzstudio rename <mod> ..\\escape refuses with exit 2 and changes nothing', async () => {
        const { configPath, configBefore } = writeSandboxedProject({
            mod1: { name: 'Mod 1', description: 'Desc' },
        });
        const modInfo = path.join(sandboxedProject, 'mod1', '42', 'mod.info');
        workspace.write(modInfo, 'id=mod1\nname=Mod 1');

        const result = await workspace.run(
            ['rename', 'mod1', '..\\escape', '--yes'],
            { cwd: workspace.path(sandboxedProject) },
        );

        expect(result.exitCode).toBe(2);
        expect(result.stdout.trim()).toBe('');
        expect(result.stderr).toContain(
            "Invalid mod id '..\\escape' for command [rename]",
        );
        expect(fs.readdirSync(workspace.dir)).toEqual(['sandbox']);
        expect(fs.readdirSync(workspace.path(sandboxedProject)).sort()).toEqual(
            ['mod1', 'project.json'],
        );
        expect(fs.readFileSync(configPath).equals(configBefore)).toBe(true);
        expect(workspace.read(modInfo)).toBe('id=mod1\nname=Mod 1');
    });

    it.skipIf(!hasLegacyTemplates())(
        'pzstudio add Nul and pzstudio new Nul refuse with exit 2 and create nothing',
        async () => {
            // new refuses to run inside a project, so it goes first.
            const created = await workspace.run(['new', '--offline', 'Nul']);
            expect(created.exitCode).toBe(2);
            expect(created.stdout.trim()).toBe('');
            expect(created.stderr).toContain(
                "Invalid mod id 'nul' for command [new]",
            );
            expect(fs.readdirSync(workspace.dir)).toEqual([]);

            workspace.write(
                'project.json',
                JSON.stringify({
                    workshop: { title: 'T', visibility: 'public', tags: [] },
                    mods: {},
                    excludes: [],
                    schemaVersion: 2,
                }),
            );
            const added = await workspace.run(['add', '--offline', 'Nul']);
            expect(added.exitCode).toBe(2);
            expect(added.stdout.trim()).toBe('');
            expect(added.stderr).toContain(
                "Invalid mod id 'nul' for command [add]",
            );
            expect(fs.readdirSync(workspace.dir)).toEqual(['project.json']);
        },
    );
});
