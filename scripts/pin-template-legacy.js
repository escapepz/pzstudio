'use strict';

/**
 * Template pinning script for .template-legacy: config + git ref resolution
 * (config: scripts/template-pin.json), pin diff vs HEAD, gitlink staging
 * and the CLI entry (--check / apply).
 *
 * Tag-mode entries pin the repo's latest published release (non-draft,
 * non-prerelease, highest release id): the winning tag comes from
 * `gh api repos/<owner>/<repo>/releases?per_page=30`, then the existing
 * ls-remote machinery maps that exact tag to its sha. A repo whose list
 * holds no selectable release keeps its current pin; any other gh failure
 * (HTTP errors included) exits 2 — there is no highest-numeric-tag fallback.
 *
 * Every entry must be in tag mode, because the resolved tags are also
 * rendered into packages/core/src/template-releases.ts (TEMPLATE_RELEASES,
 * where DEFAULT_TEMPLATES takes its refs): the online template defaults
 * follow the same releases as the bundled offline copies.
 *
 * CommonJS on purpose: loaded directly by tests without a build step.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const DEFAULT_CONFIG_PATH = path.join(__dirname, 'template-pin.json');
const TEMPLATE_RELEASES_MODULE = 'packages/core/src/template-releases.ts';
const TEMPLATE_RELEASES_FILE = path.resolve(
    __dirname,
    '..',
    TEMPLATE_RELEASES_MODULE,
);
const VALID_MODES = ['tag', 'branch'];

/**
 * @typedef {Object} PinConfig
 * @property {string} name
 * @property {string} url
 * @property {'tag' | 'branch'} mode
 */

/**
 * @typedef {Object} LsRemoteEntry
 * @property {string} ref
 * @property {string} sha
 * @property {string} [peeledSha] commit sha of an annotated tag
 */

/**
 * Load and validate the template pin config.
 * @param {string} [configPath] defaults to scripts/template-pin.json
 * @returns {PinConfig[]}
 */
function loadConfig(configPath) {
    const file = configPath || DEFAULT_CONFIG_PATH;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(raw)) {
        throw new Error(`template pin config must be an array: ${file}`);
    }
    return raw.map((entry) => {
        if (!entry || typeof entry.name !== 'string' || entry.name === '') {
            throw new Error(`template pin entry missing "name": ${file}`);
        }
        if (typeof entry.url !== 'string' || entry.url === '') {
            throw new Error(`template pin entry "${entry.name}" missing "url"`);
        }
        if (!VALID_MODES.includes(entry.mode)) {
            throw new Error(
                `template pin entry "${entry.name}" has invalid mode ${JSON.stringify(entry.mode)} (expected "tag" or "branch")`,
            );
        }
        return { name: entry.name, url: entry.url, mode: entry.mode };
    });
}

/**
 * Parse `git ls-remote` output ("<sha>\t<ref>" lines). A line whose ref
 * ends in "^{}" is the peeled commit of an annotated tag; it is attached
 * as `peeledSha` on the entry for the stripped base ref instead of
 * becoming an entry of its own. Malformed lines (no separator, empty
 * sha or ref) are ignored.
 * @param {string} stdout
 * @returns {LsRemoteEntry[]}
 */
function parseLsRemoteTags(stdout) {
    const peeled = [];
    const byRef = new Map();
    const entries = [];
    for (const line of stdout.split(/\r?\n/)) {
        const sep = line.indexOf('\t');
        if (sep <= 0) continue;
        const sha = line.slice(0, sep).trim();
        const ref = line.slice(sep + 1).trim();
        if (sha === '' || ref === '') continue;
        if (ref.endsWith('^{}')) {
            peeled.push({ sha, baseRef: ref.slice(0, -3) });
            continue;
        }
        const entry = { ref, sha };
        entries.push(entry);
        byRef.set(ref, entry);
    }
    for (const { sha, baseRef } of peeled) {
        const base = byRef.get(baseRef);
        if (base) base.peeledSha = sha;
    }
    return entries;
}

