import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryFileSystem } from '../helpers/memory-file-system';
import type { DeleteOptions, ProjectFileSystem } from '@pzstudio/platform';
import {
    BuildSession,
    BuildSessionHost,
    BuildVariant,
    classifyDelta,
    coalesceDeltas,
    FileDelta,
    summarizeApplyResult,
} from '../../packages/core/src/buildsession';
import type { PlanBuildInput } from '../../packages/core/src/buildplan';
import type { IProjectConfig } from '../../packages/core/src/project';

const TEMPLATE_DIR = '/templates/workshop';
const PROJECT_DIR = '/proj';
const OUT_DIR = '/out';
const MAIN_OUT = '/out/Sync Project';
const DEV_OUT = '/out/Sync Project - dev_branch';

function baseConfig(): IProjectConfig {
    return {
        workshop: {
            id: 12345,
            title: 'Sync Project',
            visibility: 'public',
            tags: [],
        },
        mods: {
            my_mod: { name: 'My Mod', description: 'A mod.' },
        },
        excludes: [],
        outdir: OUT_DIR,
    } as unknown as IProjectConfig;
}

function createHost(
    fs: MemoryFileSystem,
    config: IProjectConfig,
): {
    host: BuildSessionHost;
    logs: string[];
    setConfig(next: IProjectConfig): void;
} {
    const logs: string[] = [];
    const holder = { config };
    const host: BuildSessionHost = {
        fs,
        getPlanInput: async (): Promise<Omit<PlanBuildInput, 'variant'>> => {
            const modSourceStates: PlanBuildInput['modSourceStates'] = {};
            for (const modId of Object.keys(holder.config.mods)) {
                const state = {
                    branchFolders: [] as string[],
                    modInfoExists: {} as Record<string, boolean>,
                    modInfoContent: {} as Record<string, string | undefined>,
                };
                state.modInfoExists[''] = false;
                state.modInfoContent[''] = undefined;
                try {
                    state.modInfoContent[''] = await fs.readText(
                        `${PROJECT_DIR}/${modId}/mod.info`,
                    );
                    state.modInfoExists[''] = true;
                } catch {}
                const entries = await fs.list(`${PROJECT_DIR}/${modId}`);
                for (const entry of entries) {
                    if (entry.type !== 'directory') continue;
                    try {
                        await fs.stat(`${entry.uri}/media`);
                        state.branchFolders.push(entry.name);
                        state.modInfoExists[entry.name] = false;
                        try {
                            state.modInfoContent[entry.name] =
                                await fs.readText(`${entry.uri}/mod.info`);
                            state.modInfoExists[entry.name] = true;
                        } catch {}
                    } catch {}
                }
                modSourceStates[modId] = state;
            }
            let descriptionLines: string[] = [];
            try {
                descriptionLines = (
                    await fs.readText(`${PROJECT_DIR}/workshop/description.txt`)
                ).split(/\r?\n/);
            } catch {}
            let previewPngExists = false;
            try {
                await fs.stat(`${PROJECT_DIR}/workshop/preview.png`);
                previewPngExists = true;
            } catch {}
            return {
                config: holder.config,
                workshopTemplateDir: TEMPLATE_DIR,
                projectDir: PROJECT_DIR,
                modSourceStates,
                descriptionLines,
                previewPngExists,
            };
        },
        log: (level, message) => logs.push(`${level}:${message}`),
    };
    return { host, logs, setConfig: (next) => (holder.config = next) };
}

async function seedProject(
    fs: MemoryFileSystem,
    config: IProjectConfig,
): Promise<void> {
    await fs.writeText(`${PROJECT_DIR}/project.json`, JSON.stringify(config));
    await fs.writeText(
        `${TEMPLATE_DIR}/Contents/template-file.txt`,
        'template',
    );
    await fs.writeText(
        `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`,
        'print("v1")',
    );
    await fs.writeText(
        `${PROJECT_DIR}/my_mod/media/lua/shared/util.lua`,
        'print("util")',
    );
}

describe('coalesceDeltas (pure)', () => {
    it('keeps only the final state per path', () => {
        const coalesced = coalesceDeltas([
            { type: 'create', path: '/p/a.lua' },
            { type: 'change', path: '/p/a.lua' },
            { type: 'change', path: '/p/b.lua' },
            { type: 'delete', path: '/p/b.lua' },
            { type: 'delete', path: '/p/c.lua' },
            { type: 'create', path: '/p/c.lua' },
        ]);
        expect(coalesced).toEqual([
            { type: 'create', path: '/p/a.lua' },
            { type: 'delete', path: '/p/b.lua' },
            { type: 'create', path: '/p/c.lua' },
        ]);
    });

    it('normalizes backslashes for identity but keeps the latest path', () => {
        const coalesced = coalesceDeltas([
            { type: 'change', path: '\\p\\a.lua' },
            { type: 'change', path: '/p/a.lua' },
        ]);
        expect(coalesced).toHaveLength(1);
        expect(coalesced[0].path).toBe('/p/a.lua');
    });
});

describe('classifyDelta (pure)', () => {
    const config = baseConfig();
    config.mods.dev_mod = {
        name: 'Dev',
        description: 'd',
        build: { devOnly: true },
    } as never;
    config.mods.excluded_mod = { name: 'X', description: 'd' } as never;
    config.excludes = ['excluded_mod'];
    const planInput: Omit<PlanBuildInput, 'variant'> = {
        config,
        workshopTemplateDir: TEMPLATE_DIR,
        projectDir: PROJECT_DIR,
        modSourceStates: {},
        descriptionLines: [],
        previewPngExists: false,
    };

    it('classifies project.json as a structural full rebuild', () => {
        expect(
            classifyDelta(
                { type: 'change', path: `${PROJECT_DIR}\\project.json` },
                planInput,
            ),
        ).toMatchObject({ kind: 'full-rebuild' });
    });

    it('classifies workshop metadata', () => {
        expect(
            classifyDelta(
                { type: 'change', path: '/proj/workshop/description.txt' },
                planInput,
            ),
        ).toMatchObject({ kind: 'workshop-text' });
        expect(
            classifyDelta(
                { type: 'create', path: '/proj/workshop/preview.png' },
                planInput,
            ),
        ).toMatchObject({ kind: 'workshop-preview' });
        expect(
            classifyDelta(
                { type: 'change', path: '/proj/workshop/other.txt' },
                planInput,
            ),
        ).toMatchObject({ kind: 'ignore' });
    });

    it('classifies a preview delete as workshop-preview', () => {
        expect(
            classifyDelta(
                { type: 'delete', path: '/proj/workshop/preview.png' },
                planInput,
            ),
        ).toEqual({ kind: 'workshop-preview' });
    });

    it('classifies mod files with their included variants', () => {
        expect(
            classifyDelta(
                { type: 'change', path: '/proj/my_mod/media/lua/a.lua' },
                planInput,
            ),
        ).toEqual({
            kind: 'mod-file',
            modId: 'my_mod',
            relativePath: 'media/lua/a.lua',
            variants: ['main', 'development'],
            type: 'change',
        });
        expect(
            classifyDelta(
                { type: 'change', path: '/proj/dev_mod/media/lua/d.lua' },
                planInput,
            ),
        ).toMatchObject({
            kind: 'mod-file',
            modId: 'dev_mod',
            variants: ['development'],
        });
    });

    it('routes mod.info and .pzstudioignore events to scoped rebuilds', () => {
        expect(
            classifyDelta(
                { type: 'change', path: '/proj/my_mod/mod.info' },
                planInput,
            ),
        ).toMatchObject({ kind: 'mod-scoped', modId: 'my_mod' });
        expect(
            classifyDelta(
                { type: 'create', path: '/proj/my_mod/media/.pzstudioignore' },
                planInput,
            ),
        ).toMatchObject({ kind: 'mod-scoped', modId: 'my_mod' });
    });

    it('routes .gitignore change and delete events to scoped rebuilds', () => {
        expect(
            classifyDelta(
                { type: 'change', path: '/proj/my_mod/media/.gitignore' },
                planInput,
            ),
        ).toEqual({
            kind: 'mod-scoped',
            modId: 'my_mod',
            reason: '.gitignore changed (ignore rules)',
            variants: ['main', 'development'],
        });
        expect(
            classifyDelta(
                { type: 'delete', path: '/proj/my_mod/.gitignore' },
                planInput,
            ),
        ).toEqual({
            kind: 'mod-scoped',
            modId: 'my_mod',
            reason: '.gitignore changed (ignore rules)',
            variants: ['main', 'development'],
        });
    });

    it('ignores dot entries, excluded mods and unknown folders', () => {
        expect(
            classifyDelta(
                { type: 'change', path: '/proj/.template-mod/x/y.lua' },
                planInput,
            ),
        ).toMatchObject({ kind: 'ignore' });
        expect(
            classifyDelta(
                { type: 'change', path: '/proj/my_mod/media/.DS_Store' },
                planInput,
            ),
        ).toMatchObject({ kind: 'ignore' });
        expect(
            classifyDelta(
                { type: 'change', path: '/proj/excluded_mod/a.lua' },
                planInput,
            ),
        ).toMatchObject({ kind: 'ignore' });
        expect(
            classifyDelta(
                { type: 'change', path: '/proj/not_a_mod/a.lua' },
                planInput,
            ),
        ).toMatchObject({ kind: 'ignore' });
        expect(
            classifyDelta(
                { type: 'change', path: '/elsewhere/a.lua' },
                planInput,
            ),
        ).toMatchObject({ kind: 'ignore' });
    });
});

