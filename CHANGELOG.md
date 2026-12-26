# Changelog

All notable changes to the **PZ Studio** monorepo, grouped per release.
Format follows [Keep a Changelog](https://keepachangelog.com/); per-version
detail lives in [`docs/releases/`](docs/releases/) (CLI) and
[`packages/vscode-extension/CHANGELOG.md`](packages/vscode-extension/CHANGELOG.md)
(extension).

Versions follow `0.<gameBuild>.<patch>`: the minor encodes the supported
Project Zomboid build (build 42.20 → `42200`), the patch bumps for
tool-only releases. Game compatibility is declared separately in
`pzBuildCompatibility` (e.g. `"42.x"`).

## [Unreleased]

### Deprecated

- **Four retired exports of `@pzstudio/cli/api` are marked deprecated on their
  declarations** — `setLogger`, `ILogger`, `setProjectDir` and
  `setVsCodeSettings` now carry the `@deprecated` tag in the CLI sources, where
  TypeScript reads it, and the re-exports in `api.ts` no longer quote internal
  notes. A host passes the same values to `createPzStudio` instead: `logger`,
  `projectDir` and `settings`.

### Fixed

- **`pzstudio watch` keeps the first save after its ready line** —
  `Watching for changes...` now prints once the file watcher is attached. It
  printed at the end of the first build, before the attach, so a save made in
  between was synced only by the next one. The change is API-wide:
  `BuildSession.start()` no longer logs that line, so a host of
  `studio.createDevSync()` from `@pzstudio/cli/api` must print it itself.
- **A failed first template download removes its leftovers** — the partial
  directory a failed download created is removed, so the next run downloads
  again instead of reusing a broken cache; a directory that existed before
  the call is left alone. One known case stays open: on Windows a
  `git clone` killed by its 120 s timeout keeps running in the background
  and the directory cannot be removed until it exits (see the 0.42220.1
  release note).

## [CLI 0.42220.1 / Extension 0.42220.1] - 2026-11-21

### CLI (@pzstudio/cli 0.42220.1) — notes: [`docs/releases/0.42220.1.md`](docs/releases/0.42220.1.md)

- **`pzstudio logs` analyzes the game's console log** — it reads the last
  Project Zomboid `console.txt` session (`--log <path>` picks another file),
  attributes the findings to the mods of the open project when one is
  discoverable, and exits 1 when the log has error-severity findings or
  could not be read; `--debug-logs` suits a log captured with `-debug`
  (DEBUG lines never become findings) and `--json` prints the envelope.
- **`pzstudio workshop-vdf` writes the SteamCMD upload file** — for the
  built main item (`--item <dir>` picks another folder) it writes a
  schema-validated `workshop.vdf` to `dist/<Item>.workshop.vdf` by default
  (`--out <file>` overrides) and prints the exact `steamcmd` upload
  command; pzstudio never runs steamcmd or any third-party tool.
- **Copy-mode deployment** — `"materialize": "copy"`, set as
  `build.materialize` in `project.json` or as the flat `materialize` key in
  `~/.pzstudio/config.json`, deploys each built item to the deployment root
  as a verified, reconciled real copy instead of the default junction;
  `build --materialize=copy` forces it for one run, `--no-materialize` skips
  deployment for one run, and `watch` refuses copy mode.
- **`outdir` is the deployment root** — builds always write the project's
  canonical `dist/` output, and each built item is exposed to the game at
  the configured `outdir` (a junction by default, a copy in copy mode);
  `pzstudio new` writes `"outdir": "~/Zomboid/Workshop"` into fresh
  `project.json` files, and with no `outdir` on either tier the build
  writes `dist/` only.
- **`watch` defaults to the outputs `build.target` selects** — with no
  target flag, `pzstudio watch` watches the `project.json` `build.target`
  outputs (both by default; the extension toggle still syncs both) and, when
  `build.target` is set, its start line names it as the variant source;
  `--production`, `--development` and `--both` still override it.
- **Per-item output marker** — every workshop item a build produces carries
  a `.pzstudio-output.json` marker at its root; the deployment cascade
  adopts a `dist/` item only when the marker is present and its `projectId`
  (a hash of the resolved project root) matches, and refuses anything else
  as `UNOWNED_TARGET`.
- **`doctor` warns on `.backup-*` folders inside the deployment root** —
  each one is reported as a `workshop-link.backup-debris` warning: the game
  scans that folder, so a backup carrying a `mod.info` registers as a
  duplicate mod; pzstudio never deletes backups.
- **`--json` envelopes for `build`, `migrate` and `update`**, plus
  `usage export --json` — machine-readable output for the everyday
  commands.
- **migrate hardening**: root-level `authors` are kept (a single
  migrated mod adopts them, otherwise they stay verbatim with a notice)
  and the migrated output is validated before success; `description`
  survives migrate → generate.
- **update hardening**: the legacy template cache and refresh use a
  staged swap — the old copy is removed only after the replacement is
  secured, so an interrupted update never poisons the cache.
- **Copy-mode prune warns with full paths** per pruned file (plus a
  total line) instead of silently deleting hand-edited files.
- **Loud refusals and honest codes**: `add` duplicate refusals exit with
  a typed `CliError`, invalid enum values exit 2 on every path (messages
  name the accepted aliases), `add --yes` is refused, and buildplan
  aggregates name the missing mod.
- **`rename` no longer renames subdirectories carrying the old mod id**
  — it warns with the full path (owner re-decision: user-designed
  skeleton directories are the user's to manage; the game does not
  require them to follow the id).
- **CLI quick-wins**: the `watch` stop message notes the exit-130 path,
  `usage export` acknowledges `--purge`, empty usage-event `meta` is
  omitted, `update` output names the cache directories and end states,
  `clean` enumerates every removed path, `migrate` warns on missing
  required fields, and the deploy docs explain the reconcile stale
  window.
- **`.gitignore` is now honored as a rule source** next to
  `.pzstudioignore` on every surface (build copy, watch, development
  sync, project explorer), through the unified engine in
  `@pzstudio/core`: within one directory `.gitignore` entries apply
  first and `.pzstudioignore` second, so `.pzstudioignore` keeps the
  higher precedence at the same level; across directories the closest
  rule file to an entry decides.
- **Wildcard, negation and leading-slash entries are now active**:
  `*.log` / `**/temp/**` get their real gitignore meaning (matching at
  any depth below the rule file), `!keep.txt` re-includes what an
  earlier rule ignored, and `/old.lua` anchors at the rule file's
  directory — all three were dead literals under the old prefix
  matcher. Plain entries are unchanged (a bare `entry` still matches
  the file or folder of that name at the rule file's own level, a
  folder with its whole subtree, never a same-name basename deeper
  down), and one realization is kept for backward-compat with existing
  fixtures: trailing slashes are stripped at parse, so `build/` also
  excludes a same-level **file** named `build`.
- **Safety rails unchanged**: rules only ever hide or copy-filter —
  they can never hide `mod.info` or the `.pzstudioignore`/`.gitignore`
  files themselves; the watch/devsync output protection (events under
  `dist/` or a deployment root) sits above the rule matcher; a
  `.gitignore` is always read as rules even under the build copy's
  dot-file option, and a changed `.gitignore` re-steers ignore handling
  exactly like a changed `.pzstudioignore`. No changes to the JSON
  contract, the exit-code matrix, or the stream contract.
- **Materialize boundary gate (data safety)**: an `outdir` equal to the
  project root or lying inside the canonical `dist/` root is refused
  (`DEPLOY_ROOT_INVALID` — hard error in build/watch, error finding in
  doctor) instead of writing links or copies into the source tree; an
  `outdir` equal to `dist/` itself stays pure-build mode (skip +
  `OUTDIR_ALIAS_DIST` info). Watch no longer materializes variants with
  an empty included-mod set (dangling junctions), a locked deployment
  slot no longer erases the doctor's workshop findings
  (`INSPECT_FAILED` per item), and generic copy-slot reconcile failures
  report `RECONCILE_FAILED` — never the healthy `COPY_SLOT` label.
- **Copy-mode deployment survives a case-only mod id rename** (e.g. after
  the two-step `pzstudio rename mymod mymod_tmp` followed by
  `pzstudio rename mymod_tmp MyMod`, since a one-step case-only rename is
  refused): the slot reconcile prunes slot-only entries before copying, and
  a fresh slot's copy marker is seeded before syncing — so an aborted pass
  cannot poison the slot.
- **Migration stamps `schemaVersion` and maps legacy workshop
  visibility**: the migrated output carries the stamped version, so the
  follow-up chain — `doctor` after `migrate`, then `build` and `rename`
  — no longer blocks on migrated legacy projects.
- **Every front-door invocation scaffolds `~/.pzstudio/config.json`** —
  `--version` and `--help` included — so the user config always exists
  before any command runs.
- **Offline template bootstrap emits one summary warning** instead of
  four duplicate notices, and `update` reports the honest per-category
  `legacy-fallback` state and an honest aggregate line instead of a
  false "refreshed successfully" when the refresh cannot run offline.
- **`workshop-vdf` parses its eight documented value flags** — they were
  declared without `takesValue`, so `--item <dir>` exited 2 with "too
  many arguments"; `item`, `out`, `login`, `id`, `appid`, `title`,
  `visibility` and `changenote` now take values.
- **Build determinism is pinned by tests**: `build` → `clean` → `build`
  is byte-identical modulo the ownership marker (the sweep's
  determinism finding was harness-side — the product is deterministic).
- **Console-log findings attribute a `KahluaException`-only
  continuation** — a stack segment with no Lua frames — to its owning
  mod via the basename tier.
- **`project.json` is never deleted before it is replaced** — the atomic writer renames the new file over the old one, so a crash between the two steps can no longer leave a project without its manifest.
- **A typo in `build.modInfo` is reported instead of overwriting** — `auto`, `skip` and `auto-if-missing` are the accepted values; anything else fails validation with a message naming the field, and the build planner treats an unknown value as `auto-if-missing`.
- **A failed `description.txt` read no longer empties the Workshop description** — development sync keeps the previous description in both outputs and reports the read error; a deleted file still clears it, as a full build does.
- **Deleting `workshop/preview.png` removes it from the synced output** — development sync propagates a deleted or renamed preview instead of shipping the old image.
- **Development sync rebuilds a vanished output folder** — if `dist/<Item>` was removed while sync was running (for example by `pzstudio clean` in another terminal), the next save performs a full rebuild instead of writing a partial item.
- **Mod ids must be safe folder names** — `project.json` validation rejects ids that contain path separators, a drive colon, Windows-invalid characters or reserved device names; `rename` refuses such a new id before touching anything, and `delete` never removes a path outside the project.
- **`add` and `new` refuse a name whose mod id is not a safe folder name** — a name such as `Nul` or `Com1` no longer creates a project that validation then rejects; the command stops with exit 2 before anything is written to the project.
- **`rename` rewrites whole words only** — renaming `test` no longer corrupts `latest` or `testmap`; URLs and folder paths that contain the old id are left alone, and `.git`, link targets and ignored files are never rewritten.
- **`rename` moves the mod folder instead of copying it** — `.git`, `.github`, `.gitmodules`, `.gitkeep` and ignored files survive a rename, a mod containing a junction can be renamed, and a locked folder makes the command stop before anything changes.
- **An unreadable `~/.pzstudio/config.json` is never overwritten** — `outdir` and `usage on|off` refuse with exit 1 and leave the file untouched (fix it or delete it to start from the defaults); every config write goes through a temp file, and a command that falls back to defaults after a read or validation error says so once.
- **Template defaults follow the pinned template releases** — the online project, mod, workshop and language templates of a fresh install now resolve to the same releases as the bundled offline copies; an existing `~/.pzstudio/config.json` keeps the refs it already records.
- **Bundled project template `42.23.0-20261221-0842`** — a fresh project's `$schema` URL points at a branch that exists (the previous template pointed at `42.20.0`, which was removed).

### Extension (pzstudio42 0.42220.1) — changelog: [`packages/vscode-extension/CHANGELOG.md`](packages/vscode-extension/CHANGELOG.md)

- **Success toasts** for `new` / add / clean; `rename` and delete honor
  `pzstudio.confirmBeforeRun` through the shared consent ladder.
- modinfoGenerate injects the project directory context-aware (no more
  "No pzstudio project found" on generated targets); Development Sync's
  watcher gains a self-owned `fs.watch` leg — deliveries no longer stall
  at zero when the project tree appears after setup.
- **Development Sync overhaul: the toggle's success popups are gone** —
  "Development sync started." / "Development sync stopped." no longer
  appear; the new status-bar indicator is the run's source of truth
  (the start-failure toast is kept).
- **New status-bar sync indicator**: a muted `$(circle-slash) DevSync
  off` while off, `$(sync~spin) DevSync: <project folder>` while a run
  is in flight, with a per-phase tooltip; clicking it runs the existing
  `pzstudio.watch` toggle, gated by the run phase — start only from
  idle, stop while syncing, queued stop while starting (honored once
  the initial build settles — the just-started session does not
  survive the request), no-op while stopping. The manager's atomic
  start gate makes a start from a non-idle phase fail honestly instead
  of re-anchoring the in-flight run (the toggle re-checks the phase
  after the async project picker), and the Project Explorer view shows
  a `1` badge with a per-phase tooltip while a run is in flight.
- **Sync error notifications gain a 'Stop Sync' action** next to 'Show
  Details', safe to click at any time (stops a syncing run, queues
  during start, no-ops otherwise). Indicator strings ship English-only
  for now — the translation bundles gain them (and drop the two retired
  popup strings) at the next translation regen pass.