/**
 * Extract "<owner>/<repo>" from a GitHub clone url. Accepts the https and
 * ssh shapes, with an optional trailing `.git` or `/`. Any other shape
 * (including other forges) returns undefined — callers turn that into an
 * internal error rather than guessing a repo.
 * @param {string} url
 * @returns {string | undefined}
 */
function parseOwnerRepo(url) {
    const match =
        /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
            url,
        );
    return match ? `${match[1]}/${match[2]}` : undefined;
}

/**
 * @typedef {(args: string[]) =>
 *     { status: number; stdout: string; stderr: string }} GhRunner
 */

/**
 * Resolve the tag of a repo's latest published release (non-draft,
 * non-prerelease, highest release id) from
 * `gh api repos/<owner>/<repo>/releases?per_page=30`. The winner is read
 * off the release `id`, never off `created_at`: the workshop and language
 * template repos carry releases whose `created_at` runs against their
 * release order.
 * @param {GhRunner} ghRunner
 * @param {string} url entry url; owner/repo is parsed from it
 * @returns {string | undefined} the release tag name, or undefined when the
 *     list has no selectable entry (the caller keeps the pin and reports
 *     `(no releases)`)
 * @throws {Error} on any other failure (gh missing, auth, rate limit,
 *     network, HTTP error, malformed response) — callers exit 2, never
 *     falling back to a numeric-tag guess
 */
function fetchLatestReleaseTag(ghRunner, url) {
    const ownerRepo = parseOwnerRepo(url);
    if (!ownerRepo) {
        throw new Error(`template pin url is not a GitHub repo url: ${url}`);
    }
    const endpoint = `repos/${ownerRepo}/releases?per_page=30`;
    const res = ghRunner(['api', endpoint]);
    if (res.status !== 0) {
        const detail = (res.stderr || res.stdout).trim();
        throw new Error(
            `gh api ${endpoint} failed (${res.status}): ${detail || '(no output)'}`,
        );
    }
    const malformed = (why) =>
        new Error(
            `gh api ${endpoint} returned a malformed release list: ${why}`,
        );
    const body = res.stdout.trim();
    if (body === '') throw malformed('empty body');
    let releases;
    try {
        releases = JSON.parse(body);
    } catch {
        releases = undefined;
    }
    if (!Array.isArray(releases)) throw malformed('not a JSON array');
    let latest;
    for (const release of releases) {
        if (release?.draft || release?.prerelease) continue;
        const tag = release?.tag_name;
        if (typeof tag !== 'string' || tag === '') {
            throw malformed('a published release has no tag name');
        }
        // `default` is a legacy alias for HEAD that the old PZ Studio line
        // still resolves, and the owner keeps such a release in the workshop
        // and language template repos. It loses by id today; this line
        // guards against a re-cut.
        if (tag === 'default') continue;
        if (typeof release.id !== 'number') {
            throw malformed(`release "${tag}" has no numeric id`);
        }
        if (!latest || release.id > latest.id) latest = release;
    }
    return latest?.tag_name;
}

/**
 * Resolve a pin to the commit sha to pin against.
 * @param {LsRemoteEntry[]} entries parsed `git ls-remote` output
 * @param {'tag' | 'branch'} mode
 * @param {string} [latestTag] tag mode only: tag_name of the repo's latest
 *     published release (see fetchLatestReleaseTag)
 * @returns {{ sha: string; source: string } | undefined} undefined only in
 *     branch mode when the remote exposes no HEAD/branch; tag mode throws
 *     instead so an inconsistent remote never silently stalls the pin
 */
