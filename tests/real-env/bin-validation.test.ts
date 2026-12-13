import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { RealEnvWorkspace, type RealEnvResult } from '../helpers/real-env';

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
