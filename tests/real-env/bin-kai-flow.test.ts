import path from 'path';
import fs from 'fs';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
    RealEnvWorkspace,
    hasLegacyTemplates,
    seedWorkshopTemplateCache,
} from '../helpers/real-env';

/**
 * Real-environment pin for the day23 Kai journey (d23-F1 FRICTION P1):
 * Kai's exact command sequence through the SPAWNED binary — the same
 * instrument the sweep harness used (a child-process exit code).
 *
 * The sweep recorded "add exit undefined" because the harness never ran
 * add: it gated the leg on the title-slug dir (workspace/kai_test_lab)
 * while the CLI's contract names the project dir by the MOD ID argument
 * and prints the real path on stdout. At the process level there is no
 * undefined exit path: a resolved runCLI exits 0, a thrown CliError exits
 * 1, a thrown CliUsageError exits 2 (index.ts). These pins hold Kai's
 * whole flow — new → add (his exact shape, cwd = the created dir) →
 * entry fixtures → build — plus the explicit failure shapes, on genuine
 * process exit codes. Skipped when the build was made without the
 * .template-legacy submodules (CI checks them out recursively).
 */
describe.skipIf(!hasLegacyTemplates())(
    'real env: the day23 Kai journey (new → add → fixtures → build) on process exit codes',
    () => {
        let workspace: RealEnvWorkspace;

        beforeEach(() => {
            workspace = new RealEnvWorkspace();
        });

        afterEach(async () => {
            await workspace.cleanup();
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

        function writeEntryFixture(modId: string, title: string): void {
            const abs = workspace.path(
                path.join(
                    'kai_radio_mod',
                    modId,
                    '42',
                    'media',
                    'lua',
                    'client',
                    modId,
                    `${modId}_entry.lua`,
                ),
            );
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            fs.writeFileSync(abs, kaiEntryFixture(modId, title));
        }

        it("new 'Kai Test Lab' kai_radio_mod --offline exits 0 and creates the project at the mod-id dir (stdout Next: names it)", async () => {
            const result = await workspace.run([
                'new',
                'Kai Test Lab',
                'kai_radio_mod',
                '--offline',
            ]);
            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain('Next: cd ');
            expect(result.stdout).toContain('kai_radio_mod');
            expect(
                workspace.exists(path.join('kai_radio_mod', 'project.json')),
            ).toBe(true);
            expect(workspace.exists('kai_test_lab')).toBe(false);
        });

        it("add 'Kai UI Mod' kai_ui_mod --offline inside the created project exits 0 and registers the mod (Kai's exact invocation)", async () => {
            expect(
                (
                    await workspace.run([
                        'new',
                        'Kai Test Lab',
                        'kai_radio_mod',
                        '--offline',
                    ])
                ).exitCode,
            ).toBe(0);
            const projectDir = workspace.path('kai_radio_mod');

            const addResult = await workspace.run(
                ['add', 'Kai UI Mod', 'kai_ui_mod', '--offline'],
                { cwd: projectDir },
            );
            expect(addResult.exitCode).toBe(0);
            expect(
                fs.existsSync(path.join(projectDir, 'kai_ui_mod', '42')),
            ).toBe(true);
            const config = JSON.parse(
                fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8'),
            ) as { mods: Record<string, { name: string }> };
            expect(config.mods.kai_ui_mod?.name).toBe('Kai UI Mod');
        });

        it('re-running the same add exits 1 with "already exists" on stderr (explicit failure code)', async () => {
            expect(
                (
                    await workspace.run([
                        'new',
                        'Kai Test Lab',
                        'kai_radio_mod',
                        '--offline',
                    ])
                ).exitCode,
            ).toBe(0);
            const projectDir = workspace.path('kai_radio_mod');
            const first = await workspace.run(
                ['add', 'Kai UI Mod', 'kai_ui_mod', '--offline'],
                { cwd: projectDir },
            );
            expect(first.exitCode).toBe(0);

            const again = await workspace.run(
                ['add', 'Kai UI Mod', 'kai_ui_mod', '--offline'],
                { cwd: projectDir },
            );
            expect(again.exitCode).toBe(1);
            expect(again.stderr).toContain('already exists');
        });

        it('add run in the mispredicted cwd exits 1 with "No pzstudio project found."', async () => {
            expect(
                (
                    await workspace.run([
                        'new',
                        'Kai Test Lab',
                        'kai_radio_mod',
                        '--offline',
                    ])
                ).exitCode,
            ).toBe(0);
            // The dir the d23 harness gated on: under the workspace root,
            // not a project.
            fs.mkdirSync(workspace.path('kai_test_lab'), { recursive: true });

            const result = await workspace.run(
                ['add', 'Kai UI Mod', 'kai_ui_mod', '--offline'],
                { cwd: workspace.path('kai_test_lab') },
            );
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain('No pzstudio project found.');
        });

        it('the full flow (new → add → entry fixtures → build) exits 0 on every step and lands the RED-GREEN subject in dist', async () => {
            const newResult = await workspace.run([
                'new',
                'Kai Test Lab',
                'kai_radio_mod',
                '--offline',
            ]);
            expect(newResult.exitCode).toBe(0);
            const projectDir = workspace.path('kai_radio_mod');

            const addResult = await workspace.run(
                ['add', 'Kai UI Mod', 'kai_ui_mod', '--offline'],
                { cwd: projectDir },
            );
            expect(addResult.exitCode).toBe(0);

            writeEntryFixture('kai_radio_mod', 'Kai Radio Mod');
            writeEntryFixture('kai_ui_mod', 'Kai UI Mod');

            // The build resolves the workshop template from the home cache;
            // seed it hermetically (same contract as bin-build.test.ts).
            seedWorkshopTemplateCache(workspace.home);
            const buildResult = await workspace.run(['build'], {
                cwd: projectDir,
            });
            expect(buildResult.exitCode).toBe(0);

            const itemDir = path.join(projectDir, 'dist', 'Kai Test Lab');
            expect(
                fs.existsSync(
                    path.join(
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
                    ),
                ),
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
                    ).toBe(true);
                }
            }
            expect(fs.existsSync(path.join(itemDir, 'workshop.txt'))).toBe(
                true,
            );
        });
    },
);
