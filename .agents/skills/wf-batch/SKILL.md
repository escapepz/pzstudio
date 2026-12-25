---
name: wf-batch
description: Use when the owner asks to execute an approved multi-task plan in the pzstudio repository - three or more tasks from a plan the owner already approved - for product work on 42.22.0-dev or for harness work on e2e/local-suite. Not for a single bug, a single change, or a plan that is not approved yet.
---

Read `AGENTS.md` first; where `.agents/wf-common.md` exists, read it too.

# wf-batch - execute an approved multi-task plan

A batch is an approved plan of three or more tasks, run by a controller through
subagents, with one ledger that records every ruling. The plan is approved before the
batch starts; work that still needs a design or an approval is `wf-change`. One batch
runs on one branch: `42.22.0-dev` for product work, `e2e/local-suite` for harness work.

The common file and the run log live in the main checkout (the first entry of
`git worktree list`); a session in another worktree uses them there.

## Stages

1. Orient. Read the plan, its ledger folder and the Hindsight pages that bear on it.
   Run the session start of the common file; where there is no common file, append
   the start line yourself (schema in `.agents/skills/wf-evolve/SKILL.md`) to
   `.agents/wf-data/workflow-runs.ndjson`, which the first run creates. Create
   the worktree per the common file (`using-git-worktrees`). Record the initiative
   (`hindsight_capture_initiative`).
2. Execute, per task in plan order (`subagent-driven-development`): implementer
   subagent, task reviewer, fix loop, one ledger line. The reviewer is dispatched with
   the templates of `requesting-code-review`; the controller handles findings the way
   `receiving-code-review` describes. `dispatching-parallel-agents` applies only to
   tasks with disjoint files.
3. Final review: one fix subagent, one scoped re-review, and a "rulings I made" list.
4. Structure review of the whole range with `ponytail-review`. Its findings are
   recorded for the owner; they are not fixed inside the batch.
5. The verification matrix of the common file. Then the integration: in plan order,
   linear, no merge node.
6. Handoff: the commit list, the rulings, the owner items.
7. Append the run's end line to `.agents/wf-data/workflow-runs.ndjson` (`workflow`
   `batch`; `units_done` is the tasks; schema in `.agents/skills/wf-evolve/SKILL.md`).
   Then deliver the handoff and stop.

<!-- GUARDRAIL: DO NOT RELAX -->
## Stop rules

- A dead agent is resumed, not replaced.
- A finding that the plan itself mandates gets a controller ruling in the ledger.
- Work outside the plan is recorded as a deferred item; it is never done.
- Product code is written test-first (`test-driven-development`, and `surgical-patch`
  for small fixes).

## Stop and ask the owner

- The plan is so broken that every path forward is a guess.
- The next step is an irreversible or destructive operation, or a security-sensitive
  action.
- The integration moves a branch that is not this session's own.
- The batch would need both product work and harness work: it is two batches.

## Mandatory gates

- Every task gets its task review, with both verdicts (spec compliance and quality).
- Every fix round ends with a scoped re-review.
- No task starts while the previous one has open Critical or Important findings that
  are neither fixed nor parked with a ruling at the cap.
- Parallel subagents only on tasks with disjoint files.
- The final review and the structure review both run before the handoff.
- The verification matrix is green before the handoff.
- The end line is written on every exit, a stop included.
<!-- /GUARDRAIL -->
