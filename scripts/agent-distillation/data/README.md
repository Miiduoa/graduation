# Tool retrieval student: synthetic teaching corpus

These are assistant-authored synthetic hard targets for a small, multi-label
**tool retrieval** student. They are not user conversations, production traces,
outputs retrieved from a named model API, or evidence of successful task execution.
The student may suggest read-only tools to the existing language-model planner;
these labels never authorize a write, invent tool arguments, or prove execution.

## Scope

| Label | What a positive label means |
| --- | --- |
| `coursework` | Read assignments, quizzes, pending submissions or deadlines. Pure explanation, editing and downloading of course material are outside this label. |
| `food_menu` | Find available food locations, menus, items and prices before choosing. |
| `food_orders` | Read an existing order, purchase history or collection status. |
| `timetable` | Read the user's class times, subjects or classroom fields. |
| `calendar` | Read already saved personal appointments and events. |
| `availability` | Find a free interval while respecting existing commitments. This does not create an event. |
| `campus_map` | Locate a campus building or obtain supported campus location information. |
| `transit` | Read campus-adjacent bus stops, routes or arrival information. |

An empty `labels` array means that no additional retrieval category is requested.
Examples include chat, quoted examples, translation, explanations and cancelled
requests. Multiple labels mean multiple requested read domains, not parallel
permission to execute everything. Some mixed requests explicitly exclude one
domain while requesting another. A runtime that abstains on the entire sentence
when it sees negation will miss these positives; that is a measurable limitation,
not a reason to change the expected labels.

## Partitions and provenance

- `train.jsonl`: 352 examples, including 64 empty-label negatives. Related pairs
  of wording share one `family` and remain in the training split.
- `validation.jsonl`: 56 separately authored examples for thresholds and other
  development choices.
- `heldout.jsonl`: 100 separately authored examples, fixed before model training.
  It includes six previously observed tool-selection gaps, 64 additional single
  domain requests, 12 mixed/domain-exclusion requests and 18 negatives.
- Every row says `provenance: "assistant-authored-synthetic"`. No provider name,
  user identity, account record, training API execution or real traffic is implied.
- Each positive label has at least 18 distinct training families. No normalized
  exact utterance or family appears in more than one split.

The held-out set was authored and frozen before the training and validation sets
were completed. Its SHA-256 is
`3afafe4df082773aa91741c0d5cb0ca392e2794764df6f009dc45e4a437401c6`.
The labels or examples must not be changed in response to its measured scores.
Improvements informed by its individual failures require a fresh held-out set for
subsequent quality claims.

These are small synthetic splits. Held-out retrieval recall and precision measure
this corpus only. They do not establish language-model reasoning quality, end-to-end
success, improved production conversion, or performance on authentic user traffic.
A retrieval hit means the planner can see the tool; permissions, arguments,
execution, receipts and role scope remain separate runtime responsibilities.
