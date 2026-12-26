import { describe, it, expect, beforeEach } from 'vitest';
import {
    formatFieldPath,
    ValidationContext,
    validateProject,
    validateConfig,
    validateOutdirField,
    validatePzBuildCompatibilityField,
    validateTemplatesField,
    validateUseSymlinksField,
} from '../../packages/core/src/validation';

describe('Validation', () => {
    let context: ValidationContext;

    beforeEach(() => {
        context = new ValidationContext('test.json');
    });

    describe('validateProject', () => {
        it('should report error for non-object root', () => {
            validateProject(null, context);
            expect(context.hasErrors()).toBe(true);
            expect(context.getErrors()[0].problem).toContain(
                'Root must be a plain object',
            );
        });

        it('should report error for missing workshop.title', () => {
            validateProject({ workshop: {} }, context);
            expect(context.hasErrors()).toBe(true);
            const errors = context.getErrors();
            expect(errors.some((e) => e.location.endsWith('title'))).toBe(true);
        });

        it('should report error for invalid visibility', () => {
            const config = {
                workshop: {
                    title: 'Test',
                    visibility: 'invalid',
                    tags: [],
                },
                mods: {},
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.includes('workshop.visibility')),
            ).toBe(true);
        });

        it('should pass for valid minimal project', () => {
            const config = {
                workshop: {
                    title: 'Test',
                    visibility: 'public',
                    tags: ['Building'],
                },
                mods: {
                    mod1: {
                        name: 'Mod 1',
                        description: 'Desc',
                    },
                },
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(false);
        });

        it('should report error for invalid workshop id', () => {
            const config = {
                workshop: {
                    title: 'Test',
                    id: 'not-a-number',
                    visibility: 'public',
                    tags: [],
                },
                mods: {},
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.includes('workshop.id')),
            ).toBe(true);
        });

        it('should report error for invalid mod poster', () => {
            const config = {
                workshop: { title: 'Test', visibility: 'public', tags: [] },
                mods: {
                    mod1: {
                        name: 'Mod 1',
                        description: 'Desc',
                        poster: 123,
                    },
                },
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.includes('mods.mod1.poster')),
            ).toBe(true);
        });

        it('should pass for valid project with minimal settings', () => {
            const config = {
                workshop: {
                    title: 'Test',
                    visibility: 'public',
                    tags: ['Building'],
                },
                mods: {
                    mod1: {
                        name: 'Mod 1',
                        description: 'Desc',
                    },
                },
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(false);
        });
        it('should report error for templates field in project.json', () => {
            const config = {
                workshop: { title: 'Test', visibility: 'public', tags: [] },
                mods: {},
                templates: {
                    mod: { url: 'user/repo' },
                },
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.includes('templates')),
            ).toBe(true);
            expect(
                context
                    .getErrors()
                    .find((e) => e.location.includes('templates'))?.problem,
            ).toContain('no longer supported');
        });

        it('should report error for non-string pack entry', () => {
            const config = {
                workshop: { title: 'Test', visibility: 'public', tags: [] },
                mods: {
                    mod1: {
                        name: 'Mod 1',
                        description: 'Desc',
                        pack: [{ name: 'legacy' }],
                    },
                },
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(true);
            expect(
                context.getErrors().some((e) => e.location.includes('pack')),
            ).toBe(true);
        });

        it('should report error for non-string tiledef entry', () => {
            const config = {
                workshop: { title: 'Test', visibility: 'public', tags: [] },
                mods: {
                    mod1: {
                        name: 'Mod 1',
                        description: 'Desc',
                        tiledef: [{ name: 'legacy', fileNumber: 123 }],
                    },
                },
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(true);
            expect(
                context.getErrors().some((e) => e.location.includes('tiledef')),
            ).toBe(true);
        });

        it('should pass for valid string array pack and tiledef', () => {
            const config = {
                workshop: { title: 'Test', visibility: 'public', tags: [] },
                mods: {
                    mod1: {
                        name: 'Mod 1',
                        description: 'Desc',
                        pack: ['pack1', 'pack2'],
                        tiledef: ['tile1 123', 'tile2 456'],
                    },
                },
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(false);
        });

        it('should pass when build.modInfo is absent (omission is a valid default)', () => {
            const config = {
                workshop: {
                    title: 'Test',
                    visibility: 'public',
                    tags: ['Building'],
                },
                mods: {
                    mod1: { name: 'Mod 1', description: 'Desc' },
                    mod2: { name: 'Mod 2', description: 'Desc', build: {} },
                },
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(false);
        });

        it('should report error when build.modInfo is a non-string (e.g. number)', () => {
            const config = {
                workshop: { title: 'Test', visibility: 'public', tags: [] },
                mods: {
                    mod1: {
                        name: 'Mod 1',
                        description: 'Desc',
                        build: { modInfo: 42 },
                    },
                },
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.includes('build.modInfo')),
            ).toBe(true);
            expect(context.formatErrors()).toContain(
                'must be one of: auto, skip, auto-if-missing',
            );
        });

        it('should report error when build.modInfo is an object', () => {
            const config = {
                workshop: { title: 'Test', visibility: 'public', tags: [] },
                mods: {
                    mod1: {
                        name: 'Mod 1',
                        description: 'Desc',
                        build: { modInfo: { mode: 'auto' } },
                    },
                },
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.includes('build.modInfo')),
            ).toBe(true);
            expect(context.formatErrors()).toContain(
                'must be one of: auto, skip, auto-if-missing',
            );
        });

        it.each([
            [
                'skip ',
                '(received "skip ") — it differs from its trimmed form only',
            ],
            [
                'auto-if-missing ',
                '(received "auto-if-missing ") — it differs from its trimmed form only',
            ],
            ['Auto', '(received "Auto")'],
            ['sometimes', '(received "sometimes")'],
            ['', '(received "")'],
        ])('rejects build.modInfo %j', (value, received) => {
            validateProject(
                {
                    workshop: { title: 'Test', visibility: 'public', tags: [] },
                    mods: {
                        mod1: {
                            name: 'Mod 1',
                            description: 'Desc',
                            build: { modInfo: value },
                        },
                    },
                },
                context,
            );
            expect(context.getErrors()).toEqual([
                {
                    location: 'test.json:mods.mod1.build.modInfo',
                    problem: `Field "modInfo" must be one of: auto, skip, auto-if-missing ${received}`,
                    impact: 'Set how mod.info is handled during build, or remove the field to use the default (auto-if-missing).',
                },
            ]);
        });

        it.each(['auto', 'skip', 'auto-if-missing'])(
            'accepts build.modInfo %j',
            (value) => {
                validateProject(
                    {
                        workshop: {
                            title: 'Test',
                            visibility: 'public',
                            tags: [],
                        },
                        mods: {
                            mod1: {
                                name: 'Mod 1',
                                description: 'Desc',
                                build: { modInfo: value },
                            },
                        },
                    },
                    context,
                );
                expect(context.hasErrors()).toBe(false);
            },
        );

        it('should pass when build.devOnly is a boolean', () => {
            const config = {
                workshop: { title: 'Test', visibility: 'public', tags: [] },
                mods: {
                    mod1: {
                        name: 'Mod 1',
                        description: 'Desc',
                        build: { devOnly: true },
                    },
                },
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(false);
        });

        it('should report error when build.devOnly is not a boolean', () => {
            const config = {
                workshop: { title: 'Test', visibility: 'public', tags: [] },
                mods: {
                    mod1: {
                        name: 'Mod 1',
                        description: 'Desc',
                        build: { devOnly: 'yes' },
                    },
                },
            };
            validateProject(config, context);
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.includes('build.devOnly')),
            ).toBe(true);
        });

        it.each([
            '',
            '..',
            '.',
            '...',
            'a/b',
            'a\\b',
            'a:b',
            'a*b',
            'a?b',
            'a"b',
            'a<b>',
            'a|b',
            'con',
            'CON.txt',
            'nul',
            'com1',
            'lpt9.png',
            'a\u0000b',
            '\u007f',
        ])('rejects the unsafe mod id %j', (id) => {
            validateProject(
                {
                    workshop: { title: 'T', visibility: 'public', tags: [] },
                    mods: { [id]: { name: 'x', description: '' } },
                },
                context,
            );
            const errors = context.formatErrors();
            expect(errors).toContain('is not a valid folder name');
            expect(errors).toContain(
                'Rename the folder and the "mods" key in project.json to match.',
            );
            expect(errors).toContain(
                `[test.json:${formatFieldPath('mods', id)}]`,
            );
        });

        it.each([
            'my_mod',
            'MyMod',
            'my-mod',
            'mod1',
            'my.mod',
            'my mod',
            'console',
            'com10',
            'nulx',
            '.hidden',
            'trailing.',
        ])('accepts the mod id %j', (id) => {
            validateProject(
                {
                    workshop: { title: 'T', visibility: 'public', tags: [] },
                    mods: { [id]: { name: 'x', description: '' } },
                },
                context,
            );
            expect(context.hasErrors()).toBe(false);
        });
    });

    describe('validateConfig', () => {
        it('should report error for invalid outdir type', () => {
            validateConfig({ outdir: 123 }, context);
            expect(context.hasErrors()).toBe(true);
            expect(context.getErrors()[0].location).toContain('outdir');
        });

        it('should report error for invalid template url', () => {
            validateConfig(
                {
                    templates: {
                        mod: { url: 123 },
                    },
                },
                context,
            );
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.includes('templates.mod.url')),
            ).toBe(true);
        });

        it('should pass for empty config', () => {
            validateConfig({}, context);
            expect(context.hasErrors()).toBe(false);
        });

        it('should report error for invalid useSymlinks type', () => {
            validateConfig({ useSymlinks: 'yes' }, context);
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.includes('useSymlinks')),
            ).toBe(true);
        });

        it('should pass for valid useSymlinks boolean', () => {
            validateConfig({ useSymlinks: true }, context);
            expect(context.hasErrors()).toBe(false);
        });
    });

    describe('validateOutdirField', () => {
        it('should report error for non-string', () => {
            validateOutdirField(123, context);
            expect(context.hasErrors()).toBe(true);
        });
    });

    describe('validateTemplatesField', () => {
        it('should report error for non-object', () => {
            validateTemplatesField('invalid', context);
            expect(context.hasErrors()).toBe(true);
        });

        it('should report error for invalid url', () => {
            validateTemplatesField({ mod: { url: 123 } }, context);
            expect(context.hasErrors()).toBe(true);
        });
    });

    describe('validateUseSymlinksField', () => {
        it('should report error for non-boolean', () => {
            validateUseSymlinksField('yes', context);
            expect(context.hasErrors()).toBe(true);
        });
    });

    describe('validatePzBuildCompatibilityField', () => {
        it('should accept a valid build compatibility string', () => {
            validatePzBuildCompatibilityField('42.x', context);
            expect(context.hasErrors()).toBe(false);
        });

        it('should report error for non-string', () => {
            validatePzBuildCompatibilityField(42, context);
            expect(context.hasErrors()).toBe(true);
            expect(context.getErrors()[0].location).toContain(
                'pzBuildCompatibility',
            );
        });

        it('should accept the field in project config validation', () => {
            validateProject(
                {
                    workshop: {
                        title: 'T',
                        visibility: 'public',
                        tags: [],
                    },
                    mods: {},
                    excludes: [],
                    pzBuildCompatibility: '42.x',
                },
                context,
            );
            expect(context.hasErrors()).toBe(false);
        });
    });

    describe('validateBuildTargetField', () => {
        it('should accept a valid build section via validateProject', () => {
            validateProject(
                {
                    workshop: {
                        title: 'T',
                        visibility: 'public',
                        tags: [],
                    },
                    mods: { mod1: { name: 'Mod 1', description: 'Desc' } },
                    build: { target: 'both' },
                },
                context,
            );
            expect(context.hasErrors()).toBe(false);
        });

        it('should accept an omitted build.target', () => {
            validateProject(
                {
                    workshop: {
                        title: 'T',
                        visibility: 'public',
                        tags: [],
                    },
                    mods: { mod1: { name: 'Mod 1', description: 'Desc' } },
                    build: {},
                },
                context,
            );
            expect(context.hasErrors()).toBe(false);
        });

        it('should report an invalid build.target value', () => {
            validateProject(
                {
                    workshop: {
                        title: 'T',
                        visibility: 'public',
                        tags: [],
                    },
                    mods: { mod1: { name: 'Mod 1', description: 'Desc' } },
                    build: { target: 'everything' },
                },
                context,
            );
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.includes('build.target')),
            ).toBe(true);
        });

        it('should report a non-object build field', () => {
            validateProject(
                {
                    workshop: {
                        title: 'T',
                        visibility: 'public',
                        tags: [],
                    },
                    mods: { mod1: { name: 'Mod 1', description: 'Desc' } },
                    build: 'both',
                },
                context,
            );
            expect(context.hasErrors()).toBe(true);
            expect(
                context.getErrors().some((e) => e.location.endsWith(':build')),
            ).toBe(true);
        });

        it('should report error for an invalid field in project config', () => {
            validateProject(
                {
                    workshop: {
                        title: 'T',
                        visibility: 'public',
                        tags: [],
                    },
                    mods: {},
                    excludes: [],
                    pzBuildCompatibility: 42,
                },
                context,
            );
            expect(context.hasErrors()).toBe(true);
            expect(context.getErrors()[0].location).toContain(
                'pzBuildCompatibility',
            );
        });
    });

    describe('validateExperimentalField (CLI-10)', () => {
        const validProject = {
            workshop: { title: 'T', visibility: 'public', tags: [] },
            mods: { mod1: { name: 'Mod 1', description: 'Desc' } },
        };

        it('should accept an explicit experimental.integration via validateProject', () => {
            validateProject(
                { ...validProject, experimental: { integration: true } },
                context,
            );
            expect(context.hasErrors()).toBe(false);
        });

        it('should accept an omitted integration key', () => {
            validateProject({ ...validProject, experimental: {} }, context);
            expect(context.hasErrors()).toBe(false);
        });

        it('should report a non-boolean experimental.integration', () => {
            validateProject(
                { ...validProject, experimental: { integration: 'yes' } },
                context,
            );
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) =>
                        e.location.includes('experimental.integration'),
                    ),
            ).toBe(true);
        });

        it('should report a non-object experimental field', () => {
            validateProject({ ...validProject, experimental: true }, context);
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.endsWith(':experimental')),
            ).toBe(true);
        });

        it('should accept experimental.integration in the global config', () => {
            validateConfig({ experimental: { integration: false } }, context);
            expect(context.hasErrors()).toBe(false);
        });

        it('should report an invalid experimental section in the global config', () => {
            validateConfig({ experimental: { integration: 1 } }, context);
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) =>
                        e.location.includes('experimental.integration'),
                    ),
            ).toBe(true);
        });
    });

    describe('build.materialize (dist-always amendment)', () => {
        const validProject = {
            workshop: { title: 'T', visibility: 'public', tags: [] },
            mods: { mod1: { name: 'Mod 1', description: 'Desc' } },
        };

        it('should accept build.materialize "symlink" and "copy"', () => {
            validateProject(
                { ...validProject, build: { materialize: 'symlink' } },
                context,
            );
            expect(context.hasErrors()).toBe(false);
            context = new ValidationContext('test.json');
            validateProject(
                { ...validProject, build: { materialize: 'copy' } },
                context,
            );
            expect(context.hasErrors()).toBe(false);
        });

        it('should accept an omitted build.materialize', () => {
            validateProject(
                { ...validProject, build: { target: 'both' } },
                context,
            );
            expect(context.hasErrors()).toBe(false);
        });

        it('should reject build.materialize "none" — never an enum value', () => {
            validateProject(
                { ...validProject, build: { materialize: 'none' } },
                context,
            );
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.includes('build.materialize')),
            ).toBe(true);
        });

        it('should reject a non-string build.materialize', () => {
            validateProject(
                { ...validProject, build: { materialize: 1 } },
                context,
            );
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.includes('build.materialize')),
            ).toBe(true);
        });

        it('should accept flat "materialize" in the global config', () => {
            validateConfig({ materialize: 'copy' }, context);
            expect(context.hasErrors()).toBe(false);
        });

        it('should reject an invalid materialize value in the global config', () => {
            validateConfig({ materialize: 'none' }, context);
            expect(context.hasErrors()).toBe(true);
            expect(
                context
                    .getErrors()
                    .some((e) => e.location.endsWith(':materialize')),
            ).toBe(true);
        });
    });
});
