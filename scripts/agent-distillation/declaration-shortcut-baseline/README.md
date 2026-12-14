# Declaration-only baseline (development, 2026-12-06)

This diagnostic uses the actual recovered v3 r4 and v5 step60 ZIPs. It uses only train/valid files and their original manifests; no acceptance cases, base weights, generation, optimizer updates or production changes. Both ZIP SHA-256 values, 45 payload hashes/sizes, four split SHA-256 values, row/family alignment and disjoint train/valid families verified. The original archived verify_input_manifest/verify_resume functions additionally verified v3 steps 200/300 and v5 step60 without loading weights.

Run: python declaration_baseline.py V3_ZIP V5_ZIP > report.json

The baseline looks only at the unordered set of declared tool names, predicts the unique most frequent training label for that set, and counts unseen/tied sets as unresolved (not successful no-call). A null label means actual no-tool. The train oracle is the in-sample upper bound for a deterministic set-only label classifier, not model performance. It does not score arguments or user text. Six local synthetic unittest checks passed: order invariance, tie/unseen handling, genuine no-tool, oracle versus prediction distinction, absent gold rejection, and archive digest mismatch.

| Metric | v3 | v5 |
|---|---:|---:|
| Train prefixes | 4755 | 240 |
| Training membership-only oracle | 2295/4755 | 160/240 |
| Whole-family development coverage | 780/1440 | 53/64 |
| Whole-family development correct / all rows | 420/1440 | 23/64 |
| Whole-family development correct / classified | 420/780 | 23/53 |
| First declared tool correct among tool targets (train) | 954/2535 | 43/156 |

The membership shortcut predicts a substantial minority of development labels without understanding user intent. Different datasets and family structures prevent a causal comparison of v3 and v5. The v3 original primary regression remains 16/36 to 16/36 exact tool/arguments, no-tool structure 7/12 to 4/12; independent reserved48 manifest missing. v5 remains incomplete at 60 steps. No accepted candidate; the base model used by this experiment has been retired (see scale-v2).

For future experiments, require identical declaration sets for semantic counterfactuals, including positive/negative call pairs, parameter-only changes and synchronous order rotations. Use this diagnostic on development data before freezing the new experiment. Do not treat this score as acceptance or adjust a frozen corpus based on it. Freeze independently authored whole-family acceptance before fit; no acceptance-based checkpoint selection.

Current runtime: torch 2.10.0+cpu; transformers, peft, tokenizers, accelerate missing. Archived training.download_base failed exit 2 (DNS Errno -3). No local visible fit process; other environments unknown. No new weights, no new checkpoint. No changes to historical manifests, required checks or production. Root DEVELOPMENT.md returned 404; read v2 plan/DATASET and v3 final report. PR #956 merged; #981 and #1001 closed unmerged. This separate diagnostic starts at current main c136cde5cf79f4e836c655b9c28d2355cd5c4f16 and does not change those branches.