- The **PZ Project Explorer hides entries matched by ignore rules**
  (`.gitignore`/`.pzstudioignore`) — the same visual treatment as dot
  entries — with rule-read failures failing open (every child shown); a
  declared mod folder hidden by rules stays "seen": it is hidden, not
  reported as missing on disk.

## [CLI 0.42210.3 / Extension 0.42210.3] - 2026-11-09

### CLI (@pzstudio/cli 0.42210.3) — notes: [`docs/releases/0.42210.3.md`](docs/releases/0.42210.3.md)

- **Usage logging** (local-only, nothing is ever uploaded): one NDJSON
  event per command (command name, duration, error code, flag names —
  never paths or values) in `~/.pzstudio/usage/`, on by default and
  announced by a one-time notice; manage with `pzstudio usage status` /
  `off [--purge]` / `export [--out <file>]`. Help/banner invocations
  record nothing — pure invocations stay side-effect-free.
- The first successful `build` prints the project landing-page URL once
  per machine on standalone runs, as a closing note after the completion
  line (`See tips & updates -> <url>`).
- No changes to the JSON contract, the exit-code matrix, or the stream
  contract.

### Extension (pzstudio42 0.42210.3) — changelog: [`packages/vscode-extension/CHANGELOG.md`](packages/vscode-extension/CHANGELOG.md)