describe('BuildSession (fs-driven sync engine)', () => {
    let fs: MemoryFileSystem;
    let config: IProjectConfig;

    beforeEach(async () => {
        fs = new MemoryFileSystem();
        config = baseConfig();
        await seedProject(fs, config);
    });

    it('start() performs the full build for both variants', async () => {
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).toContain(
            'id=12345',
        );
        expect(await fs.readText(`${DEV_OUT}/workshop.txt`)).toContain(
            'title=Sync Project - dev_branch',
        );
        expect(
            await fs.readText(
                `${MAIN_OUT}/Contents/mods/my_mod/media/lua/shared/hello.lua`,
            ),
        ).toBe('print("v1")');
        expect(
            await fs.readText(
                `${DEV_OUT}/Contents/mods/my_mod_dev/media/lua/shared/hello.lua`,
            ),
        ).toBe('print("v1")');
        expect(
            await fs.readText(`${MAIN_OUT}/Contents/mods/my_mod/mod.info`),
        ).toContain('id=my_mod');
        await session.stop();
    });

    it('apply() syncs a plain Lua change incrementally into both variants', async () => {
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        await fs.writeText(
            `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`,
            'print("v2")',
        );
        const result = await session.apply([
            { type: 'change', path: '/proj/my_mod/media/lua/shared/hello.lua' },
        ]);

        expect(result.errors).toEqual([]);
        expect(result.incremental).toBe(2);
        expect(result.fullRebuild).toBe(false);
        expect(result.scoped).toEqual([]);
        expect(
            await fs.readText(
                `${MAIN_OUT}/Contents/mods/my_mod/media/lua/shared/hello.lua`,
            ),
        ).toBe('print("v2")');
        expect(
            await fs.readText(
                `${DEV_OUT}/Contents/mods/my_mod_dev/media/lua/shared/hello.lua`,
            ),
        ).toBe('print("v2")');
        expect(
            await fs.readText(
                `${MAIN_OUT}/Contents/mods/my_mod/media/lua/shared/util.lua`,
            ),
        ).toBe('print("util")');
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).toContain(
            'id=12345',
        );
        await session.stop();
    });

    it('apply() creates and deletes files in the output', async () => {
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        await fs.writeText(`${PROJECT_DIR}/my_mod/media/lua/new.lua`, '-- new');
        const created = await session.apply([
            { type: 'create', path: '/proj/my_mod/media/lua/new.lua' },
        ]);
        expect(created.incremental).toBe(2);
        expect(
            await fs.readText(
                `${MAIN_OUT}/Contents/mods/my_mod/media/lua/new.lua`,
            ),
        ).toBe('-- new');

        const deleted = await session.apply([
            { type: 'delete', path: '/proj/my_mod/media/lua/new.lua' },
        ]);
        expect(deleted.incremental).toBe(2);
        await expect(
            fs.readText(`${MAIN_OUT}/Contents/mods/my_mod/media/lua/new.lua`),
        ).rejects.toThrow('ENOENT');
        await expect(
            fs.readText(
                `${DEV_OUT}/Contents/mods/my_mod_dev/media/lua/new.lua`,
            ),
        ).rejects.toThrow('ENOENT');
        await session.stop();
    });

    it('routes a mod.info change through a scoped rebuild with id patching', async () => {
        await fs.writeText(
            `${PROJECT_DIR}/my_mod/mod.info`,
            'id=my_mod\nname=My Mod\n',
        );
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();
        expect(
            await fs.readText(`${MAIN_OUT}/Contents/mods/my_mod/mod.info`),
        ).toContain('id=my_mod');
        expect(
            await fs.readText(`${DEV_OUT}/Contents/mods/my_mod_dev/mod.info`),
        ).toContain('id=my_mod_dev');

        await fs.writeText(
            `${PROJECT_DIR}/my_mod/mod.info`,
            'id=my_mod\nname=Renamed Mod\n',
        );
        const result = await session.apply([
            { type: 'change', path: '/proj/my_mod/mod.info' },
        ]);

        expect(result.errors).toEqual([]);
        expect(result.scoped).toEqual([
            { modId: 'my_mod', variants: ['main', 'development'] },
        ]);
        expect(
            await fs.readText(`${MAIN_OUT}/Contents/mods/my_mod/mod.info`),
        ).toContain('name=Renamed Mod');
        expect(
            await fs.readText(`${DEV_OUT}/Contents/mods/my_mod_dev/mod.info`),
        ).toBe('id=my_mod_dev\nname=Renamed Mod\n');
        await session.stop();
    });

    it('respects .pzstudioignore rules when applying deltas', async () => {
        await fs.writeText(`${PROJECT_DIR}/my_mod/.pzstudioignore`, 'dev/\n');
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();
        expect(
            fs.files.has(`${MAIN_OUT}/Contents/mods/my_mod/.pzstudioignore`),
        ).toBe(false);

        await fs.writeText(`${PROJECT_DIR}/my_mod/dev/scratch.lua`, 'x');
        const result = await session.apply([
            { type: 'create', path: '/proj/my_mod/dev/scratch.lua' },
        ]);
        expect(result.ignored).toBe(1);
        expect(result.incremental).toBe(0);
        expect(
            fs.files.has(`${MAIN_OUT}/Contents/mods/my_mod/dev/scratch.lua`),
        ).toBe(false);
        await session.stop();
    });

    it('skips deltas for dev-only mods in the main variant', async () => {
        config.mods.dev_mod = {
            name: 'Dev',
            description: 'd',
            build: { devOnly: true },
        } as never;
        await fs.writeText(`${PROJECT_DIR}/dev_mod/media/lua/d.lua`, 'dev');

        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();
        expect(
            fs.files.has(
                `${DEV_OUT}/Contents/mods/dev_mod_dev/media/lua/d.lua`,
            ),
        ).toBe(true);
        expect(
            fs.files.has(`${MAIN_OUT}/Contents/mods/dev_mod/media/lua/d.lua`),
        ).toBe(false);

        await fs.writeText(`${PROJECT_DIR}/dev_mod/media/lua/d.lua`, 'dev2');
        const result = await session.apply([
            { type: 'change', path: '/proj/dev_mod/media/lua/d.lua' },
        ]);
        expect(result.incremental).toBe(1);
        expect(
            await fs.readText(
                `${DEV_OUT}/Contents/mods/dev_mod_dev/media/lua/d.lua`,
            ),
        ).toBe('dev2');
        await session.stop();
    });

    it('rewrites workshop.txt when description.txt changes', async () => {
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        await fs.writeText(
            `${PROJECT_DIR}/workshop/description.txt`,
            'brand new line',
        );
        const result = await session.apply([
            { type: 'change', path: '/proj/workshop/description.txt' },
        ]);
        expect(result.errors).toEqual([]);
        expect(result.incremental).toBe(2);
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).toContain(
            'description=brand new line',
        );
        expect(await fs.readText(`${DEV_OUT}/workshop.txt`)).toContain(
            'description=brand new line',
        );
        await session.stop();
    });

    it('keeps the previous description when description.txt cannot be read for a reason other than not-found', async () => {
        await fs.writeText(
            `${PROJECT_DIR}/workshop/description.txt`,
            'keep me',
        );
        let failReads = false;
        const failingFs: ProjectFileSystem = Object.create(fs);
        failingFs.read = async (uri: string) => {
            if (
                failReads &&
                uri === `${PROJECT_DIR}/workshop/description.txt`
            ) {
                throw Object.assign(new Error('EBUSY: resource busy'), {
                    code: 'EBUSY',
                });
            }
            return fs.read(uri);
        };
        const { host } = createHost(failingFs, config);
        const session = new BuildSession(host);
        await session.start();
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).toContain(
            'description=keep me',
        );

        failReads = true;
        const result = await session.apply([
            { type: 'change', path: '/proj/workshop/description.txt' },
        ]);
        failReads = false;
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toContain('description.txt');
        expect(result.errors[0]).toContain('EBUSY');
        expect(result.incremental).toBe(0);
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).toContain(
            'description=keep me',
        );
        await session.stop();
    });

    it('drops the description when description.txt is deleted, like a full build', async () => {
        await fs.writeText(
            `${PROJECT_DIR}/workshop/description.txt`,
            'keep me',
        );
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).toContain(
            'description=keep me',
        );

        await fs.delete(`${PROJECT_DIR}/workshop/description.txt`);
        const result = await session.apply([
            { type: 'delete', path: '/proj/workshop/description.txt' },
        ]);
        expect(result.errors).toEqual([]);
        expect(result.incremental).toBe(2);
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).not.toContain(
            'description=',
        );
        await session.stop();
    });

    it('treats a FileNotFound code as not-found', async () => {
        await fs.writeText(
            `${PROJECT_DIR}/workshop/description.txt`,
            'keep me',
        );
        let failReads = false;
        const failingFs: ProjectFileSystem = Object.create(fs);
        failingFs.read = async (uri: string) => {
            if (
                failReads &&
                uri === `${PROJECT_DIR}/workshop/description.txt`
            ) {
                throw Object.assign(
                    new Error(
                        `FileNotFound: '${PROJECT_DIR}/workshop/description.txt'`,
                    ),
                    { code: 'FileNotFound' },
                );
            }
            return fs.read(uri);
        };
        const { host } = createHost(failingFs, config);
        const session = new BuildSession(host);
        await session.start();
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).toContain(
            'description=keep me',
        );

        failReads = true;
        const result = await session.apply([
            { type: 'change', path: '/proj/workshop/description.txt' },
        ]);
        failReads = false;
        expect(result.errors).toEqual([]);
        expect(result.incremental).toBe(2);
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).not.toContain(
            'description=',
        );
        await session.stop();
    });

    it('removes preview.png from every variant when the source preview is deleted', async () => {
        await fs.writeText(`${PROJECT_DIR}/workshop/preview.png`, 'PNGDATA');
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();
        expect(await fs.readText(`${MAIN_OUT}/preview.png`)).toBe('PNGDATA');
        expect(await fs.readText(`${DEV_OUT}/preview.png`)).toBe('PNGDATA');

        await fs.delete(`${PROJECT_DIR}/workshop/preview.png`);
        const result = await session.apply([
            { type: 'delete', path: '/proj/workshop/preview.png' },
        ]);
        expect(result.errors).toEqual([]);
        expect(result.incremental).toBe(2);
        expect(fs.files.has(`${MAIN_OUT}/preview.png`)).toBe(false);
        expect(fs.files.has(`${DEV_OUT}/preview.png`)).toBe(false);
        expect(fs.files.has(`${MAIN_OUT}/workshop.txt`)).toBe(true);
        await session.stop();
    });

    it('restores the workshop template preview when the template ships one', async () => {
        await fs.writeText(`${TEMPLATE_DIR}/preview.png`, 'TEMPLATE-PNG');
        await fs.writeText(`${PROJECT_DIR}/workshop/preview.png`, 'PNGDATA');
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();
        expect(await fs.readText(`${MAIN_OUT}/preview.png`)).toBe('PNGDATA');
        expect(await fs.readText(`${DEV_OUT}/preview.png`)).toBe('PNGDATA');

        await fs.delete(`${PROJECT_DIR}/workshop/preview.png`);
        const result = await session.apply([
            { type: 'delete', path: '/proj/workshop/preview.png' },
        ]);
        expect(result.errors).toEqual([]);
        expect(result.incremental).toBe(2);
        expect(await fs.readText(`${MAIN_OUT}/preview.png`)).toBe(
            'TEMPLATE-PNG',
        );
        expect(await fs.readText(`${DEV_OUT}/preview.png`)).toBe(
            'TEMPLATE-PNG',
        );
        await session.stop();
    });

    it('a locked preview delete is reported and the rest of the batch is still applied', async () => {
        await fs.writeText(`${PROJECT_DIR}/workshop/preview.png`, 'PNGDATA');
        const failingFs: ProjectFileSystem = Object.create(fs);
        failingFs.delete = async (uri: string, options?: DeleteOptions) => {
            if (uri === `${MAIN_OUT}/preview.png`) {
                throw Object.assign(new Error('EBUSY: busy'), {
                    code: 'EBUSY',
                });
            }
            return fs.delete(uri, options);
        };
        const { host } = createHost(failingFs, config);
        const session = new BuildSession(host);
        await session.start();

        await fs.delete(`${PROJECT_DIR}/workshop/preview.png`);
        await fs.writeText(
            `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`,
            'print("v2")',
        );
        const result = await session.apply([
            { type: 'delete', path: '/proj/workshop/preview.png' },
            {
                type: 'change',
                path: '/proj/my_mod/media/lua/shared/hello.lua',
            },
        ]);
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toBe(
            'EBUSY: busy (the file or folder is in use by another program — a full rebuild re-applies the change)',
        );
        expect(
            await fs.readText(
                `${MAIN_OUT}/Contents/mods/my_mod/media/lua/shared/hello.lua`,
            ),
        ).toBe('print("v2")');
        expect(
            await fs.readText(
                `${DEV_OUT}/Contents/mods/my_mod_dev/media/lua/shared/hello.lua`,
            ),
        ).toBe('print("v2")');
        expect(await fs.readText(`${MAIN_OUT}/preview.png`)).toBe('PNGDATA');
        expect(fs.files.has(`${DEV_OUT}/preview.png`)).toBe(false);
        await session.stop();
    });

    it('keeps the previous preview when the template preview cannot be read for a reason other than not-found', async () => {
        await fs.writeText(`${TEMPLATE_DIR}/preview.png`, 'TEMPLATE-PNG');
        await fs.writeText(`${PROJECT_DIR}/workshop/preview.png`, 'PNGDATA');
        let failReads = false;
        const failingFs: ProjectFileSystem = Object.create(fs);
        failingFs.read = async (uri: string) => {
            if (failReads && uri === `${TEMPLATE_DIR}/preview.png`) {
                throw Object.assign(new Error('EBUSY: resource busy'), {
                    code: 'EBUSY',
                });
            }
            return fs.read(uri);
        };
        const { host } = createHost(failingFs, config);
        const session = new BuildSession(host);
        await session.start();

        await fs.delete(`${PROJECT_DIR}/workshop/preview.png`);
        failReads = true;
        const result = await session.apply([
            { type: 'delete', path: '/proj/workshop/preview.png' },
        ]);
        failReads = false;
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toContain(`${TEMPLATE_DIR}/preview.png`);
        expect(result.errors[0]).toContain('EBUSY');
        expect(result.incremental).toBe(0);
        expect(await fs.readText(`${MAIN_OUT}/preview.png`)).toBe('PNGDATA');
        expect(await fs.readText(`${DEV_OUT}/preview.png`)).toBe('PNGDATA');
        await session.stop();
    });

    it('rebuilds fully and re-baselines when project.json changes', async () => {
        const { host, setConfig } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        const next = baseConfig();
        next.mods.my_mod = { name: 'Renamed', description: 'A mod.' };
        setConfig(next);

        const result = await session.apply([
            { type: 'change', path: '/proj/project.json' },
        ]);
        expect(result.fullRebuild).toBe(true);
        expect(result.errors).toEqual([]);
        expect(
            await fs.readText(`${MAIN_OUT}/Contents/mods/my_mod/mod.info`),
        ).toContain('name=Renamed');
        await session.stop();
    });

    it('honors the variant subset the session was started with', async () => {
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start(['development']);
        expect(fs.files.has(`${MAIN_OUT}/workshop.txt`)).toBe(false);

        const result = await session.apply([
            { type: 'change', path: '/proj/my_mod/media/lua/shared/hello.lua' },
        ]);
        expect(result.incremental).toBe(1);
        expect(
            await fs.readText(
                `${DEV_OUT}/Contents/mods/my_mod_dev/media/lua/shared/hello.lua`,
            ),
        ).toBe('print("v1")');
        await session.stop();
    });

    it('collects per-action errors instead of throwing', async () => {
        let failWrites = false;
        const failingFs: ProjectFileSystem = Object.create(fs);
        failingFs.write = async (uri: string, data: Uint8Array) => {
            if (failWrites && uri.includes('/shared/hello.lua')) {
                throw Object.assign(
                    new Error("EBUSY: resource busy, open 'hello.lua'"),
                    { code: 'EBUSY' },
                );
            }
            await fs.write(uri, data);
        };
        const { host } = createHost(failingFs, config);
        const session = new BuildSession(host);
        await session.start();

        await fs.writeText(
            `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`,
            'print("locked")',
        );
        failWrites = true;
        const result = await session.apply([
            { type: 'change', path: '/proj/my_mod/media/lua/shared/hello.lua' },
        ]);
        failWrites = false;
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toBe(
            "EBUSY: resource busy, open 'hello.lua' (the file or folder is in use by another program — a full rebuild re-applies the change)",
        );
        expect(result.incremental).toBe(0);

        const second = await session.apply([
            { type: 'change', path: '/proj/my_mod/media/lua/shared/hello.lua' },
        ]);
        expect(second.errors).toEqual([]);
        expect(second.incremental).toBe(2);
        expect(
            await fs.readText(
                `${MAIN_OUT}/Contents/mods/my_mod/media/lua/shared/hello.lua`,
            ),
        ).toBe('print("locked")');
        await session.stop();
    });

    it('normalizes a failed scoped plan-input fetch into result.errors', async () => {
        await fs.writeText(
            `${PROJECT_DIR}/my_mod/mod.info`,
            'id=my_mod\nname=My Mod\n',
        );
        const { host } = createHost(fs, config);
        let fetches = 0;
        let failFetch = false;
        const failingHost: BuildSessionHost = {
            ...host,
            getPlanInput: async () => {
                fetches += 1;
                if (failFetch) {
                    return Promise.reject(new Error('plan input unreadable'));
                }
                return host.getPlanInput();
            },
        };
        const session = new BuildSession(failingHost);
        await session.start();
        expect(fetches).toBe(1);

        await fs.writeText(
            `${PROJECT_DIR}/my_mod/mod.info`,
            'id=my_mod\nname=Renamed Mod\n',
        );
        await fs.writeText(
            `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`,
            'print("v2")',
        );
        failFetch = true;
        const result = await session.apply([
            { type: 'change', path: `${PROJECT_DIR}/my_mod/mod.info` },
            {
                type: 'change',
                path: `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`,
            },
        ]);
        failFetch = false;

        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toContain('plan input unreadable');
        expect(result.scoped).toEqual([]);
        expect(result.fullRebuild).toBe(false);
        expect(result.incremental).toBe(2);
        expect(
            await fs.readText(
                `${MAIN_OUT}/Contents/mods/my_mod/media/lua/shared/hello.lua`,
            ),
        ).toBe('print("v2")');
        expect(
            await fs.readText(`${MAIN_OUT}/Contents/mods/my_mod/mod.info`),
        ).toBe('id=my_mod\nname=My Mod\n');
        expect(fetches).toBe(2);

        const second = await session.apply([
            { type: 'change', path: `${PROJECT_DIR}/my_mod/mod.info` },
        ]);
        expect(second.errors).toEqual([]);
        expect(second.scoped).toEqual([
            { modId: 'my_mod', variants: ['main', 'development'] },
        ]);
        expect(
            await fs.readText(`${MAIN_OUT}/Contents/mods/my_mod/mod.info`),
        ).toContain('name=Renamed Mod');
        await session.stop();
    });

    it('normalizes a non-Error scoped plan-input rejection with a usable message', async () => {
        const { host } = createHost(fs, config);
        let rejectString = false;
        const failingHost: BuildSessionHost = {
            ...host,
            getPlanInput: async () => {
                if (rejectString) {
                    return Promise.reject('plan input vanished');
                }
                return host.getPlanInput();
            },
        };
        const session = new BuildSession(failingHost);
        await session.start();

        rejectString = true;
        const result = await session.apply([
            { type: 'change', path: `${PROJECT_DIR}/my_mod/mod.info` },
        ]);
        expect(result.errors).toEqual(['plan input vanished']);
        expect(result.scoped).toEqual([]);
        await session.stop();
    });

    it('serializes overlapping apply() calls in order', async () => {
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        await fs.writeText(
            `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`,
            'a1',
        );
        const first = session.apply([
            { type: 'change', path: '/proj/my_mod/media/lua/shared/hello.lua' },
        ]);
        await fs.writeText(
            `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`,
            'a2',
        );
        const second = session.apply([
            { type: 'change', path: '/proj/my_mod/media/lua/shared/hello.lua' },
        ]);
        await Promise.all([first, second]);

        expect(
            await fs.readText(
                `${DEV_OUT}/Contents/mods/my_mod_dev/media/lua/shared/hello.lua`,
            ),
        ).toBe('a2');
        await session.stop();
    });

    it('apply() is a no-op after stop()', async () => {
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();
        await session.stop();

        const result = await session.apply([
            { type: 'change', path: '/proj/my_mod/media/lua/shared/hello.lua' },
        ]);
        expect(result.incremental).toBe(0);
        expect(result.fullRebuild).toBe(false);
    });

    it('skips directory events without writing them as files', async () => {
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        await fs.writeText(`${PROJECT_DIR}/my_mod/media/lua/sub/x.lua`, 'x');
        const result = await session.apply([
            { type: 'create', path: `${PROJECT_DIR}/my_mod/media/lua/sub` },
        ]);
        expect(result.errors).toEqual([]);
        expect(result.ignored).toBe(1);
        expect(result.incremental).toBe(0);
        expect(
            fs.files.has(`${MAIN_OUT}/Contents/mods/my_mod/media/lua/sub`),
        ).toBe(false);
        const fileResult = await session.apply([
            {
                type: 'create',
                path: `${PROJECT_DIR}/my_mod/media/lua/sub/x.lua`,
            },
        ]);
        expect(fileResult.errors).toEqual([]);
        expect(fileResult.incremental).toBe(2);
        expect(
            await fs.readText(
                `${MAIN_OUT}/Contents/mods/my_mod/media/lua/sub/x.lua`,
            ),
        ).toBe('x');
        await session.stop();
    });
});

