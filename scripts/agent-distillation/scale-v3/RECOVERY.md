# Scale-v3 recovery and acceptance status

This file preserves the earlier recovery snapshot. Later on 2026-12-04, the exact environment was restored and the frozen v3 continuation completed at durable step 300. See the [actual continuation results and evidence](results/2026-12-04/README.md). Statements below about zero new updates, missing reserved data, and download failures describe the earlier attempt; the original reserved manifest remains missing.

Recorded 2026-12-04, after #956 merged. This is a recovery record, not a new pretraining declaration or final training report. No new optimizer updates or model generations were performed in this round.

## Superseding the historical v2 continuation target

The historical scale-v2/continuation-plan.json is retained unchanged as evidence of the earlier plan, but its 4,755-step target is **not active**. The reported independent v2 primary48 outcome was base 16/36 to selected step300 14/36 exact next-tool and canonical arguments (2 improvements, 4 regressions). No-tool structure 7/12, text correctness unverified. This outcome was supplied by the experiment owner; the raw generated responses and final acceptance report have not been recovered in this round and must not be reconstructed from aggregate scores. v2 latest800 remains the optimizer recovery/control snapshot; selected300 is validation-selected, not an acceptance-passed candidate.

## Verified recovery boundary

Both existing archives were retrieved and checked against prior SHA-256 values. All 47 declared members (27 v2, 20 v3), both archive fingerprints, both input manifests and the three optimizer checkpoint manifests passed verification using the archived trainer. No archive was overwritten.

| Item | v2 | v3 |
|---|---|---|
| Latest durable optimizer step | 800 | 100 |
| Validation best | selected300 | provisional100 |
| Distinct train rows | 800 | 100 |
| Train families seen | 30 | 28 |
| Input tokens | 447920 | 53651 |
| Target tokens | 26588 | 3376 |
| Minimum validation NLL | 1.1847664088821444 | 1.2549189908858962 |
| Independent acceptance | failed (owner-reported) | not run |
| New updates this round | 0 | 0 |

v3 report status is training; no finalized candidate or selected directory. Archive SHA-256:
- v2: sha256:7c19d3f33b0bad19794bd38a250732e2fdff6b06137bf07df633bde5bf9c4bfe
- v3: sha256:128d48f4e57273c495bfc2b6c3b7ae22679976b990927c955d35d34b9dca6e76

Private archive locators are recorded in the project control record, not committed to this repository. The pinned public base is Qwen/Qwen3-0.6B at c1899de289a04d12100db370d81485cdf75e47ca. The 1.5 GB base is not in either archive. v3 contract sha256:e2254de375159145f568bc8a72da4e3bca61e63d817f3d890b4403312e125bb9. The four archived source files torch_distill.py, distillation_data.py, native_read_tools.json, download_base.py match the Git blob hashes at main a4ff5b918fdce926adf9babea73cae3f368eaf2a. Archived __init__.py is empty and differs from the repository copy; the original source Git commit remains unconfirmed. Resume with the archived source, not a substituted checkout. The current main contains package_torch.py, but the archive does not contain that source file.

## Continue the existing frozen v3 experiment

The archived v3 training-input manifest requested 300 steps, max_seconds 1200, rank 8, q_proj/v_proj, learning rate 0.0002, BF16, seed 17, 8 CPU threads, max length 1536, checkpoint/evaluation every 100 steps, fixed 32-row family-balanced validation. Keep every original input, version, sample order and training setting. Only additional-step/time budget and output location may change on a verified resume. The remaining budget is at most 200 effective updates; do not repeat a completed run or overlap an active fit. Restore base via training.download_base and exact archived requirements, use a new output directory, preserve latest optimizer/RNG and provisional best separately, then verify/package with training.package_torch. Do not exceed 1200 seconds per process or 3600 seconds aggregate per batch. Prior v2 exit 137 cause unknown.

v3 uses the same messages, gold, families, splits and row order as v2 with only tool order balanced. First-position target proportion changed from 1815/2535 to 954/2535; that is a data property, not evidence of accuracy improvement. The dataset is synthetic recipe/slot variants (2400 trajectories, 40 recipes, 38 families), not 2400 independent real tasks.

Select only by fixed calibration points 100/200/300, never heldout output. The reserved primary48 is the existing complement of the original primary48 within 96 frozen cases (43 tool, 5 no-tool), not 48 new task families. Require the original bytes:
- manifest sha256:f8f46997abdb94838f94210f8689f62dd4e26345c77b83b6b254e6a0ceba445b
- data sha256:d41da61b93f21ae534f5d45cc77281d59c3feba3274170c0621fd46349f1ce87

The physical reserved files have not been recovered; do not substitute new cases, alter manifests, or score the old primary as a new independent test. Retain every raw generation, exact-tool/argument score and paired regression. Both primary sets become regression-only after viewing; any model-informed dataset changes require a different, independently frozen acceptance before training. A next-tool score is not end-to-end completion, and no-tool text correctness needs separate verification.

## Current blockers and release boundary

At this recovery attempt, training.download_base failed with temporary DNS resolution error. Current torch is 2.10.0+cpu versus frozen 2.15.0+cpu; transformers, peft, tokenizers and accelerate missing. The package host also fails DNS. No fitting or generation started. Do not relax contract/version checks. Root AGENTS.md and a remote v3 final report were not found at the checked main. #956 is merged (head 27ac9b16db1dd62fed8bd4e92dadf1f923395d3b, merge f28155bb734e2b4170a39a3181827bea12e09e84); its PR description is historical and incomplete. The v2 full failure outputs still need recovery. No production activation or runtime change is made here; Groq remains the existing production agent. All required checks and the designated review remain necessary for subsequent integration.