- **First-build success popup**: after the first successful `build`, a
  one-time popup offers "See tips & updates" and opens the project landing
  page; localised across all language bundles.
- Bundles engine `@pzstudio/cli` 0.42210.3; `PZ Studio 42` display name
  synced into every locale nls table; the banner loads from the repository
  (VSIX ~497 KB smaller).
- Release channel: **pre-release** (packaged with `--pre-release`).

## [CLI 0.42210.2 / Extension 0.42210.2] - 2026-11-08

### CLI (@pzstudio/cli 0.42210.2) — notes: [`docs/releases/0.42210.2.md`](docs/releases/0.42210.2.md)

- **Stable graduation of the `0.42210.x` line** (channel parity: even patch
  = stable): identical engine content to 0.42210.0, shipped as the first
  bare version on npm `latest` — semver ranges like `^0.42210.0` resolve
  again.
- No changes to the JSON contract, the exit-code matrix, or the stream
  contract.

### Extension (pzstudio42 0.42210.2) — changelog: [`packages/vscode-extension/CHANGELOG.md`](packages/vscode-extension/CHANGELOG.md)

- First **stable-channel** release (packaged without `--pre-release`);
  stable-channel users auto-update onto `0.42210.2` from `0.42200.1`.
- Bundles engine `@pzstudio/cli` 0.42210.2 — identical content to the
  0.42210.0 pre-release.

