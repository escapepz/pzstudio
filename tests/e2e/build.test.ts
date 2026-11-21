import path from 'path';
import fs from 'fs';
import os from 'os';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createE2EWorkspace, E2ETestWorkspace } from '../helpers/e2e-fixtures';
import * as cp from 'child_process';

vi.mock('child_process');

describe('build command e2e', () => {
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

    it('should build a project created with new', async () => {
        const projectTitle = 'Build Project';
        const modId = 'build_mod';

        workspace.write(
            'project.json',
            JSON.stringify({
                workshop: {
                    title: projectTitle,
                    visibility: 'public',
                    tags: ['Building'],
                },
                mods: {
                    [modId]: {
                        name: 'Build Mod',
                        description: 'Description',
                        build: {
                            modInfo: 'auto',
                        },
                    },
                },
                excludes: [],
            }),
        );
        workspace.write(path.join(modId, 'poster.png'), 'fake image');
        workspace.write(path.join('workshop', 'preview.png'), 'fake preview');

        const buildResult = await workspace.run('build');
        workspace.assertSuccess(buildResult);

        try {
            const expectedOutDir = path.join(
                workspace.dir,
                'dist',
                projectTitle,
            );
            expect(fs.existsSync(expectedOutDir)).toBe(true);
            expect(
                fs.existsSync(path.join(expectedOutDir, 'workshop.txt')),
            ).toBe(true);
            expect(
                fs.existsSync(path.join(expectedOutDir, 'preview.png')),
            ).toBe(true);
            expect(
                fs.existsSync(
                    path.join(
                        expectedOutDir,
                        'Contents',
                        'mods',
                        modId,
                        'mod.info',
                    ),
                ),
            ).toBe(true);
            expect(
                fs.existsSync(
                    path.join(
                        workspace.fakeHome,
                        'Zomboid',
                        'Workshop',
                        projectTitle,
                    ),
                ),
            ).toBe(false);
        } catch (e) {
            console.log('STDOUT:', buildResult.stdout.join('\n'));
            console.log('STDERR:', buildResult.stderr.join('\n'));
            throw e;
        }
    }, 60000);

    it('should build with custom outdir (dist + junction deployment)', async () => {
        const projectTitle = 'Custom OutDir';
        const modId = 'custom_mod';
        const customOutDirName = 'custom_output';
        const customOutDirPath = path.join(workspace.dir, customOutDirName);

        workspace.write(
            'project.json',
            JSON.stringify({
                outdir: './' + customOutDirName,
                workshop: {
                    title: projectTitle,
                    visibility: 'public',
                    tags: ['Building'],
                },
                mods: {
                    [modId]: {
                        name: 'Custom Mod',
                        description: 'Description',
                        build: {
                            modInfo: 'auto',
                        },
                    },
                },
                excludes: [],
            }),
        );
        workspace.write(path.join(modId, 'poster.png'), 'fake image');

        const buildResult = await workspace.run('build');
        workspace.assertSuccess(buildResult);

        const distItem = path.join(workspace.dir, 'dist', projectTitle);
        expect(fs.existsSync(distItem)).toBe(true);
        expect(fs.existsSync(path.join(distItem, 'workshop.txt'))).toBe(true);
        expect(
            fs.existsSync(path.join(distItem, '.pzstudio-output.json')),
        ).toBe(true);
        expect(
            fs
                .lstatSync(path.join(customOutDirPath, projectTitle))
                .isSymbolicLink(),
        ).toBe(true);

        const secondBuild = await workspace.run('build');
        workspace.assertSuccess(secondBuild);
        expect(secondBuild.stderr.join('\n')).not.toMatch(
            /UNOWNED_TARGET|no ownership marker/i,
        );
        expect(
            fs
                .lstatSync(path.join(customOutDirPath, projectTitle))
                .isSymbolicLink(),
        ).toBe(true);
    });

    it('toggles symlink -> copy -> symlink (§6.5 both directions)', async () => {
        const projectTitle = 'Toggle Item';
        const modId = 'toggle_mod';
        const customOutDirName = 'toggle_output';
        const customOutDirPath = path.join(workspace.dir, customOutDirName);
        const projectJsonPath = path.join(workspace.dir, 'project.json');
        const distItem = path.join(workspace.dir, 'dist', projectTitle);
        const slot = path.join(customOutDirPath, projectTitle);

        workspace.write(
            'project.json',
            JSON.stringify({
                outdir: './' + customOutDirName,
                workshop: {
                    title: projectTitle,
                    visibility: 'public',
                    tags: [],
                },
                mods: { [modId]: { name: 'Toggle', description: 'D' } },
            }),
        );
        workspace.write(path.join(modId, 'poster.png'), 'fake image');

        const setMaterialize = (mode: 'copy' | 'symlink'): void => {
            const cfg = JSON.parse(
                fs.readFileSync(projectJsonPath, 'utf8'),
            ) as Record<string, unknown>;
            cfg.build = {
                ...(cfg.build as Record<string, unknown> | undefined),
                materialize: mode,
            };
            fs.writeFileSync(projectJsonPath, JSON.stringify(cfg, null, 2));
        };

        const first = await workspace.run('build');
        workspace.assertSuccess(first);
        expect(fs.lstatSync(slot).isSymbolicLink()).toBe(true);
        expect(
            fs.existsSync(path.join(distItem, '.pzstudio-output.json')),
        ).toBe(true);

        setMaterialize('copy');
        const second = await workspace.run('build');
        workspace.assertSuccess(second);
        expect(fs.lstatSync(slot).isDirectory()).toBe(true);
        expect(fs.lstatSync(slot).isSymbolicLink()).toBe(false);
        expect(fs.existsSync(path.join(slot, 'workshop.txt'))).toBe(true);
        expect(fs.existsSync(path.join(slot, '.pzstudio-copy.json'))).toBe(
            true,
        );
        expect(
            fs.existsSync(path.join(distItem, '.pzstudio-output.json')),
        ).toBe(true);

        setMaterialize('symlink');
        const third = await workspace.run('build');
        workspace.assertSuccess(third);
        expect(fs.lstatSync(slot).isSymbolicLink()).toBe(true);
        expect(
            fs.readFileSync(path.join(slot, 'workshop.txt'), 'utf8'),
        ).toContain(projectTitle);
        expect(
            fs.existsSync(path.join(distItem, '.pzstudio-output.json')),
        ).toBe(true);
    });

    it('should build dist cleanly and surface the deployment failure when outdir is invalid', async () => {
        workspace.write(
            'project.json',
            JSON.stringify({
                outdir: './project.json',
                workshop: {
                    title: 'Invalid OutDir',
                    visibility: 'public',
                    tags: [],
                },
                mods: { mod: { name: 'M', description: 'D' } },
            }),
        );
        workspace.write(path.join('mod', 'poster.png'), 'fake image');

        const buildResult = await workspace.run('build');
        workspace.assertSuccess(buildResult);
        expect(
            fs.existsSync(path.join(workspace.dir, 'dist', 'Invalid OutDir')),
        ).toBe(true);
        expect(buildResult.stderr.join('\n')).toMatch(
            /workshop link failed|enoent|refused/i,
        );
    });

    it('should clean up stale output files before building', async () => {
        const projectTitle = 'Stale Output';
        const modId = 'stale_mod';
        const customOutDirName = 'stale_output';

        workspace.write(
            'project.json',
            JSON.stringify({
                outdir: './' + customOutDirName,
                workshop: {
                    title: projectTitle,
                    visibility: 'public',
                    tags: [],
                },
                mods: { [modId]: { name: 'M', description: 'D' } },
            }),
        );
        workspace.write(path.join(modId, 'poster.png'), 'fake image');

        const outModPath = path.join(
            workspace.dir,
            'dist',
            projectTitle,
            'Contents',
            'mods',
            modId,
        );
        fs.mkdirSync(outModPath, { recursive: true });
        fs.writeFileSync(
            path.join(outModPath, 'stale_file.txt'),
            'this should be removed',
        );

        const buildResult = await workspace.run('build');
        workspace.assertSuccess(buildResult);

        expect(fs.existsSync(path.join(outModPath, 'stale_file.txt'))).toBe(
            false,
        );
        expect(fs.existsSync(path.join(outModPath, 'poster.png'))).toBe(true);
    });

    it('the mai ext-build flow must land generated mod.info in dist (d21-B1 ground truth)', async () => {
        // The d21 mai journey through the product doors: ext newHere + 3x
        // ext add on a fresh offline home, one editor-written fixture, then
        // ext build. The ext door (studio.run) drives this same command
        // registry; resolveFlags puts --offline on new/add only, and build
        // runs bare (the default main target).
        const newResult = await workspace.run('new', [
            'Mai First Mod',
            'mai_first_mod',
            '--offline',
        ]);
        workspace.assertSuccess(newResult);
        const projectDir = path.join(workspace.dir, 'mai_first_mod');

        for (const [name, id] of [
            ['Mai Helper One', 'mai_helper_one'],
            ['Mai Helper Two', 'mai_helper_two'],
            ['Mai Helper Three', 'mai_helper_three'],
        ] as const) {
            workspace.assertSuccess(
                await workspace.run('add', [name, id, '--offline'], projectDir),
            );
        }

        // The simulated editor write (d21 journey step 13): the entry lua
        // lands in the first helper mod's 42/ branch (the template layout).
        workspace.write(
            path.join(
                'mai_first_mod',
                'mai_helper_one',
                '42',
                'media',
                'lua',
                'client',
                'mai_helper_one',
                'mai_entry.lua',
            ),
            'local M = {}\nfunction M.onGameStart() end\nreturn M\n',
        );

        const buildResult = await workspace.run('build', [], projectDir);
        workspace.assertSuccess(buildResult);

        const itemDir = path.join(projectDir, 'dist', 'Mai First Mod');
        expect(
            fs.existsSync(path.join(itemDir, '.pzstudio-output.json')),
            'the built item must carry the output ownership marker',
        ).toBe(true);
        const entryDist = path.join(
            itemDir,
            'Contents',
            'mods',
            'mai_helper_one',
            '42',
            'media',
            'lua',
            'client',
            'mai_helper_one',
            'mai_entry.lua',
        );
        expect(
            fs.existsSync(entryDist),
            `the built item must carry the fixture lua at Contents/mods/mai_helper_one/42/media/lua/client/mai_helper_one/mai_entry.lua`,
        ).toBe(true);
        expect(
            fs.existsSync(path.join(itemDir, 'workshop.txt')),
            'the built item must carry workshop.txt (the VDF payload)',
        ).toBe(true);

        // The d21-B1 ground truth, stated at the paths the build actually
        // produces (VM evidence, d21 dossier): every roster mod's generated
        // mod.info lands PER BRANCH FOLDER (42/ + common/ — the media-bearing
        // targets planModOperations resolves from the source tree), each
        // non-empty and declaring the unprefixed mod id. Template mods ship
        // NO source mod.info, so the mod ROOT carries none in dist — the
        // d08/day04 contract a root-path probe misreads as "empty".
        for (const modId of [
            'mai_first_mod',
            'mai_helper_one',
            'mai_helper_two',
            'mai_helper_three',
        ] as const) {
            for (const branch of ['42', 'common'] as const) {
                const branchModInfoPath = path.join(
                    itemDir,
                    'Contents',
                    'mods',
                    modId,
                    branch,
                    'mod.info',
                );
                expect(
                    fs.existsSync(branchModInfoPath),
                    `the build must generate ${branch}/mod.info for '${modId}' in the item`,
                ).toBe(true);
                const branchModInfo = fs.readFileSync(
                    branchModInfoPath,
                    'utf8',
                );
                expect(
                    branchModInfo,
                    `the generated ${branch}/mod.info for '${modId}' must not be empty`,
                ).not.toBe('');
                expect(
                    new RegExp(`^id=${modId}$`, 'm').test(branchModInfo),
                    `the generated ${branch}/mod.info for '${modId}' must declare id=${modId}`,
                ).toBe(true);
            }
            expect(
                fs.existsSync(
                    path.join(itemDir, 'Contents', 'mods', modId, 'mod.info'),
                ),
                `a template mod carries NO mod.info at the mod ROOT in dist (the generated file is per branch folder) — '${modId}'`,
            ).toBe(false);
        }
    }, 60000);

    it('should not generate mod.info when build.modInfo is skip', async () => {
        const projectTitle = 'Skip ModInfo';
        const modId = 'skip_mod';

        workspace.write(
            'project.json',
            JSON.stringify({
                workshop: {
                    title: projectTitle,
                    visibility: 'public',
                    tags: [],
                },
                mods: {
                    [modId]: {
                        name: 'Skip',
                        description: 'Skip',
                        build: { modInfo: 'skip' },
                    },
                },
            }),
        );
        workspace.write(path.join(modId, 'poster.png'), 'fake');

        const buildResult = await workspace.run('build');
        workspace.assertSuccess(buildResult);

        const outModPath = path.join(
            workspace.dir,
            'dist',
            projectTitle,
            'Contents',
            'mods',
            modId,
        );
        expect(fs.existsSync(path.join(outModPath, 'mod.info'))).toBe(false);
    });
});