function resolvePin(entries, mode, latestTag) {
    if (mode === 'branch') {
        const head = entries.find((e) => e.ref === 'HEAD');
        if (head) return { sha: head.sha, source: 'HEAD' };
        const branch = entries.find((e) => e.ref.startsWith('refs/heads/'));
        if (branch) return { sha: branch.sha, source: branch.ref };
        return undefined;
    }
    if (!latestTag) {
        throw new Error('tag-mode resolution requires a latest-release tag');
    }
    const ref = `refs/tags/${latestTag}`;
    const entry = entries.find((e) => e.ref === ref);
    if (!entry) {
        throw new Error(
            `latest release tag "${latestTag}" has no ${ref} entry in git ls-remote output`,
        );
    }
    return {
        sha: entry.peeledSha ?? entry.sha,
        source: `latest release ${latestTag}`,
    };
}

/**
 * Runs a git command and returns its result.
 * @typedef {(args: string[], opts?: { cwd?: string; input?: string }) =>
 *     { status: number; stdout: string; stderr: string }} GitRunner
 */

/**
 * A pending pin change: the gitlink `name` moves from the currently pinned
 * `from` sha (undefined when the template is not in the index yet) to `to`,
 * resolved from `source`.
 * @typedef {Object} Update
 * @property {string} name
 * @property {string | undefined} from
 * @property {string} to
 * @property {string} source
 */

/**
 * Read the gitlink shas currently pinned under .template-legacy/ in HEAD's
 * tree (`git ls-tree HEAD .template-legacy/`). Only `160000 commit` entries
 * are kept, keyed by their name below .template-legacy/.
 * @param {GitRunner} runner
 * @returns {Map<string, string>} gitlink name -> pinned sha
 */
function readCurrentPins(runner) {
    const res = runner(['ls-tree', 'HEAD', '.template-legacy/']);
    if (res.status !== 0) {
        throw new Error(
            `git ls-tree HEAD .template-legacy/ failed (${res.status}): ${res.stderr.trim()}`,
        );
    }
    const pins = new Map();
    for (const line of res.stdout.split(/\r?\n/)) {
        const sep = line.indexOf('\t');
        if (sep <= 0) continue;
        const meta = line.slice(0, sep).trim().split(/\s+/);
        const filePath = line.slice(sep + 1).trim();
        const [mode, kind, sha] = meta;
        if (mode !== '160000' || kind !== 'commit' || !sha) continue;
        const prefix = '.template-legacy/';
        if (!filePath.startsWith(prefix)) continue;
        const name = filePath.slice(prefix.length);
        if (name !== '') pins.set(name, sha);
    }
    return pins;
}

/**
 * Compare every config entry's resolved pin against the currently pinned
 * sha. Tag-mode entries resolve to the repo's latest published release
 * (non-draft, non-prerelease, highest release id, see fetchLatestReleaseTag);
 * a repo with no selectable release produces a `(no releases)` note and no
 * update, while a gh api failure throws. Branch-mode entries whose pin
 * cannot be resolved are skipped silently. An update is emitted whenever the
 * resolved sha differs from the pinned one (including templates not pinned
 * at all yet).
 * @param {GitRunner} runner
 * @param {PinConfig[]} config
 * @param {GhRunner} [ghRunner]
 * @param {Record<string, string>} [releases] receives the release tag of
 *     every tag-mode entry that has one, keyed by template category
 * @returns {{ updates: Update[]; notes: string[] }} notes are pre-formatted
 *     report lines for skipped-but-notable entries
 * @throws {Error} when git or the GitHub API fails (CLI exit 2)
 */
function computeUpdates(
    runner,
    config,
    ghRunner = defaultGhRunner,
    releases = {},
) {
    const current = readCurrentPins(runner);
    const updates = [];
    const notes = [];
    for (const entry of config) {
        const res = runner(['ls-remote', entry.url]);
        if (res.status !== 0) {
            throw new Error(
                `git ls-remote ${entry.url} failed (${res.status}): ${res.stderr.trim()}`,
            );
        }
        const entries = parseLsRemoteTags(res.stdout);
        let resolved;
        if (entry.mode === 'tag') {
            const tag = fetchLatestReleaseTag(ghRunner, entry.url);
            if (tag === undefined) {
                notes.push(`- ${entry.name}: (no releases)`);
                continue;
            }
            releases[categoryOf(entry)] = tag;
            resolved = resolvePin(entries, entry.mode, tag);
        } else {
            resolved = resolvePin(entries, entry.mode);
            if (!resolved) continue;
        }
        if (current.get(entry.name) === resolved.sha) continue;
        updates.push({
            name: entry.name,
            from: current.get(entry.name),
            to: resolved.sha,
            source: resolved.source,
        });
    }
    return { updates, notes };
}