## [CLI 0.42210.1 / Extension 0.42210.1] - 2026-11-08

### CLI (@pzstudio/cli 0.42210.1) — notes: [`docs/releases/0.42210.1.md`](docs/releases/0.42210.1.md)

- **Pre-release re-stamp** of the `0.42210.0` content (channel parity: odd
  patch = pre-release), rebuilt from tag `0.42210.0` on
  `release/0.42210.1` after the marketplace burned the bare `0.42210.0`
  name on its pre-release channel. Published bare (no `-next` stamp) to
  npm `latest`.
- No code changes; no changes to the JSON contract, the exit-code matrix,
  or the stream contract.

### Extension (pzstudio42 0.42210.1) — changelog: [`packages/vscode-extension/CHANGELOG.md`](packages/vscode-extension/CHANGELOG.md)

- Pre-release channel re-stamp of `0.42210.0` (packaged with
  `--pre-release`); pre-release users auto-update onto `0.42210.1`.
- Bundles engine `@pzstudio/cli` 0.42210.1 — identical content to
  0.42210.0.

## [CLI 0.42210.0 / Extension 0.42210.0] - 2026-11-08

### CLI (@pzstudio/cli 0.42210.0) — notes: [`docs/releases/0.42210.0.md`](docs/releases/0.42210.0.md)

