# Native v4 training-exposure audit (2026-12-05)

Development evidence only; not a new training run, model generation, independent acceptance, or checkpoint selection. This audit reads only the existing v4 train/validation data and actual optimizer history from the two already completed archives. No acceptance examples or outputs were read to compute these counts. The full v4 rejection report remains unchanged.

## Inputs and integrity

- v4 r1 archive SHA-256: `21765e593813e38295ab0486f9427be8a05cc65a7b250c0428eb1bec275d0234` (22 payloads verified).
- v4 r2 archive SHA-256: `a8b24fc84c6ccb85a473d2566a614724ee149f73e93791e974dd96e274c4d5aa` (26 payloads verified).
- Identical train JSONL SHA-256: `1e7aa22737792fd6452673ad5c2748ec427553daef79bedfd2ac82299ac667df`.
- Identical dataset manifest SHA-256: `0a76fd0aa82a1ba0e7e9b55b64e3d65bb22b412c6b6aaeff48cd2ae159ee78b3`.
- r1 training report SHA-256: `8afab8d4b26b5017fc0bb2292b910c547cba05a4a3fbb8c1c8999c7e832e13a3`.
- r2 training report SHA-256: `f508ca76023257cba32e1891b75aea811b8e977a59411bb1662d84b0e45040e3`.

Actual Python audit: check archive inventory, each payload's byte count and SHA-256, and train bytes against the dataset manifest. Concatenate r1 and r2 training_history; assert the step sequence is exactly 1–200 and train_row indices are unique (200). Resolve each history row against its original training row and prefixFamilies label, count the final assistant target, the target tool's zero-indexed declaration position, its argument keys, and the logged input/target tokens. Inspect validation separately as development data. Do not substitute a newly shuffled order for the actual logged indices.

| Exposure | All train rows | Selected step 100 | Latest optimizer 200 |
| --- | ---: | ---: | ---: |
| Rows | 256 | 100 | 200 |
| Families | 16 | 16 | 16 |
| Tool / no-tool targets | 176 / 80 | 67 / 33 | 137 / 63 |
| Position 0 / 1 / 2 / 3 | 44 / 44 / 44 / 44 | 20 / 13 / 17 / 17 | 37 / 32 / 33 / 35 |
| Input tokens consumed | — | 66,604 | 132,873 |
| Target tokens consumed | — | 3,300 | 6,682 |
| No-tool target tokens | — | 572 | 1,046 |
| list_food_orders targets | 16 | 4 | 12 |
| With cursor | 8 | 1 | 6 |
| Without cursor | 8 | 3 | 6 |

The corpus is position-balanced; the selected checkpoint actually saw only one cursor-bearing target, and 20/67 of its tool targets were first-position. All 16 training families have exactly one target class each (11 tools and five abstention recipes), so family/intent variation remains limited. At selected100, 33% of decisions but 17.3% of logged target tokens are no-tool. This is exposure evidence, not proof of token weighting across optimizer steps or of why any model prediction failed. A corpus balance does not guarantee a prefix balance or invariant prediction.

## Remaining argument coverage gaps

Counts below refer to the frozen 256-row train split, not model outputs.

| Tool | Observed target argument patterns | Missing examples to consider |
| --- | --- | --- |
| get_due_work | 16/16 both from and to | default range and one-sided dates where supported |
| find_free_time | 16/16 date/from/to/minMinutes | date-only and individual omitted optional fields; explicit overrides |
| get_campus_map | 16/16 query+limit; limits 1/2/3 = 6/5/5 | omitted limit and limits 4/5 |
| get_food_locations | 16/16 tenantId | unknown tenant, ask/discovery vs authorized default |
| get_food_menu | 16/16 locationId+tenantId | missing/ambiguous location and tenant, using actual contract |
| list_food_orders | 16/16 tenantId+state+limit; 8 cursor | initial unfiltered listing, optional state/limit, opaque cursor retention/reset |
| get_food_order | 16/16 tenantId+orderId | contrast known identity vs ambiguous ID / missing tenant |
| get_transit | 16/16 arrivals with city+stopId | campus entry intent (zero train targets; one in validation) |

The 64-row validation split contains 44 tool / 20 no-tool decisions, positive positions 11/11/11/11, and eight families; its eight order-list targets all omit cursor after filter change. It is development, not a new test. Verify runtime semantics/defaults before authoring any targets; optional schema fields alone do not establish correct product behavior. Next dataset should contain whole-family disjoint semantic contrasts (same domain and nearby wording, distinct target) instead of only single-target recipes and slot substitutions. Keep the existing v2/v3/v4 archives and all old results. Use a genuinely new acceptance set frozen before any new fit and do not tune on it. Do not alter the existing order-probe freeze or use it to choose a checkpoint.

## Execution status

The current environment lacks the earlier scratch paths, fixed base, and required dependencies (Torch 2.10.0+cpu, not 2.15.0+cpu; transformers/peft/tokenizers/accelerate missing). Actual attempt with the restored archive's training.download_base failed with DNS Errno -3; no base was published. No accessible concurrent fit was observed locally; other execution environments are unknown. Do not start overlapping fits. Zero new optimizer updates, training tokens, or model-generated probe rows. No new checkpoint. The 72-row existing order probe remains pending actual generation. Prior v4 selected100/optimizer200 remain rejected, v3 selected300/optimizer300 remain experimental. No production, review gate, or security policy changes.