/**
 * Stage the new gitlink shas in the index (`git update-index --cacheinfo`).
 * Index-only staging keeps the worktree untouched; the resulting commit
 * updates the tree without a dirty status.
 * @param {GitRunner} runner
 * @param {Update[]} updates
 * @returns {number} number of gitlinks staged
 */
function applyUpdates(runner, updates) {
    let applied = 0;
    for (const update of updates) {
        const res = runner([
            'update-index',
            '--cacheinfo',
            `160000,${update.to},.template-legacy/${update.name}`,
        ]);
        if (res.status !== 0) {
            throw new Error(
                `git update-index .template-legacy/${update.name} failed (${res.status}): ${res.stderr.trim()}`,
            );
        }
        applied++;
    }
    return applied;
}

/**
 * Purge everything but the single checked-out commit from a depth-1
 * submodule checkout: remote-tracking refs and tags are deleted by piping
 * `for-each-ref` output into `update-ref --stdin`, then reflogs are expired
 * and unreachable objects pruned so `rev-list --count HEAD` stays at 1.
 * @param {GitRunner} runner
 * @param {string} dir checkout path relative to the repo root
 */
function purgeSubmoduleRefs(runner, dir) {
    const refs = runner([
        '-C',
        dir,
        'for-each-ref',
        '--format=delete %(refname)',
        'refs/remotes',
        'refs/tags',
    ]);
    if (refs.status !== 0) {
        throw new Error(
            `git for-each-ref ${dir} failed (${refs.status}): ${refs.stderr.trim()}`,
        );
    }
    // --no-deref: origin/HEAD is a symref to origin/main; deleting both in
    // one transaction is rejected as "multiple updates" unless the symref
    // itself is the update target.
    const del = runner(['-C', dir, 'update-ref', '--stdin', '--no-deref'], {
        input: refs.stdout,
    });
    if (del.status !== 0) {
        throw new Error(
            `git update-ref ${dir} failed (${del.status}): ${del.stderr.trim()}`,
        );
    }
    const reflog = runner([
        '-C',
        dir,
        'reflog',
        'expire',
        '--expire=now',
        '--all',
    ]);
    if (reflog.status !== 0) {
        throw new Error(
            `git reflog expire ${dir} failed (${reflog.status}): ${reflog.stderr.trim()}`,
        );
    }
    const gc = runner(['-C', dir, 'gc', '--prune=now', '--quiet']);
    if (gc.status !== 0) {
        throw new Error(
            `git gc ${dir} failed (${gc.status}): ${gc.stderr.trim()}`,
        );
    }
}

/**
 * Materialize depth-1 pinned checkouts under .template-legacy/. Per config
 * entry the pin is resolved from `git ls-remote` (tag mode: the repo's
 * latest published release, non-draft, non-prerelease, highest release id,
 * via gh api); a repo with no selectable release or a branch repo whose pin
 * cannot be resolved is skipped with a warning. A missing checkout is
 * initialized via `submodule update --init --depth 1`; a checkout not at
 * the pin is moved there with a depth-1 fetch + `reset --hard`. Every
 * visited checkout is purged of extra refs/reflogs/objects afterwards. Flat
 * rule: no --recursive anywhere, so nested submodule content (e.g.
 * .libraries) is never pulled. Prints a `- Synced <name> (<sha>)` line per
 * move.
 * @param {GitRunner} runner
 * @param {PinConfig[]} config
 * @param {GhRunner} [ghRunner]
 * @param {Record<string, string>} [releases] receives the release tag of
 *     every tag-mode entry that has one, keyed by template category
 * @returns {number} number of submodules moved to their pin
 */
