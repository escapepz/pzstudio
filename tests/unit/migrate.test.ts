import { describe, it, expect, vi, beforeEach } from 'vitest';
import { join } from 'path';
import fs from 'fs';
import { migrateCmd } from '../../packages/cli/src/lib/commands/migrate';
import * as logger from '../../packages/cli/src/lib/logger';
import { hasFlag } from '../../packages/cli/src/lib/args';
import {
    findProjectDir,
    generateModInfoText,
    resolveModInfoTargets,
    updateProjectConfig,
} from '../../packages/cli/src/lib/helper';
import {
    getConfigPath,
    writeGlobalConfig,
} from '../../packages/cli/src/lib/templateManager';
import {
    PROJECT_SCHEMA_VERSION,
    ValidationContext,
    validateProject,
} from '../../packages/core/src/index';

vi.mock('fs');
vi.mock('../../packages/cli/src/lib/logger');
vi.mock('../../packages/cli/src/lib/templateManager');
vi.mock('../../packages/cli/src/lib/args', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('../../packages/cli/src/lib/args')
    >()),
    hasFlag: vi.fn(),
}));
vi.mock('../../packages/cli/src/lib/helper', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('../../packages/cli/src/lib/helper')
    >()),
    findProjectDir: vi.fn(),
    resolveModInfoTargets: vi.fn(),
    updateProjectConfig: vi.fn(),
}));

const CONFIG_PATH = '/pz/config.json';
const PROJECT_PATH = join('/proj', 'project.json');

function mockFiles(files: Record<string, string>, existing: string[]) {
    const existingSuffixes = existing.map((suffix) =>
        suffix.replace(/\\/g, '/'),
    );
    vi.mocked(fs.existsSync).mockImplementation((p: any) => {
        const normalized = String(p).replace(/\\/g, '/');
        return existingSuffixes.some((suffix) => normalized.endsWith(suffix));
    });
    vi.mocked(fs.readFileSync).mockImplementation(((p: any) => {
        const normalized = String(p).replace(/\\/g, '/');
        const match = Object.entries(files).find(([suffix]) =>
            normalized.endsWith(suffix),
        );
        if (!match) throw new Error(`Unexpected read: ${normalized}`);
        return match[1];
    }) as any);
}

