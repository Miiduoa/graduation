# Native v5 durable step 60 — recovery and exposure audit (2026-12-05)

This is a development-only audit, not a new training run, candidate selection or acceptance result. Source of evidence: the existing v5 checkpoint snapshot and the previously sealed acceptance archive, obtained from the owner's Library. No acceptance case or model answer was parsed.

## Verified existing artifacts

- Snapshot ZIP: 12,881,195 bytes; SHA-256 `03ff5bce2d4e93e651e0541993dbd4cccae8521689e38a513f8a99e9afcf79d5`.
- Sealed acceptance ZIP: 37,385 bytes; SHA-256 `3acce5813b73f257554aee7e76dad3b771475e8073f0885cdbc70b24d222fddf`.
- ZIP CRC checks passed. All 19 snapshot payloads and all 8 sealed payloads matched their declared byte lengths and SHA-256 values. The three previously pinned acceptance file digests matched by hashing raw bytes only; the case JSONL was not parsed.
- After checking normal relative names and rejecting symlinks, extracted the snapshot into a new directory. The archived trainer's actual `verify_input_manifest` and `verify_resume` functions passed without loading model weights. Contract `5bb44a65febd4e038ee4cbe4003b36527b33b77b0d6452923dde7d0c6d0f5cb4`; checkpoint fingerprint `88058904ac400877c827579adb9cfc8a25b6f39b677171f0896247f00713c9c5`.
- Durable optimizer boundary = 60; selected checkpoint = none; report state = training. Historical steps 1–60, 60 distinct row indices, 39,611 input and 1,933 target tokens independently summed from the journal. Only starting-model validation NLL 1.018712814100596 is present; no post-training calibration or independent acceptance.

## Actual exposure at step 60 (not model output)

Join each historical `train_row` index to the archived training JSONL, inspect the final assistant target, and count its declared tool position and manifest prefix family. The full 240-row train split is compared for context. No heldout is involved.

| Target | Exposed 60 | Full 240 |
|---|---:|---:|
| find_free_time | 6 | 21 |
| get_calendar | 4 | 15 |
| get_campus_map | 3 | 12 |
| get_due_work | 4 | 15 |
| get_food_locations | 4 | 15 |
| get_food_menu | 2 | 9 |
| get_food_order | 2 | 6 |
| get_schedule | 3 | 9 |
| get_today_context | **0** | 3 |
| get_transit | 3 | 12 |
| list_food_orders | 9 | 39 |
| no-tool | 20 | 84 |
| Total | 60 | 240 |

Gold positions (among tool targets): observed 13/12/9/6 at positions 1/2/3/4, versus full 43/40/39/34. All 20 train families have exactly three observed rows, but not all 11 target tools have been exposed. This is why family count and nominal balanced declarations cannot substitute for actual tool-decision performance. Do not alter the frozen row order or oversample missing tools to influence this existing experiment. No-tool examples are supervised text, not proof of honest abstention.

## Current execution and release boundary

Local scratch from the previous environment is not visible; no local model fit was found, but concurrent work outside this environment is unknown. The archived `python -m training.download_base` attempt for the pinned public Qwen revision actually returned exit 2, DNS Errno -3. Local torch exists but transformers, peft, tokenizers and accelerate are absent; package host DNS also fails. No base weights were loaded, no fit or generation began, and no new updates or tokens were recorded. No new checkpoint was created. The historical 60-step report took 1179.367 seconds (trainer-reported); future segments must honor the owner's <=1200 seconds per process and <=3600 seconds per batch while retaining the original training contract, step-120/240 selection eligibility and all prior failure evidence. Do not claim that a complete 60-step segment plus calibration will necessarily fit in 1200 seconds.

GitHub read at this round: main `20888045e2979e8449f5af84601e40d3c35648b9`; #956 merged; #1001 pre-report head `3aecd900b9ecb1a6309b82858d90ffa7ec4fab8e` draft/open. At that head the main CI and CodeQL completed successfully, but the review list was empty; designated App approval unconfirmed. #990's three scope classifier failures explicitly report an event merge commit/exact parents mismatch; this is not evidence that the mobile, Maestro or spatial behavioral suites failed. #981 still has a Security Gates secret scan failure; do not disable checks or assume findings are benign. #988 main CI succeeds, MLX compatibility workflow fails. #1003 had no returned workflow runs at checked head. No merge, deployment, production model change, or gate exception.

Next: recover exact environment and verify no overlapping fit, then use the already frozen #990 development probe for base and v4 selected100 (v3 selected300 only if within budget), or resume verified v5 according to a separately recorded compatible time-budget plan; preserve the original sealed acceptance and do not read it before the eligible candidate is fixed. Retain old archive and candidate evidence. No additional paid resources requested. Qwen remains experimental; the existing Groq production agent is unchanged. Next-tool scores do not measure complete task execution.
