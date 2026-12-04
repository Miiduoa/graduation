# Tool-order probe — development only (2026-12-05)

This is a deterministic diagnostic derived exclusively from the already used native-v4 **validation** split, not a new independent test, training run or production change. The native-v4 experiment in [#988](https://github.com/Miiduoa/graduation/pull/988) was already completed; it rejected the candidate. Do not repeat that fit, extend the old v2/v3/v4 training contracts, or select a checkpoint from this probe.

The 64 source validation prefixes span 8 recipe families. Select the first row for each (family, target tool name or abstention); retain the entire prompt history except the final assistant target. For each selected row rotate its four unchanged tool definitions cyclically. This gives 18 groups, 72 rows (56 tool-call rows, 16 abstention rows), with exactly 14 positive rows at each gold position. These are 18 correlated groups and **8 source families**, not 72 independent tasks. Four rotations cover all positions, not all 24 permutations.

## Reproduce the actual preparation

```sh
python scripts/agent-distillation/order-probe/order_probe.py prepare \
  /path/to/nuni-qwen3-native-v4-r2-checkpoints.zip \
  a8b24fc84c6ccb85a473d2566a614724ee149f73e93791e974dd96e274c4d5aa \
  /new/output/suite
python -m unittest discover -s scripts/agent-distillation/order-probe -v
```

The archive is pinned to the existing checkpoint artifact recorded by #988, and the script validates every ZIP payload and disjoint train/valid family labels. Only the validation rows are parsed to construct the suite. The resulting `manifest.json` and `cases.jsonl` reproduced byte-for-byte in two actual executions. Manifest digest: `e4c18cbc800a91edad16f4951c95f1f54efc33321d3c71fdd1fc65d41bcae09b`. See the checked-in `development-manifest.json`. Full rows are reconstructed from the existing archive rather than duplicated here.

## Evaluation protocol (not yet executed)

Use the existing native generation path at the exact completed experiment source in #988 with the same pinned base/tokenizer, BF16, greedy generation, thinking disabled and 192 new tokens. Only messages and tools enter the model. Keep each model in a separate process/output journal, verify model/adapter identity and retain raw output for every row. Prefer base and the already selected v4 step 100, optionally selected v3 step 300 in the remaining budget. Limit each process to 1200 seconds and total compute to 3600 seconds; never restart an already completed phase unnecessarily.

After real generation, score a complete JSONL journal (one record per case, with id, output and boolean truncated) using the existing training.evaluate_torch.score_decision on the #988 source:

```sh
PYTHONPATH=/path/to/verified/backend/ai-server python scripts/agent-distillation/order-probe/order_probe.py score \
  /new/output/suite e4c18cbc800a91edad16f4951c95f1f54efc33321d3c71fdd1fc65d41bcae09b \
  /path/to/generation.jsonl /new/output/order-report.json
```

Report all-four-exact groups, consistently wrong groups, changed tool names versus changed arguments, invalid outputs, position-specific exact accuracy and abstention structure. Stable-but-wrong does not count as success. Missing/duplicate journals and changed prompts, gold positions, tool rotations or hashes are rejected. This utility does not itself verify the identity of the generating model, and does not claim semantic no-tool correctness. Raw journal and its digest remain separate evidence. It neither invokes live tools nor measures completed tasks.

## Actual status and next decision

- Ten local unit tests passed using synthetic score fixtures; the real frozen checkpoint archive was used for preparation twice. Source/test blobs match the locally tested Git hashes.
- No new model generation, fitting, optimizer updates or training tokens in this round. The current environment lacks the exact dependencies/base and DNS access to model/package hosts. Full scoring through the model runtime remains untested.
- v4 selected 100 versus latest optimizer 200; both remain experimental. v4 failed independent adoption gates (23/32 exact compared to base 24/32, no-tool structure 13/16 versus 15/16, critical unwanted call 1/4, false execution claim 1/16). The prior v3 result on the same 48 cases was 20/32 and 5/16 respectively. Do not modify those recorded results.
- Before a new fitting experiment, use the diagnostic to distinguish order sensitivity from consistently wrong arguments. Address identifier roles, opaque cursor preservation/omission, explicit date/duration overrides, and authority/stop/no-execution contrasts. Freeze new family-disjoint development data and a genuinely separate unseen acceptance set **before** fitting. Consumed v4 acceptance and this development probe are regression/diagnostic only.
- No changes to production Groq, workflows, scanner exceptions, merge gates or required App approval. This work is independent of #981/#988.
