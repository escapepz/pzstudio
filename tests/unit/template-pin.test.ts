import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

const nodeRequire = createRequire(import.meta.url);
const pin = nodeRequire('../../scripts/pin-template-legacy.js');

describe('loadConfig', () => {
    it('loads the four templates with valid modes', () => {
        const cfg = pin.loadConfig();
        expect(cfg.map((c: any) => c.name)).toEqual([
            '.template-project',
            '.template-mod',
            '.template-workshop',
            '.template-language',
        ]);
        expect(
            cfg.every((c: any) => c.mode === 'tag' || c.mode === 'branch'),
        ).toBe(true);
        expect(
            cfg.every((c: any) =>
                c.url.startsWith('https://github.com/escapepz/'),
            ),
        ).toBe(true);
    });
});

describe('parseLsRemoteTags', () => {
    it('splits sha<TAB>ref lines and attaches ^{} peels to their base ref', () => {
        const out = [
            'ce4de87534349852087295069d2e1113137d9831\trefs/tags/42.13.1',
            '9aabe6726adc4789c24b1948b1a8dff01942e12e\trefs/tags/42.13.1^{}',
            'd26a2f800057e33d81e0592774c67dd812500f06\trefs/tags/42.22.0-20261109-1902',
            '75688f88daa9336230a4095156218aead123a82a\trefs/heads/main',
            '75688f88daa9336230a4095156218aead123a82a\tHEAD',
        ].join('\n');
        const entries = pin.parseLsRemoteTags(out);
        const annotated = entries.find(
            (e: any) => e.ref === 'refs/tags/42.13.1',
        );
        expect(annotated.peeledSha).toBe(
            '9aabe6726adc4789c24b1948b1a8dff01942e12e',
        );
        expect(entries.find((e: any) => e.ref === 'HEAD')).toBeTruthy();
    });
});

describe('parseOwnerRepo', () => {
    it('extracts owner/repo from https and ssh GitHub urls', () => {
        expect(
            pin.parseOwnerRepo(
                'https://github.com/escapepz/pzstudio-template-project',
            ),
        ).toBe('escapepz/pzstudio-template-project');
        expect(pin.parseOwnerRepo('https://github.com/escapepz/repo.git')).toBe(
            'escapepz/repo',
        );
        expect(pin.parseOwnerRepo('https://github.com/escapepz/repo/')).toBe(
            'escapepz/repo',
        );
        expect(pin.parseOwnerRepo('git@github.com:escapepz/repo.git')).toBe(
            'escapepz/repo',
        );
    });
    it('returns undefined for non-GitHub urls', () => {
        expect(
            pin.parseOwnerRepo('https://example.com/project'),
        ).toBeUndefined();
        expect(
            pin.parseOwnerRepo('https://gitlab.com/group/repo'),
        ).toBeUndefined();
    });
});

interface FakeGhOptions {
    tagByUrl?: Record<string, string | null>;
    rawByUrl?: Record<
        string,
        { status: number; stdout: string; stderr: string }
    >;
    failByUrl?: Record<string, string>;
}

const release = (tag: string, over: Record<string, unknown> = {}) =>
    JSON.stringify([
        {
            tag_name: tag,
            id: 1,
            draft: false,
            prerelease: false,
            created_at: '2026-11-09T19:02:00Z',
            ...over,
        },
    ]);

const releases = (...singles: string[]) =>
    `[${singles.map((single) => single.slice(1, -1)).join(',')}]`;

const success = (stdout: string) => ({ status: 0, stdout, stderr: '' });

function makeFakeGh(options: FakeGhOptions = {}) {
    const calls: string[][] = [];
    const runner = (args: string[]) => {
        calls.push(args);
        const endpoint = args[1];
        for (const [key, raw] of Object.entries(options.rawByUrl ?? {})) {
            if (endpoint.includes(key)) return raw;
        }
        for (const [key, stderr] of Object.entries(options.failByUrl ?? {})) {
            if (endpoint.includes(key)) {
                return { status: 1, stdout: '', stderr };
            }
        }
        for (const [key, tag] of Object.entries(options.tagByUrl ?? {})) {
            if (endpoint.includes(key)) {
                return success(tag === null ? '[]' : release(tag));
            }
        }
        // An unconfigured endpoint answers empty: fetchLatestReleaseTag
        // treats that as a malformed response and throws, so tests cannot
        // pass because of an accidentally consulted gh call.
        return { status: 0, stdout: '', stderr: '' };
    };
    return { runner, calls };
}

