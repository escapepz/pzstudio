---
name: wf-template-upgrade
description: Use when the pzstudio template pins are to move - a template repository (pzstudio-template-project, -mod, -workshop, -language) published a new release or changed what the bundled copies must carry, and the pins under .template-legacy are to follow. Not for a fix inside a template repository, and not for the routine sync after a merged template-pin pull request (AGENTS.md covers that).
---

Read `AGENTS.md` first; where `.agents/wf-common.md` exists, read it too.

# wf-template-upgrade - move the template pins

The bundled templates are configured in `scripts/template-pin.json` and moved by
`scripts/pin-template-legacy.js`; the resolved tags are rendered into
`packages/core/src/template-releases.ts`. A move crosses into other repositories where
this repository only reads, so the plan is approved before anything changes.

The common file and the run log live in the main checkout (the first entry of
`git worktree list`); a session in another worktree uses them there.

## Stages

1. Run the session start of the common file; where there is no common file,
   append the start line yourself (schema in `.agents/skills/wf-evolve/SKILL.md`) to
   `.agents/wf-data/workflow-runs.ndjson`, which the first run creates. Then the
   read-only audit of the template repositories: what they publish now, against
   what the pins hold. No write, no branch there.
2. A plan (`caveman-explore`, `writing-plans`, `migration`): what changes in the
   templates (for example `$schema`), what the pins become, and what else in this
   repository the move touches.
3. STOP. The owner approves the plan.
4. Change the pins through `scripts/pin-template-legacy.js`, never through a plain
   `git submodule update` (`lean-build`).
5. The `template-pin` pull request is the owner's. The agent reads its state only,
   with read-only `gh` reads, and records it.
6. `--sync`, `--check`, install, build, the verification matrix of the common file,
   and an offline `new` smoke (`verify-and-stop`).
7. Handoff: the old and the new pins, the state of the pull request, the check
   results, what was left open.
8. Append the run's end line to `.agents/wf-data/workflow-runs.ndjson` (`workflow`
   `template-upgrade`; schema in `.agents/skills/wf-evolve/SKILL.md`). Then deliver the
   handoff and stop.

<!-- GUARDRAIL: DO NOT RELAX -->
## Stop and ask the owner

- At stage 3, always: the plan of stage 2 waits for the owner's approval.
- The plan would put a pin in branch mode: the pins are tag pins, and the rendered
  template releases follow them.
- The pin script exits with an error (a git or `gh` failure, a repository without a
  selectable release): report it and stop.
- A check of stage 6 fails after the move.

## Mandatory gates

- The template repositories are read-only for the agent: no write, no branch, no
  action on a pull request there.
- Nothing changes before the plan is approved.
- Pins move only through `scripts/pin-template-legacy.js`: never a plain
  `git submodule update`, never `--recursive`.
- The template checkouts stay shallow: depth 1, and `.libraries` inside
  `.template-project` is never pulled.
- The agent never opens, edits, comments on, merges or dispatches the `template-pin`
  pull request or its workflow. It reads the state and records it.
- Stage 6 runs in full before the handoff: `--sync`, `--check` with no pending
  update, install, build, the verification matrix, the offline `new` smoke.
- The end line is written on every exit, a stop included.
<!-- /GUARDRAIL -->