function syncSubmodules(
    runner,
    config,
    ghRunner = defaultGhRunner,
    releases = {},
) {
    let moved = 0;
    for (const entry of config) {
        const res = runner(['ls-remote', entry.url]);
        if (res.status !== 0) {
            throw new Error(
                `git ls-remote ${entry.url} failed (${res.status}): ${res.stderr.trim()}`,
            );
        }
        const entries = parseLsRemoteTags(res.stdout);
        let resolved;
        if (entry.mode === 'tag') {
            const tag = fetchLatestReleaseTag(ghRunner, entry.url);
            if (tag === undefined) {
                console.warn(`- ${entry.name}: (no releases), skipped`);
                continue;
            }
            releases[categoryOf(entry)] = tag;
            resolved = resolvePin(entries, entry.mode, tag);
        } else {
            resolved = resolvePin(entries, entry.mode);
            if (!resolved) {
                console.warn(`- ${entry.name}: pin unresolved, skipped`);
                continue;
            }
        }
        const dir = `.template-legacy/${entry.name}`;
        // --git-dir=.git pins discovery to the submodule's own .git: a plain
        // `rev-parse` would walk up and silently answer with the
        // superproject's HEAD when the submodule is not initialized.
        const head = runner(['-C', dir, '--git-dir=.git', 'rev-parse', 'HEAD']);
        if (head.status === 0 && head.stdout.trim() === resolved.sha) {
            purgeSubmoduleRefs(runner, dir);
            continue;
        }
        if (head.status !== 0) {
            const init = runner([
                'submodule',
                'update',
                '--init',
                '--depth',
                '1',
                '--',
                dir,
            ]);
            if (init.status !== 0) {
                throw new Error(
                    `git submodule update ${dir} failed (${init.status}): ${init.stderr.trim()}`,
                );
            }
        }
        const fetch = runner([
            '-C',
            dir,
            '-c',
            'protocol.version=2',
            'fetch',
            '--depth',
            '1',
            '--no-tags',
            'origin',
            resolved.sha,
        ]);
        if (fetch.status !== 0) {
            throw new Error(
                `git fetch ${dir} failed (${fetch.status}): ${fetch.stderr.trim()}`,
            );
        }
        const reset = runner(['-C', dir, 'reset', '--hard', resolved.sha]);
        if (reset.status !== 0) {
            throw new Error(
                `git reset ${dir} failed (${reset.status}): ${reset.stderr.trim()}`,
            );
        }
        purgeSubmoduleRefs(runner, dir);
        moved++;
        console.log(`- Synced ${entry.name} (${resolved.sha})`);
    }
    return moved;
}

/**
 * The template category a config entry pins: `.template-<category>`.
 * @param {PinConfig} entry
 * @returns {string}
 */
function categoryOf(entry) {
    return entry.name.slice('.template-'.length);
}

/**
 * Render the text of packages/core/src/template-releases.ts: one release
 * line per category, in the order of `tags`.
 * @param {Record<string, string>} tags category -> release tag
 * @returns {string}
 */
function renderTemplateReleases(tags) {
    return [
        '// Generated by scripts/pin-template-legacy.js. Do not edit by hand.',
        "import type { TemplateCategory } from './project';",
        '',
        '/** Release tag of each bundled template. Kept equal to the .template-legacy pins by the pin script. */',
        'export const TEMPLATE_RELEASES: Record<TemplateCategory, string> = {',
        ...Object.entries(tags).map(
            ([category, tag]) => `    ${category}: '${tag}',`,
        ),
        '};',
        '',
    ].join('\n');
}

/**
 * The tracked module as it sits on disk, line endings normalized to LF;
 * undefined when the file does not exist.
 * @returns {string | undefined}
 */