describe('fetchLatestReleaseTag', () => {
    const url = 'https://github.com/escapepz/t-project';
    const endpoint = 'repos/escapepz/t-project/releases?per_page=30';
    const answeredWith = (stdout: string) =>
        makeFakeGh({ rawByUrl: { 't-project': success(stdout) } });

    it('returns the release tag from the release list call', () => {
        const gh = makeFakeGh({ tagByUrl: { 't-project': '42.22.0' } });
        expect(pin.fetchLatestReleaseTag(gh.runner, url)).toBe('42.22.0');
        expect(gh.calls).toEqual([['api', endpoint]]);
    });

    it('returns the tag_name of a single release', () => {
        const gh = answeredWith(
            release('42.22.0', { name: '42.22.0 staging cut' }),
        );
        expect(pin.fetchLatestReleaseTag(gh.runner, url)).toBe('42.22.0');
    });

    it('skips drafts and prereleases even when newer', () => {
        const gh = answeredWith(
            releases(
                release('42.24.0', { id: 12, draft: true }),
                release('42.23.0', { id: 9, prerelease: true }),
                release('42.22.0', { id: 4 }),
            ),
        );
        expect(pin.fetchLatestReleaseTag(gh.runner, url)).toBe('42.22.0');
    });

    it('takes the highest id even when created_at says otherwise', () => {
        const gh = answeredWith(
            releases(
                release('older-by-id', {
                    id: 291763204,
                    created_at: '2026-03-01T08:06:28Z',
                }),
                release('42.0', {
                    id: 312833174,
                    created_at: '2026-03-01T08:06:01Z',
                }),
                release('oldest', {
                    id: 291763203,
                    created_at: '2026-03-01T08:05:00Z',
                }),
            ),
        );
        expect(pin.fetchLatestReleaseTag(gh.runner, url)).toBe('42.0');
    });

    it('never selects a release tagged default', () => {
        const gh = answeredWith(
            releases(
                release('default', { id: 5 }),
                release('42.13.1', { id: 4 }),
            ),
        );
        expect(pin.fetchLatestReleaseTag(gh.runner, url)).toBe('42.13.1');
    });

    it('returns undefined for an empty list', () => {
        const gh = makeFakeGh({ tagByUrl: { 't-project': null } });
        expect(pin.fetchLatestReleaseTag(gh.runner, url)).toBeUndefined();
        expect(gh.calls).toEqual([['api', endpoint]]);
    });

    it('throws on HTTP 404', () => {
        const gh = makeFakeGh({
            failByUrl: { 't-project': 'gh: Not Found (HTTP 404)' },
        });
        expect(() => pin.fetchLatestReleaseTag(gh.runner, url)).toThrow(
            /HTTP 404/,
        );
    });

    it('throws on a success with an empty body', () => {
        const gh = makeFakeGh();
        expect(() => pin.fetchLatestReleaseTag(gh.runner, url)).toThrow(
            /malformed release list: empty body/,
        );
    });

    it('throws on auth and rate-limit failures', () => {
        const auth = makeFakeGh({
            failByUrl: { 't-project': 'gh: Bad credentials (HTTP 401)' },
        });
        expect(() => pin.fetchLatestReleaseTag(auth.runner, url)).toThrow(
            /Bad credentials/,
        );
        const limit = makeFakeGh({
            failByUrl: {
                't-project': 'gh: API rate limit exceeded (HTTP 403)',
            },
        });
        expect(() => pin.fetchLatestReleaseTag(limit.runner, url)).toThrow(
            /rate limit/,
        );
    });

    it('throws on network failures', () => {
        const gh = makeFakeGh({
            failByUrl: {
                't-project':
                    'gh: dial tcp: lookup api.github.com: no such host',
            },
        });
        expect(() => pin.fetchLatestReleaseTag(gh.runner, url)).toThrow(
            /dial tcp/,
        );
    });

    it('throws on an empty or malformed response', () => {
        for (const stdout of [
            '',
            'null',
            '{}',
            '[{}]',
            '[{"tag_name":1}]',
            '[{"tag_name":"1.0"}]',
        ]) {
            const gh = answeredWith(stdout);
            expect(
                () => pin.fetchLatestReleaseTag(gh.runner, url),
                stdout,
            ).toThrow(/malformed/);
        }
    });

    it('throws when the url is not a GitHub repo url', () => {
        const gh = makeFakeGh();
        expect(() =>
            pin.fetchLatestReleaseTag(gh.runner, 'https://example.com/project'),
        ).toThrow(/GitHub/);
        expect(gh.calls).toEqual([]);
    });
});

