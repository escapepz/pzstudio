# AGENTS.md

## Commands
- **Build:** `pnpm build` (workspace root; fans out to all packages in dependency order)
- **Lint:** `pnpm lint` (fix: `pnpm lint:fix`)
- **Format:** `pnpm format` (check: `pnpm format:check`)
- **Test all:** `pnpm test`
- **Single test:** `pnpm exec vitest run tests/unit/someFile.test.ts`
- **Test watch:** `pnpm test:watch`

On Windows 10:
- **Run any pnpm command:** `powershell -ExecutionPolicy Bypass -Command "pnpm ..."`

## Publishing
- **Never publish or tag from an agent.** `npm publish`, `vsce publish`,
  marketplace web uploads and git tags are owner-manual operations — the
  owner runs them by hand (the publishes with their own OTP/authenticator).
  Agents may build, pack, smoke, package, and verify with read-only
  registry checks, but must stop at the artifact and hand the owner the
  exact tag and publish commands.

## Branching
- **Two branches: `42.22.0-dev` and `main`.** Every change starts on the dev
  line — strictly linear (no merge nodes), direct pushes allowed; the
  `only-merge` ruleset covers `main` alone. A graduation is ONE PR
  `42.22.0-dev` → `main` merged with **Create a merge commit** (one merge
  node per cycle on `main`; never squash — and Rebase-and-merge is disabled
  repo-wide after it silently no-opped on a re-anchor-shaped PR).
  Per-cycle stable and `release/*` branches are retired; old `*-dev` lines
  are frozen records and must not be deleted.
- **Tags:** the bare graduation version tag anchors on `main`'s post-merge
  tip and is created on GitHub from `main` by the owner (`gh`), never as a
  local git tag; npm `latest` and the marketplace release are published
  from `main@tag`. `-next.<timestamp>` pre-release tags live on the dev
  line, created on GitHub the same way: `<version>-next.<timestamp>` for a
  joint pre-release, with a `cli-` or `ext-` prefix when only the CLI or
  only the extension is pre-released.
- **Release order (owner rule 2026-12-26):** two steps. (01) The owner
  pushes the `-dev` branch by hand, the CI goes green, the CLI and the
  extension are packed, and the owner tests locally; with nothing left to
  fix, go on to (02). A fix goes back to the start of (01), at most three
  times in the cycle, counted from the cycle's first push to the merge.
  Past the third loop, stop fixing: write what is left at once into a
  `Known issues` section of the cycle's release note
  (`docs/releases/<version>.md`; GitHub issues are the owner's to file) for
  the owner to review and pick from in the next pre-release — that entry
  is one more pass through push, CI and pack, not a loop. The cap keeps a
  release from looping for weeks or months, or over a defect an agent dug
  up on its own that nothing needed — such a defect goes into the known
  issues too.
  (02) Merge into `main` (one PR, merge commit); the owner then creates
  the tag on GitHub from `main` (`gh`), never with `git` as a local tag.
- **Worktrees mirror branch names.** The main checkout stays on `main` as
  the hub; the dev worktree lives at `../pzstudio.worktrees/42.22.0-dev`.
  One-time setup — `node scripts/pin-template-legacy.js --sync` (tag-mode
  pins resolve from the GitHub latest published release, so `gh` must be
  installed and authenticated), then `pnpm install`, then `pnpm build` (tests
  `pzstudio-cli` to `packages/cli/dist`). Never `--recursive` — flat rule:
  `.libraries` inside `.template-project` must not be pulled in this repo (the
  submodules are shallow, `shallow = true` in `.gitmodules`). After
  merging a `template-pin` PR run the sync again; plain
  `git submodule update` deepens history — do not use it. The pin script
  also writes `packages/core/src/template-releases.ts` — never edit it by
  hand. An existing full-history checkout converts once:
  `git submodule deinit -f .template-legacy`, delete
  `.git/modules/template-legacy*`, then run the sync once.

## Architecture
pnpm monorepo for PZ Studio. `pnpm-workspace.yaml` selects `packages/*`; the root package.json is a private workspace root (fan-out scripts + dev tooling only).

- `packages/core` (`@pzstudio/core`) — browser-safe domain logic, no Node builtins (enforced by `tests/unit/architecture-core.test.ts`): project types, `pzstudio.schema.json`-backed validation, migration, textgen (workshop.txt / mod.info / `patchModInfoId`), build planner (`planBuild`), mod.info parser, config defaults. Public project.json contract: `loadProject` / `validateProject` / `migrateProject` / `saveProject` with `schemaVersion` (chain: detectVersion → migrate → validate → normalize).
- `packages/platform` (`@pzstudio/platform`) — host-agnostic contracts: `ProjectFileSystem` (URI-based read/write/delete/stat/list), `PlatformCapabilities`, `TemplateTransport`.
- `packages/platform-node` (`@pzstudio/platform-node`) — Node adapter (`NodeFileSystem`, `NODE_CAPABILITIES`).
- `packages/platform-web` (`@pzstudio/platform-web`) — vscode.dev adapter (`WorkspaceFileSystem`, `WEB_CAPABILITIES`); imports the `vscode` module, only usable inside an editor host.
- `packages/cli` (`pzstudio-cli`, published, bin `pzstudio`) — thin CLI adapter: `packages/cli/src/index.ts` entry, public API at `packages/cli/src/api.ts`, commands in `packages/cli/src/lib/commands/`. Owns host-side helpers (fs probes, `~/.pzstudio` config, transports). `.template-legacy/` (git submodule container) stays at the repo root; the build copies it into `packages/cli/dist/`.
- `packages/vscode-extension` (`pzstudio42`) — VS Code extension; imports the CLI via `pzstudio-cli/api` (workspace dep; esbuild inlines the CLI's built `dist/api.js`, so build the CLI first).

Tests use Vitest from the repo root (`tests/unit/`, e2e in `tests/e2e/`, setup in `tests/setup/vitest.setup.ts`); extension suites import `packages/vscode-extension/src` with a shared `vscode` mock. `vitest.config.ts` aliases `@pzstudio/*` to package sources (tests need no prior package build) and pins `pzstudio-cli` to `packages/cli/dist`.

## Code Style
- **TypeScript strict mode** (but `strictNullChecks: false`). Target `esnext`, module `CommonJS`.
- **Prettier:** 4-space indent, single quotes, no tabs.
- **ESLint:** `@typescript-eslint/no-explicit-any` is off; unused vars warn with `^_` ignore pattern; `no-require-imports` off. `packages/*/src` are typed-linted through their own `tsconfig.build.json`.
- **Naming:** Commands are single lowercase files (e.g., `build.ts`).
- **Imports:** Use `require()`-style (CommonJS). `esModuleInterop` and `allowSyntheticDefaultImports` enabled.
- **Dependencies:** Runtime deps are minimal (picocolors, fflate, tslib). Use pnpm exclusively.
- **Browser safety:** `@pzstudio/core` and `@pzstudio/platform` must never import Node builtins or touch `process` — features ask `PlatformCapabilities` instead of branching on host type.
- **Error handling:** Validation logic in `packages/core/src/validation.ts` (host: `packages/cli/src/lib/expect.ts`, arg parsing in `args.ts`).
