---
name: wf-e2e-sweep
description: Use when the owner asks for an e2e run of pzstudio - a sweep of the e2e verify loop with its persona legs on the VM, a re-run after a fix, or a convergence effort toward a fast-forward. It starts only on the owner's request with a stated goal, never on the agent's own initiative and never on a schedule. Not for a release, a publish, or a bug fix by itself.
---

Read `AGENTS.md` first; where `.agents/wf-common.md` exists, read it too.

# wf-e2e-sweep - one e2e sweep

A router. The rulebook is `tests/sweep/WORKFLOW.md`, tracked on the local-only branch
`e2e/local-suite` in its harness worktree. Read it there, all of it. It is the source
of truth for every step, script invocation, ledger write and stop marker; this file
names it and adds only the agent-side gates. Where the two disagree on a step,
the rulebook wins; the gates and stop rules in this file always win.

The loop stands in for real-user feedback. Findings are the product: a FAIL with
findings is a valid outcome, never a failed run to be retried away. The owner alone
decides the fast-forward and the publication.

The common file and the run log live in the main checkout (the first entry of
`git worktree list`); a session in another worktree uses them there.

## Stages

1. Read the rulebook in the `e2e/local-suite` worktree, all of it, and follow it. Run
   the session start of the common file; where there is no common file, append the
   start line yourself (schema in `.agents/skills/wf-evolve/SKILL.md`) to
   `.agents/wf-data/workflow-runs.ndjson`, which the first run creates.
2. A pack rehearsal, then the pack. A pack rehearsal is a pack per
   `docs/releases/RELEASE.md` with a temporary `-next.<timestamp>` stamp that is
   never committed, run to prove the packaging and the smoke checks before the
   sweep. The pack follows the same rulebook; its stamp is never committed either.
3. Prep, the five legs, the classification of the findings against the waiver ledger,
   teardown, the ledger section, and the owner report that ends with the STOP marker,
   each as the rulebook describes it.
4. Route what the sweep produced. A confirmed product bug goes to `wf-bugfix` or
   `wf-batch` on `42.22.0-dev`. A harness change goes to a separate batch on
   `e2e/local-suite`.
5. Append the run's end line to `.agents/wf-data/workflow-runs.ndjson` (`workflow`
   `e2e-sweep`; `units_done` is the legs passed;
   schema in `.agents/skills/wf-evolve/SKILL.md`). Every claim in the owner report comes
   from the ledger and the script outputs (`verification-before-completion`).
   Then deliver the report and stop (`verify-and-stop`).

<!-- GUARDRAIL: DO NOT RELAX -->
## Stop and ask the owner

- The request has no stated goal, or the owner has not said how many sweeps this cycle
  runs: one routine; two, the second reversed, when heading to a fast-forward.
- The early stop fired: 3 consecutive iterations that each produced NEW findings. Then
  the rulebook's output applies - the current tip is designated the RC cut (a marker,
  nothing is published), a root-cause pass runs with no fixes, and the owner decides.
- A waiver addition, a testkit change or a product behavior change would resolve a
  finding. They are report-only: propose them in the report, never apply them.
- A conflict appears while rebasing onto a moved `42.22.0-dev`.
- A teardown leaves the VM network-blocked or unreachable.

## Mandatory gates

- The loop runs only when the owner asks, with a stated goal. Never scheduled, never
  self-triggered.
- Never re-run a leg after a findings FAIL. Exactly one logged infra-retry per leg, for
  infra failures only.
- The harness is never loosened inside a fix loop, and a harness change never shares
  an iteration with a product fix. Either one resets the convergence counter.
- All five legs run on every packaged or re-packed iteration.
- `42.22.0-dev` and its worktree stay read-only for the loop.
- Never push, fast-forward, merge into a shared branch, publish, or act on a pull
  request, a tag or a release. The owner decides after the STOP marker.
- The e2e ledger parses after every write.
- The owner report ends with the rulebook's STOP marker.
- The end line is written on every exit, an abort included.
<!-- /GUARDRAIL -->