describe('resolvePin tag mode', () => {
    const entries = pin.parseLsRemoteTags(
        [
            '1111111111111111111111111111111111111111\trefs/tags/42.13.1',
            '2222222222222222222222222222222222222222\trefs/tags/42.13.1^{}',
            '3333333333333333333333333333333333333333\trefs/tags/42.13.1-simple',
            '4444444444444444444444444444444444444444\trefs/tags/42.0',
            '5555555555555555555555555555555555555555\trefs/tags/default',
            '6666666666666666666666666666666666666666\trefs/tags/42.22.0-20261109-1902',
            '7777777777777777777777777777777777777777\trefs/heads/main',
            '7777777777777777777777777777777777777777\tHEAD',
        ].join('\n'),
    );

    it('pins exactly the latest-release tag and uses the peeled sha for annotated tags', () => {
        expect(pin.resolvePin(entries, 'tag', '42.13.1')).toEqual({
            sha: '2222222222222222222222222222222222222222',
            source: 'latest release 42.13.1',
        });
    });
    it('resolves a suffixed release tag exactly (no numeric comparison)', () => {
        expect(pin.resolvePin(entries, 'tag', '42.22.0-20261109-1902')).toEqual(
            {
                sha: '6666666666666666666666666666666666666666',
                source: 'latest release 42.22.0-20261109-1902',
            },
        );
    });
    it('throws when the release tag has no ls-remote entry', () => {
        expect(() => pin.resolvePin(entries, 'tag', '42.99.0')).toThrow(
            /42\.99\.0/,
        );
    });
    it('throws when no latest-release tag is given', () => {
        expect(() => pin.resolvePin(entries, 'tag')).toThrow();
    });
});

describe('resolvePin branch mode', () => {
    it('uses the HEAD tip sha', () => {
        const entries = pin.parseLsRemoteTags(
            '75688f88daa9336230a4095156218aead123a82a\tHEAD',
        );
        expect(pin.resolvePin(entries, 'branch')).toEqual({
            sha: '75688f88daa9336230a4095156218aead123a82a',
            source: 'HEAD',
        });
    });
});

const PROJECT_SHA = '8373400243235d4ce121656886393c58a70501b5';
const MOD_SHA = '561b717fa0224c404108cbc5ac1a70d80ce0eef7';
const NEWER_PROJECT_SHA = '6666666666666666666666666666666666666666';
const WORKSHOP_SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

const LS_TREE_OUTPUT = [
    '040000 tree e55734848205eefa023ac3eaf5393c8932c00a8a\t.template-legacy',
    `160000 commit ${PROJECT_SHA}\t.template-legacy/.template-project`,
    `160000 commit ${MOD_SHA}\t.template-legacy/.template-mod`,
].join('\n');

const URL_BY_NAME: Record<string, string> = {};
for (const entry of pin.loadConfig()) {
    URL_BY_NAME[entry.name] = entry.url;
}

function ghKeyFor(name: string) {
    return URL_BY_NAME[name].replace('https://github.com/escapepz/', '');
}

interface FakeGitOptions {
    lsRemoteByUrl?: Record<string, string>;
    lsTree?: string;
    updateIndexStatus?: number;
    revParseByDir?: Record<string, { status?: number; stdout?: string }>;
    forEachRefOut?: string;
    submoduleUpdateStatus?: number;
}

function makeFakeGit(options: FakeGitOptions = {}) {
    const calls: string[][] = [];
    const runOpts: ({ input?: string } | undefined)[] = [];
    const runner = (args: string[], opts?: { input?: string }) => {
        calls.push(args);
        runOpts.push(opts);
        if (args[0] === 'ls-remote') {
            return {
                status: 0,
                stdout: options.lsRemoteByUrl?.[args[1]] ?? '',
                stderr: '',
            };
        }
        if (args[0] === 'ls-tree') {
            return { status: 0, stdout: options.lsTree ?? '', stderr: '' };
        }
        if (args[0] === 'update-index') {
            return {
                status: options.updateIndexStatus ?? 0,
                stdout: '',
                stderr: options.updateIndexStatus ? 'update-index failed' : '',
            };
        }
        if (args[0] === '-C' && args[2] === '--git-dir=.git') {
            const answer = options.revParseByDir?.[args[1]] ?? {};
            return {
                status: answer.status ?? 0,
                stdout: answer.stdout ?? '',
                stderr: '',
            };
        }
        if (args[0] === '-C' && args[2] === 'for-each-ref') {
            return {
                status: 0,
                stdout: options.forEachRefOut ?? '',
                stderr: '',
            };
        }
        if (args[0] === 'submodule') {
            return {
                status: options.submoduleUpdateStatus ?? 0,
                stdout: '',
                stderr: options.submoduleUpdateStatus
                    ? 'submodule update failed'
                    : '',
            };
        }
        return { status: 0, stdout: '', stderr: '' };
    };
    return { runner, calls, runOpts };
}

