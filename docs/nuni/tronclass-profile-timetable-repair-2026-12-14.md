# TronClass profile and automatic timetable repair — 2026-12-14

## Scope and observed production behavior

Repository base: `fefe000a438f47af10456973fc4d0f219e2e00d7` on `main`.
Canonical application: <https://nuni.tw>. The supplied `ninu.tw` address failed to load in the available browser. The canonical hostname was confirmed in the repository before opening it.

An existing signed-in browser session was used without entering credentials or changing school records. Personal identifiers and school content have deliberately not been copied into this report or test fixtures.

- The homepage displayed 18 TronClass courses, each without a usable class time.
- The school identity request repeatedly returned HTTP 502. The interface displayed an identity-reconfirmation error while the profile remained in a school-identity synchronization state.
- The timetable page displayed a separate school timetable/course list and an empty personal timetable with a manual-import action. A successful course read did not populate the personal timetable.
- An existing school course page successfully loaded submitted assignment information. This establishes that the course-data connection and the failing school-identity exchange were separate paths.
- The official school site was not authenticated in the browser. Full authenticated school responses and the repaired production flow have not yet been verified.

## Repairs

1. A shared authenticated-profile projection preserves department, grade, class, program, explicit school number and avatar across supported profile field shapes. School-supplied display fields do not grant roles or ownership. Missing fields do not erase existing profile information.
2. Exact relay endpoint validation uses URL serialization consistent with Fetch. Adding a trailing slash or normalizing the hostname no longer rejects the same configured endpoint; redirects and different hosts, paths or queries remain rejected. This is a reproduced code-level cause of identity exchange failure, not yet a production diagnosis proved by server logs.
3. Timetable reads request schedule enrichment and retain the verified course-role contract. The previous includeSchedule request omitted the contract version and therefore lost its student grant in the response projection.
4. Normal PU date timetable reads now use `POST /api/my-courses` with the official `course_date` conditions and per-lesson start/end clocks. The queried window is the current Taipei Monday through the following Sunday (14 days), with an independent 12-second enrichment budget, full pagination and bounded concurrency. Actual source evidence and unsupported formats are recorded in [the source contract](../tronclass/profile-and-timetable-contract-20261214.md).
5. The personal timetable derives a current, binding-scoped school projection automatically. It does not persist a second imported copy. Homepage today/next-class data reuses the existing school read. Reconnecting, switching accounts or receiving an expired/stale result does not publish another binding’s timetable.
6. Clock ranges are preserved exactly. Weekend classes and nonstandard clock times remain representable. Dates are explicit single occurrences; dated lessons do not repeat weekly or become fabricated free time.
7. The new dated-meeting response is negotiated separately, preserving the response shape accepted by released native clients. Timetable-source failures remain partial rather than successful empty results.

## Verification and limits

Regression tests use synthetic profiles, course IDs and schedules. They cover identity/profiles, role preservation, revision/account isolation, course/schedule parsing, dated occurrence and calendar behavior, plus UI automatic inclusion. Targeted Web regression coverage includes the changed test files, existing first-screen/school-scope/calendar tests, and the profile writer. The changed Web files and their transitive dependencies passed TypeScript checking; shared TypeScript and the Functions shared build also passed. Full-repository Web TypeScript could not finish under the local memory limit (initial heap exhaustion, then process termination); this does not waive the required full CI typecheck.

This report does not claim that every TronClass feature is supported or that every enrolled course has a published timetable. A school source may omit class times. Unknown dates/times must remain unresolved, and a published build still requires an authenticated production readback.

Final local verification:

- 28 relevant Web test files, 1,196 distinct tests verified: the integrated run passed 1,195; its one obsolete first-screen expectation was updated to the unified automatic timetable and the entire 13-test first-screen file then passed. No production code was changed for that expectation update.
- Functions scraper: 270 tests passed, including partial/fallback retention, malformed time, deadlines, cancellation and profile normalization.
- Changed Web roots and transitive dependencies: TypeScript passed; shared TypeScript passed; shared CJS build passed.
- Changed-file Web lint: no errors, four existing warnings (effects and image optimization). Shared and Functions changed-file lint passed without errors.
- The source contracts are based on official public bundles. An authenticated PU raw-response fixture and repaired production readback remain outstanding.

## Publication

The change is prepared on `fix/tronclass-profile-timetable-20261214`. Normal CI, review and merge controls apply. The one-time owner exception previously authorized for PR #1159 is not reused here.