describe('BuildSession transient sources and batch summary', () => {
    let fs: MemoryFileSystem;
    let config: IProjectConfig;

    beforeEach(async () => {
        fs = new MemoryFileSystem();
        config = baseConfig();
        await seedProject(fs, config);
    });

    it('skips change events whose source vanished before the sync', async () => {
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        const result = await session.apply([
            {
                type: 'change',
                path: '/proj/my_mod/media/lua/client/mod/_init.lua.git',
            },
        ]);

        expect(result.errors).toEqual([]);
        expect(result.incremental).toBe(0);
        expect(result.ignored).toBe(1);
        await session.stop();
    });

    it('skips a vanished create and still syncs the real save afterwards', async () => {
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        const vanished = await session.apply([
            { type: 'create', path: '/proj/my_mod/media/lua/new.lua' },
        ]);
        expect(vanished.errors).toEqual([]);
        expect(vanished.ignored).toBe(1);

        await fs.writeText(`${PROJECT_DIR}/my_mod/media/lua/new.lua`, '-- new');
        const real = await session.apply([
            { type: 'create', path: '/proj/my_mod/media/lua/new.lua' },
        ]);
        expect(real.errors).toEqual([]);
        expect(real.incremental).toBe(2);
        expect(
            await fs.readText(
                `${MAIN_OUT}/Contents/mods/my_mod/media/lua/new.lua`,
            ),
        ).toBe('-- new');
        await session.stop();
    });

    it('summarizeApplyResult describes what a batch did', () => {
        expect(
            summarizeApplyResult({
                incremental: 2,
                scoped: [],
                fullRebuild: false,
                ignored: 0,
                errors: [],
            }),
        ).toBe('2 file(s) synced');
        expect(
            summarizeApplyResult({
                incremental: 0,
                scoped: [
                    { modId: 'a', variants: ['main'] },
                    { modId: 'b', variants: ['main'] },
                ],
                fullRebuild: false,
                ignored: 0,
                errors: [],
            }),
        ).toBe('re-synced mod(s): a, b');
        expect(
            summarizeApplyResult({
                incremental: 1,
                scoped: [],
                fullRebuild: true,
                ignored: 0,
                errors: [],
            }),
        ).toBe('1 file(s) synced; full rebuild');
        expect(
            summarizeApplyResult({
                incremental: 0,
                scoped: [],
                fullRebuild: false,
                ignored: 5,
                errors: [],
            }),
        ).toBe('');
    });
});