function captureLogs(fn: () => void): string[] {
    const logs: string[] = [];
    const spy = vi
        .spyOn(console, 'log')
        .mockImplementation((...args: any[]) => {
            logs.push(args.join(' '));
        });
    try {
        fn();
    } finally {
        spy.mockRestore();
    }
    return logs;
}

function captureStream(method: 'warn' | 'error', fn: () => void): string[] {
    const lines: string[] = [];
    const spy = vi
        .spyOn(console, method)
        .mockImplementation((...args: any[]) => {
            lines.push(args.join(' '));
        });
    try {
        fn();
    } finally {
        spy.mockRestore();
    }
    return lines;
}

describe('readCurrentPins', () => {
    it('parses gitlink entries from ls-tree output and ignores tree lines', () => {
        const fake = makeFakeGit({ lsTree: LS_TREE_OUTPUT });
        const pins = pin.readCurrentPins(fake.runner);
        expect(pins.size).toBe(2);
        expect(pins.get('.template-project')).toBe(PROJECT_SHA);
        expect(pins.get('.template-mod')).toBe(MOD_SHA);
        expect(fake.calls).toEqual([['ls-tree', 'HEAD', '.template-legacy/']]);
    });
});

describe('computeUpdates', () => {
    const config = [
        {
            name: '.template-project',
            url: 'https://github.com/escapepz/t-project',
            mode: 'tag',
        },
        {
            name: '.template-mod',
            url: 'https://github.com/escapepz/t-mod',
            mode: 'tag',
        },
        {
            name: '.template-workshop',
            url: 'https://github.com/escapepz/t-workshop',
            mode: 'branch',
        },
    ];

    it('flags newer remotes from the latest release, keeps exact pins, skips unresolvable repos', () => {
        const fake = makeFakeGit({
            lsTree: LS_TREE_OUTPUT,
            lsRemoteByUrl: {
                'https://github.com/escapepz/t-project': `${NEWER_PROJECT_SHA}\trefs/tags/42.22.0-20261109-1902\n`,
                'https://github.com/escapepz/t-mod': `${MOD_SHA}\trefs/tags/42.22.0\n`,
            },
        });
        const gh = makeFakeGh({
            tagByUrl: {
                't-project': '42.22.0-20261109-1902',
                't-mod': '42.22.0',
            },
        });
        expect(pin.computeUpdates(fake.runner, config, gh.runner)).toEqual({
            updates: [
                {
                    name: '.template-project',
                    from: PROJECT_SHA,
                    to: NEWER_PROJECT_SHA,
                    source: 'latest release 42.22.0-20261109-1902',
                },
            ],
            notes: [],
        });
    });

    it('uses the peeled sha of the latest-release annotated tag', () => {
        const fake = makeFakeGit({
            lsTree: LS_TREE_OUTPUT,
            lsRemoteByUrl: {
                'https://github.com/escapepz/t-project': `4444444444444444444444444444444444444444\trefs/tags/42.22.0\n${NEWER_PROJECT_SHA}\trefs/tags/42.22.0^{}\n`,
                'https://github.com/escapepz/t-mod': `${MOD_SHA}\trefs/tags/42.22.0\n`,
            },
        });
        const gh = makeFakeGh({
            tagByUrl: { 't-project': '42.22.0', 't-mod': '42.22.0' },
        });
        const { updates } = pin.computeUpdates(fake.runner, config, gh.runner);
        expect(updates).toEqual([
            {
                name: '.template-project',
                from: PROJECT_SHA,
                to: NEWER_PROJECT_SHA,
                source: 'latest release 42.22.0',
            },
        ]);
    });

    it('notes a tag repo with no releases and emits no update for it', () => {
        const fake = makeFakeGit({
            lsTree: LS_TREE_OUTPUT,
            lsRemoteByUrl: {
                'https://github.com/escapepz/t-project': `${NEWER_PROJECT_SHA}\trefs/tags/42.22.0\n`,
                'https://github.com/escapepz/t-mod': `${MOD_SHA}\trefs/tags/42.22.0\n`,
            },
        });
        const gh = makeFakeGh({
            tagByUrl: { 't-project': null, 't-mod': '42.22.0' },
        });
        expect(pin.computeUpdates(fake.runner, config, gh.runner)).toEqual({
            updates: [],
            notes: ['- .template-project: (no releases)'],
        });
    });

    it('propagates gh api failures instead of keeping the stale pin', () => {
        const fake = makeFakeGit({
            lsTree: LS_TREE_OUTPUT,
            lsRemoteByUrl: {
                'https://github.com/escapepz/t-project': `${NEWER_PROJECT_SHA}\trefs/tags/42.22.0\n`,
            },
        });
        const gh = makeFakeGh({
            failByUrl: {
                't-project': 'gh: API rate limit exceeded (HTTP 403)',
            },
        });
        expect(() =>
            pin.computeUpdates(fake.runner, config, gh.runner),
        ).toThrow(/rate limit/);
    });
});

