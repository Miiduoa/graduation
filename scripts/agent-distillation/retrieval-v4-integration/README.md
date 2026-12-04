# Retrieval v4 main integration regression

This directory records a **consumed-case regression**, with
`independentAcceptance: false`. It does not train, tune, or renew independent
acceptance of the retrieval model. It does not evaluate a language model.

## Source boundary

- Previous retrieval branch head: `70e09ea1f9846138e2b37a78d58b2853b452458f`.
- Previous main: `f34923afadb646e8509195efc209176800119765`.
- Integrated main: `1a33b5fddd10737e10ee31a5a75bb73c98c6bed9`.
- The normal merge changes three main-owned files. One of the 87 loaded
  retrieval runtime inputs changes: `packages/shared/src/campusClassroomLookup.ts`.
- The actual selector, routing runtime, established retrieval weights, and
  supplemental retrieval weights remain byte-for-byte unchanged.

The original candidate freeze, acceptance plan, 128 cases, models, and reports
in retrieval v2/v3/v4 remain unchanged. The historical **50 → 69 / 100** result
belongs to its original frozen source. The existing independent evaluator must
still reject the merged runtime because its frozen map dependency changed.

## Comparison

The separate launcher loads the real `selectTools` implementation twice: once
from the exact previous retrieval head and once from the merged worktree. It
checks all 128 already consumed v4 cases, retains every ordered tool list, and
compares the merged output with both the saved historical candidate and the
saved historical baseline. It also verifies that the old head reproduces the
saved candidate output before claiming integration stability.

The report binds the normal merge source tree, both parent commits, all loaded
runtime inputs, their exact delta, unchanged historical artifacts, and the
regression launcher/test hashes. The source-tree hash is the normal merge
result **before** adding these new evidence files, avoiding a self-referential
report hash. No tool is executed against live data; network fetch is blocked.

## Reproduction

Start from a clean checkout of the previous retrieval head and perform the
normal uncommitted merge. The launcher intentionally requires that exact merge
state and refuses to overwrite an existing report.

```sh
git merge --no-commit --no-ff 1a33b5fddd10737e10ee31a5a75bb73c98c6bed9
node --test scripts/agent-distillation/retrieval-v4-integration/run.test.mjs
node scripts/agent-distillation/retrieval-v4-integration/run.mjs
```

The launcher and test must be present as untracked files before the report is
generated; add the new evidence files to the index only after generation. The
report's `integrationRegressionPassed` means all 128 historical selections
reproduced and remained unchanged in both membership and order. It does not
establish new generalization, argument correctness, role authorization, task
completion, deployment, or production activation.
