# PZ Studio

![PZ Studio banner](docs/brand/pz-studio-github-social-1280x640.svg)

> PZ Studio — create, validate, build and live-sync
> Project Zomboid **Build 42** Lua mods from one engine.

[![VS Marketplace Version](https://vsmarketplacebadges.dev/version-short/escapepz.pzstudio42.svg?style=flat-square&color=007acc&labelColor=000000)](https://marketplace.visualstudio.com/items?itemName=escapepz.pzstudio42)
[![Open VSX Version](https://img.shields.io/open-vsx/v/escapepz/pzstudio42?style=flat-square&color=007acc&labelColor=000000)](https://open-vsx.org/extension/escapepz/pzstudio42)
[![npm](https://img.shields.io/npm/v/@pzstudio/cli?style=flat-square&labelColor=000000)](https://www.npmjs.com/package/@pzstudio/cli)
[![Project Zomboid](https://img.shields.io/badge/Project%20Zomboid-42.x-orange.svg?style=flat-square&labelColor=000000)](https://projectzomboid.com/)
[![CI](https://img.shields.io/github/actions/workflow/status/escapepz/pzstudio/ci.yml?branch=main&style=flat-square)](https://github.com/escapepz/pzstudio/actions/workflows/ci.yml)
[![Ask_Zread](https://img.shields.io/badge/Ask_Zread-_.svg?style=flat-square&color=00b0aa&labelColor=000000&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB3aWR0aD0iMTYiIGhlaWdodD0iMTYiIHZpZXdCb3g9IjAgMCAxNiAxNiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPHBhdGggZD0iTTQuOTYxNTYgMS42MDAxSDIuMjQxNTZDMS44ODgxIDEuNjAwMSAxLjYwMTU2IDEuODg2NjQgMS42MDE1NiAyLjI0MDFWNC45NjAxQzEuNjAxNTYgNS4zMTM1NiAxLjg4ODEgNS42MDAxIDIuMjQxNTYgNS42MDAxSDQuOTYxNTZDNS4zMTUwMiA1LjYwMDEgNS42MDE1NiA1LjMxMzU2IDUuNjAxNTYgNC45NjAxVjIuMjQwMUM1LjYwMTU2IDEuODg2NjQgNS4zMTUwMiAxLjYwMDEgNC45NjE1NiAxLjYwMDFaIiBmaWxsPSIjZmZmIi8%2BCjxwYXRoIGQ9Ik00Ljk2MTU2IDEwLjM5OTlIMi4yNDE1NkMxLjg4ODEgMTAuMzk5OSAxLjYwMTU2IDEwLjY4NjQgMS42MDE1NiAxMS4wMzk5VjEzLjc1OTlDMS42MDE1NiAxNC4xMTM0IDEuODg4MSAxNC4zOTk5IDIuMjQxNTYgMTQuMzk5OUg0Ljk2MTU2QzUuMzE1MDIgMTQuMzk5OSA1LjYwMTU2IDE0LjExMzQgNS42MDE1NiAxMy43NTk5VjExLjAzOTlDNS42MDE1NiAxMC42ODY0IDUuMzE1MDIgMTAuMzk5OSA0Ljk2MTU2IDEwLjM5OTlaIiBmaWxsPSIjZmZmIi8%2BCjxwYXRoIGQ9Ik0xMy43NTg0IDEuNjAwMUgxMS4wMzg0QzEwLjY4NSAxLjYwMDEgMTAuMzk4NCAxLjg4NjY0IDEwLjM5ODQgMi4yNDAxVjQuOTYwMUMxMC4zOTg0IDUuMzEzNTYgMTAuNjg1IDUuNjAwMSAxMS4wMzg0IDUuNjAwMUgxMy43NTg0QzE0LjExMTkgNS42MDAxIDE0LjM5ODQgNS4zMTM1NiAxNC4zOTg0IDQuOTYwMVYyLjI0MDFDMTQuMzk4NCAxLjg4NjY0IDE0LjExMTkgMS42MDAxIDEzLjc1ODQgMS42MDAxWiIgZmlsbD0iI2ZmZiIvPgo8cGF0aCBkPSJNNCAxMkwxMiA0TDQgMTJaIiBmaWxsPSIjZmZmIi8%2BCjxwYXRoIGQ9Ik00IDEyTDEyIDQiIHN0cm9rZT0iI2ZmZiIgc3Ryb2tlLXdpZHRoPSIxLjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgo8L3N2Zz4K&logoColor=ffffff)](https://zread.ai/escapepz/pzstudio)
[![DeepWiki](https://img.shields.io/badge/DeepWiki-_.svg?style=flat-square&color=6a0dad&labelColor=000000&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB3aWR0aD0iMTYiIGhlaWdodD0iMTYiIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIiBzdHJva2U9IndoaXRlIiBzdHJva2Utd2lkdGg9IjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI%2BPHBhdGggZD0iTTEyIDJMMiA3bDEwIDUgMTAtNS0xMC01eiIvPjxwYXRoIGQ9Ik0yIDE3bDEwIDUgMTAtNXBNMiAxMmwxMCA1IDEwLTUiLz48L3N2Zz4%3D&logoColor=ffffff)](https://deepwiki.com/escapepz/pzstudio)

**PZ Studio** ships two surfaces over one shared engine:

- **`pzstudio` CLI** (`@pzstudio/cli`) — scaffold, validate, build and watch
  mod projects from any terminal. Node 20+, zero-install via `npx` /
  `pnpm dlx`.
- **VS Code extension** (`pzstudio42`) — PZ Project Explorer, one-click
  Build/Clean, per-project diagnostics and Development Sync, driven by the
  same engine.

Upstream: this branch targets Build 42; the original
[Konijima/project-zomboid-studio](https://github.com/Konijima/project-zomboid-studio)
repository carries Build 41 (Legacy) support.

## Highlights

- **Project scaffolding & maintenance** — `new`, `add`, `rename`, `delete`,
  `modconfig`; `.pzstudioignore` filtering; template cache with explicit
  refresh (`pzstudio update`, `--force-update`).
- **Build 42 layouts** — `pzstudio modinfo generate` authors `mod.info`
  into `common` / `42` / branch folders; `pzBuildCompatibility` declares
  game compatibility per project and per package.
- **Dual workshop outputs** — one build produces the main workshop output
  plus an unlisted `dev_branch` output (`_dev` mod ids) for multiplayer
  testing.
- **Workshop upload file** — `pzstudio workshop-vdf` writes a
  schema-validated SteamCMD `workshop.vdf` for a built item and prints the
  exact `steamcmd` upload command.
- **Doctor diagnostics** — Problem/Cause/Try findings across project,
  environment, filesystem, templates, mods and build target; machine
  `--json` envelopes for `list` and `doctor`.
- **Game log analysis** — `pzstudio logs` reads the last Project Zomboid
  `console.txt` session and attributes its findings to the mods of the open
  project; `--json` prints the envelope.
- **Development Sync** — `pzstudio watch` (or the extension toggle) keeps
  the workshop outputs synced as you save: files apply incrementally,
  `mod.info`/`.pzstudioignore` edits re-sync their mod, `project.json`
  edits trigger a full rebuild.
- **Localized UI** — the extension ships in 25 languages; errors are
  actionable (localized notification with **Show Details** opening the
  output channel).
- **Fail-closed safety** — destinations inside the mod source tree refuse
  to adopt content the engine cannot prove it created; `build` and `clean`
  refuse to mutate through symlink/junction routes below the configured
  output root. Logs and engine records are retained indefinitely — no
  automatic pruning.

## Usage logging

PZ Studio keeps local usage logs so you can inspect — and, if you choose,
share — what the tool did on your machine: one NDJSON event per command
(command name, duration, error code, flag names — never paths or flag
values) in `~/.pzstudio/usage/`. Logging is **on by default**, announced by
a one-time notice on first write, and **nothing is ever uploaded**.

- Inspect: `pzstudio usage status`
- Turn off: `pzstudio usage off` (add `--purge` to also delete the logs)
- Share: `pzstudio usage export` bundles the logs into a zip you can attach
  to an issue; `--out <file>` picks the destination
- Deleting `~/.pzstudio/config.json` resets logging to the default (on)

Note: a process that is already running (for example the VS Code extension)
keeps logging until it is restarted after `pzstudio usage off`.

## Install

### CLI

Zero-install on any machine with Node 20+:

```bash
npx -y @pzstudio/cli@latest new "My First Mod"
cd <path printed by the command>
npx -y @pzstudio/cli@latest doctor      # verify the setup
npx -y @pzstudio/cli@latest watch       # sync outputs while you edit
npx -y @pzstudio/cli@latest build       # build once into the configured outdir
```

`new` downloads templates from GitHub on first use — add `--offline` to
scaffold from bundled templates. pnpm users: `pnpm dlx @pzstudio/cli@latest …`
(and once per project, `pnpm approve-builds @parcel/watcher` if the watcher
needs its native build). Global and pinned installs, troubleshooting and
embedding: [`packages/cli/README.md`](packages/cli/README.md).

### VS Code extension

Install from the
[Marketplace](https://marketplace.visualstudio.com/items?itemName=escapepz.pzstudio42)
or build a VSIX locally (`pnpm --filter pzstudio42 vsce:package`). Features,
command list and every `pzstudio.*` setting:
[`packages/vscode-extension/README.md`](packages/vscode-extension/README.md).

## Documentation

| Document                                            | Contents                                                                    |
| :-------------------------------------------------- | :-------------------------------------------------------------------------- |
| [`packages/cli/README.md`](packages/cli/README.md)  | CLI install (npm/pnpm), pnpm mental models, troubleshooting, embedding API  |
| [`CLI.md`](CLI.md)                                  | Full `pzstudio` command reference (usage, flags, behavior per command)      |
| [`packages/vscode-extension/README.md`](packages/vscode-extension/README.md) | Extension guide: Explorer, DevSync, all `pzstudio.*` settings |
| [`CHANGELOG.md`](CHANGELOG.md)                      | Combined changelog for the monorepo (CLI + extension per release)           |
| [`docs/releases/`](docs/releases/)                  | Per-version release notes and the [`RELEASE.md`](docs/releases/RELEASE.md) runbook |
| [`docs/vscode-extension/`](docs/vscode-extension/)  | Behavioral spec and UI/UX audit of the extension, decision records          |
| [`docs/brand/`](docs/brand/)                        | Monochrome brand identity: logo/wordmark SVGs, design tokens, guidelines, asset generator |
| [`AGENTS.md`](AGENTS.md)                            | Repo instructions: commands, architecture and code style for contributors   |

## Development

pnpm monorepo (Node 20+, [pnpm](https://pnpm.io/)):

| Package                            | Role                                                                      |
| :--------------------------------- | :------------------------------------------------------------------------ |
| `@pzstudio/core`                   | Browser-safe domain logic — no Node builtins (enforced by architecture tests) |
| `@pzstudio/platform` (+`-node`/`-web`) | Host-agnostic contracts (`ProjectFileSystem`, `PlatformCapabilities`, `TemplateTransport`) with Node and vscode.dev adapters |
| `@pzstudio/cli`                    | The published CLI; embeddable surface at `@pzstudio/cli/api`              |
| `pzstudio42`                       | The VS Code extension (esbuild-inlines the CLI api surface)                |

```bash
pnpm install
pnpm build            # all packages, dependency order
pnpm lint             # eslint (pnpm lint:fix to auto-fix)
pnpm format:check     # prettier
pnpm test             # unit + in-process e2e (vitest)
pnpm test:real-env    # spawns the built CLI binary
pnpm test:coverage
```

CI runs lint, build, unit/e2e and desktop extension tests on Windows, Ubuntu
and macOS (Vitest runs test files sequentially on Windows); the real-env CLI
suite runs on Ubuntu only, in the gate job. Browser-safety gates fail the
build if `@pzstudio/core` or `@pzstudio/platform` import Node builtins.

Releases follow the `0.<gameBuild>.<patch>` scheme with game compatibility
declared separately in `pzBuildCompatibility` (e.g. `"42.x"`). See
[`CHANGELOG.md`](CHANGELOG.md), the per-version notes in
[`docs/releases/`](docs/releases/), and the publish runbook
[`docs/releases/RELEASE.md`](docs/releases/RELEASE.md).
