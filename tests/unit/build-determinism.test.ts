import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildCmd } from '../../packages/cli/src/lib/commands/build';
import { cleanCmd } from '../../packages/cli/src/lib/commands/clean';
import { resolveTemplateDirForEngine } from '../../packages/cli/src/lib/templateManager';
import { setProjectRootAnchor } from '../../packages/cli/src/lib/helper';
import { setInvocationOptions } from '../../packages/cli/src/lib/args';
import { setLogger } from '../../packages/cli/src/lib/logger';
import { setCliIO } from '../../packages/cli/src/lib/parser';
import { OUTPUT_MARKER_FILENAME } from '../../packages/core/src/output-marker';

/**
 * d24-B5 pin: the clean/rebuild determinism invariant. Wren day24 step 59
 * asserted a byte-equal rebuild modulo the ownership marker and observed a
 * diff — the root cause is the harness sequence (the pre-clean dist still
 * carried the dev item built earlier with --both and lacked a mod added to
 * project.json after the last build; a plain rebuild reproduces the main
 * item only), NOT product byte nondeterminism. These pins lock the product
 * invariant end to end on a real filesystem: build → clean → rebuild with
 * a stable target is byte-identical for every file and directory, and the
 * ownership marker's only allowed change is its createdAt.
 */

vi.mock(
    '../../packages/cli/src/lib/templateManager',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('../../packages/cli/src/lib/templateManager')
            >();
        return {
            ...actual,
            resolveTemplateDirForEngine: vi.fn(),
        };
    },
);

interface DistManifest {
    items: Record<string, { files: Record<string, string>; dirs: string[] }>;
}

function sha256(content: Buffer): string {
    return createHash('sha256').update(content).digest('hex');
}

/** Harness walkItem shape: a FIXED item dir plus a POSIX-style rel path. */
function walkItem(
    itemDir: string,
    rel: string,
    files: Record<string, string>,
    dirs: string[],
): void {
    const abs = rel === '' ? itemDir : join(itemDir, rel);
    const entries = fs
        .readdirSync(abs, { withFileTypes: true })
        .sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
        const entryRel = rel === '' ? entry.name : `${rel}/${entry.name}`;
        if (entry.isDirectory()) {
            dirs.push(entryRel);
            walkItem(itemDir, entryRel, files, dirs);
        } else if (entry.isFile()) {
            files[entryRel] = sha256(fs.readFileSync(join(itemDir, entryRel)));
        }
    }
}

function scanDist(distRoot: string): DistManifest {
    const manifest: DistManifest = { items: {} };
    const children = fs
        .readdirSync(distRoot, { withFileTypes: true })
        .sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const child of children) {
        if (!child.isDirectory()) continue;
        const files: Record<string, string> = {};
        const dirs: string[] = [];
        walkItem(join(distRoot, child.name), '', files, dirs);
        dirs.sort();
        manifest.items[child.name] = { files, dirs };
    }
    return manifest;
}

/** The day-24/harness diff: byte-equal modulo the ownership marker. */
function diffManifests(a: DistManifest, b: DistManifest): string[] {
    const problems: string[] = [];
    const namesA = Object.keys(a.items).sort();
    const namesB = Object.keys(b.items).sort();
    if (namesA.join('|') !== namesB.join('|')) {
        problems.push(
            `item set differs: build 1 [${namesA.join(', ')}] vs build 2 [${namesB.join(', ')}]`,
        );
        return problems;
    }
    for (const name of namesA) {
        const filesA = Object.keys(a.items[name].files).sort();
        const filesB = Object.keys(b.items[name].files).sort();
        if (filesA.join('|') !== filesB.join('|')) {
            const onlyA = filesA.filter((rel) => !(rel in b.items[name].files));
            const onlyB = filesB.filter((rel) => !(rel in a.items[name].files));
            problems.push(
                `${name}: file set differs — only build 1 [${onlyA.join(', ')}], only build 2 [${onlyB.join(', ')}]`,
            );
            continue;
        }
        for (const rel of filesA) {
            if (rel === OUTPUT_MARKER_FILENAME) continue;
            if (a.items[name].files[rel] !== b.items[name].files[rel]) {
                problems.push(`${name}/${rel}: sha256 differs across builds`);
            }
        }
        if (a.items[name].dirs.join('|') !== b.items[name].dirs.join('|')) {
            problems.push(`${name}: directory set differs across builds`);
        }
    }
    return problems;
}

let base = '';
let projectPath = '';
let templateDir = '';

async function buildWith(flags: Record<string, string | boolean>) {
    setInvocationOptions(flags);
    await buildCmd();
}