- `pzstudio update` refreshes the global legacy template cache
  (`~/.pzstudio/.template-legacy`) when the bundled templates are newer —
  the stamp is written only after the copy completes; `--force-update`
  bypasses the stamp check.
- Project/mod template targets move to **PZ 42.21.0** (vendored pins and
  runtime defaults; workshop `42.0` / language `42.13.1` unchanged).
- Shipped declarations are self-contained again: internal route-guard
  helpers no longer leak Node's `Dirent` type into the
  `@pzstudio/cli/api` d.ts chain.
- No changes to the JSON contract, the exit-code matrix, or the stream
  contract.

### Extension (pzstudio42 0.42210.0) — changelog: [`packages/vscode-extension/CHANGELOG.md`](packages/vscode-extension/CHANGELOG.md)

- Marketplace display name is now **PZ Studio 42** (the legacy listing keeps
  "PZ Studio"); releases publish on the **pre-release channel**.
- Bundles engine `@pzstudio/cli` 0.42210.0; `PZStudio: Update` surfaces the
  legacy template cache refresh; project/mod template defaults target
  42.21.0.
- The legacy marketplace listing (`escapepz.pzstudio`) receives the same
  engine as a one-off bridge update **2.242170.1**; its listing content is
  replaced by the pzstudio42 README/CHANGELOG pointing at the new listing.

## [CLI 0.42200.2 / Extension 0.42200.1] - 2026-11-07

### CLI (@pzstudio/cli 0.42200.2) — notes: [`docs/releases/0.42200.2.md`](docs/releases/0.42200.2.md)

#### Safety

- **E1 Stage-1 ownership guard**: destinations inside the mod source tree
  (including nested variant layouts) refuse to adopt — delete, replace or
  overwrite — content the engine cannot prove it created. The offending
  content is preserved and reported before any mutation; empty destinations
  still adopt normally. External output roots keep the previous adoption
  semantics as a recorded deviation until the full ownership ledger lands.
