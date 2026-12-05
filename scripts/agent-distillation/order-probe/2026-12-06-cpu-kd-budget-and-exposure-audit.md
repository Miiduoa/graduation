# 2026-12-06 CPU teacher-KD retrospective: distinct experiment, no promotion

Scope: read #1005 at 6d234868c99ada0d70c70a4ea9e57bff20d41d6c, source f84867d6019123be666ce95ea56dddf5a9657072. No new model fitting or generation. This analysis uses already published results, not the original sealed v5 acceptance archive. The #1005 experiment restarted from the fixed student base on changed demonstrations with Qwen3-1.7B teacher probabilities, rather than continuing #1001 step60. The v6 MLX experiment is also distinct. Do not add their updates into one optimizer chain.

## Recount from checked-in metadata and acceptance report

240 training rows, 20 families; 64 calibration rows, 8 families. 88 train no-tool rows, 152 tool rows. Gold tool positions 0/1/2/3: 41/39/39/33. These are synthetic rows and exposure counts, not independently sampled tasks or evidence of causality. The report's per-category counts are:

| Tool | Train target rows | Base exact | KD exact |
| --- | ---: | ---: | ---: |
| find_free_time | 21 | 0/5 | 0/5 |
| get_calendar | 15 | 0/4 | 1/4 |
| get_campus_map | 12 | 4/4 | 4/4 |
| get_due_work | 15 | 2/5 | 4/5 |
| get_food_locations | 15 | 2/4 | 4/4 |
| get_food_menu | 7 | 4/4 | 4/4 |
| get_food_order | 4 | 3/4 | 2/4 |
| get_schedule | 9 | 1/5 | 2/5 |
| get_today_context | 3 | 4/4 | 4/4 |
| get_transit | 12 | 1/4 | 2/4 |
| list_food_orders | 39 | 1/5 | 0/5 |

* Exact tool+arguments 22/48 → 27/48 (+5, 7 improved and 2 regressed); both free-time and order-list remain 0/5 after training. Those two tools account for 60/152 (39.5%) of tool targets, so simply increasing their exposure is not a justified next step. Order details fall 3/4 → 2/4 despite corrected grounding demonstrations. Four cases per tool are small samples.
* All 48 tool cases now propose a call (base 44/48), but expected no-tool structure falls 12/16 → 9/16, semantic rubric 7/16 → 5/16 and critical unwanted calls 3/8 → 5/8. This is consistent with an over-call tradeoff, not proof of a causal teacher effect. No false execution claims, parse errors, undeclared tools or truncation were reported. No live tools were executed. Overall acceptance false (three failed gates).
* 240 effective updates, 240 unique rows, 20 train families, 160165 input and 7428 target tokens; NLL base 1.1117140589, step120 1.1563490190, step240 1.0981522371. Reported selection step240; do not reselect using acceptance. The new 64-case suite is already consumed and is regression only. There is no same-corpus/same-base matched gold-only CPU control for this experiment in this report, so the effect of teacher KL cannot be isolated from demonstration corrections.

## Budget and recovery guard

The existing historical plan.json declares fitHardSeconds=28800, segments 120/240, acceptance perPhaseSeconds=3600, totalSeconds=7200. Its fit.py supplies remaining minus 60 to --max-seconds (first segment approximately 28740 seconds), and remaining to subprocess wait. Reported fitWallSeconds=5398.5355765760005; this historical experiment exceeds the current 3600-second batch budget on fit alone. It cannot be used as the schedule's next executable plan unchanged; do not rerun it, edit its frozen manifest or credit those prior updates as this round's work. New experiment must precommit bounded segments (each --max-seconds <=1200; whole batch <=3600 including evaluation/overhead; <=800 new updates or smaller planned limit), save durable checkpoints after normal stopping and resume exactly matching contracts. Retain the original evidence unchanged.

GitHub LFS pointer at 769fd7d1998ccb484aa2b14c8ec925b1ec2e9a21: SHA256 5a0f42bac5650c82a7828c04bca1adcc8561ad00a07ac14bf36adcd3ce04d195, 19382389 bytes. Offline evidence pointer at 74507bb54615bcb8628af112a1bd13eb3f464ffe: SHA256 56c75a6ddcbaf09756046f57aa14297cc99118b5226a65f1bc5a1dd7ad098365, 90551 bytes. Pointer metadata agrees with #1005, but actual LFS bytes not recovered this round; do not describe them as locally verified checkpoints.

Actual Library recovery: v3 r4 ZIP SHA256 916161f6663669a97689a193aaec47f734e5db7f32b09fdccd1a13a60e47a539 (26/26 payload fingerprints; durable/selected300); historical v5 step60 ZIP SHA256 03ff5bce2d4e93e651e0541993dbd4cccae8521689e38a513f8a99e9afcf79d5 (19/19 payload fingerprints; durable60, no selected candidate). Both extracted from verified archives. Frozen training.download_base attempted from recovered v5 source, exit2 DNS Errno -3; required transformers/peft/tokenizers/accelerate unavailable. No local fit visible; other machines unknown. 0 new updates, 0 new model generations, 0 new weights. No changes to production or required checks. Root/scoped AGENTS.md lookups 404. Main observed 1087c3180b64826dd5fffe2913123ca10a8105b8. Original reserved48 manifest still missing, no substitute.

## Next experiment requirements (proposed, not frozen training)

1. Use whole-family disjoint new training and calibration contrasts: explicit stop vs quoted stop vs renewed request; missing authorization vs granted read scope; grounded result vs genuinely missing facts. Exact same context except decision-changing user condition. Keep examples of no-call and allowed read balanced by condition, with gold schema and provenance.
2. For free-time and orders, contrast omitted default vs explicit scope, cursor continuation vs reset, preserving unrelated constraints after corrections, tenant known vs unknown, order identity vs location. Keep exact arguments and abstention as separate metrics; do not train on the consumed acceptance cases.
3. Freeze new independent families before any fit; select on calibration only. Test order rotations on development only. If estimating teacher effect, run matched gold-only and KD from same pinned base, corpus, order, optimizer and calibration schedule, bounded per process. Enforce zero critical unwanted calls and unsupported completion claims, nonregression of no-tool structure and semantics, exact gains plus per-tool failure review. If capacity is insufficient, retain partial optimizer state rather than claim success. No Qwen candidate eligible for production; current Groq remains unchanged.

Sources: [#1005](https://github.com/Miiduoa/graduation/pull/1005), [training report](https://github.com/Miiduoa/graduation/blob/6d234868c99ada0d70c70a4ea9e57bff20d41d6c/scripts/agent-distillation/native-v5/continuation/results/training.json), [acceptance report](https://github.com/Miiduoa/graduation/blob/6d234868c99ada0d70c70a4ea9e57bff20d41d6c/scripts/agent-distillation/native-v5/continuation/results/acceptance.json), [metadata](https://github.com/Miiduoa/graduation/blob/6d234868c99ada0d70c70a4ea9e57bff20d41d6c/scripts/agent-distillation/native-v5/continuation/data/metadata.json).
