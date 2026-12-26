---
name: wf-change
description: Use when the owner asks for one pzstudio change that is not a bug fix - a feature, a refactor, a documentation edit, or a chore such as a schema or config transition or a comment cleanup. Not for a single bug (wf-bugfix) and not for an approved plan of three or more tasks (wf-batch).
---

Read `AGENTS.md` first; where `.agents/wf-common.md` exists, read it too.

# wf-change - one feature, refactor, docs change or chore

One change on one of four tracks, and each track has its own tool. The track is named
at the start; it is the `track` field of the run line.

The common file and the run log live in the main checkout (the first entry of
`git worktree list`); a session in another worktree uses them there.

## Stages

1. Orient, as `wf-bugfix` does. Run the session start of the common file;
   where there is no common file, append the start line yourself (schema in
   `.agents/skills/wf-evolve/SKILL.md`) to `.agents/wf-data/workflow-runs.ndjson`, which
   the first run creates. Search the memory for the earlier decisions
   (`hindsight_search_pages`). Create the worktree per the common file
   (`using-git-worktrees`).
2. Plan. A feature with ambiguous requirements goes through `brainstorming` (a design,
   then the owner's approval) and `writing-plans`. Clear work gets a three-bullet plan
   in chat.
3. Implement, by track:
   - feature: `lean-build` and `test-driven-development`;
   - refactor: `safe-refactor` in small test-green steps, `ast-grep-outline` for the
     map;
   - docs: verify every command and flag against the source;
   - schema or config transition: `migration`;
   - chore, comment cleanup: apply the KILL lines the owner accepted from `wf-audit`,
     with `no-comments-unify`.
4. Review (`ponytail-review`), then the verification matrix of the common file.
5. Handoff: what changed, the test evidence, what was left open.
6. Append the run's end line to `.agents/wf-data/workflow-runs.ndjson` (`workflow`
   `change`, `track` set; schema in `.agents/skills/wf-evolve/SKILL.md`). Then deliver the
   handoff and stop.

<!-- GUARDRAIL: DO NOT RELAX -->
## Stop and ask the owner

- A feature's requirements are ambiguous: the design waits for the owner's approval
  before any implementation.
- A chore that changes the product sha is due while a convergence effort runs, or
  right before a baseline e2e sweep: ask when it may land.
- The request is not one change: it is a bug (`wf-bugfix`) or a plan of three or more
  tasks (`wf-batch`).

## Mandatory gates

- No implementation before the plan of stage 2 exists.
- Feature code is written test-first; a refactor moves in small test-green steps.
- Docs: every command and flag is verified against the source before the handoff.
- A comment cleanup is comment-only. Nothing from Step 6 of `no-comments-unify` lands
  in the same change. A reshape, a dead path or a dropped parameter becomes its own
  task with a test.
- A chore that changes the product sha (a comment cleanup included) lands before a
  baseline e2e sweep and never inside a convergence effort, because any change resets
  the counter (`tests/sweep/WORKFLOW.md`, Conventions).
- The diff is reviewed with `ponytail-review` and the verification matrix is green
  before the handoff.
- The end line is written on every exit, a stop included.
<!-- /GUARDRAIL -->
