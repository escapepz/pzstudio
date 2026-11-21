import { describe, it, expect } from 'vitest';
import {
    PROJECT_SCHEMA_VERSION,
    ValidationContext,
    migration,
    validateProject,
} from '../../packages/core/src/index';

/**
 * The day25 (theo-legacy) v1 fixture (a), verbatim from the sweep's
 * day25-theo-legacy.test.ts: versionless project.json, root title +
 * root authors, one mod without an author field, workshop.excludes in
 * the legacy position.
 */
function day25FixtureA() {
    return {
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
    };
}

/** The day25 v1 fixture (b): two mods and NO workshop section at all. */
function day25FixtureB() {
    return {
        title: 'Legacy Bridge Multi',
        authors: ['Theo B41'],
        mods: {
            legacy_bridge_mod: { name: 'Legacy Bridge' },
            legacy_helper_mod: { name: 'Legacy Helper' },
        },
    };
}

function expectValid(config: unknown): void {
    const context = new ValidationContext('project.json');
    validateProject(config, context);
    expect(context.formatErrors()).toBe('');
}

describe('migration.upgradeProject (core)', () => {
    it('stamps the current schemaVersion into the migrated day25 legacy fixture (d25-U3)', () => {
        const upgraded = migration.upgradeProject(day25FixtureA());

        expect(upgraded.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    });

    it('upgrades the day25 fixture (a) into output that passes validateProject (d25-B5 doctor/build chain)', () => {
        const upgraded = migration.upgradeProject(day25FixtureA());

        expectValid(upgraded);
        expect(upgraded.workshop.title).toBe('Legacy Bridge');
        expect(upgraded.mods.legacy_bridge_mod.author).toBe(
            'Theo B41, Cobrief',
        );
    });

    it('upgrades the day25 fixture (b) with no workshop section into output that passes validateProject (d25-B4 rename chain)', () => {
        const upgraded = migration.upgradeProject(day25FixtureB());

        expectValid(upgraded);
        expect(upgraded.authors).toEqual(['Theo B41']);
    });

    describe('legacy workshop.visibility normalization (d25-B5)', () => {
        it('defaults the missing visibility to unlisted (the template safe default)', () => {
            const upgraded = migration.upgradeProject(day25FixtureA());

            expect(upgraded.workshop.visibility).toBe('unlisted');
        });

        it('defaults the missing visibility when there is no workshop section at all', () => {
            const upgraded = migration.upgradeProject(day25FixtureB());

            expect(upgraded.workshop.visibility).toBe('unlisted');
        });

        it('maps the Steam numeric visibility codes onto the enum', () => {
            const cases: [number | string, string][] = [
                [0, 'public'],
                ['0', 'public'],
                [1, 'friendsOnly'],
                ['1', 'friendsOnly'],
                [2, 'private'],
                ['2', 'private'],
                [3, 'unlisted'],
                ['3', 'unlisted'],
            ];

            for (const [legacy, expected] of cases) {
                const upgraded = migration.upgradeProject({
                    title: 'T',
                    workshop: { visibility: legacy },
                    mods: { m: { name: 'M', description: 'D' } },
                });
                expect(upgraded.workshop.visibility).toBe(expected);
            }
        });

        it('maps the legacy friends vocabulary onto friendsOnly', () => {
            for (const legacy of ['friends', 'friends only', 'friends-only']) {
                const upgraded = migration.upgradeProject({
                    title: 'T',
                    workshop: { visibility: legacy },
                    mods: { m: { name: 'M', description: 'D' } },
                });
                expect(upgraded.workshop.visibility).toBe('friendsOnly');
            }
        });

        it('leaves a value that is already in the current enum untouched', () => {
            const upgraded = migration.upgradeProject({
                title: 'T',
                workshop: { visibility: 'private' },
                mods: { m: { name: 'M', description: 'D' } },
            });

            expect(upgraded.workshop.visibility).toBe('private');
        });

        it('maps a truly unknown visibility value to the unlisted safe default instead of passing junk through', () => {
            const upgraded = migration.upgradeProject({
                title: 'T',
                workshop: { visibility: 'everyone-can-see' },
                mods: { m: { name: 'M', description: 'D' } },
            });

            expect(upgraded.workshop.visibility).toBe('unlisted');
        });

        it('defaults missing workshop.tags to an empty array without inventing metadata', () => {
            const upgraded = migration.upgradeProject(day25FixtureA());

            expect(upgraded.workshop.tags).toEqual([]);
        });

        it('leaves existing workshop.tags untouched', () => {
            const upgraded = migration.upgradeProject({
                title: 'T',
                workshop: { visibility: 'public', tags: ['Build 41'] },
                mods: { m: { name: 'M', description: 'D' } },
            });

            expect(upgraded.workshop.tags).toEqual(['Build 41']);
        });
    });

    it('fills a missing mod description with the empty-string placeholder so the mod.info sync can still claim it (d25-B4)', () => {
        const upgraded = migration.upgradeProject(day25FixtureB());

        expect(upgraded.mods.legacy_bridge_mod.description).toBe('');
        expect(upgraded.mods.legacy_helper_mod.description).toBe('');

        const synced = JSON.parse(JSON.stringify(upgraded));
        synced.mods.legacy_bridge_mod.description = 'Keeps the B41 bridge lit.';
        expectValid(synced);
    });
});
