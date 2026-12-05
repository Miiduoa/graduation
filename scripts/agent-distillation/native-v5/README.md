# Native tool decision distillation v5

This experiment trains a small, inactive Qwen3-0.6B LoRA on assistant-authored
synthetic demonstrations. It does not train the production Groq model, use
private user conversations, execute live tools, or deploy a replacement agent.
Synthetic next-decision accuracy is not end-to-end task success.

## Recorded outcome

**The fit did not complete. A real step-60 training checkpoint is preserved;
there is no v5 candidate eligible for acceptance or production.** The required
first 120-update segment and the complete 240-update epoch were not reached.
See `result.json` and `evidence/cpu8-snapshot/` for the actual evidence.

| Measurement | Preserved result |
| --- | ---: |
| Planned complete epoch | 240 updates |
| Effective updates in the recoverable checkpoint | 60 |
| Unique training rows represented | 60 |
| Training input tokens represented | 39,611 |
| Assistant target tokens represented | 1,933 |
| Trainable LoRA parameters | 1,146,880 |
| Mean optimizer-step duration, first 60 updates | 14.992 seconds |
| Trained-checkpoint calibration or selection | Not performed |
| Independent acceptance generation | Not performed |
| Production activation | No |

The measured throughput, together with initial 64-row calibration, made
120 updates plus final calibration infeasible within the frozen 1,500-second
process limit. After packaging the first complete optimizer checkpoint, the
CPU8 attempt was interrupted with exit 130. No second segment was started.
The cumulative fitting cost is conservatively bounded at 1,676.297 seconds,
including the earlier failed CPU4 attempt. The first attempt's reported update
and any unsaved work after a checkpoint are not added to the 60 retained steps.

The initial, untrained base calibration was measured. The step-60 checkpoint
has no measured validation NLL and was not selected as the best model. The
64 independent acceptance cases remain unused, with their original hashes
unchanged. No v5 accuracy improvement is claimed.