describe('applyUpdates', () => {
    const updates = [
        {
            name: '.template-project',
            from: PROJECT_SHA,
            to: NEWER_PROJECT_SHA,
            source: 'latest release 42.22.0-20261109-1902',
        },
        {
            name: '.template-workshop',
            from: undefined,
            to: WORKSHOP_SHA,
            source: 'HEAD',
        },
    ];

    it('stages one update-index --cacheinfo per update and returns the count', () => {
        const fake = makeFakeGit();
        expect(pin.applyUpdates(fake.runner, updates)).toBe(2);
        expect(fake.calls).toEqual([
            [
                'update-index',
                '--cacheinfo',
                `160000,${NEWER_PROJECT_SHA},.template-legacy/.template-project`,
            ],
            [
                'update-index',
                '--cacheinfo',
                `160000,${WORKSHOP_SHA},.template-legacy/.template-workshop`,
            ],
        ]);
    });

    it('throws when update-index exits nonzero', () => {
        const fake = makeFakeGit({ updateIndexStatus: 128 });
        expect(() => pin.applyUpdates(fake.runner, [updates[0]])).toThrow(
            /update-index/,
        );
    });
});

describe('main', () => {
    function fakeRunnerFor(remoteShas: Record<string, string>) {
        return makeFakeGit({
            lsTree: LS_TREE_OUTPUT,
            lsRemoteByUrl: Object.fromEntries(
                Object.entries(remoteShas).map(([name, sha]) => [
                    URL_BY_NAME[name],
                    `${sha}\trefs/tags/42.22.0-20261109-1902\n`,
                ]),
            ),
        });
    }

    function releaseTagFor(
        names: string[],
        tag: string = '42.22.0-20261109-1902',
    ) {
        return makeFakeGh({
            tagByUrl: Object.fromEntries(names.map((n) => [ghKeyFor(n), tag])),
        });
    }

    it('--check exits 1 and lists pending updates', () => {
        const fake = fakeRunnerFor({
            '.template-project': NEWER_PROJECT_SHA,
            '.template-mod': MOD_SHA,
        });
        const gh = releaseTagFor(['.template-project', '.template-mod']);
        const logs = captureLogs(() => {
            expect(pin.main(['--check'], fake.runner, gh.runner)).toBe(1);
        });
        expect(logs).toContain(
            `- .template-project: ${PROJECT_SHA} → ${NEWER_PROJECT_SHA} (latest release 42.22.0-20261109-1902)`,
        );
    });

    it('--check exits 0 when every pin is current', () => {
        const fake = fakeRunnerFor({
            '.template-project': PROJECT_SHA,
            '.template-mod': MOD_SHA,
        });
        const gh = releaseTagFor(['.template-project', '.template-mod']);
        const logs = captureLogs(() => {
            expect(pin.main(['--check'], fake.runner, gh.runner)).toBe(0);
        });
        expect(logs.every((line) => !line.startsWith('- '))).toBe(true);
    });

    it('--check prints (no releases) notes without flagging an update', () => {
        const fake = fakeRunnerFor({
            '.template-project': PROJECT_SHA,
            '.template-mod': MOD_SHA,
        });
        const gh = makeFakeGh({
            tagByUrl: {
                [ghKeyFor('.template-project')]: null,
                [ghKeyFor('.template-mod')]: '42.22.0-20261109-1902',
            },
        });
        const logs = captureLogs(() => {
            expect(pin.main(['--check'], fake.runner, gh.runner)).toBe(0);
        });
        expect(logs).toContain('- .template-project: (no releases)');
    });

    it('keeps the pin when default is the only selectable release', () => {
        const fake = fakeRunnerFor({
            '.template-project': PROJECT_SHA,
            '.template-mod': MOD_SHA,
        });
        const gh = makeFakeGh({
            rawByUrl: {
                [ghKeyFor('.template-project')]: success(release('default')),
                [ghKeyFor('.template-mod')]: success(
                    release('42.22.0-20261109-1902'),
                ),
            },
        });
        const logs = captureLogs(() => {
            expect(pin.main([], fake.runner, gh.runner)).toBe(0);
        });
        expect(logs).toContain('- .template-project: (no releases)');
        expect(logs).toContain('Pinned 0 template(s)');
    });

    it('exits 2 when the latest-release lookup fails', () => {
        const fake = fakeRunnerFor({
            '.template-project': NEWER_PROJECT_SHA,
        });
        const gh = makeFakeGh({
            failByUrl: {
                [ghKeyFor('.template-project')]:
                    'gh: API rate limit exceeded (HTTP 403)',
            },
        });
        const errs = captureStream('error', () => {
            expect(pin.main(['--check'], fake.runner, gh.runner)).toBe(2);
        });
        expect(errs.some((line) => line.includes('rate limit'))).toBe(true);
    });

    it('default mode applies pending updates and prints a summary', () => {
        const fake = fakeRunnerFor({
            '.template-project': NEWER_PROJECT_SHA,
            '.template-mod': MOD_SHA,
        });
        const gh = releaseTagFor(['.template-project', '.template-mod']);
        const logs = captureLogs(() => {
            expect(pin.main([], fake.runner, gh.runner)).toBe(0);
        });
        expect(fake.calls).toContainEqual([
            'update-index',
            '--cacheinfo',
            `160000,${NEWER_PROJECT_SHA},.template-legacy/.template-project`,
        ]);
        expect(logs).toContain('Pinned 1 template(s)');
    });

    it('unknown flag prints usage and exits 2 without running git or gh', () => {
        const fake = makeFakeGit();
        const logs = captureLogs(() => {
            expect(pin.main(['--bogus'], fake.runner)).toBe(2);
        });
        expect(fake.calls).toEqual([]);
        expect(logs.some((line) => line.includes('Usage:'))).toBe(true);
    });

    it('--sync materializes pinned checkouts and prints a line per move', () => {
        const fake = makeFakeGit({
            lsRemoteByUrl: {
                [URL_BY_NAME['.template-project']]:
                    `${NEWER_PROJECT_SHA}\trefs/tags/42.22.0-20261109-1902\n`,
                [URL_BY_NAME['.template-mod']]:
                    `${MOD_SHA}\trefs/tags/42.21.0\n`,
                [URL_BY_NAME['.template-workshop']]: `${WORKSHOP_SHA}\tHEAD\n`,
                [URL_BY_NAME['.template-language']]: `${LANG_SHA}\tHEAD\n`,
            },
            forEachRefOut: FOR_EACH_REF_OUT,
        });
        const gh = makeFakeGh({
            tagByUrl: {
                [ghKeyFor('.template-project')]: '42.22.0-20261109-1902',
                [ghKeyFor('.template-mod')]: '42.21.0',
            },
        });
        const logs = captureLogs(() => {
            expect(pin.main(['--sync'], fake.runner, gh.runner)).toBe(0);
        });
        expect(
            logs.filter((line) => line.startsWith('- Synced ')),
        ).toHaveLength(4);
        expect(logs).toContain(
            `- Synced .template-project (${NEWER_PROJECT_SHA})`,
        );
        expect(fake.calls).toContainEqual([
            '-C',
            '.template-legacy/.template-project',
            '-c',
            'protocol.version=2',
            'fetch',
            '--depth',
            '1',
            '--no-tags',
            'origin',
            NEWER_PROJECT_SHA,
        ]);
    });

    it('prints the error and exits 2 when git fails (error boundary)', () => {
        const runner = (args: string[]) => {
            if (args[0] === 'ls-remote') throw new Error('network down');
            return { status: 0, stdout: LS_TREE_OUTPUT, stderr: '' };
        };
        const errs = captureStream('error', () => {
            expect(pin.main([], runner)).toBe(2);
        });
        expect(errs.some((line) => line.includes('network down'))).toBe(true);
    });
});

