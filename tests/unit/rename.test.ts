import { describe, it, expect, vi, beforeEach } from 'vitest';
import { join } from 'path';
import fs from 'fs';
import * as logger from '../../packages/cli/src/lib/logger';
import { renameCmd } from '../../packages/cli/src/lib/commands/rename';
import { CliError } from '../../packages/cli/src/lib/errors';
import { setInvocationOptions } from '../../packages/cli/src/lib/args';
import {
    projectDir,
    readProjectConfig,
    updateProjectConfig,
    updateExperimentalScripts,
    collectRewritableFiles,
} from '../../packages/cli/src/lib/helper';

vi.mock('fs');
vi.mock('../../packages/cli/src/lib/logger');
vi.mock('../../packages/cli/src/lib/helper', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('../../packages/cli/src/lib/helper')
    >()),
    projectDir: vi.fn(),
    readProjectConfig: vi.fn(),
    updateProjectConfig: vi.fn(),
    updateExperimentalScripts: vi.fn(),
    collectRewritableFiles: vi.fn(),
}));

describe('renameCmd', () => {
    const project = {
        workshop: { title: 'Test', visibility: 'public', tags: [] },
        mods: { old_mod: { name: 'Old', description: 'd' } },
        excludes: [],
    };

    beforeEach(() => {
        vi.clearAllMocks();
        // A refusal a failed case left queued would hit the next case's
        // first rename.
        vi.mocked(fs.renameSync).mockReset();
        setInvocationOptions({ yes: true });
        vi.mocked(projectDir).mockReturnValue('/proj' as any);
        vi.mocked(readProjectConfig).mockImplementation(
            () => JSON.parse(JSON.stringify(project)) as any,
        );
        vi.mocked(updateProjectConfig).mockReturnValue(undefined as any);
        vi.mocked(updateExperimentalScripts).mockReturnValue(undefined as any);
        vi.mocked(collectRewritableFiles).mockReturnValue([
            '/proj/new_mod/scripts/script.lua',
        ] as any);

        vi.mocked(fs.existsSync).mockImplementation((p: any) => {
            return String(p).replace(/\\/g, '/').endsWith('/old_mod');
        });

        vi.mocked(fs.readdirSync).mockReturnValue([] as any);
    });

    const dirent = (name: string, isDirectory = true) =>
        ({
            name,
            isDirectory: () => isDirectory,
            isSymbolicLink: () => false,
        }) as any;

    const norm = (p: any) => String(p).replace(/\\/g, '/');

    const moves = (from: string, to: string) =>
        vi
            .mocked(fs.renameSync)
            .mock.calls.filter(
                ([source, target]) =>
                    norm(source) === from && norm(target) === to,
            );

    const thrownBy = (run: () => void): unknown => {
        try {
            run();
        } catch (e) {
            return e;
        }
        return undefined;
    };

    const expectNothingTouched = () => {
        expect(fs.rmSync).not.toHaveBeenCalled();
        expect(fs.renameSync).not.toHaveBeenCalled();
        expect(fs.writeFileSync).not.toHaveBeenCalled();
        expect(collectRewritableFiles).not.toHaveBeenCalled();
        expect(updateProjectConfig).not.toHaveBeenCalled();
        expect(updateExperimentalScripts).not.toHaveBeenCalled();
    };

    const warned = () =>
        vi.mocked(logger.warn).mock.calls.map(([message]) => norm(message));

    it('should replace the mod id in text files through a temp file', () => {
        vi.mocked(fs.readFileSync).mockReturnValue('old_mod says hi' as any);

        renameCmd('old_mod', 'new_mod');

        expect(moves('/proj/old_mod', '/proj/new_mod')).toHaveLength(1);
        expect(
            vi
                .mocked(collectRewritableFiles)
                .mock.calls.map(([dir]) => norm(dir)),
        ).toEqual(['/proj/new_mod']);
        expect(fs.writeFileSync).toHaveBeenCalledWith(
            '/proj/new_mod/scripts/script.lua.tmp',
            'new_mod says hi',
            { encoding: 'utf-8' },
        );
        expect(fs.renameSync).toHaveBeenCalledWith(
            '/proj/new_mod/scripts/script.lua.tmp',
            '/proj/new_mod/scripts/script.lua',
        );
        expect(
            vi
                .mocked(fs.writeFileSync)
                .mock.calls.find(
                    ([path]) => path === '/proj/new_mod/scripts/script.lua',
                ),
        ).toBeUndefined();
    });

    it('moves the folder with one renameSync and never scaffolds or removes', () => {
        vi.mocked(fs.readFileSync).mockReturnValue('' as any);

        renameCmd('old_mod', 'new_mod');

        expect(fs.renameSync).toHaveBeenCalledTimes(1);
        expect(moves('/proj/old_mod', '/proj/new_mod')).toHaveLength(1);
        expect(fs.rmSync).not.toHaveBeenCalled();
        expect(vi.mocked(logger.verbose)).not.toHaveBeenCalled();
    });

    it.each(['EPERM', 'EBUSY'])(
        'a failed folder move (%s) changes nothing',
        (code) => {
            vi.mocked(fs.readFileSync).mockReturnValue('' as any);
            vi.mocked(fs.renameSync).mockImplementationOnce(() => {
                throw Object.assign(
                    new Error(`${code}: operation not permitted, rename`),
                    { code },
                );
            });

            const error = thrownBy(() => renameCmd('old_mod', 'new_mod'));

            expect(error).toBeInstanceOf(CliError);
            expect(error).toMatchObject({
                problem:
                    "Cannot rename 'old_mod' to 'new_mod': the folder is in use by another program (the game, Steam, or Explorer).",
                tryHint: 'Close it and try again.',
            });
            expect(fs.rmSync).not.toHaveBeenCalled();
            expect(fs.writeFileSync).not.toHaveBeenCalled();
            expect(collectRewritableFiles).not.toHaveBeenCalled();
            expect(updateProjectConfig).not.toHaveBeenCalled();
            expect(updateExperimentalScripts).not.toHaveBeenCalled();
        },
    );

    it('a folder move refused for any other reason is reported as it is', () => {
        vi.mocked(fs.readFileSync).mockReturnValue('' as any);
        vi.mocked(fs.renameSync).mockImplementationOnce(() => {
            throw Object.assign(
                new Error('EACCES: permission denied, rename'),
                { code: 'EACCES' },
            );
        });

        const error = thrownBy(() => renameCmd('old_mod', 'new_mod'));

        expect(error).not.toBeInstanceOf(CliError);
        expect(error).toMatchObject({
            message: 'EACCES: permission denied, rename',
        });
        expect(updateProjectConfig).not.toHaveBeenCalled();
    });

    it('rolls the folder back when project.json cannot be written', () => {
        // Rewritable content, so the write assertion can fail.
        vi.mocked(fs.readFileSync).mockReturnValue('old_mod says hi' as any);
        vi.mocked(updateProjectConfig).mockImplementationOnce(() => {
            throw new Error('EACCES: permission denied, open project.json');
        });

        expect(() => renameCmd('old_mod', 'new_mod')).toThrow(
            /permission denied, open project.json/,
        );

        expect(
            vi
                .mocked(fs.renameSync)
                .mock.calls.map(([from, to]) => [norm(from), norm(to)]),
        ).toEqual([
            ['/proj/old_mod', '/proj/new_mod'],
            ['/proj/new_mod', '/proj/old_mod'],
        ]);
        expect(fs.writeFileSync).not.toHaveBeenCalled();
        expect(updateExperimentalScripts).not.toHaveBeenCalled();
    });

    it('still reports the project.json error when the folder cannot be moved back', () => {
        vi.mocked(fs.readFileSync).mockReturnValue('old_mod says hi' as any);
        vi.mocked(fs.renameSync)
            .mockImplementationOnce(() => undefined)
            .mockImplementationOnce(() => {
                throw Object.assign(
                    new Error('EPERM: operation not permitted, rename'),
                    { code: 'EPERM' },
                );
            });
        vi.mocked(updateProjectConfig).mockImplementationOnce(() => {
            throw new Error('EACCES: permission denied, open project.json');
        });

        expect(() => renameCmd('old_mod', 'new_mod')).toThrow(
            /permission denied, open project.json/,
        );

        expect(fs.writeFileSync).not.toHaveBeenCalled();
        expect(warned()).toContain(
            "Failed to move '/proj/new_mod' back to '/proj/old_mod'; project.json still lists 'old_mod' — move the folder back by hand.",
        );
    });

    it('renaming to the same id is refused and changes nothing', () => {
        const error = thrownBy(() => renameCmd('old_mod', 'old_mod'));

        expect(error).toBeInstanceOf(CliError);
        expect(error).toMatchObject({
            problem:
                "Cannot rename 'old_mod': the new id is the same as the old id.",
        });
        expectNothingTouched();
    });

    it('a case-only rename is refused with the two-step hint', () => {
        const error = thrownBy(() => renameCmd('old_mod', 'Old_Mod'));

        expect(error).toBeInstanceOf(CliError);
        expect(error).toMatchObject({
            problem:
                "Cannot rename 'old_mod' to 'Old_Mod': the names differ only by letter case, which Windows and default macOS file systems treat as the same folder.",
            tryHint:
                'Rename it in two steps, for example mymod → mymod_tmp → MyMod.',
        });
        expectNothingTouched();
    });

    it('should move the mod entry from old id to new id in project.json', () => {
        vi.mocked(fs.readFileSync).mockReturnValue('' as any);

        renameCmd('old_mod', 'new_mod');

        expect(updateProjectConfig).toHaveBeenCalledWith(
            join('/proj', 'project.json'),
            expect.objectContaining({
                mods: expect.objectContaining({ new_mod: expect.anything() }),
            }),
        );
        const updated = vi.mocked(updateProjectConfig).mock.calls[0][1] as any;
        expect(updated.mods.old_mod).toBeUndefined();
    });

    it('should throw when the old mod does not exist', () => {
        expect(() => renameCmd('missing_mod', 'new_mod')).toThrow(
            "Mod 'missing_mod' does not exist!",
        );
    });

    it('should throw when the new mod id is already taken', () => {
        vi.mocked(fs.existsSync).mockImplementation(() => true);

        expect(() => renameCmd('old_mod', 'new_mod')).toThrow(/already exists/);
    });

    it.each(['../escape', 'Nul'])(
        'refuses the path-unsafe new mod id %s before touching anything',
        (newModId) => {
            expect(() => renameCmd('old_mod', newModId)).toThrow(
                `Invalid mod id '${newModId}' for command [rename]: it must be a safe folder name (no path separators, drive colon or reserved device names).`,
            );
            expectNothingTouched();
        },
    );

    it('reports a missing old mod before an unsafe new id', () => {
        expect(() => renameCmd('missing_mod', '../escape')).toThrow(
            "Mod 'missing_mod' does not exist!",
        );
    });

    it('warns for subdirectories carrying the old mod id (media/lua/<ctx>/<old-id>)', () => {
        vi.mocked(fs.readFileSync).mockReturnValue('old_mod says hi' as any);
        vi.mocked(fs.readdirSync).mockImplementation((dir: any) => {
            const entries: Record<string, any[]> = {
                '/proj/new_mod': [dirent('media')],
                '/proj/new_mod/media': [dirent('lua')],
                '/proj/new_mod/media/lua': [dirent('server'), dirent('client')],
                '/proj/new_mod/media/lua/server': [dirent('old_mod')],
                '/proj/new_mod/media/lua/server/old_mod': [],
                '/proj/new_mod/media/lua/client': [dirent('old_mod')],
                '/proj/new_mod/media/lua/client/old_mod': [],
            };
            return entries[norm(dir)] ?? [];
        });

        renameCmd('old_mod', 'new_mod');

        expect(
            fs.existsSync(join('/proj', 'new_mod/media/lua/server/old_mod')),
        ).toBe(true);
        expect(
            fs.existsSync(join('/proj', 'new_mod/media/lua/client/old_mod')),
        ).toBe(true);
        expect(moves('/proj/old_mod', '/proj/new_mod')).toHaveLength(1);

        expect(warned()).toContain(
            "subdirectory '/proj/new_mod/media/lua/server/old_mod' still carries the old mod id 'old_mod'",
        );
        expect(warned()).toContain(
            "subdirectory '/proj/new_mod/media/lua/client/old_mod' still carries the old mod id 'old_mod'",
        );

        expect(fs.writeFileSync).toHaveBeenCalledWith(
            '/proj/new_mod/scripts/script.lua.tmp',
            'new_mod says hi',
            { encoding: 'utf-8' },
        );
        expect(fs.renameSync).toHaveBeenCalledWith(
            '/proj/new_mod/scripts/script.lua.tmp',
            '/proj/new_mod/scripts/script.lua',
        );
        const updated = vi.mocked(updateProjectConfig).mock.calls[0][1] as any;
        expect(updated.mods.old_mod).toBeUndefined();
        expect(updated.mods.new_mod).toBeDefined();
    });

    it('warns for nested old-id directory names and leaves each of them in place', () => {
        vi.mocked(fs.readFileSync).mockReturnValue('' as any);
        vi.mocked(fs.readdirSync).mockImplementation((dir: any) => {
            const entries: Record<string, any[]> = {
                '/proj/new_mod': [dirent('42')],
                '/proj/new_mod/42': [dirent('media')],
                '/proj/new_mod/42/media': [dirent('lua')],
                '/proj/new_mod/42/media/lua': [dirent('client')],
                '/proj/new_mod/42/media/lua/client': [dirent('old_mod_patch')],
                '/proj/new_mod/42/media/lua/client/old_mod_patch': [],
            };
            return entries[norm(dir)] ?? [];
        });
        vi.mocked(fs.existsSync).mockImplementation((p: any) => {
            return norm(p).endsWith('/old_mod') || norm(p).endsWith('_patch');
        });

        renameCmd('old_mod', 'new_mod');

        const nested = join(
            '/proj',
            'new_mod/42/media/lua/client/old_mod_patch',
        );
        expect(fs.existsSync(nested)).toBe(true);
        expect(fs.renameSync).toHaveBeenCalledTimes(1);
        expect(moves('/proj/old_mod', '/proj/new_mod')).toHaveLength(1);
        expect(warned()).toContain(
            "subdirectory '/proj/new_mod/42/media/lua/client/old_mod_patch' still carries the old mod id 'old_mod'",
        );
    });

    it('leaves directories whose names do not carry the mod id untouched', () => {
        vi.mocked(fs.readFileSync).mockReturnValue('' as any);
        vi.mocked(fs.readdirSync).mockImplementation((dir: any) => {
            const entries: Record<string, any[]> = {
                '/proj/new_mod': [dirent('docs'), dirent('poster.png', false)],
                '/proj/new_mod/docs': [],
            };
            return entries[norm(dir)] ?? [];
        });

        renameCmd('old_mod', 'new_mod');

        expect(fs.renameSync).toHaveBeenCalledTimes(1);
        expect(moves('/proj/old_mod', '/proj/new_mod')).toHaveLength(1);
        expect(
            warned().filter(
                (message) =>
                    message.includes('docs') || message.includes('poster.png'),
            ),
        ).toEqual([]);
    });

    it('never warns for or touches a link entry (junctions/symlinks are user state)', () => {
        vi.mocked(fs.readFileSync).mockReturnValue('' as any);
        vi.mocked(fs.readdirSync).mockImplementation((dir: any) => {
            const entries: Record<string, any[]> = {
                '/proj/new_mod': [dirent('media')],
                '/proj/new_mod/media': [dirent('lua')],
                '/proj/new_mod/media/lua': [dirent('old_mod')],
            };
            const result = entries[norm(dir)] ?? [];
            if (norm(dir) === '/proj/new_mod/media/lua') {
                result[0] = {
                    name: 'old_mod',
                    isDirectory: () => true,
                    isSymbolicLink: () => true,
                } as any;
            }
            return result;
        });

        renameCmd('old_mod', 'new_mod');

        expect(fs.existsSync(join('/proj', 'new_mod/media/lua/old_mod'))).toBe(
            true,
        );
        expect(fs.renameSync).toHaveBeenCalledTimes(1);
        expect(moves('/proj/old_mod', '/proj/new_mod')).toHaveLength(1);
        expect(
            warned().filter((message) =>
                message.includes('/proj/new_mod/media/lua/old_mod'),
            ),
        ).toEqual([]);
    });

    it('completes the core rename and exits 0 while old-id subdirectories survive with warns', () => {
        vi.mocked(fs.readFileSync).mockReturnValue('' as any);
        vi.mocked(fs.readdirSync).mockImplementation((dir: any) => {
            const entries: Record<string, any[]> = {
                '/proj/new_mod': [dirent('media')],
                '/proj/new_mod/media': [dirent('lua')],
                '/proj/new_mod/media/lua': [dirent('server')],
                '/proj/new_mod/media/lua/server': [dirent('old_mod')],
                '/proj/new_mod/media/lua/server/old_mod': [],
            };
            return entries[norm(dir)] ?? [];
        });

        expect(() => renameCmd('old_mod', 'new_mod')).not.toThrow();

        expect(fs.renameSync).toHaveBeenCalledTimes(1);
        expect(moves('/proj/old_mod', '/proj/new_mod')).toHaveLength(1);
        expect(warned()).toContain(
            "subdirectory '/proj/new_mod/media/lua/server/old_mod' still carries the old mod id 'old_mod'",
        );
        expect(updateProjectConfig).toHaveBeenCalled();
    });

    it('dry-run previews Would warn lines and changes nothing on disk', () => {
        setInvocationOptions({ yes: true, 'dry-run': true });
        vi.mocked(fs.readFileSync).mockReturnValue('' as any);
        vi.mocked(fs.readdirSync).mockImplementation((dir: any) => {
            const entries: Record<string, any[]> = {
                '/proj/old_mod': [dirent('media')],
                '/proj/old_mod/media': [dirent('lua')],
                '/proj/old_mod/media/lua': [dirent('server')],
                '/proj/old_mod/media/lua/server': [dirent('old_mod')],
                '/proj/old_mod/media/lua/server/old_mod': [],
            };
            return entries[norm(dir)] ?? [];
        });

        renameCmd('old_mod', 'new_mod');

        const output = vi
            .mocked(logger.log)
            .mock.calls.map(([message]) => norm(message));
        expect(output).toContain(
            "Would warn: subdirectory '/proj/old_mod/media/lua/server/old_mod' still carries the old mod id 'old_mod'",
        );
        expect(output).toContain(
            "Would: rewrite occurrences of 'old_mod' in the folder's text files with 'new_mod' (whole tokens only; path and URL segments are left alone)",
        );
        expect(output).toContain(
            "Would: rewrite a reference to a file named 'old_mod.<ext>' while the file keeps its name",
        );
        expect(
            output.filter((message) =>
                message.includes('Would: rename subdirectory'),
            ),
        ).toEqual([]);
        expect(fs.renameSync).not.toHaveBeenCalled();
        expect(fs.writeFileSync).not.toHaveBeenCalled();
        expect(fs.rmSync).not.toHaveBeenCalled();
        expect(updateProjectConfig).not.toHaveBeenCalled();
    });

    const rewrittenThrough = (
        oldModId: string,
        newModId: string,
        content: string,
    ): string | undefined => {
        vi.mocked(readProjectConfig).mockReturnValue({
            ...project,
            mods: { [oldModId]: { name: 'Old', description: 'd' } },
        } as any);
        vi.mocked(fs.existsSync).mockImplementation(
            (p: any) => norm(p) === `/proj/${oldModId}`,
        );
        const file = `/proj/${newModId}/scripts/script.lua`;
        vi.mocked(collectRewritableFiles).mockReturnValue([file] as any);
        vi.mocked(fs.readFileSync).mockReturnValue(content as any);

        renameCmd(oldModId, newModId);

        const written = vi
            .mocked(fs.writeFileSync)
            .mock.calls.find(([path]) => norm(path).startsWith(file));
        return written?.[1] as string | undefined;
    };

    it('leaves identifiers that merely contain the old id untouched', () => {
        expect(
            rewrittenThrough('test', 'new', 'local latest = testmap(my_test)'),
        ).toBeUndefined();
    });

    it('rewrites whole tokens only', () => {
        expect(
            rewrittenThrough(
                'test',
                'new',
                'id=test\nprint("test")\nSandboxVars.test = 1\n',
            ),
        ).toBe('id=new\nprint("new")\nSandboxVars.new = 1\n');
    });

    it('treats a hyphen as part of a token', () => {
        expect(
            rewrittenThrough(
                'my-mod',
                'new-mod',
                'id=my-mod\ndata-my-mod=1\nrequire=my-mod-lite\n',
            ),
        ).toBe('id=new-mod\ndata-my-mod=1\nrequire=my-mod-lite\n');
    });

    it('escapes regex metacharacters in the old id', () => {
        expect(
            rewrittenThrough('a.b+c', 'new', 'id=a.b+c\naxbqc\naxbc\n'),
        ).toBe('id=new\naxbqc\naxbc\n');
    });

    it('does not interpret replacement patterns in the new id', () => {
        expect(rewrittenThrough('test', 'x$&y', 'id=test')).toBe('id=x$&y');
    });

    it('leaves path and URL segments alone', () => {
        expect(
            rewrittenThrough(
                'test',
                'new',
                'url=https://github.com/who/test\n"media/lua/server/test/"\nmklink /J "C:\\mods\\test" "."\n',
            ),
        ).toBeUndefined();
    });

    it('preserves CRLF and a UTF-8 BOM', () => {
        expect(rewrittenThrough('test', 'new', '\uFEFFid=test\r\n')).toBe(
            '\uFEFFid=new\r\n',
        );
    });
});