function readTemplateReleases() {
    let text;
    try {
        text = fs.readFileSync(TEMPLATE_RELEASES_FILE, 'utf8');
    } catch (err) {
        if (err.code === 'ENOENT') return undefined;
        throw err;
    }
    return text.replace(/\r\n/g, '\n');
}

/**
 * The release a module text records for a category; undefined when it has
 * none (including when the module does not exist).
 * @param {string | undefined} text
 * @param {string} category
 * @returns {string | undefined}
 */
function recordedRelease(text, category) {
    const match = new RegExp(`^    ${category}: '(.*)',$`, 'm').exec(
        text ?? '',
    );
    return match ? match[1] : undefined;
}

/**
 * The release tag of every config category, in config order, for the
 * generated module: the release resolved for the repo, else the one the
 * tracked module records. A repo without a release keeps its pin, so it
 * keeps its recorded tag too.
 * @param {PinConfig[]} config
 * @param {Record<string, string>} resolved category -> release tag, as
 *     filled by computeUpdates / syncSubmodules
 * @returns {Record<string, string>}
 * @throws {Error} when a category has neither a release nor a recorded tag
 */
function templateReleaseTags(config, resolved) {
    const tracked = readTemplateReleases();
    const tags = {};
    for (const entry of config) {
        const category = categoryOf(entry);
        tags[category] =
            resolved[category] ?? recordedRelease(tracked, category);
        if (!tags[category]) {
            throw new Error(
                `template releases need a release for every entry: ${entry.name}`,
            );
        }
    }
    return tags;
}

/**
 * `--check` report lines for a module that differs from what `tags`
 * renders to: one per category whose recorded release differs, or a single
 * line when only the rest of the text differs.
 * @param {Record<string, string>} tags
 * @returns {string[]} empty when the tracked module is current
 */
function releaseUpdateLines(tags) {
    const tracked = readTemplateReleases();
    if (tracked === renderTemplateReleases(tags)) return [];
    const lines = Object.entries(tags)
        .filter(([category, tag]) => recordedRelease(tracked, category) !== tag)
        .map(([category, tag]) => {
            const from = recordedRelease(tracked, category) ?? '(none)';
            return `- template-releases.ts: ${category} ${from} → ${tag}`;
        });
    return lines.length
        ? lines
        : ['- template-releases.ts: differs from the generated text'];
}

/**
 * Write the module for `tags`, and stage it unless `stage` is false (`--sync`).
 * @param {GitRunner} runner
 * @param {Record<string, string>} tags
 * @param {boolean} stage
 * @throws {Error} when git add fails
 */
function writeTemplateReleases(runner, tags, stage) {
    fs.writeFileSync(TEMPLATE_RELEASES_FILE, renderTemplateReleases(tags));
    if (!stage) return;
    const res = runner(['add', '--', TEMPLATE_RELEASES_MODULE]);
    if (res.status !== 0) {
        throw new Error(
            `git add ${TEMPLATE_RELEASES_MODULE} failed (${res.status}): ${res.stderr.trim()}`,
        );
    }
}

const USAGE = [
    'Usage: node scripts/pin-template-legacy.js [--check | --sync]',
    '',
    '  --check   print pending pin updates (gitlinks, template releases); exit 1 when any exist, 0 otherwise',
    '  --sync    materialize depth-1 pinned checkouts under .template-legacy/ and rewrite template-releases.ts',
    '  (default) apply pending pin updates via git update-index, stage template-releases.ts, print a summary',
].join('\n');

/**
 * CLI entry: `--check` reports pending updates (exit 1 when any exist);
 * `--sync` materializes depth-1 pinned checkouts; the default mode applies
 * the pin updates and prints a summary. All three also bring
 * packages/core/src/template-releases.ts in line with the resolved
 * releases: `--check` reports a difference, `--sync` writes the module,
 * the default mode writes and stages it. A branch-mode entry exits 2
 * before anything runs, because the module needs a release for every
 * entry. Git or GitHub API failures print to stderr and exit 2.
 * @param {string[]} argv command-line arguments (no node/script prefix)
 * @param {GitRunner} [runner] git runner; defaults to spawning real git
 * @param {GhRunner} [ghRunner] gh runner; defaults to spawning real gh
 * @returns {number} process exit code
 */