const PIN_SHA = 'dddddddddddddddddddddddddddddddddddddddd';
const OLD_SHA = 'cccccccccccccccccccccccccccccccccccccccc';
const LANG_SHA = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const FOR_EACH_REF_OUT = 'delete refs/remotes/origin/main\n';

const SYNC_URL = 'https://github.com/escapepz/t-project';
const SYNC_CONFIG = [
    {
        name: '.template-project',
        url: SYNC_URL,
        mode: 'tag',
    },
];

const SYNC_DIR = '.template-legacy/.template-project';

function fakeForPin(revParse: { status?: number; stdout?: string }) {
    const fake = makeFakeGit({
        lsRemoteByUrl: {
            [SYNC_URL]: `${PIN_SHA}\trefs/tags/42.22.0-20261109-1902\n`,
        },
        revParseByDir: { [SYNC_DIR]: revParse },
        forEachRefOut: FOR_EACH_REF_OUT,
    });
    const gh = makeFakeGh({
        tagByUrl: { 't-project': '42.22.0-20261109-1902' },
    });
    return { fake, gh };
}

describe('syncSubmodules', () => {
    it('initializes a missing submodule at depth 1, moves it to the pin, purges', () => {
        const { fake, gh } = fakeForPin({ status: 128 });
        const logs = captureLogs(() => {
            expect(
                pin.syncSubmodules(fake.runner, SYNC_CONFIG, gh.runner),
            ).toBe(1);
        });
        expect(logs).toContain(`- Synced .template-project (${PIN_SHA})`);
        expect(fake.calls).toEqual([
            ['ls-remote', SYNC_URL],
            ['-C', SYNC_DIR, '--git-dir=.git', 'rev-parse', 'HEAD'],
            ['submodule', 'update', '--init', '--depth', '1', '--', SYNC_DIR],
            [
                '-C',
                SYNC_DIR,
                '-c',
                'protocol.version=2',
                'fetch',
                '--depth',
                '1',
                '--no-tags',
                'origin',
                PIN_SHA,
            ],
            ['-C', SYNC_DIR, 'reset', '--hard', PIN_SHA],
            [
                '-C',
                SYNC_DIR,
                'for-each-ref',
                '--format=delete %(refname)',
                'refs/remotes',
                'refs/tags',
            ],
            ['-C', SYNC_DIR, 'update-ref', '--stdin', '--no-deref'],
            ['-C', SYNC_DIR, 'reflog', 'expire', '--expire=now', '--all'],
            ['-C', SYNC_DIR, 'gc', '--prune=now', '--quiet'],
        ]);
    });

    it('only purges when the checkout already sits at the pinned sha', () => {
        const { fake, gh } = fakeForPin({ status: 0, stdout: `${PIN_SHA}\n` });
        const logs = captureLogs(() => {
            expect(
                pin.syncSubmodules(fake.runner, SYNC_CONFIG, gh.runner),
            ).toBe(0);
        });
        expect(logs).toEqual([]);
        expect(fake.calls).toEqual([
            ['ls-remote', SYNC_URL],
            ['-C', SYNC_DIR, '--git-dir=.git', 'rev-parse', 'HEAD'],
            [
                '-C',
                SYNC_DIR,
                'for-each-ref',
                '--format=delete %(refname)',
                'refs/remotes',
                'refs/tags',
            ],
            ['-C', SYNC_DIR, 'update-ref', '--stdin', '--no-deref'],
            ['-C', SYNC_DIR, 'reflog', 'expire', '--expire=now', '--all'],
            ['-C', SYNC_DIR, 'gc', '--prune=now', '--quiet'],
        ]);
    });

    it('fetches the pinned sha at depth 1 and resets when behind, then purges', () => {
        const { fake, gh } = fakeForPin({ status: 0, stdout: `${OLD_SHA}\n` });
        const logs = captureLogs(() => {
            expect(
                pin.syncSubmodules(fake.runner, SYNC_CONFIG, gh.runner),
            ).toBe(1);
        });
        expect(logs).toContain(`- Synced .template-project (${PIN_SHA})`);
        expect(fake.calls).toEqual([
            ['ls-remote', SYNC_URL],
            ['-C', SYNC_DIR, '--git-dir=.git', 'rev-parse', 'HEAD'],
            [
                '-C',
                SYNC_DIR,
                '-c',
                'protocol.version=2',
                'fetch',
                '--depth',
                '1',
                '--no-tags',
                'origin',
                PIN_SHA,
            ],
            ['-C', SYNC_DIR, 'reset', '--hard', PIN_SHA],
            [
                '-C',
                SYNC_DIR,
                'for-each-ref',
                '--format=delete %(refname)',
                'refs/remotes',
                'refs/tags',
            ],
            ['-C', SYNC_DIR, 'update-ref', '--stdin', '--no-deref'],
            ['-C', SYNC_DIR, 'reflog', 'expire', '--expire=now', '--all'],
            ['-C', SYNC_DIR, 'gc', '--prune=now', '--quiet'],
        ]);
    });

    it('pipes the for-each-ref delete list into update-ref --stdin', () => {
        const { fake, gh } = fakeForPin({ status: 0, stdout: `${OLD_SHA}\n` });
        captureLogs(() => {
            pin.syncSubmodules(fake.runner, SYNC_CONFIG, gh.runner);
        });
        const index = fake.calls.findIndex((args) => args[2] === 'update-ref');
        expect(index).toBeGreaterThan(-1);
        expect(fake.calls[index]).toEqual([
            '-C',
            SYNC_DIR,
            'update-ref',
            '--stdin',
            '--no-deref',
        ]);
        expect(fake.runOpts[index]).toEqual({ input: FOR_EACH_REF_OUT });
    });

    it('skips a tag repo with no releases, with a warning', () => {
        const fake = makeFakeGit({
            lsRemoteByUrl: {
                [SYNC_URL]: `${PIN_SHA}\trefs/tags/42.22.0-20261109-1902\n`,
            },
        });
        const gh = makeFakeGh({ tagByUrl: { 't-project': null } });
        const warns = captureStream('warn', () => {
            expect(
                pin.syncSubmodules(fake.runner, SYNC_CONFIG, gh.runner),
            ).toBe(0);
        });
        expect(fake.calls).toEqual([['ls-remote', SYNC_URL]]);
        expect(warns.some((line) => line.includes('no releases'))).toBe(true);
    });

    it('skips a branch repo whose pin cannot be resolved, with a warning', () => {
        const branchConfig = [
            {
                name: '.template-workshop',
                url: 'https://github.com/escapepz/t-workshop',
                mode: 'branch',
            },
        ];
        const fake = makeFakeGit({
            lsRemoteByUrl: {
                'https://github.com/escapepz/t-workshop':
                    'aaaa\trefs/tags/default\n',
            },
        });
        const gh = makeFakeGh();
        const warns = captureStream('warn', () => {
            expect(
                pin.syncSubmodules(fake.runner, branchConfig, gh.runner),
            ).toBe(0);
        });
        expect(fake.calls).toEqual([
            ['ls-remote', 'https://github.com/escapepz/t-workshop'],
        ]);
        expect(warns.some((line) => line.includes('pin unresolved'))).toBe(
            true,
        );
    });

    it('throws when the latest release tag is missing from ls-remote refs', () => {
        const fake = makeFakeGit({
            lsRemoteByUrl: {
                [SYNC_URL]: `${PIN_SHA}\trefs/tags/42.22.0-20261109-1902\n`,
            },
        });
        const gh = makeFakeGh({ tagByUrl: { 't-project': '42.23.0' } });
        expect(() =>
            pin.syncSubmodules(fake.runner, SYNC_CONFIG, gh.runner),
        ).toThrow(/42\.23\.0/);
    });
});

describe('defaultRunner', () => {
    it('feeds the input option into git stdin', () => {
        const content = 'hello\n';
        const res = pin.defaultRunner(['hash-object', '--stdin'], {
            input: content,
        });
        expect(res.status).toBe(0);
        expect(res.stdout.trim()).toBe(
            createHash('sha1')
                .update(`blob ${Buffer.byteLength(content)}\0`)
                .update(content)
                .digest('hex'),
        );
    });
});

describe('defaultGhRunner', () => {
    it('runs gh and reports status/stdout', () => {
        const res = pin.defaultGhRunner(['--version']);
        expect(res.status).toBe(0);
        expect(res.stdout.startsWith('gh version')).toBe(true);
    });
});
