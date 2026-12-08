# Matched declaration coverage — 2026-12-07

Development-only structural audit of the preserved v5 step-60 archive, extending #1031 and #1035. Counts rows with at least one different-prompt, different-gold peer in the same family, under identical full tool schemas (ordered or order-insensitive). It compares call/no-call, different tool names and same tool with different canonical arguments separately. Counts overlap; a slot substitution can qualify, so these are upper bounds on meaningful semantic contrasts, not independent pairs or model accuracy. Different no-tool text is not treated as a distinct tool decision.

| Rows with a peer | Train (240) | Validation (64) |
|---|---:|---:|
| Identical ordered declarations: any | 6 | 0 |
| Identical ordered: call boundary | 0 | 0 |
| Identical ordered: tool choice | 0 | 0 |
| Identical ordered: same tool different args | 6 | 0 |
| Identical unordered: any | 54 | 17 |
| Identical unordered: call boundary | 19 | 9 |
| Identical unordered: tool choice | 4 | 0 |
| Identical unordered: same tool different args | 33 | 8 |

20 train and 8 validation families, disjoint. Only three train families have any ordered match (two rows each: availability optional constraints, first order page optional scope, school is not service tenant). Zero ordered matches in the other 17, including pagination continuation/filter restart, scope change drops cursor, date correction, withdrawal/reauthorization and read/write boundary. This is a concrete design gap, not evidence of a causal model effect.

Next new corpus: hand-author paired intent variants with identical complete declarations and synchronized rotations; retain real authorization and read-only capability boundaries, never automatically union tools into a capability-gap prompt. Verify schema, source IDs, expected tool and exact args per variant. Freeze a separate independent whole-family acceptance before any fitting, not from these development results. Do not amend existing v5 contract or read the unused v5 acceptance.

Reproduce with Python 3.11+:

    python -m unittest -v test_matched_coverage
    python matched_coverage.py /path/to/v5.zip 03ff5bce2d4e93e651e0541993dbd4cccae8521689e38a513f8a99e9afcf79d5

Actual local run: 8/8 unit tests, 19 archive payload hashes and sizes + CRC verified, 304 rows analyzed. Initial CLI attempt used the wrong split key (validation instead of valid), fixed and rerun. Local full report SHA-256: ad866e949de67c35c7f438fac853befe55d7dcfe709f3b03ac25e0234362be25. The archive is preserved outside Git. Also checked v3's existing 26 payloads; no new weights, inference, acceptance or checkpoints. Fixed base recovery attempted with archived download_base: exit 2 DNS resolution failure. Existing exact torch/dependencies unavailable, no local fit seen; other environments unknown. Production unchanged. No required checks altered. The original v3 reserved manifest remains missing.