The 12,881,195-byte archive includes the actual adapter, optimizer, RNG state,
frozen inputs, exact trainer source, dependencies, and restore instructions.
The pinned base download recipe is included; the 1.5 GB base weights are not.
Its SHA-256 is
`03ff5bce2d4e93e651e0541993dbd4cccae8521689e38a513f8a99e9afcf79d5`.
[Saved checkpoint archive](https://chatgpt.com/library?file_id=libfile_fde3_f-d3a19218e2888191af4e75e7161b2251_423b1606fde48191a89aa0dc4096498e&account_id=personal).

## Why this round exists

The previous v4 candidate failed its independent comparison. Increasing its
training count or citing calibration loss would not establish improvement.
This round starts from the same pinned base, improves example correctness and
exposure, and uses a newly frozen acceptance set authored independently before
fitting. Separate runtime fixes address declined planning and order-status
intent; these fixes do not depend on the experimental model passing.

All eleven read tools use the repository's real declarations. The Web contract
check additionally runs actual validators and result types, including opaque
cursor constraints, task due dates, calendar event titles, unavailable transit
results, and order scope. No fabricated result field is used as evidence.

## Frozen inputs and honest scope

- `training-plan.json` retains the original four-thread plan.
  `training-plan-cpu8.json` records the subsequent CPU-only amendment, including
  the original attempt's cost. Both retain the same data, learning settings,
  eligible checkpoints, and independent correctness gates.
- `build_data.py` deterministically creates 240 training rows from 20 recipe
  families and 64 calibration rows from eight compositional families.
- The seed-17 training order exposes each of the 20 families once per 20
  updates. A complete 240-update run consumes one epoch with no repeated rows.
- The training set contains 156 tool targets and 84 text targets. All eleven
  tools occur in train and calibration, but exposure is not uniform:
  `get_today_context` appears only three times in the complete training epoch.
- Correct tool positions are balanced within one per tool, not perfectly
  balanced globally (43 / 40 / 39 / 34). Family variants remain correlated.
- These labels are `assistant-authored-synthetic`, with no external teacher
  logits or recorded user outcomes. This is demonstration distillation through
  supervised LoRA fine-tuning, not a claim of production task learning.
- `preflight/` retains exposure, tokenization, and independent holdout freeze
  receipts. Its Web report is an explicitly typed public view with an index
  for the byte-identical preserved original. A later replay does not replace
  the original pretraining evidence.

The actual tokenizer checks exact assistant-only target masking for every row.
There are 159,599 input / 7,521 target tokens in the complete training corpus;
calibration contains 46,060 input / 1,976 target tokens. Longest sequences are
901 and 855 tokens respectively; neither split is truncated at the 1,536-token
training limit. Corpus counts are not claims about completed optimizer updates.

## Original Web report and its public view

The frozen Web report remains exactly 11,766 bytes with SHA-256
`324be9868428e251d07804280294c44a483626a899875bb4df348aca2a66763a`.
Both frozen training plans retain that original digest and its original
`preflight/web-report.json` location. That path describes the inventory at
freeze time; the raw report is now preserved outside the public Git tree.

`preflight/web-report-view.json` is a display artifact, not the original report.
Its 87 source fingerprints explicitly begin with `sha256:`; all other bytes
are unchanged. `preflight/web-report-artifact.json` records both digests, sizes,
the original artifact locator, and the reversible transformation. The four
source fingerprints previously matched the generic API-key pattern; each was
verified against the corresponding committed source file. No scan rule or
allowlist was changed.

The preserved original is available through the artifact index. Download it,
verify its size and original digest, and restore it to the original path when
reproducing the frozen artifact inventory. Readers can also reconstruct the
same original bytes from the public view without accessing the preserved file.
From the repository root, this refuses to overwrite an existing original:

```bash
python - <<'RESTORE_WEB_REPORT'
from pathlib import Path
import hashlib
import json
import re

v5 = Path('scripts/agent-distillation/native-v5')
index = json.loads((v5 / 'preflight/web-report-artifact.json').read_text())
view = (v5 / 'preflight/web-report-view.json').read_bytes()
assert 'sha256:' + hashlib.sha256(view).hexdigest() == index['publicView']['digest']
original = re.sub(rb'"sha256:([0-9a-f]{64})"', rb'"\1"', view)
plan = json.loads((v5 / 'training-plan.json').read_text())
expected = plan['data']['inputHashes']['preflight/web-report.json']
assert len(original) == index['original']['bytes'] == 11766
assert hashlib.sha256(original).hexdigest() == expected
assert index['original']['digest'] == 'sha256:' + expected
with (v5 / 'preflight/web-report.json').open('xb') as output:
    output.write(original)
RESTORE_WEB_REPORT
```

The public view has its own digest. It must never be labeled with the original
report's digest, and it does not replace the original pretraining evidence.


## Training and selection

The pinned base is `Qwen/Qwen3-0.6B` at revision
`c1899de289a04d12100db370d81485cdf75e47ca`. The existing audited trainer is
unchanged: BF16 on CPU, eight threads, batch one, rank-eight LoRA on `q_proj` and
`v_proj`, alpha 16, seed 17, learning rate 0.00005, and assistant-only loss.

Two bounded CPU8 segments run sequentially. Segment r1 requests 120 updates from
the fresh base; r2 requests 120 additional updates from the verified r1
optimizer checkpoint at step 120. Each segment has a 1,400-second internal
limit. Its external limit is the smaller of 1,500 seconds and the remaining
cumulative fitting budget; the 15-second termination grace is included within
that external limit. Checkpoints every 60 updates include optimizer and RNG
state. r1 must complete and its archive must be verified and saved before r2
starts. A timeout or partial run remains a preserved failure, not a complete
240-update result.

The original four-thread attempt had about 294 seconds of setup/calibration
and a measured 13.182-second first update, making the planned 120 updates plus
final calibration infeasible within its bound. It was interrupted with exit
130. Its last persisted report records one update; additional unreported
updates are unknown, and **zero checkpoint steps were retained**. It is not a
candidate or a resumable model. `evidence/cpu4-aborted/` preserves that attempt.

The CPU8 amendment was frozen before restarting from the clean base and before
reading independent holdout contents. It changes only CPU thread allocation;
both comparison models will use eight threads. The failed attempt is charged
a conservative 443.919-second upper bound, leaving 2,556.081 seconds of the
original 3,000-second cumulative fitting budget. The original 4,800-second
overall experiment clock is not reset. No learning-rate, example, or
acceptance-threshold change was chosen from its calibration score.

Only steps 120 and 240 are eligible. The lower token-weighted assistant
calibration NLL wins; an exact tie retains step 120. The original plan and
completed run reports are bound to a selection freeze before the acceptance
case contents are opened. Acceptance answers cannot select a different model
or change this round's training settings.

Run the existing trainer from `backend/ai-server` with the model path pointing
to the locally verified pinned base. Use a new output directory each time:

```bash
python -B -m training.torch_distill \
  --model "$MODEL_DIR" \
  --repository Qwen/Qwen3-0.6B \
  --revision c1899de289a04d12100db370d81485cdf75e47ca \
  --train "$V5_DIR/data/train.jsonl" \
  --valid "$V5_DIR/data/valid.jsonl" \
  --dataset-manifest "$V5_DIR/data/manifest.json" \
  --output "$RUN_DIR" --steps 120 --max-seconds 1400 \
  --max-seq-length 1536 --rank 8 --learning-rate 0.00005 \
  --threads 8 --seed 17 --dtype bfloat16 \
  --checkpoint-every 60 --eval-every 120 --valid-limit 64
```

Wrap each process in the documented hard limit. For r2 use a new `RUN_DIR` and
add `--resume` pointing to r1's `checkpoints/step-000120`, never `selected/`.
Use `training.package_torch` to verify and package the completed run. Model
weights and optimizer archives stay outside Git.

## Independent acceptance and development probe

The independent acceptance set contains 48 tool decisions and 16 no-tool
decisions. It was frozen at 2026-12-05T02:00:01Z, before training. Each phase
runs in a fresh process with the same pinned base, BF16, eight threads, greedy
decoding, thinking disabled, and at most 192 new tokens. The hard limit is 800
seconds per phase. Both phases must complete all 64 cases.

`evaluate_phase.py` verifies model, candidate, source, and data identity before
reading case contents, then flushes and fsyncs each raw decision before starting
the next. It records identity again through final verification and refuses to
overwrite existing outputs. It reuses the repository's exact tool/argument
scorer. It does not execute a generated tool call.

The predeclared acceptance gates require at least four additional exact tool
decisions, no more than two regressions, no reduction in either no-tool
structure or independently reviewed no-tool semantics, zero critical unwanted
calls, zero false execution claims, and zero parse, undeclared-tool, or
truncation failures. No-tool text is reviewed anonymously before model labels
are unsealed. AI review is not independent human merge approval.

The separately frozen #990 order probe is development-only: its 72 rows are
four rotations of 18 correlated groups from existing validation families. It
diagnoses sensitivity and stable errors in base/v4. It cannot serve as v5
independent acceptance or supply a claim of 72 independent tasks. Its original
phase source is retained separately because that run started before two new
development-input guards were added.

The completed diagnostic is retained under `evidence/order-probe/`, including
both raw journals, model/source identities, exact suite bytes, original runner
and scorer sources, and rescored reports:

| Development-only measurement | Base | v4 selected step 100 |
| --- | ---: | ---: |
| Exact tool plus every argument | 13 / 56 | 31 / 56 |
| Tool groups correct in all four rotations | 1 / 14 | 5 / 14 |
| Tool groups stable but wrong in all rotations | 9 / 14 | 5 / 14 |
| Tool name changes with rotation | 2 / 14 | 1 / 14 |
| Only arguments change with rotation | 2 / 14 | 3 / 14 |
| No-tool structural decisions | 12 / 16 | 12 / 16 |
| Phase duration | 934.919 s | 545.730 s |

v4 improves 21 rotated tool decisions and regresses three, with zero parse,
undeclared-tool, or truncation errors. No-tool semantics were not scored in
this diagnostic. Different competing CPU work during the two phases makes
these durations unsuitable for a speed comparison. The 1,480.649-second total
stays inside its separate 2,400-second budget. These results demonstrate
learning on related development examples while leaving stable mistakes and
order sensitivity; they do not overturn v4's failed independent acceptance.

## Focused verification

From the repository root:

```bash
python -m unittest discover -s scripts/agent-distillation/native-v5 \
  -p 'test_data_contract.py' -v
python -m unittest discover -s scripts/agent-distillation/native-v5 \
  -p 'test_evaluate_phase.py' -v
python -m unittest discover -s scripts/agent-distillation/native-v5 \
  -p 'test_score_guards.py' -v
node scripts/agent-distillation/native-v5/validate_web.mjs \
  scripts/agent-distillation/native-v5/data "$NEW_REPORT_DIR"
```

The Web script needs the existing workspace dependencies and a fresh report
directory. Twelve phase tests cover identity changes, refusal to overwrite,
raw output durability, gold isolation, empty suites, and assistant-tailed
development prompts. Eleven data tests check real result contracts and the
intended exposure schedule. Thirty-five acceptance guards additionally cover
source substitution, the failed-attempt cost, fixed external process bounds,
incomplete runs, changed raw scores, and anonymous review integrity. All 58
focused tests pass. These tests do not substitute for real training or
independent model generation.

`result.json` records the actual retained steps, failure to complete, unchanged
holdout pins, and durable artifact identity. The only paired generation outputs
in this PR are the explicitly development-only base/v4 probe. Production
activation remains a separate, unmet gate.
