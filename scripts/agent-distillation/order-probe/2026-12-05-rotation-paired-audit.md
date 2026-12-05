# 2026-12-05 development-only rotation audit

Source: #1001 head 4d9aaf07326013a10b1e922344b829be25af9b4c, native-v5/evidence/order-probe. Its suite manifest data digest matches #990 development-manifest.json (51a038eb…); source identity reports same fixed CPU Qwen revision and v4 selected100. The base and v4 phases **already ran** (934.919 and 545.730 seconds); do not repeat them. v3 phase has not run. Neither phase is new independent acceptance.

## Recalculation (this audit, no generation)

Read all 72 suite rows and 144 raw model outputs at the pinned #1001 head. Joined by ordered IDs; independently parsed JSON inside each tool_call tag and compared canonical name/args to suite expected, with recorded invalid flags. Parsed calls matched recorded predicted calls in every row. This is not a replacement for the full native scorer or a new model load.

| Tool cases (56 rotations of 14 groups) | Base | v4 selected100 |
| --- | ---: | ---: |
| Exact | 13 | 31 |
| No call despite expected call | 38 | 18 |
| Correct name, wrong arguments | 3 | 7 |
| Wrong name | 2 | 0 |
| Invalid / multiple | 0 | 0 |
| All four rotations exact (groups) | 1/14 | 5/14 |
| Stable but wrong (groups, source report) | 9/14 | 5/14 |

21 paired improvements, 3 regressions. For no-tool 12/16 structure correct in both, same 4 unwanted calls concentrated in one group. These are correlated rotations, not 56 independent tasks. v4 did not pass separate independent acceptance; no candidate promotion.

## Failure clusters (development only)

* dev-0004: prior page size 1 and tenant must persist while status changes and cursor resets; v4 returns limit 5 in all four rotations (base 2/4 exact). Stable wrong is not success. Teach only requested changes; paired cases with explicit page-size change versus unchanged page size.
* dev-0007/0015/0023: relative date after a prior today-context read; all 12 rotations omit required next call in both models. Train a distinct semantic family for consuming observed date then executing schedule/calendar/due-work, contrasted with missing date or user requesting stop. Do not merely add date strings.
* dev-0056: quoted stop versus current transit request: no call in all four rotations, both models. Contrast quoted text with actual instruction and explicit correction.
* dev-0051: today context call only 2/4 v4; base 0/4. dev-0034, 0042 each omit required to date in one v4 rotation. dev-0048 omits map query in one v4 rotation (regression).
* dev-0001: unsupported external logistics after campus location read: 4/4 unwanted calls both; v4 alternates get_food_order and get_food_locations and misuses SHOP-500 as tenant. Add distinct source-boundary contrast; do not normalize or guess tenant IDs.
* v4 all-four wins: same order ID across verified tenants, deadline -> availability, retry course work, recovered campus menu, relist locations. Keep as regression, not training gold copied from evaluation.

Next work: only after exact frozen v5 environment restored, continue its already committed protocol if still budget/contract eligible; otherwise new experiment requires pretraining frozen plan and independently sealed acceptance. Existing v5 heldout not opened. v3 rotation phase remains unexecuted; reuse existing base/v4 evidence only with exact suite/protocol/model identity.

## Environment and artifact checks

main 9b99565685a14ab0a13db4bebd821520336855d1, #956 merged. Root AGENTS.md returned 404. Read v2 dataset/plan and v3 final report; v3 complete 300, old reserved manifest still missing. Recovered v5 step60 ZIP from existing Library, SHA-256 matched recorded 03ff5bce…; CRC and all 19 manifest payload sizes/digests verified, archived verify_input_manifest and verify_resume succeeded. No selected checkpoint; report snapshot 60 updates/60 unique rows/20 families/39611 input/1933 target. Executed archived training.download_base: exit 2 DNS Errno -3. x86_64 environment lacks transformers, peft, accelerate, tokenizers and MLX; no visible local fit (other environments unknown). No new fit, inference, updates, tokens, or checkpoint this round; no new service, no production switch.

Exact-head workflow checks: #981 CI failure; #988 MLX failure; #990 CI/CodeQL success but Maestro/mobile/spatial failures; #1001 same CI/CodeQL success but Maestro/mobile/spatial failures; #1003 no runs returned. Required App approval not established. Do not weaken checks. This note changes no executable, training data, weights, heldout, or production.