function main(argv, runner = defaultRunner, ghRunner = defaultGhRunner) {
    let check = false;
    let sync = false;
    for (const arg of argv) {
        if (arg === '--check') {
            check = true;
        } else if (arg === '--sync') {
            sync = true;
        } else {
            console.log(USAGE);
            return 2;
        }
    }
    try {
        const config = loadConfig();
        const branchEntry = config.find((entry) => entry.mode === 'branch');
        if (branchEntry) {
            throw new Error(
                `template releases need tag mode for every entry: ${branchEntry.name}`,
            );
        }
        const releases = {};
        if (check) {
            const { updates, notes } = computeUpdates(
                runner,
                config,
                ghRunner,
                releases,
            );
            const releaseLines = releaseUpdateLines(
                templateReleaseTags(config, releases),
            );
            for (const update of updates) {
                console.log(
                    `- ${update.name}: ${update.from ?? '(none)'} → ${update.to} (${update.source})`,
                );
            }
            for (const line of releaseLines) console.log(line);
            for (const note of notes) console.log(note);
            return updates.length || releaseLines.length ? 1 : 0;
        }
        if (sync) {
            syncSubmodules(runner, config, ghRunner, releases);
            writeTemplateReleases(
                runner,
                templateReleaseTags(config, releases),
                false,
            );
            return 0;
        }
        const { updates, notes } = computeUpdates(
            runner,
            config,
            ghRunner,
            releases,
        );
        for (const note of notes) console.log(note);
        const tags = templateReleaseTags(config, releases);
        const applied = applyUpdates(runner, updates);
        writeTemplateReleases(runner, tags, true);
        console.log(`Pinned ${applied} template(s)`);
        return 0;
    } catch (err) {
        console.error(err instanceof Error ? err.message : String(err));
        return 2;
    }
}

/**
 * Real GitRunner: spawns `git` with piped stdout/stderr. `opts` is forwarded
 * to spawnSync (e.g. cwd, input).
 * @param {string[]} args
 * @param {{ cwd?: string; input?: string }} [opts]
 * @returns {{ status: number; stdout: string; stderr: string }}
 */
function defaultRunner(args, opts) {
    const res = spawnSync('git', args, {
        // `input` needs a piped stdin: with stdio[0] ignored, spawnSync
        // silently drops the input (update-ref --stdin would read EOF).
        stdio: [
            opts && opts.input !== undefined ? 'pipe' : 'ignore',
            'pipe',
            'pipe',
        ],
        encoding: 'utf8',
        timeout: 120_000,
        ...opts,
    });
    return {
        status: res.status ?? -1,
        stdout: res.stdout ?? '',
        stderr: res.stderr ?? '',
    };
}

/**
 * Real GhRunner: spawns `gh` with piped stdout/stderr. Spawn failures
 * (gh missing, timeout) surface as status -1 with the error message on
 * stderr so callers fail loudly instead of silently skipping the entry.
 * @param {string[]} args
 * @returns {{ status: number; stdout: string; stderr: string }}
 */
function defaultGhRunner(args) {
    const res = spawnSync('gh', args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
        timeout: 120_000,
    });
    return {
        status: res.status ?? -1,
        stdout: res.stdout ?? '',
        stderr: res.stderr || (res.error ? res.error.message : ''),
    };
}

module.exports = {
    loadConfig,
    parseLsRemoteTags,
    parseOwnerRepo,
    fetchLatestReleaseTag,
    resolvePin,
    readCurrentPins,
    computeUpdates,
    applyUpdates,
    syncSubmodules,
    renderTemplateReleases,
    readTemplateReleases,
    main,
    defaultRunner,
    defaultGhRunner,
};

if (require.main === module) {
    process.exit(main(process.argv.slice(2)));
}