- **F23-WRITE alias-route guard**: `build` and `clean` refuse to delete or
  write through a symbolic link or NTFS junction below the configured
  output root (a junction configured **as** the root keeps working). The
  build's copy never re-enters its own destination chain — output roots
  nested inside the source tree no longer self-embed (bounded
  one-generation garbage), including case-variant paths on case-insensitive
  filesystems.

#### Hardening

- Add and Delete preserve the configured raw `outdir` (fail-closed
  snapshots); missing or blank mod IDs are derived safely and
  normalized-empty identifiers are rejected; cancelled prompts abort
  without fallback or engine execution; New Project records the
  destination only after creation is verified on disk.

#### Host API

- `@pzstudio/cli/api` adds the v2 instance surface: `createPzStudio(...)`
  with explicit-context devsync/doctor/modinfo cores and
  `studio.resolveOutDir(projectDir)`. Additive only — legacy exports remain.

### Extension (pzstudio42 0.42200.1)

#### Added

- PZ Project Explorer (inline Build/Clean with confirmation, build-state
  badges, diagnostics finding counts, multi-root resolution), Toggle
  Development Sync, Run Diagnostics with per-project caching and the
  `pzstudio.gameBuild` compatibility check, `pzstudio.openProjectJson` as
  safe remediation for mods missing on disk, 25-language UI with localized
  progress titles, and six new settings (`verbose`, `offline`,
  `forceUpdate`, `build.target`, `gameBuild`, `confirmBeforeRun`).

#### Changed

- Task targets replace `pzstudio.build.target` instead of composing
  conflicting flags; errors are actionable (localized notification with
  **Show Details**); Development Sync pre-filters engine output events —
  filtered drops are reported as one aggregate line at verbose level;
  sync failures surface through the error notification.

#### Fixed

- Project-picker cancel no longer re-prompts or misreports; New Project
  cancel leaves the disk untouched; `--verbose` output reaches the output
  channel; doctor diagnostics are cached per project fingerprint.

### Not in this release

- **No automatic log/record retention or pruning** (C-17 deferred with
  disclosure): logs are retained indefinitely in this version; a future
  retention mechanism will never remove ownership evidence.

## [CLI 0.42200.1] - 2026-10-05

### CLI (@pzstudio/cli) — notes: [`docs/releases/0.42200.1.md`](docs/releases/0.42200.1.md)

- CLI-2 stream contract: `progress → stderr`, `data/result → stdout`;
  `--json` remains a strict `JSON.parse` of stdout; a successful
  `pzstudio build` prints nothing on stdout. Timestamps, colors and the
  `[INFO]` prefix are presentation, not API.
- Packaging: `dist/pzstudio.cmd` no longer ships in the tarball; README
  documents the two pnpm mental models (`dlx` vs `exec`) and the
  `pnpm approve-builds @parcel/watcher` remediation; first-run template
  note (`--offline`).

## [CLI 0.42200.0] - 2026-10-04

### CLI (@pzstudio/cli) — notes: [`docs/releases/0.42200.0.md`](docs/releases/0.42200.0.md)

- Initial public release of `@pzstudio/cli` (binary `pzstudio`). Breaking
  changes: experimental integration features are opt-in
  (`experimental.integration.*` default OFF); embedded `delete`/`rename`
  require `--yes`; usage errors exit 2 while runtime failures exit 1;
  migration/progress output moved to stderr. Node.js 20+ required.

### Extension

- Versioning aligned to the `0.<gameBuild>.<patch>` scheme (`0.42200.0`).
  The extension's changelog in this repository begins at [0.42200.1]; all
  earlier extension history — the `2.242131.x` alpha releases and the
  `2.242170.0` nightly line, written under the original **Project Zomboid
  Studio** project — is archived at
  [`project-zomboid-studio@42.17.0` · CHANGELOG.md](https://github.com/escapepz/project-zomboid-studio/blob/42.17.0/packages/vscode-extension/CHANGELOG.md)
  and is intentionally not carried in this codebase.
