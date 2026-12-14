import path from 'path';
import fs from 'fs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createE2EWorkspace, E2ETestWorkspace } from '../helpers/e2e-fixtures';
import * as cp from 'child_process';

vi.mock('child_process');

/**
 * The day23 Kai journey (d23-F1 FRICTION P1) pinned as ground truth.
 *
 * The sweep recorded: `pzstudio new 'Kai Test Lab' kai_radio_mod --offline`
 * exit 0, then "add exit undefined" and "Kai's own project could not be
 * built". The dossier streams hold NO add or build step at all: the harness
 * gated the rest of the leg on fs.existsSync(<workspace>/kai_test_lab/
 * project.json) — the TITLE-SLUG dir — while the CLI's contract names the
 * project dir by the MOD ID argument (new.ts: projectPath =
 * join(destDir, modId); the stdout "Next: cd '<projectPath>'" line states
 * it). The gate came back false, addRun stayed null, and `addRun?.exit`
 * evaluated to undefined through optional chaining — add never ran, so no
 * explicit exit code was ever in play, and build/TESTS-wiring never ran
 * either.
 *
 * The product contract these pins hold:
 * - `new <title> <modId>` creates the project at the mod-id dir and prints
 *   the real path on stdout (the discovery hook the harness had);
 * - `add <modName> <modId>` — Kai's exact invocation shape — resolves an
 *   explicit exit code on every path: 0 on success; 1 with an expect-style
 *   error message on failure (duplicate id, no project). Never silent,
 *   never an undefined outcome;
 * - Kai's full flow (new → add → entry fixtures → build) ends in a project
 *   that BUILDS, with the dist layout the RED-GREEN leg targets.
 */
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

    /** Kai's module-table entry fixture (day23 kaiEntryFixture). */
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

        // The contract dir: named by the mod id argument, carrying the
        // project.json the journey gate probes.
        expect(
            fs.existsSync(
                path.join(workspace.dir, 'kai_radio_mod', 'project.json'),
            ),
        ).toBe(true);
        // The dir the d23 harness gated on never exists.
        expect(fs.existsSync(path.join(workspace.dir, 'kai_test_lab'))).toBe(
            false,
        );
        // The product states the real dir on stdout ("Next: cd '<path>'") —
        // the discovery hook available to any journey.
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

        // The d23-F1 exit contract: an explicit 0 on the success path.
        expect(addResult.exitCode).toBe(0);
        // The post-add existence probe the journey gates on.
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
        // The harness's believed project dir, as the gate saw it: a dir
        // without project.json under the workspace root.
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
        // Nothing was scaffolded into the mispredicted dir.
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

        // Kai's entry fixtures for BOTH mods (the day23 fixture-write step).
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

        // distModDir('Kai Test Lab', 'kai_radio_mod') — the RED-GREEN
        // subject and the spec target (built dist, not the source dir).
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

        // The generated mod.info lands per branch folder (the day04/day08
        // layout the d21-B1 pin holds), declaring the unprefixed mod id —
        // the kai_modinfo_spec contract at the paths the build produces.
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