describe('collectRewritableFiles', () => {
    const norm = (p: any) => String(p).replace(/\\/g, '/');
    const entry = (name: string, kind: 'dir' | 'link' | 'file') =>
        ({
            name,
            isDirectory: () => kind !== 'file',
            isSymbolicLink: () => kind === 'link',
            isFile: () => kind === 'file',
        }) as any;

    it('never enters a link entry, even one the listing also reports as a directory', async () => {
        const actual = await vi.importActual<
            typeof import('../../packages/cli/src/lib/helper')
        >('../../packages/cli/src/lib/helper');
        vi.mocked(fs.readdirSync).mockImplementation((dir: any) => {
            const entries: Record<string, any[]> = {
                '/proj/old_mod': [
                    entry('media', 'dir'),
                    entry('linked', 'link'),
                    entry('mod.info', 'file'),
                ],
                '/proj/old_mod/media': [entry('a.lua', 'file')],
                '/proj/old_mod/linked': [entry('secret.lua', 'file')],
            };
            return entries[norm(dir)] ?? [];
        });
        vi.mocked(fs.openSync).mockReturnValue(1 as any);
        vi.mocked(fs.readSync).mockImplementation(((_fd: any, buffer: any) =>
            buffer.write('id=old_mod')) as any);

        const files = actual.collectRewritableFiles('/proj/old_mod').map(norm);

        expect(files).toEqual([
            '/proj/old_mod/media/a.lua',
            '/proj/old_mod/mod.info',
        ]);
        expect(
            vi.mocked(fs.readdirSync).mock.calls.map(([dir]) => norm(dir)),
        ).not.toContain('/proj/old_mod/linked');
    });
});
