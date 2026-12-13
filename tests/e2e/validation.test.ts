import path from 'path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createE2EWorkspace, E2ETestWorkspace } from '../helpers/e2e-fixtures';

describe('project validation (E2E)', () => {
    let workspace: E2ETestWorkspace;

    beforeEach(() => {
        workspace = createE2EWorkspace();
    });

    afterEach(() => {
        workspace.cleanup();
    });

    it('build exits 1 and names the field for a typo in build.modInfo', async () => {
        workspace.write(
            'project.json',
            JSON.stringify({
                workshop: { title: 'P', visibility: 'public', tags: [] },
                mods: {
                    mod1: {
                        name: 'Mod 1',
                        description: 'Desc',
                        build: { modInfo: 'skip ' },
                    },
                },
                excludes: [],
            }),
        );
        workspace.write(
            path.join('mod1', '42', 'mod.info'),
            'id=mod1\nname=Mod 1',
        );

        const result = await workspace.run('build');
        workspace.assertFailure(result, 1);
        workspace.assertStderr(result, 'Validation failed for project.json');
        workspace.assertStderr(result, 'build.modInfo');
        workspace.assertStderr(
            result,
            'must be one of: auto, skip, auto-if-missing',
        );
        workspace.assertStderr(result, '(received "skip ")');
        workspace.assertStderr(result, 'it differs from its trimmed form only');

        const jsonResult = await workspace.run('build', ['--json']);
        workspace.assertFailure(jsonResult, 1);
        expect(jsonResult.stdout.join('').trim()).toBe('');

        expect(workspace.exists(path.join('dist', 'P'))).toBe(false);
    });

    it.each(['../escape', 'Nul'])(
        'build exits 1 for the path-unsafe mod id %s and writes nothing to dist',
        async (modId) => {
            workspace.write(
                'project.json',
                JSON.stringify({
                    workshop: { title: 'P', visibility: 'public', tags: [] },
                    mods: {
                        [modId]: {
                            name: 'Mod',
                            description: 'Desc',
                        },
                    },
                    excludes: [],
                }),
            );

            const result = await workspace.run('build');
            workspace.assertFailure(result, 1);
            workspace.assertStderr(
                result,
                'Validation failed for project.json',
            );
            workspace.assertStderr(
                result,
                `Mod id "${modId}" is not a valid folder name`,
            );
            expect(workspace.exists('dist')).toBe(false);
        },
    );
});