describe('migrateCmd', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(hasFlag).mockReturnValue(false as any);
        vi.mocked(findProjectDir).mockReturnValue('/proj' as any);
        vi.mocked(getConfigPath).mockReturnValue(CONFIG_PATH as any);
        vi.mocked(writeGlobalConfig).mockReturnValue(undefined as any);
        vi.mocked(updateProjectConfig).mockReturnValue(undefined as any);
        vi.mocked(resolveModInfoTargets).mockReturnValue([] as any);
    });

    describe('config.json migration', () => {
        it('should upgrade a legacy config and write it', async () => {
            mockFiles({ 'config.json': '{}' }, [CONFIG_PATH]);

            await migrateCmd();

            expect(writeGlobalConfig).toHaveBeenCalledTimes(1);
            const upgraded = vi.mocked(writeGlobalConfig).mock
                .calls[0][0] as any;
            expect(upgraded.useSymlinks).toBe(true);
            expect(upgraded.templates).toBeDefined();
            expect(upgraded.outdir).toBeDefined();
        });

        it('should treat an empty config.json as an empty object', async () => {
            mockFiles({ 'config.json': '' }, [CONFIG_PATH]);

            await migrateCmd();

            expect(writeGlobalConfig).toHaveBeenCalledTimes(1);
        });

        it('should leave an up-to-date config untouched', async () => {
            mockFiles(
                {
                    'config.json': JSON.stringify({
                        useSymlinks: true,
                        templates: { project: 'user/repo' },
                        outdir: '/games',
                    }),
                },
                [CONFIG_PATH],
            );

            await migrateCmd();

            expect(writeGlobalConfig).not.toHaveBeenCalled();
        });

        it('should fail with a friendly error on corrupt JSON', async () => {
            mockFiles({ 'config.json': '{invalid' }, [CONFIG_PATH]);

            await expect(migrateCmd()).rejects.toThrow(
                /Failed to parse '.*config\.json'[\s\S]*run 'pzstudio migrate' again/,
            );
        });
    });

    describe('project.json migration', () => {
        it('should upgrade legacy root fields into the workshop section', async () => {
            mockFiles(
                {
                    'config.json': JSON.stringify({
                        useSymlinks: true,
                        templates: {},
                        outdir: '/games',
                    }),
                    'project.json': JSON.stringify({
                        id: 'm1',
                        title: 'T',
                        authors: ['a'],
                        mods: { m1: { name: 'M' } },
                    }),
                },
                [CONFIG_PATH, PROJECT_PATH],
            );

            await migrateCmd();

            expect(updateProjectConfig).toHaveBeenCalledTimes(1);
            const [path, upgraded, overwrite] = vi.mocked(updateProjectConfig)
                .mock.calls[0] as any[];
            expect(path).toBe(PROJECT_PATH);
            expect(overwrite).toBe(true);
            expect(upgraded.workshop.id).toBe('m1');
            expect(upgraded.workshop.title).toBe('T');
            expect(upgraded.id).toBeUndefined();
            expect(upgraded.title).toBeUndefined();
            expect(upgraded.authors).toBeUndefined();
            expect(upgraded.mods.m1.author).toBe('a');
            expect(upgraded.excludes).toEqual([]);
        });

        it('should announce a moved root authors value on stderr (d16-B2)', async () => {
            mockFiles(
                {
                    'config.json': JSON.stringify({
                        useSymlinks: true,
                        templates: {},
                        outdir: '/games',
                    }),
                    'project.json': JSON.stringify({
                        title: 'T',
                        authors: ['OldAuthor', 'SecondAuthor'],
                        mods: { m1: { name: 'M' } },
                    }),
                },
                [CONFIG_PATH, PROJECT_PATH],
            );

            await migrateCmd();

            expect(logger.info).toHaveBeenCalledWith(
                "- moved root authors to mod 'm1'",
            );
        });

        it('should KEEP root authors when the project has multiple mods (d16-B2 no-data-loss)', async () => {
            const authors = ['OldAuthor', 'SecondAuthor'];
            mockFiles(
                {
                    'config.json': JSON.stringify({
                        useSymlinks: true,
                        templates: {},
                        outdir: '/games',
                    }),
                    'project.json': JSON.stringify({
                        title: 'T',
                        authors,
                        mods: {
                            m1: { name: 'M1' },
                            m2: { name: 'M2' },
                        },
                    }),
                },
                [CONFIG_PATH, PROJECT_PATH],
            );

            await migrateCmd();

            expect(updateProjectConfig).toHaveBeenCalledTimes(1);
            const [, upgraded] = vi.mocked(updateProjectConfig).mock
                .calls[0] as any[];
            expect(upgraded.authors).toEqual(['OldAuthor', 'SecondAuthor']);
            expect(upgraded.mods.m1.author).toBeUndefined();
            expect(upgraded.mods.m2.author).toBeUndefined();
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringContaining('kept deprecated root "authors"'),
            );
        });

        it('should KEEP root authors when the only mod already has an author (no clobber)', async () => {
            mockFiles(
                {
                    'config.json': JSON.stringify({
                        useSymlinks: true,
                        templates: {},
                        outdir: '/games',
                    }),
                    'project.json': JSON.stringify({
                        title: 'T',
                        authors: ['RootAuthor'],
                        mods: { m1: { name: 'M', author: 'Existing' } },
                    }),
                },
                [CONFIG_PATH, PROJECT_PATH],
            );

            await migrateCmd();

            const [, upgraded] = vi.mocked(updateProjectConfig).mock
                .calls[0] as any[];
            expect(upgraded.authors).toEqual(['RootAuthor']);
            expect(upgraded.mods.m1.author).toBe('Existing');
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringContaining('kept deprecated root "authors"'),
            );
        });

        it('should report when no project.json exists', async () => {
            mockFiles(
                {
                    'config.json': JSON.stringify({
                        useSymlinks: true,
                        templates: {},
                        outdir: '/games',
                    }),
                },
                [CONFIG_PATH],
            );

            await migrateCmd();

            expect(updateProjectConfig).not.toHaveBeenCalled();
        });
    });

    describe('migrated output self-validation (d16-F1)', () => {
        const upToDateConfig = JSON.stringify({
            useSymlinks: true,
            templates: {},
            outdir: '/games',
        });

        it('warns exactly once naming the id field when the migrated output fails validation (d16-F1)', async () => {
            mockFiles(
                {
                    'config.json': upToDateConfig,
                    'project.json': JSON.stringify({
                        id: 'ground_rest_legacy_slug',
                        title: 'Ground Rest',
                        workshop: { visibility: 'public', tags: ['Map'] },
                        mods: {
                            ground_rest_legacy_slug: {
                                name: 'Ground Rest',
                                description: 'A bridge map.',
                            },
                        },
                    }),
                },
                [CONFIG_PATH, PROJECT_PATH],
            );

            await migrateCmd();
            expect(updateProjectConfig).toHaveBeenCalledTimes(1);

            expect(logger.warn).toHaveBeenCalledTimes(1);
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringContaining('workshop.id'),
            );
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringContaining('must be a number'),
            );
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringContaining('Edit project.json manually'),
            );
        });

        it('adds no extra output when the migrated output validates (d16-F1)', async () => {
            mockFiles(
                {
                    'config.json': upToDateConfig,
                    'project.json': JSON.stringify({
                        id: 12345,
                        title: 'Ground Rest',
                        workshop: { visibility: 'public', tags: ['Map'] },
                        mods: {
                            m1: {
                                name: 'Ground Rest',
                                description: 'A bridge map.',
                            },
                        },
                    }),
                },
                [CONFIG_PATH, PROJECT_PATH],
            );

            await migrateCmd();

            expect(updateProjectConfig).toHaveBeenCalledTimes(1);
            expect(logger.warn).not.toHaveBeenCalled();
        });
    });

    describe('mod.info sync', () => {
        const upToDateConfig = JSON.stringify({
            useSymlinks: true,
            templates: {},
            outdir: '/games',
        });
        const project = {
            workshop: { title: 'T' },
            mods: {
                m1: { name: 'Old Name', description: 'Existing' },
            },
            excludes: [],
        };
        const modInfo =
            'name=New Name\nid=m1\ndescription=New Desc\nauthor=Someone';

        beforeEach(() => {
            mockFiles(
                {
                    'config.json': upToDateConfig,
                    'project.json': JSON.stringify(project),
                    'mod.info': modInfo,
                },
                [CONFIG_PATH, PROJECT_PATH, '/m1/mod.info'],
            );
        });

        it('should import only missing fields and never overwrite or sync the id', async () => {
            await migrateCmd();

            expect(updateProjectConfig).toHaveBeenCalledTimes(1);
            const [path, updated, overwrite] = vi.mocked(updateProjectConfig)
                .mock.calls[0] as any[];
            expect(path).toBe(PROJECT_PATH);
            expect(overwrite).toBe(true);
            expect(updated.mods.m1.name).toBe('Old Name');
            expect(updated.mods.m1.description).toBe('Existing');
            expect(updated.mods.m1.author).toBe('Someone');
        });

        it('should import the legacy description over the empty-string placeholder (d08-B4)', async () => {
            mockFiles(
                {
                    'config.json': upToDateConfig,
                    'project.json': JSON.stringify({
                        workshop: { title: 'T' },
                        mods: {
                            m1: { name: 'Legacy Bridge', description: '' },
                        },
                        excludes: [],
                    }),
                    'mod.info':
                        'id=m1\nname=Legacy Bridge\ndescription=Line one\ndescription=Line two\nauthor=Someone',
                },
                [CONFIG_PATH, PROJECT_PATH, '/m1/mod.info'],
            );

            await migrateCmd();

            expect(updateProjectConfig).toHaveBeenCalledTimes(1);
            const [, migrated] = vi.mocked(updateProjectConfig).mock
                .calls[0] as any[];
            expect(migrated.mods.m1.description).toEqual([
                'Line one',
                'Line two',
            ]);

            const text = generateModInfoText('m1', migrated);
            expect(text).toContain('description=Line one');
            expect(text).toContain('description=Line two');
        });

        it('should warn when a bare legacy mod.info lacks the required fields (d16-U5)', async () => {
            mockFiles(
                {
                    'config.json': upToDateConfig,
                    'project.json': JSON.stringify({
                        workshop: { title: 'T' },
                        mods: { m1: {} },
                        excludes: [],
                    }),
                    'mod.info': 'url=https://example.com',
                },
                [CONFIG_PATH, PROJECT_PATH, '/m1/mod.info'],
            );

            await migrateCmd();

            expect(updateProjectConfig).toHaveBeenCalledTimes(1);
            const [, migrated] = vi.mocked(updateProjectConfig).mock
                .calls[0] as any[];
            expect(migrated.mods.m1.url).toBe('https://example.com');

            expect(logger.warn).toHaveBeenCalledTimes(1);
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringContaining(
                    'missing required field(s): name, description',
                ),
            );
            expect(logger.warn).toHaveBeenCalledWith(
                expect.stringContaining("Legacy mod.info at '"),
            );
        });

        it('should not warn when the legacy mod.info carries every required field (d16-U5)', async () => {
            await migrateCmd();

            expect(logger.warn).not.toHaveBeenCalled();
            expect(updateProjectConfig).toHaveBeenCalledTimes(1);
        });

        it('should prefer the root mod.info over branch folders', async () => {
            vi.mocked(resolveModInfoTargets).mockReturnValue([
                '/proj/m1/42_branch',
            ] as any);

            await migrateCmd();

            expect(resolveModInfoTargets).not.toHaveBeenCalled();
        });

        it('should stop after the first branch folder that was modified', async () => {
            vi.mocked(fs.existsSync).mockImplementation((p: any) => {
                const normalized = String(p).replace(/\\/g, '/');
                return (
                    normalized.endsWith('config.json') ||
                    normalized.endsWith('project.json') ||
                    normalized.endsWith('/m1/branch_a/mod.info') ||
                    normalized.endsWith('/m1/branch_b/mod.info')
                );
            });
            vi.mocked(fs.readFileSync).mockImplementation(((p: any) => {
                const normalized = String(p).replace(/\\/g, '/');
                if (normalized.endsWith('config.json')) return upToDateConfig;
                if (normalized.endsWith('project.json'))
                    return JSON.stringify(project);
                if (normalized.endsWith('mod.info')) return modInfo;
                throw new Error(`Unexpected read: ${normalized}`);
            }) as any);
            vi.mocked(resolveModInfoTargets).mockReturnValue([
                '/proj/m1/branch_a',
                '/proj/m1/branch_b',
            ] as any);

            await migrateCmd();

            const branchReads = vi
                .mocked(fs.readFileSync)
                .mock.calls.filter((call) =>
                    String(call[0]).replace(/\\/g, '/').includes('branch_'),
                );
            expect(branchReads).toHaveLength(1);
            expect(String(branchReads[0][0]).replace(/\\/g, '/')).toContain(
                'branch_a',
            );
        });
    });

    describe('day25 legacy fixture write path (d25-U3/d25-B5)', () => {
        // Verbatim from the sweep's day25-theo-legacy.test.ts: versionless
        // project.json, root authors, workshop.excludes in the legacy
        // position, plus the B41 root mod.info migrate syncs from.
        const legacyFixture = JSON.stringify({
            title: 'Legacy Bridge',
            authors: ['Theo B41', 'Cobrief'],
            mods: {
                legacy_bridge_mod: {
                    name: 'Legacy Bridge',
                },
            },
            workshop: {
                excludes: ['*.psd', 'docs/'],
            },
        });
        const legacyModInfo =
            'id=legacy_bridge_foreign\r\nname=Legacy Bridge\r\ndescription=Keeps the B41 bridge lit.\r\nauthor=Theo B41\r\nmodversion=1.0.0';

        function writeDay25Fixture() {
            mockFiles(
                {
                    'config.json': JSON.stringify({
                        useSymlinks: true,
                        templates: {},
                        outdir: '/games',
                    }),
                    'project.json': legacyFixture,
                    'mod.info': legacyModInfo,
                },
                [CONFIG_PATH, PROJECT_PATH, '/legacy_bridge_mod/mod.info'],
            );
        }

        it('stamps the current schemaVersion into the written project.json (d25-U3)', async () => {
            writeDay25Fixture();

            await migrateCmd();

            expect(updateProjectConfig).toHaveBeenCalledTimes(1);
            const [, written] = vi.mocked(updateProjectConfig).mock
                .calls[0] as any[];
            expect(written.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
        });

        it('writes a project.json that validates clean (d25-B5 doctor/build chain)', async () => {
            writeDay25Fixture();

            await migrateCmd();

            const [, written] = vi.mocked(updateProjectConfig).mock
                .calls[0] as any[];
            const context = new ValidationContext('project.json');
            validateProject(written, context);
            expect(context.formatErrors()).toBe('');
            expect(written.workshop.visibility).toBe('unlisted');
            expect(written.workshop.tags).toEqual([]);
        });

        it('does not emit the stranded-user self-validation warning (d16-F1)', async () => {
            writeDay25Fixture();

            await migrateCmd();

            expect(logger.warn).not.toHaveBeenCalledWith(
                expect.stringContaining('still fails validation'),
            );
        });
    });

    describe('json envelope (d11-F1)', () => {
        const jsonEnvelopes = (): any[] =>
            logger.log.mock.calls
                .map((call) => String(call[0]))
                .filter((t) => t.trim().startsWith('{'))
                .map((t) => JSON.parse(t));

        it('migrate --json: one envelope with the migration counts, no human stdout (d11-F1)', async () => {
            vi.mocked(hasFlag).mockImplementation(
                (name: string) => name === 'json',
            );
            mockFiles(
                {
                    'config.json': JSON.stringify({
                        useSymlinks: true,
                        templates: {},
                        outdir: '/games',
                    }),
                    'project.json': JSON.stringify({
                        id: 12345,
                        title: 'T',
                        workshop: { visibility: 'public', tags: ['Map'] },
                        mods: { m1: { name: 'M' } },
                        excludes: [],
                    }),
                    'mod.info': 'id=m1\nname=M\ndescription=D\nauthor=A',
                },
                [CONFIG_PATH, PROJECT_PATH, '/m1/mod.info'],
            );

            await migrateCmd();

            const envelopes = jsonEnvelopes();
            expect(envelopes).toHaveLength(1);
            expect(logger.log).toHaveBeenCalledTimes(1);
            const envelope = envelopes[0];
            expect(envelope.schemaVersion).toBe(1);
            expect(envelope.command).toBe('migrate');
            expect(envelope.result).toEqual({
                configMigrated: true,
                projectMigrated: true,
                syncedModInfoFiles: 1,
            });
        });

        it('non-json migrate keeps its human stdout lines (d11-F1 pin)', async () => {
            mockFiles(
                {
                    'config.json': JSON.stringify({
                        useSymlinks: true,
                        templates: {},
                        outdir: '/games',
                    }),
                },
                [CONFIG_PATH],
            );

            await migrateCmd();

            expect(logger.log).toHaveBeenCalledWith('- No project.json found.');
            expect(jsonEnvelopes()).toHaveLength(0);
        });
    });
});