describe('BuildSession E1 ownership guard (fail-closed output mutation)', () => {
    let fs: MemoryFileSystem;
    let config: IProjectConfig;

    beforeEach(async () => {
        fs = new MemoryFileSystem();
        config = baseConfig();
        await seedProject(fs, config);
    });

    it('full rebuild fails closed on a non-empty unowned in-mod root, preserves it, and adopts once cleared', async () => {
        const { host, setConfig } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        const moved = baseConfig();
        moved.outdir = '/proj/my_mod/nested-out';
        setConfig(moved);
        await fs.writeText(
            '/proj/my_mod/nested-out/Sync Project/Contents/mods/foreign/precious.lua',
            'user data',
        );
        await fs.writeText(
            '/proj/my_mod/nested-out/Sync Project/Contents/mods/my_mod/media/lua/victim.lua',
            'victim',
        );

        const refused = await session.apply([
            { type: 'change', path: '/proj/project.json' },
        ]);
        expect(refused.errors).toHaveLength(1);
        expect(refused.errors[0]).toContain('Refusing full rebuild removeDir');
        expect(refused.errors[0]).toContain(
            '/proj/my_mod/nested-out/Sync Project',
        );
        expect(refused.fullRebuild).toBe(false);
        expect(
            await fs.readText(
                '/proj/my_mod/nested-out/Sync Project - dev_branch/Contents/mods/my_mod_dev/media/lua/shared/hello.lua',
            ),
        ).toBe('print("v1")');
        expect(
            await fs.readText(
                '/proj/my_mod/nested-out/Sync Project/Contents/mods/foreign/precious.lua',
            ),
        ).toBe('user data');
        expect(
            fs.files.has('/proj/my_mod/nested-out/Sync Project/workshop.txt'),
        ).toBe(false);
        expect(fs.files.has(`${MAIN_OUT}/workshop.txt`)).toBe(true);

        const deleteRefused = await session.apply([
            { type: 'delete', path: '/proj/my_mod/media/lua/victim.lua' },
        ]);
        expect(deleteRefused.errors).toHaveLength(1);
        expect(deleteRefused.errors[0]).toContain(
            'Refusing incremental delete',
        );
        expect(
            await fs.readText(
                '/proj/my_mod/nested-out/Sync Project/Contents/mods/my_mod/media/lua/victim.lua',
            ),
        ).toBe('victim');

        await fs.delete('/proj/my_mod/nested-out', { recursive: true });
        const adopted = await session.apply([
            { type: 'change', path: '/proj/project.json' },
        ]);
        expect(adopted.errors).toEqual([]);
        expect(adopted.fullRebuild).toBe(true);
        expect(
            await fs.readText(
                '/proj/my_mod/nested-out/Sync Project/Contents/mods/my_mod/media/lua/shared/hello.lua',
            ),
        ).toBe('print("v1")');

        const deleted = await session.apply([
            { type: 'delete', path: '/proj/my_mod/media/lua/shared/util.lua' },
        ]);
        expect(deleted.errors).toEqual([]);
        expect(deleted.incremental).toBe(2);
        expect(
            fs.files.has(
                '/proj/my_mod/nested-out/Sync Project/Contents/mods/my_mod/media/lua/shared/util.lua',
            ),
        ).toBe(false);
        await session.stop();
    });

    it('hidden dot entries defeat the empty-destination check', async () => {
        const { host, setConfig } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        const moved = baseConfig();
        moved.outdir = '/proj/my_mod/dot-out';
        setConfig(moved);
        await fs.writeText(
            '/proj/my_mod/dot-out/Sync Project/.git/config',
            'git',
        );
        await fs.writeText('/proj/my_mod/dot-out/Sync Project/.hidden', 'h');

        const result = await session.apply([
            { type: 'change', path: '/proj/project.json' },
        ]);
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toContain('/proj/my_mod/dot-out/Sync Project');
        expect(
            await fs.readText('/proj/my_mod/dot-out/Sync Project/.git/config'),
        ).toBe('git');
        expect(
            await fs.readText('/proj/my_mod/dot-out/Sync Project/.hidden'),
        ).toBe('h');
        await session.stop();
    });

    it('scoped rebuild fails closed on a foreign mod folder at an unowned root', async () => {
        const { host, setConfig } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        const moved = baseConfig();
        moved.outdir = '/proj/my_mod/scoped-out';
        setConfig(moved);
        await fs.writeText(
            '/proj/my_mod/scoped-out/Sync Project/Contents/mods/my_mod/keepme.lua',
            'user',
        );

        const result = await session.apply([
            { type: 'change', path: '/proj/my_mod/mod.info' },
        ]);
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toContain('Refusing scoped rebuild removeDir');
        expect(result.errors[0]).toContain(
            '/proj/my_mod/scoped-out/Sync Project/Contents/mods/my_mod',
        );
        expect(result.scoped).toEqual([
            { modId: 'my_mod', variants: ['main', 'development'] },
        ]);
        expect(
            await fs.readText(
                '/proj/my_mod/scoped-out/Sync Project/Contents/mods/my_mod/keepme.lua',
            ),
        ).toBe('user');
        expect(
            fs.files.has(
                '/proj/my_mod/scoped-out/Sync Project/Contents/mods/my_mod/mod.info',
            ),
        ).toBe(false);
        expect(
            await fs.readText(
                '/proj/my_mod/scoped-out/Sync Project - dev_branch/Contents/mods/my_mod_dev/media/lua/shared/hello.lua',
            ),
        ).toBe('print("v1")');
        await session.stop();
    });

    it('start() adopts a non-empty out-of-mod destination — the committed behavior DEC-2=c preserves', async () => {
        await fs.writeText(
            `${MAIN_OUT}/Contents/mods/foreign/precious.lua`,
            'user data',
        );
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();
        expect(fs.files.has(`${MAIN_OUT}/workshop.txt`)).toBe(true);
        expect(
            fs.files.has(`${MAIN_OUT}/Contents/mods/foreign/precious.lua`),
        ).toBe(false);
        const second = new BuildSession(host);
        await second.start();
        expect(fs.files.has(`${MAIN_OUT}/workshop.txt`)).toBe(true);
        await second.stop();
    });

    it('start() refuses per variant regardless of iteration order — a foreign in-mod dev-only root is preserved too', async () => {
        const case6 = baseConfig();
        case6.outdir = '/proj/my_mod/nested';
        await fs.writeText(
            '/proj/my_mod/nested/Sync Project - dev_branch/Contents/mods/foreign/keep.lua',
            'user data',
        );
        const { host, setConfig } = createHost(fs, config);
        setConfig(case6);
        const session = new BuildSession(host);
        await expect(session.start()).rejects.toThrow(
            /Refusing full rebuild removeDir/,
        );
        expect(
            await fs.readText(
                '/proj/my_mod/nested/Sync Project - dev_branch/Contents/mods/foreign/keep.lua',
            ),
        ).toBe('user data');
        expect(
            fs.files.has(
                '/proj/my_mod/nested/Sync Project - dev_branch/workshop.txt',
            ),
        ).toBe(false);
        expect(
            fs.files.has('/proj/my_mod/nested/Sync Project/workshop.txt'),
        ).toBe(true);
    });

    it('after a refused adoption, later incremental writes cannot overwrite foreign in-mod content', async () => {
        const { host, setConfig } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        const moved = baseConfig();
        moved.outdir = '/proj/my_mod/nested-out';
        setConfig(moved);
        await fs.writeText(
            '/proj/my_mod/nested-out/Sync Project/Contents/mods/my_mod/media/lua/shared/hello.lua',
            'foreign bytes',
        );
        const refused = await session.apply([
            { type: 'change', path: '/proj/project.json' },
        ]);
        expect(refused.errors).toHaveLength(1);

        await fs.writeText(
            `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`,
            'print("v2")',
        );
        const write = await session.apply([
            {
                type: 'change',
                path: '/proj/my_mod/media/lua/shared/hello.lua',
            },
        ]);
        expect(write.errors).toHaveLength(1);
        expect(write.errors[0]).toContain('Refusing incremental write');
        expect(write.errors[0]).toContain(
            '/proj/my_mod/nested-out/Sync Project',
        );
        expect(
            await fs.readText(
                '/proj/my_mod/nested-out/Sync Project/Contents/mods/my_mod/media/lua/shared/hello.lua',
            ),
        ).toBe('foreign bytes');
        await session.stop();
    });

    it('workshop-text and preview writes and deletes respect the ownership boundary', async () => {
        const { host, setConfig } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        const moved = baseConfig();
        moved.outdir = '/proj/my_mod/nested-out';
        setConfig(moved);
        await fs.writeText(
            '/proj/my_mod/nested-out/Sync Project/workshop.txt',
            'user text',
        );
        const refused = await session.apply([
            { type: 'change', path: '/proj/project.json' },
        ]);
        expect(refused.errors).toHaveLength(1);

        await fs.writeText(
            `${PROJECT_DIR}/workshop/description.txt`,
            'brand new line',
        );
        const textResult = await session.apply([
            { type: 'change', path: '/proj/workshop/description.txt' },
        ]);
        expect(textResult.errors).toHaveLength(1);
        expect(textResult.errors[0]).toContain('Refusing workshop.txt rewrite');
        expect(
            await fs.readText(
                '/proj/my_mod/nested-out/Sync Project/workshop.txt',
            ),
        ).toBe('user text');
        expect(
            await fs.readText(
                '/proj/my_mod/nested-out/Sync Project - dev_branch/workshop.txt',
            ),
        ).toContain('brand new line');

        await fs.writeText(`${PROJECT_DIR}/workshop/preview.png`, 'PNGDATA');
        const previewResult = await session.apply([
            { type: 'change', path: '/proj/workshop/preview.png' },
        ]);
        expect(previewResult.errors).toHaveLength(1);
        expect(previewResult.errors[0]).toContain('Refusing preview.png copy');
        expect(
            fs.files.has('/proj/my_mod/nested-out/Sync Project/preview.png'),
        ).toBe(false);
        expect(
            fs.files.has(
                '/proj/my_mod/nested-out/Sync Project - dev_branch/preview.png',
            ),
        ).toBe(true);

        await fs.writeText(
            '/proj/my_mod/nested-out/Sync Project/preview.png',
            'user image',
        );
        await fs.delete(`${PROJECT_DIR}/workshop/preview.png`);
        const deleteResult = await session.apply([
            { type: 'delete', path: '/proj/workshop/preview.png' },
        ]);
        expect(deleteResult.errors).toHaveLength(1);
        expect(deleteResult.errors[0]).toContain('Refusing preview.png delete');
        expect(
            await fs.readText(
                '/proj/my_mod/nested-out/Sync Project/preview.png',
            ),
        ).toBe('user image');
        expect(
            fs.files.has(
                '/proj/my_mod/nested-out/Sync Project - dev_branch/preview.png',
            ),
        ).toBe(false);
        await session.stop();
    });
});

