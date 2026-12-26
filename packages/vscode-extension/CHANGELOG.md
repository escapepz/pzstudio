# Changelog

All notable changes to the **PZ Studio** VSCode extension will be documented in this file.

> **Archived history.** This changelog records `pzstudio42` in this
> repository, starting at [0.42200.1] — the `0.<gameBuild>.<patch>` version
> line. Everything before that belongs to the original **Project Zomboid
> Studio** project: the `2.242131.x` alpha releases and the `2.242170.0`
> nightly entries are archived — not carried in this codebase — at
> [`project-zomboid-studio@42.17.0` · CHANGELOG.md](https://github.com/escapepz/project-zomboid-studio/blob/42.17.0/packages/vscode-extension/CHANGELOG.md).

## [Unreleased]

### Fixed

- **Development Sync keeps a save made as the initial build returns**: the file watcher now goes live before the first build and a change that lands while it runs is applied right after it, so `Watching for changes...` and `Development sync: watching ...` print only once the session is fully wired — the generic line printed before the watcher existed, the second before the session was published, and a save made in between was lost until the next one.
- **The `pzstudio: clean` task asks for confirmation**: the same `pzstudio.confirmBeforeRun` prompt as the palette command, before it stops Development Sync and deletes the build output — cancel runs nothing and leaves the sync alone; the build targets are unchanged.

## [0.42220.1] - 2026-11-21

### Added

- **Success toasts for silent-success commands**: creating a project, adding a mod and cleaning output now confirm completion with a localized toast ("PZStudio: project created." / "mod added." / "output cleaned.") — fired only on actual success.
- **`rename` honors `pzstudio.confirmBeforeRun`**: the same consent ladder as build/clean/delete (disabled → skip, dismissed → abort, never → persist and proceed); `--yes` still bypasses.
- **Status-bar Development Sync indicator**: a muted `$(circle-slash) DevSync off` while off, `$(sync~spin) DevSync: <project folder>` while a run is in flight, with a per-phase tooltip; clicking it runs the `pzstudio.watch` toggle phase-gated — start only from idle, stop while syncing, queued stop while starting (honored once the initial build settles — the just-started session does not survive the request), no-op while stopping. The Project Explorer view shows a `1` badge with a per-phase tooltip while a run is in flight, and sync error notifications gain a 'Stop Sync' action next to 'Show Details', safe to click at any time (stops a syncing run, queues during start, no-ops otherwise).
- **The PZ Project Explorer hides entries matched by ignore rules** (`.gitignore`/`.pzstudioignore`) — the same visual treatment as dot entries — with rule-read failures failing open (every child shown); a declared mod folder hidden by rules stays "seen": hidden, not reported as missing on disk.
- **`PZ Studio: Analyze Game Log`**: runs the engine's console-log analysis on the last Project Zomboid `console.txt` session, writes the report to the **PZ Studio Game Log** output channel, and publishes every finding that names a source file as a diagnostic; findings are attributed to the mods of the first workspace folder that holds a `project.json`.

### Changed

- Bundles engine `@pzstudio/cli` 0.42220.1, which lands the e2e-sweep batch fixes and the `.gitignore` rule-source upgrade — `.gitignore` is honored next to `.pzstudioignore` on every surface with real gitignore semantics (see the CLI release notes).
- **Development Sync success popups are gone** — "Development sync started." / "Development sync stopped." no longer appear; the status-bar indicator is the run's source of truth (the start-failure toast is kept), and a start from a non-idle phase fails honestly instead of re-anchoring the in-flight run (the toggle re-checks the phase after the async project picker, so stacked invocations cannot race into a phantom run). Indicator strings ship English-only for now — the translation bundles gain them (and drop the two retired popup strings) at the next translation regen pass.
- **Monochrome brand**: the marketplace icon and the activity-bar icon use the new PZ monogram.

### Fixed

- **modinfoGenerate no longer fails with "No pzstudio project found"** — the target's project directory is injected context-aware through `generateForMod`/`generateForAll`.
- **Development Sync delivers again**: the watcher runs a self-owned Node `fs.watch` recursive leg alongside `vscode.FileSystemWatcher`, which silently ignores trees that appear after its setup; watcher failures surface instead of stalling at zero delivery.
- **Delete honors `pzstudio.confirmBeforeRun`** through the shared confirm helper (scope build/clean/delete), persisting the bypass like build and clean.
- **Build, Clean and build tasks stop Development Sync first** — the sync of the same project is stopped before the command runs (the status bar shows `DevSync off`; click it to resume), so a clean can no longer leave a partial item that sync keeps reporting as successful.

## [0.42210.3] - 2026-11-09

### Added

- **First-build success popup**: after the first successful `pzstudio build`, a one-time popup offers "See tips & updates" and opens the project landing page — once per machine, localised across all language bundles.

### Changed

- Bundles engine `@pzstudio/cli` 0.42210.3, which adds local usage logging (see the CLI release notes).
- The README banner loads from the repository instead of being packed into the VSIX (~497 KB smaller download).

### Fixed

- The `PZ Studio 42` display name is synced into every locale nls table, so all locales resolve the same marketplace display name.

## [0.42210.2] - 2026-11-08

### Changed

- **First stable-channel release** — packaged without `--pre-release`; stable-channel users auto-update onto `0.42210.2` from `0.42200.1`, and pre-release users follow it until the next pre-release lands.
- Bundles engine `@pzstudio/cli` 0.42210.2 — identical content to the `0.42210.0` pre-release (stable graduation of the `0.42210.x` line).

## [0.42210.1] - 2026-11-08

### Changed

- **Pre-release channel re-stamp** of `0.42210.0` per the channel-parity convention (odd patch = pre-release) — the marketplace never re-uses a version number across channels; identical content to `0.42210.0`.
- Bundles engine `@pzstudio/cli` 0.42210.1 — identical content to `0.42210.0`.

## [0.42210.0] - 2026-11-08

### Added

- **`PZStudio: Update` now refreshes the global legacy template cache** (`~/.pzstudio/.template-legacy`): when the bundled templates are newer (version/buildDate stamp), the shared cache is refreshed so new projects pick up current templates. The stamp is written only after the cache copy completes — an interrupted copy never poisons the cache.

### Changed

- Marketplace display name is now **PZ Studio 42** — the legacy `escapepz.pzstudio` listing keeps "PZ Studio"; display names must be unique within a publisher.
- Project and mod template defaults target **PZ 42.21.0** (vendored `.template-project` / `.template-mod` pinned to tag 42.21.0).
- Extension releases publish on the **pre-release channel** (packaged with `vsce --pre-release`).

### Fixed

- Development Sync: the flush path no longer breaks when the verbose logger sink is absent.
- Shipped legacy template copies no longer contain `.git` gitfiles from the template checkouts.

### Safety

- The bundled engine (**`@pzstudio/cli` 0.42210.0**) adds the stamp-gated legacy template cache refresh — see the `@pzstudio/cli` 0.42210.0 release notes.

---

## [0.42200.1] - 2026-11-07

### Added

- **PZ Project Explorer**: tree view mirroring workspace projects and mods with inline Build/Clean (confirmation-gated via `pzstudio.confirmBeforeRun`), build-state badges (`included` / `dev builds only` / `excluded from build`), diagnostics finding counts with tooltip, and multi-root workspace resolution.
- **Toggle Development Sync**: engine-driven incremental sync — saved files apply in order, `mod.info`/`.pzstudioignore` edits re-sync their mod, `project.json` edits trigger a full rebuild; startup failures surface and stop cleanly.
- **Run Diagnostics** quick-pick with per-project diagnostics caching; new `pzstudio.gameBuild` setting enables the `pzBuildCompatibility` check.
- **`pzstudio.openProjectJson`** — safe remediation for mods missing on disk (all destructive actions are hidden for missing mods).
- **25-language UI** with localized progress titles; `pzstudio.language` applies live.
- New settings: `pzstudio.verbose`, `pzstudio.offline`, `pzstudio.forceUpdate`, `pzstudio.build.target`, `pzstudio.gameBuild`, `pzstudio.confirmBeforeRun`.

### Changed

- Development Sync pre-filters engine output events; filtered events are reported as one aggregate line at verbose level — never per-event warnings.
- Task targets replace `pzstudio.build.target` instead of composing conflicting flags.
- Errors are actionable: a localized notification with **Show Details** opens the PZ Studio output channel; verbose runs reveal the channel automatically.
- `PZStudio: Update` refreshes templates without requiring a project.
- Development Sync failures surface through the error notification; a rejected sync pass is reported instead of failing silently.

### Fixed

- Cancelling a project picker no longer re-prompts or misreports — Build/Clean/Update abort cleanly.
- Cancel in New Project leaves the disk untouched (the destination is recorded only after verified creation).
- `--verbose` output reaches the OutputChannel (`[DEBUG]` lines).
- Doctor diagnostics are cached per project fingerprint instead of running a full doctor pass on every rescan.

### Safety

- The bundled engine (`@pzstudio/cli` 0.42200.2) includes the E1 Stage-1 ownership guard (fail-closed destinations inside the mod source tree) and the F23-WRITE alias-route guard on build/clean — see the `@pzstudio/cli` 0.42200.2 release notes.

---

_Based on the original [Project Zomboid Studio](https://github.com/Konijima/project-zomboid-studio)._