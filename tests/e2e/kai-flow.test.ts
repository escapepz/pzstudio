import path from 'path';
import fs from 'fs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createE2EWorkspace, E2ETestWorkspace } from '../helpers/e2e-fixtures';
import * as cp from 'child_process';

vi.mock('child_process');

describe('kai flow e2e (d23-F1: the journey gate probed the title-slug dir; the product names it by the mod id and always resolves explicit exits)', () => {
    let workspace: E2ETestWorkspace;

    beforeEach(() => {
        workspace = createE2EWorkspace();
        vi.spyOn(cp, 'spawnSync').mockReturnValue({
            status: 0,
            stdout: Buffer.from(''),
            stderr: Buffer.from(''),
        } as any);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        workspace.cleanup();
    });

    function kaiEntryFixture(modId: string, title: string): string {
        return `local M = {}

--- Kai test lab mod "${title}" (persona day 23): the entry file the
--- testkit specs and the scanner keep grading. Module table, nil/type
--- guards, never throw from an event handler (template discipline).
function M.onGameStart(_playerIndex, playerObj)
    if not playerObj then return end
    if type(playerObj.getDescriptor) == 'function' then
        print('${title} ready')
    else
        print('${title} ready (no descriptor)')
    end
end

Events.OnGameStart.Add(M.onGameStart)

return M
`;
    }

    it("new 'Kai Test Lab' kai_radio_mod --offline creates the project at the mod-id dir and prints its real path on stdout (the d23 harness probed the title-slug dir instead)", async () => {
        const result = await workspace.run('new', [
            'Kai Test Lab',
            'kai_radio_mod',
            '--offline',
        ]);
        workspace.assertSuccess(result);

        expect(
            fs.existsSync(
                path.join(workspace.dir, 'kai_radio_mod', 'project.json'),
            ),
        ).toBe(true);
        expect(fs.existsSync(path.join(workspace.dir, 'kai_test_lab'))).toBe(
            false,
        );
        const stdout = result.stdout.join('\n');
        expect(stdout).toContain('Next: cd ');
        expect(stdout).toContain('kai_radio_mod');
    });

    it("add 'Kai UI Mod' kai_ui_mod --offline inside the created project resolves an explicit exit 0 and registers the mod (Kai's exact day23 invocation)", async () => {
        const newResult = await workspace.run('new', [
            'Kai Test Lab',
            'kai_radio_mod',
            '--offline',
        ]);
        workspace.assertSuccess(newResult);
        const projectDir = path.join(workspace.dir, 'kai_radio_mod');

        const addResult = await workspace.run(
            'add',
            ['Kai UI Mod', 'kai_ui_mod', '--offline'],
            projectDir,
        );

        expect(addResult.exitCode).toBe(0);
        expect(fs.existsSync(path.join(projectDir, 'kai_ui_mod', '42'))).toBe(
            true,
        );
        const config = JSON.parse(
            fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8'),
        ) as { mods: Record<string, { name: string }> };
        expect(config.mods.kai_ui_mod).toBeDefined();
        expect(config.mods.kai_ui_mod.name).toBe('Kai UI Mod');
        workspace.assertStderr(addResult, 'Command [add] completed');
    });

    it('re-running the same add resolves exit 1 with an expect-style error (an explicit failure, never a silent or undefined outcome)', async () => {
        const newResult = await workspace.run('new', [
            'Kai Test Lab',
            'kai_radio_mod',
            '--offline',
        ]);
        workspace.assertSuccess(newResult);
        const projectDir = path.join(workspace.dir, 'kai_radio_mod');
        workspace.assertSuccess(
            await workspace.run(
                'add',
                ['Kai UI Mod', 'kai_ui_mod', '--offline'],
                projectDir,
            ),
        );

        const addAgain = await workspace.run(
            'add',
            ['Kai UI Mod', 'kai_ui_mod', '--offline'],
            projectDir,
        );

        expect(addAgain.exitCode).toBe(1);
        expect(addAgain.stderr.join('\n')).toContain('already exists');
    });

    it('add run in the mispredicted cwd resolves exit 1 with "No pzstudio project found." (what the d23 gate dir would have answered, had add run there)', async () => {
        const newResult = await workspace.run('new', [
            'Kai Test Lab',
            'kai_radio_mod',
            '--offline',
        ]);
        workspace.assertSuccess(newResult);
        const mispredictedDir = path.join(workspace.dir, 'kai_test_lab');
        fs.mkdirSync(mispredictedDir, { recursive: true });

        const addResult = await workspace.run(
            'add',
            ['Kai UI Mod', 'kai_ui_mod', '--offline'],
            mispredictedDir,
        );

        expect(addResult.exitCode).toBe(1);
        expect(addResult.stderr.join('\n')).toContain(
            'No pzstudio project found.',
        );
        expect(fs.readdirSync(mispredictedDir)).toEqual([]);
    });

    it("Kai's full flow (new → add → entry fixtures → build) produces a project that builds, with the dist layout the RED-GREEN leg targets", async () => {
        const newResult = await workspace.run('new', [
            'Kai Test Lab',
            'kai_radio_mod',
            '--offline',
        ]);
        workspace.assertSuccess(newResult);
        const projectDir = path.join(workspace.dir, 'kai_radio_mod');
        workspace.assertSuccess(
            await workspace.run(
                'add',
                ['Kai UI Mod', 'kai_ui_mod', '--offline'],
                projectDir,
            ),
        );

        for (const [modId, title] of [
            ['kai_radio_mod', 'Kai Radio Mod'],
            ['kai_ui_mod', 'Kai UI Mod'],
        ] as const) {
            fs.mkdirSync(
                path.join(
                    projectDir,
                    modId,
                    '42',
                    'media',
                    'lua',
                    'client',
                    modId,
                ),
                { recursive: true },
            );
            fs.writeFileSync(
                path.join(
                    projectDir,
                    modId,
                    '42',
                    'media',
                    'lua',
                    'client',
                    modId,
                    `${modId}_entry.lua`,
                ),
                kaiEntryFixture(modId, title),
            );
        }

        const buildResult = await workspace.run('build', [], projectDir);
        try {
            workspace.assertSuccess(buildResult);
        } catch (e) {
            console.log('STDOUT:', buildResult.stdout.join('\n'));
            console.log('STDERR:', buildResult.stderr.join('\n'));
            throw e;
        }

        const itemDir = path.join(projectDir, 'dist', 'Kai Test Lab');
        expect(fs.existsSync(itemDir)).toBe(true);
        const distEntry = path.join(
            itemDir,
            'Contents',
            'mods',
            'kai_radio_mod',
            '42',
            'media',
            'lua',
            'client',
            'kai_radio_mod',
            'kai_radio_mod_entry.lua',
        );
        expect(
            fs.existsSync(distEntry),
            'the built item must carry the RED-GREEN subject entry lua',
        ).toBe(true);

        for (const modId of ['kai_radio_mod', 'kai_ui_mod'] as const) {
            for (const branch of ['42', 'common'] as const) {
                const branchModInfo = path.join(
                    itemDir,
                    'Contents',
                    'mods',
                    modId,
                    branch,
                    'mod.info',
                );
                expect(
                    fs.existsSync(branchModInfo),
                    `the build must generate ${branch}/mod.info for '${modId}'`,
                ).toBe(true);
                expect(
                    new RegExp(`^id=${modId}$`, 'm').test(
                        fs.readFileSync(branchModInfo, 'utf8'),
                    ),
                    `the generated ${branch}/mod.info for '${modId}' must declare id=${modId}`,
                ).toBe(true);
            }
        }
        expect(
            fs.existsSync(path.join(itemDir, 'workshop.txt')),
            'the built item must carry workshop.txt (the VDF payload)',
        ).toBe(true);
    }, 60000);
});