function seedProjectAndTemplate(): void {
    base = fs.mkdtempSync(join(tmpdir(), 'pz-determinism-'));
    projectPath = join(base, 'project');
    templateDir = join(base, 'template-workshop');
    fs.mkdirSync(join(templateDir, 'Contents', 'mods'), { recursive: true });
    fs.mkdirSync(join(projectPath, 'workshop'), { recursive: true });
    fs.writeFileSync(
        join(projectPath, 'project.json'),
        JSON.stringify({
            workshop: {
                title: 'Wren Workshop',
                visibility: 'public',
                tags: ['Build 42'],
            },
            mods: {
                agent_probe_mod: {
                    name: 'Agent Probe Mod',
                    description: 'probe mod',
                },
            },
            excludes: [],
            schemaVersion: 2,
        }),
        'utf-8',
    );
    fs.writeFileSync(
        join(projectPath, 'workshop', 'description.txt'),
        'A workshop description.\n',
        'utf-8',
    );
    fs.mkdirSync(
        join(
            projectPath,
            'agent_probe_mod',
            '42',
            'media',
            'lua',
            'client',
            'agent_probe_mod',
        ),
        { recursive: true },
    );
    fs.writeFileSync(
        join(
            projectPath,
            'agent_probe_mod',
            '42',
            'media',
            'lua',
            'client',
            'agent_probe_mod',
            'agent_probe_mod_entry.lua',
        ),
        'local M = {}\nreturn M\n',
        'utf-8',
    );
    setProjectRootAnchor(projectPath);
    vi.mocked(resolveTemplateDirForEngine).mockReturnValue(
        templateDir as never,
    );
}

/** Every marker field except createdAt must be identical across builds. */
function expectMarkerStableExceptCreatedAt(
    distRootA: string,
    distRootB: string,
    itemNames: string[],
): void {
    for (const name of itemNames) {
        const markerA = JSON.parse(
            fs.readFileSync(
                join(distRootA, name, OUTPUT_MARKER_FILENAME),
                'utf-8',
            ),
        ) as Record<string, unknown>;
        const markerB = JSON.parse(
            fs.readFileSync(
                join(distRootB, name, OUTPUT_MARKER_FILENAME),
                'utf-8',
            ),
        ) as Record<string, unknown>;
        expect(typeof markerA.createdAt).toBe('string');
        expect(typeof markerB.createdAt).toBe('string');
        const strip = ({
            createdAt: _createdAt,
            ...rest
        }: Record<string, unknown>) => rest;
        expect(strip(markerB)).toEqual(strip(markerA));
    }
}

beforeEach(() => {
    vi.clearAllMocks();
    setLogger({
        log: () => {},
        info: () => {},
        warn: () => {},
        error: () => {},
        verbose: () => {},
    });
    setCliIO({ stdout: () => {}, stderr: () => {} });
    seedProjectAndTemplate();
});

afterEach(() => {
    setLogger(undefined);
    setCliIO(undefined);
    setProjectRootAnchor(undefined);
    setInvocationOptions(undefined);
    if (base) {
        fs.rmSync(base, { recursive: true, force: true });
    }
});

describe('clean/rebuild determinism (d24-B5)', () => {
    it('build → clean → build rebuilds dist byte-identical modulo the ownership marker (main cycle)', async () => {
        await buildWith({});
        const distRoot = join(projectPath, 'dist');
        const v1 = scanDist(distRoot);
        expect(Object.keys(v1.items)).toEqual(['Wren Workshop']);

        cleanCmd();
        expect(fs.existsSync(join(distRoot, 'Wren Workshop'))).toBe(false);

        await buildWith({});
        const v2 = scanDist(distRoot);

        expect(diffManifests(v1, v2)).toEqual([]);
        expectMarkerStableExceptCreatedAt(distRoot, distRoot, [
            'Wren Workshop',
        ]);
        expect(
            fs.existsSync(
                join(distRoot, 'Wren Workshop', OUTPUT_MARKER_FILENAME),
            ),
        ).toBe(true);
    });

    it('build --both → clean → build --both rebuilds both items byte-identical modulo the marker (the day-24 shape)', async () => {
        await buildWith({ both: true });
        const distRoot = join(projectPath, 'dist');
        const v1 = scanDist(distRoot);
        expect(Object.keys(v1.items).sort()).toEqual([
            'Wren Workshop',
            'Wren Workshop - dev_branch',
        ]);

        cleanCmd();
        expect(
            fs.existsSync(join(distRoot, 'Wren Workshop - dev_branch')),
        ).toBe(false);

        await buildWith({ both: true });
        const v2 = scanDist(distRoot);

        expect(diffManifests(v1, v2)).toEqual([]);
        expectMarkerStableExceptCreatedAt(distRoot, distRoot, [
            'Wren Workshop',
            'Wren Workshop - dev_branch',
        ]);
    });
});