describe('BuildSession rebuilds a vanished output root', () => {
    let fs: MemoryFileSystem;
    let config: IProjectConfig;

    beforeEach(async () => {
        fs = new MemoryFileSystem();
        config = baseConfig();
        await seedProject(fs, config);
    });

    const HELLO_LUA = `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`;
    const LUA_CHANGE: FileDelta[] = [{ type: 'change', path: HELLO_LUA }];
    const MAIN_HELLO = `${MAIN_OUT}/Contents/mods/my_mod/media/lua/shared/hello.lua`;
    const DEV_HELLO = `${DEV_OUT}/Contents/mods/my_mod_dev/media/lua/shared/hello.lua`;

    function outputKeys(root: string): string[] {
        return [...fs.files.keys()]
            .filter((key) => key.startsWith(`${root}/`))
            .sort();
    }

    it('rebuilds a vanished claimed variant root before applying incremental deltas', async () => {
        const { host, logs } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();
        await fs.delete(MAIN_OUT, { recursive: true });
        await fs.writeText(
            `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`,
            'print("v2")',
        );

        const result = await session.apply([
            { type: 'change', path: '/proj/my_mod/media/lua/shared/hello.lua' },
        ]);

        expect(result.errors).toEqual([]);
        expect(result.fullRebuild).toBe(true);
        expect(result.incremental).toBe(2);
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).toContain(
            'id=12345',
        );
        expect(
            await fs.readText(`${MAIN_OUT}/Contents/mods/my_mod/mod.info`),
        ).toContain('id=my_mod');
        expect(
            await fs.readText(
                `${MAIN_OUT}/Contents/mods/my_mod/media/lua/shared/hello.lua`,
            ),
        ).toBe('print("v2")');
        expect(
            await fs.readText(
                `${MAIN_OUT}/Contents/mods/my_mod/media/lua/shared/util.lua`,
            ),
        ).toBe('print("util")');
        expect(
            logs.filter(
                (line) =>
                    line.startsWith('info:') && line.includes(`'${MAIN_OUT}'`),
            ),
        ).toHaveLength(1);
        await session.stop();
    });

    it('rebuilds a vanished claimed variant root before a scoped rebuild', async () => {
        await fs.writeText(
            `${PROJECT_DIR}/my_mod/mod.info`,
            'id=my_mod\nname=My Mod\n',
        );
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();
        await fs.delete(MAIN_OUT, { recursive: true });
        await fs.writeText(
            `${PROJECT_DIR}/my_mod/mod.info`,
            'id=my_mod\nname=Renamed Mod\n',
        );

        const result = await session.apply([
            { type: 'change', path: '/proj/my_mod/mod.info' },
        ]);

        expect(result.errors).toEqual([]);
        expect(result.fullRebuild).toBe(true);
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).toContain(
            'id=12345',
        );
        expect(
            await fs.readText(`${MAIN_OUT}/Contents/template-file.txt`),
        ).toBe('template');
        expect(
            await fs.readText(`${MAIN_OUT}/Contents/mods/my_mod/mod.info`),
        ).toContain('name=Renamed Mod');
        expect(result.scoped).toEqual([
            { modId: 'my_mod', variants: ['main', 'development'] },
        ]);
        await session.stop();
    });

    it('ignores remembered roots that are not current variants', async () => {
        const { host, setConfig } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        const moved = baseConfig();
        moved.outdir = '/moved';
        setConfig(moved);
        const relocated = await session.apply([
            { type: 'change', path: '/proj/project.json' },
        ]);
        expect(relocated.errors).toEqual([]);
        await fs.delete(OUT_DIR, { recursive: true });
        await fs.writeText(
            `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`,
            'print("v2")',
        );

        const result = await session.apply([
            { type: 'change', path: '/proj/my_mod/media/lua/shared/hello.lua' },
        ]);

        expect(result.errors).toEqual([]);
        expect(result.fullRebuild).toBe(false);
        expect(result.incremental).toBe(2);
        expect(
            await fs.readText(
                '/moved/Sync Project/Contents/mods/my_mod/media/lua/shared/hello.lua',
            ),
        ).toBe('print("v2")');
        expect(
            await fs.readText(
                '/moved/Sync Project - dev_branch/Contents/mods/my_mod_dev/media/lua/shared/hello.lua',
            ),
        ).toBe('print("v2")');
        await session.stop();
    });

    it('does not rebuild when the root probe fails for a reason other than not-found', async () => {
        let failStat = false;
        const failingFs: ProjectFileSystem = Object.create(fs);
        failingFs.stat = async (uri: string) => {
            if (failStat && uri === MAIN_OUT) {
                throw Object.assign(
                    new Error(`EACCES: permission denied, stat '${uri}'`),
                    { code: 'EACCES' },
                );
            }
            return fs.stat(uri);
        };
        const { host } = createHost(failingFs, config);
        const session = new BuildSession(host);
        await session.start();
        await fs.delete(MAIN_OUT, { recursive: true });
        await fs.delete(DEV_OUT, { recursive: true });
        await fs.writeText(
            `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`,
            'print("v2")',
        );
        failStat = true;

        const result = await session.apply([
            { type: 'change', path: '/proj/my_mod/media/lua/shared/hello.lua' },
        ]);

        failStat = false;
        expect(result.errors).toEqual([]);
        expect(result.fullRebuild).toBe(false);
        expect(result.incremental).toBe(2);
        expect(
            await fs.readText(
                `${MAIN_OUT}/Contents/mods/my_mod/media/lua/shared/hello.lua`,
            ),
        ).toBe('print("v2")');
        expect(
            await fs.readText(
                `${DEV_OUT}/Contents/mods/my_mod_dev/media/lua/shared/hello.lua`,
            ),
        ).toBe('print("v2")');
        expect(fs.files.has(`${MAIN_OUT}/workshop.txt`)).toBe(false);
        expect(fs.files.has(`${DEV_OUT}/workshop.txt`)).toBe(false);
        await session.stop();
    });

    it('rebuilds a vanished claimed variant root before a workshop.txt rewrite or a preview copy', async () => {
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();

        await fs.delete(MAIN_OUT, { recursive: true });
        await fs.writeText(
            `${PROJECT_DIR}/workshop/description.txt`,
            'brand new line',
        );
        const text = await session.apply([
            { type: 'create', path: '/proj/workshop/description.txt' },
        ]);
        expect(text.errors).toEqual([]);
        expect(text.fullRebuild).toBe(true);
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).toContain(
            'description=brand new line',
        );
        expect(
            await fs.readText(`${MAIN_OUT}/Contents/template-file.txt`),
        ).toBe('template');

        await fs.delete(MAIN_OUT, { recursive: true });
        await fs.writeText(`${PROJECT_DIR}/workshop/preview.png`, 'PNGDATA');
        const preview = await session.apply([
            { type: 'create', path: '/proj/workshop/preview.png' },
        ]);
        expect(preview.errors).toEqual([]);
        expect(preview.fullRebuild).toBe(true);
        expect(await fs.readText(`${MAIN_OUT}/preview.png`)).toBe('PNGDATA');
        expect(
            await fs.readText(`${MAIN_OUT}/Contents/mods/my_mod/mod.info`),
        ).toContain('id=my_mod');
        await session.stop();
    });

    it('ignores a variant root the session never built', async () => {
        config.mods.my_mod = {
            name: 'My Mod',
            description: 'A mod.',
            build: { devOnly: true },
        } as never;
        const { host } = createHost(fs, config);
        const session = new BuildSession(host);
        await session.start();
        expect(fs.files.has(`${MAIN_OUT}/workshop.txt`)).toBe(false);
        expect(fs.files.has(`${DEV_OUT}/workshop.txt`)).toBe(true);

        await fs.writeText(
            `${PROJECT_DIR}/my_mod/media/lua/shared/hello.lua`,
            'print("v2")',
        );
        const result = await session.apply([
            { type: 'change', path: '/proj/my_mod/media/lua/shared/hello.lua' },
        ]);

        expect(result.errors).toEqual([]);
        expect(result.fullRebuild).toBe(false);
        expect(result.incremental).toBe(1);
        expect(
            await fs.readText(
                `${DEV_OUT}/Contents/mods/my_mod_dev/media/lua/shared/hello.lua`,
            ),
        ).toBe('print("v2")');
        expect(fs.files.has(`${MAIN_OUT}/workshop.txt`)).toBe(false);
        await session.stop();
    });

    it('does not probe the variant roots for a batch that has nothing to write', async () => {
        config.mods.dev_mod = {
            name: 'Dev',
            description: 'd',
            build: { devOnly: true },
        } as never;
        await fs.writeText(`${PROJECT_DIR}/dev_mod/media/lua/d.lua`, 'dev');
        const probed: string[] = [];
        const probingFs: ProjectFileSystem = Object.create(fs);
        probingFs.stat = async (uri: string) => {
            if (uri === MAIN_OUT) {
                probed.push(uri);
            }
            return fs.stat(uri);
        };
        const { host } = createHost(probingFs, config);
        const session = new BuildSession(host);
        await session.start(['main']);
        await fs.delete(MAIN_OUT, { recursive: true });
        probed.length = 0;

        for (const deltas of [
            [],
            [{ type: 'change', path: '/proj/.vscode/settings.json' }],
            [{ type: 'change', path: '/proj/dev_mod/media/lua/d.lua' }],
            [{ type: 'change', path: '/proj/dev_mod/mod.info' }],
        ] as FileDelta[][]) {
            const result = await session.apply(deltas);
            expect(result.errors).toEqual([]);
            expect(result.fullRebuild).toBe(false);
        }
        expect(probed).toEqual([]);
        expect(fs.files.has(`${MAIN_OUT}/workshop.txt`)).toBe(false);

        const healed = await session.apply([
            { type: 'change', path: '/proj/my_mod/media/lua/shared/hello.lua' },
        ]);
        expect(healed.errors).toEqual([]);
        expect(healed.fullRebuild).toBe(true);
        expect(probed).toEqual([MAIN_OUT]);
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).toContain(
            'id=12345',
        );
        await session.stop();
    });

    it('does not apply the batch when the rebuild fails before the root exists, and rebuilds on the next save', async () => {
        let failFetch = false;
        const { host } = createHost(fs, config);
        const failingHost: BuildSessionHost = {
            ...host,
            getPlanInput: async () => {
                if (failFetch) {
                    return Promise.reject(new Error('plan input unreadable'));
                }
                return host.getPlanInput();
            },
        };
        const session = new BuildSession(failingHost);
        await session.start();
        await fs.delete(MAIN_OUT, { recursive: true });
        await fs.writeText(HELLO_LUA, 'print("v2")');
        failFetch = true;

        const first = await session.apply(LUA_CHANGE);
        failFetch = false;

        expect(first).toEqual({
            incremental: 0,
            scoped: [],
            fullRebuild: false,
            ignored: 0,
            errors: ['plan input unreadable'],
        });
        expect(outputKeys(MAIN_OUT)).toEqual([]);

        const second = await session.apply(LUA_CHANGE);

        expect(second.errors).toEqual([]);
        expect(second.fullRebuild).toBe(true);
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).toContain(
            'id=12345',
        );
        expect(await fs.readText(MAIN_HELLO)).toBe('print("v2")');
        expect(await fs.readText(DEV_HELLO)).toBe('print("v2")');
        await session.stop();
    });

    it('does not apply the batch when the rebuild fails midway, and rebuilds again although the root exists', async () => {
        let lockWorkshopTxt = false;
        const writes: string[] = [];
        const failingFs: ProjectFileSystem = Object.create(fs);
        failingFs.write = async (uri: string, data: Uint8Array) => {
            writes.push(uri);
            if (lockWorkshopTxt && uri === `${MAIN_OUT}/workshop.txt`) {
                throw Object.assign(new Error('EBUSY: resource busy, write'), {
                    code: 'EBUSY',
                });
            }
            return fs.write(uri, data);
        };
        const { host, logs } = createHost(failingFs, config);
        const session = new BuildSession(host);
        await session.start();
        await fs.delete(MAIN_OUT, { recursive: true });
        await fs.writeText(HELLO_LUA, 'print("v2")');
        lockWorkshopTxt = true;

        for (let attempt = 0; attempt < 2; attempt += 1) {
            writes.length = 0;
            logs.length = 0;
            const failed = await session.apply(LUA_CHANGE);

            expect(failed.incremental).toBe(0);
            expect(failed.fullRebuild).toBe(false);
            expect(failed.errors).toHaveLength(1);
            expect(failed.errors[0]).toContain('EBUSY');
            expect(
                logs.filter(
                    (line) =>
                        line.startsWith('info:') &&
                        line.includes(`'${MAIN_OUT}'`),
                ),
            ).toHaveLength(1);
            expect(fs.files.has(`${MAIN_OUT}/Contents/template-file.txt`)).toBe(
                true,
            );
            expect(fs.files.has(`${MAIN_OUT}/workshop.txt`)).toBe(false);
            expect(
                writes.filter((uri) => uri === MAIN_HELLO || uri === DEV_HELLO),
            ).toEqual([MAIN_HELLO, DEV_HELLO]);
        }

        lockWorkshopTxt = false;
        const healed = await session.apply(LUA_CHANGE);

        expect(healed.errors).toEqual([]);
        expect(healed.fullRebuild).toBe(true);
        expect(healed.incremental).toBe(2);
        expect(await fs.readText(`${MAIN_OUT}/workshop.txt`)).toContain(
            'id=12345',
        );
        expect(await fs.readText(MAIN_HELLO)).toBe('print("v2")');
        expect(await fs.readText(DEV_HELLO)).toBe('print("v2")');
        await session.stop();
    });

    it('stops rebuilding once a heal has succeeded, on the first try or on a retry', async () => {
        let failFetch = false;
        const { host } = createHost(fs, config);
        const failingHost: BuildSessionHost = {
            ...host,
            getPlanInput: async () => {
                if (failFetch) {
                    return Promise.reject(new Error('plan input unreadable'));
                }
                return host.getPlanInput();
            },
        };
        const session = new BuildSession(failingHost);
        await session.start();
        const plainSave = {
            incremental: 2,
            scoped: [],
            fullRebuild: false,
            ignored: 0,
            errors: [],
        };

        await fs.delete(MAIN_OUT, { recursive: true });
        expect((await session.apply(LUA_CHANGE)).fullRebuild).toBe(true);
        await fs.writeText(HELLO_LUA, 'print("v3")');
        expect(await session.apply(LUA_CHANGE)).toEqual(plainSave);
        expect(await fs.readText(MAIN_HELLO)).toBe('print("v3")');

        await fs.delete(MAIN_OUT, { recursive: true });
        failFetch = true;
        await session.apply(LUA_CHANGE);
        failFetch = false;
        expect((await session.apply(LUA_CHANGE)).fullRebuild).toBe(true);
        await fs.writeText(HELLO_LUA, 'print("v4")');
        expect(await session.apply(LUA_CHANGE)).toEqual(plainSave);
        expect(await fs.readText(MAIN_HELLO)).toBe('print("v4")');
        await session.stop();
    });

    it('rebuilds over a half item in an in-mod root on the next save', async () => {
        config.outdir = '/proj/my_mod/nested-out';
        const mainRoot = '/proj/my_mod/nested-out/Sync Project';
        const devRoot = `${mainRoot} - dev_branch`;
        const mainHello = `${mainRoot}/Contents/mods/my_mod/media/lua/shared/hello.lua`;
        const devHello = `${devRoot}/Contents/mods/my_mod_dev/media/lua/shared/hello.lua`;
        let lockWorkshopTxt = false;
        const events: string[] = [];
        const failingFs: ProjectFileSystem = Object.create(fs);
        failingFs.write = async (uri: string, data: Uint8Array) => {
            events.push(`write ${uri}`);
            if (lockWorkshopTxt && uri === `${mainRoot}/workshop.txt`) {
                throw Object.assign(new Error('EBUSY: resource busy, write'), {
                    code: 'EBUSY',
                });
            }
            return fs.write(uri, data);
        };
        failingFs.delete = async (uri: string, options?: DeleteOptions) => {
            events.push(`delete ${uri}`);
            return fs.delete(uri, options);
        };
        const { host, logs } = createHost(failingFs, config);
        const session = new BuildSession(host);
        await session.start();
        // The outdir is inside the mod's source folder, so every rebuild also
        // copies what already lies there under its own mod copy. The item's own
        // files are the ones not below that second `nested-out`.
        const ownFiles = (): string[] =>
            outputKeys(mainRoot).filter(
                (key) => !key.slice(mainRoot.length).includes('/nested-out/'),
            );
        const wholeItem = [
            `${mainRoot}/.pzstudio-output.json`,
            `${mainRoot}/Contents/mods/my_mod/media/lua/shared/hello.lua`,
            `${mainRoot}/Contents/mods/my_mod/media/lua/shared/util.lua`,
            `${mainRoot}/Contents/mods/my_mod/mod.info`,
            `${mainRoot}/Contents/template-file.txt`,
            `${mainRoot}/workshop.txt`,
        ];
        expect(ownFiles()).toEqual(wholeItem);
        events.length = 0;
        await fs.delete(mainRoot, { recursive: true });
        await fs.writeText(HELLO_LUA, 'print("v2")');
        lockWorkshopTxt = true;

        const first = await session.apply(LUA_CHANGE);
        lockWorkshopTxt = false;

        expect(first.incremental).toBe(0);
        expect(first.fullRebuild).toBe(false);
        expect(first.errors).toHaveLength(1);
        expect(first.errors[0]).toContain('EBUSY');
        expect(fs.files.has(`${mainRoot}/Contents/template-file.txt`)).toBe(
            true,
        );
        expect(fs.files.has(`${mainRoot}/workshop.txt`)).toBe(false);
        expect(
            events.filter(
                (entry) =>
                    entry === `write ${mainHello}` ||
                    entry === `write ${devHello}`,
            ),
        ).toEqual([`write ${mainHello}`, `write ${devHello}`]);

        events.length = 0;
        logs.length = 0;
        await fs.writeText(HELLO_LUA, 'print("v3")');
        const retry = await session.apply(LUA_CHANGE);

        expect(retry).toEqual({
            incremental: 2,
            scoped: [],
            fullRebuild: true,
            ignored: 0,
            errors: [],
        });
        expect(ownFiles()).toEqual(wholeItem);
        expect(await fs.readText(`${mainRoot}/workshop.txt`)).toContain(
            'id=12345',
        );
        expect(await fs.readText(mainHello)).toBe('print("v3")');
        expect(await fs.readText(devHello)).toBe('print("v3")');
        expect(
            logs.filter(
                (line) =>
                    line.startsWith('info:') && line.includes(`'${mainRoot}'`),
            ),
        ).toEqual([
            `info:- The output folder '${mainRoot}' was not rebuilt completely last time — running a full rebuild before applying the change.`,
        ]);
        const halfItemRemoved = events.indexOf(`delete ${mainRoot}`);
        expect(halfItemRemoved).toBeGreaterThan(-1);
        expect(events.indexOf(`write ${mainHello}`)).toBeGreaterThan(
            halfItemRemoved,
        );
        await session.stop();
    });

    it('retries the roots the failed rebuild targeted, not the ones known before it', async () => {
        const movedRoot = '/moved/Sync Project';
        const movedHello = `${movedRoot}/Contents/mods/my_mod/media/lua/shared/hello.lua`;
        let lockWorkshopTxt = false;
        const failingFs: ProjectFileSystem = Object.create(fs);
        failingFs.write = async (uri: string, data: Uint8Array) => {
            if (lockWorkshopTxt && uri === `${movedRoot}/workshop.txt`) {
                throw Object.assign(new Error('EBUSY: resource busy, write'), {
                    code: 'EBUSY',
                });
            }
            return fs.write(uri, data);
        };
        const { host, logs, setConfig } = createHost(failingFs, config);
        const session = new BuildSession(host);
        await session.start();
        await fs.delete(MAIN_OUT, { recursive: true });
        await fs.writeText(HELLO_LUA, 'print("v2")');
        // project.json has changed on disk, but its own delta has not reached
        // the session yet: only the rebuild's fresh plan input sees the outdir.
        setConfig({ ...config, outdir: '/moved' });
        lockWorkshopTxt = true;

        const first = await session.apply(LUA_CHANGE);
        lockWorkshopTxt = false;

        expect(first.incremental).toBe(0);
        expect(first.fullRebuild).toBe(false);
        expect(first.errors).toHaveLength(1);
        expect(first.errors[0]).toContain('EBUSY');
        expect(fs.files.has(`${movedRoot}/workshop.txt`)).toBe(false);

        logs.length = 0;
        await fs.writeText(HELLO_LUA, 'print("v3")');
        const retry = await session.apply(LUA_CHANGE);

        expect(retry.errors).toEqual([]);
        expect(retry.fullRebuild).toBe(true);
        expect(logs).toContain(
            `info:- The output folder '${movedRoot}' was not rebuilt completely last time — running a full rebuild before applying the change.`,
        );
        expect(await fs.readText(`${movedRoot}/workshop.txt`)).toContain(
            'id=12345',
        );
        expect(await fs.readText(movedHello)).toBe('print("v3")');
        await session.stop();
    });
});
