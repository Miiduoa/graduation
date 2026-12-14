# TronClass profile and automatic timetable repair — 2026-12-14

## Scope and observed production behavior

Repository base: `fefe000a438f47af10456973fc4d0f219e2e00d7` on `main`.
Canonical application: <https://nuni.tw>. The supplied `ninu.tw` address failed to load in the available browser. The canonical hostname was confirmed in the repository before opening it.

An existing signed-in browser session was used without entering credentials or changing school records. Personal identifiers and school content have deliberately not been copied into this report or test fixtures.

- The homepage displayed 18 TronClass courses, each without a usable class time.
- The school identity request repeatedly returned HTTP 502. The interface displayed an identity-reconfirmation error while the profile remained in a school-identity synchronization state.
- The timetable page displayed a separate school timetable/course list and an empty personal timetable with a manual-import action. A successful course read did not populate the personal timetable.
- An existing school course page successfully loaded submitted assignment information. This establishes that the course-data connection and the failing school-identity exchange were separate paths.
- The initial school-page inspection did not verify an authenticated profile. A later signed-in browser read confirmed that `/api/profile` provides separate `department.name`, `grade.name` and `klass.name` fields; an empty `program.name` remains unknown. These actual field shapes are covered by the shared normalizer. No personal values were copied into fixtures or this report.
- For one enrolled course, the authenticated bulk timetable returned an empty `course_id_timetables` map; the course-detail response returned `classroom_schedule: null` and `timetables: []`. This proves only that these supplemental sources had no schedule for that course. It does not prove the normal date source is enabled for this school, or that the student has no classes.

## Repairs

1. A shared authenticated-profile projection preserves department, grade, class, program, explicit school number and avatar across supported profile field shapes. School-supplied display fields do not grant roles or ownership. Missing fields do not erase existing profile information.
2. Exact relay endpoint validation uses URL serialization consistent with Fetch. Adding a trailing slash or normalizing the hostname no longer rejects the same configured endpoint; redirects and different hosts, paths or queries remain rejected. This is a reproduced code-level cause of identity exchange failure, not yet a production diagnosis proved by server logs.
3. Timetable reads request schedule enrichment and retain the verified course-role contract. The previous includeSchedule request omitted the contract version and therefore lost its student grant in the response projection.
4. Date timetable enrichment uses the official shared TronClass `POST /api/my-courses` contract with `course_date` conditions and per-lesson start/end clocks. The queried window is the current Taipei Monday through the following Sunday (14 days), with an independent 12-second enrichment budget, full pagination and bounded concurrency. The shared bundle alone does not establish that a particular school publishes these schedules. Source evidence and unsupported formats are recorded in [the source contract](../tronclass/profile-and-timetable-contract-20261214.md).
5. The personal timetable and homepage today/next-class view automatically use a saved, binding-scoped school timetable. This display snapshot is separate from both live coursework authorization and the user's manual import ledger. Reconnecting, switching accounts or receiving an expired/stale result does not publish another binding's timetable.
6. Clock ranges are preserved exactly. Weekend classes and nonstandard clock times remain representable. Dates are explicit single occurrences; dated lessons do not repeat weekly or become fabricated free time.
7. The new dated-meeting response is negotiated separately, preserving the response shape accepted by released native clients. Timetable-source failures remain partial rather than successful empty results.

## Verification and limits

Regression tests use synthetic profiles, course IDs and schedules. They cover identity/profiles, role preservation, revision/account isolation, course/schedule parsing, dated occurrence and calendar behavior, plus UI automatic inclusion. Targeted Web regression coverage includes the changed test files, existing first-screen/school-scope/calendar tests, and the profile writer. The changed Web files and their transitive dependencies passed TypeScript checking; shared TypeScript and the Functions shared build also passed. Full-repository Web TypeScript could not finish under the local memory limit (initial heap exhaustion, then process termination); this does not waive the required full CI typecheck.

This report does not claim that every TronClass feature is supported or that every enrolled course has a published timetable. A school source may omit class times. Unknown dates/times must remain unresolved, and a published build still requires an authenticated production readback.

Initial repair verification:

- 28 relevant Web test files, 1,196 distinct tests verified: the integrated run passed 1,195; its one obsolete first-screen expectation was updated to the unified automatic timetable and the entire 13-test first-screen file then passed. No production code was changed for that expectation update.
- Functions scraper: 270 tests passed, including partial/fallback retention, malformed time, deadlines, cancellation and profile normalization.
- Changed Web roots and transitive dependencies: TypeScript passed; shared TypeScript passed; shared CJS build passed.
- Changed-file Web lint: no errors, four existing warnings (effects and image optimization). Shared and Functions changed-file lint passed without errors.
- The profile field shapes and empty supplemental timetable responses were checked in an authenticated school browser. An authenticated response for the primary date query and repaired production readback remain outstanding.

### Integration regressions found by CI

- The existing portal review fixture rejected Sunday even though the shared validator now supports all seven weekdays. The updated regression verifies Saturday and Sunday without changing period/time values, and still rejects weekdays outside 1–7 and reversed clock ranges. The six School Portal suites passed 145 tests locally.
- A backup fixture carried an invalid/mismatched occurrence date and an unsupported end date. It now uses a valid same-day occurrence; additional tests preserve distinct Sunday occurrences, deduplicate a repeated restore and reject invalid, mismatched or cross-day dates. The four personal-import/backup/sync suites passed 161 tests locally.
- The assistant BFF integration test imported generated Functions shared modules before a clean checkout had built them. Its synchronous test setup now runs the existing shared builder; the isolated assistant suite passed 15 tests after removing only that isolated checkout's generated output. Builder failures still fail the test.
- Changes to the four shared timetable/import sources required a real rebuild of the pinned API composition and its downstream manifest chain. The user explicitly authorized read-only access to `Miiduoa/nuni-prod@9de47b4b3492325e430562c37bcad552867162db`. The complete pinned source was verified in isolation, and independent refresh and ordinary prepares produced the same tree. All 81 packaging regressions passed. Details and the limits of this verification are recorded in [the composition evidence](../../deploy/nuni-api/composed/README.md).
- Ordinary coursework overview reads now retain current membership and refresh assignments, announcements and activities without setting `includeSchedule`. Only the explicit versioned timetable request enriches dates and times. The source and route suites passed 267 tests locally, including route-to-source checks for both paths.

The later integration commit `67510650f57620a0fd34f1444d43d9d8aba7e198` reintroduced a Monday–Friday limit for undated school-period rows and skipped validation for non-ISO date values. Those behaviors conflict with the verified weekend/date contract, so this integration retains the seven-day validator and strict occurrence dates, fixes the obsolete fixtures, and preserves the independently rebuilt manifest chain. The newer main identity/relay fixes and explicit `taipeiTime.ts` CJS inclusion remain included. The CI workflow bytes remain the reviewed `897271762909cfa2630a86ffbf1488aade9957f5` blob; the BFF test setup owns its required build without changing workflow policy pins or running the same build again from the package script.

These targeted results do not replace final-head CI, PostgreSQL checks, the full Web build or authenticated production acceptance.

The complete Web shards subsequently exposed additional five-day assumptions in timetable movement and sharing tests. The follow-up retains the concurrent integration's compact share view (empty weekends are hidden; scheduled Saturday/Sunday lessons are shown), verifies both weekend days and keeps unknown-time rows unresolved. Academic import tests now inspect the actual day/period cells and saved payload rather than counting every repeated course title. These sharing/academic/movement regressions passed 77 tests in four files.

The personal timetable's “today free time” action also contained a real weekend shortcut that reported no classes without inspecting them. It now computes the Taipei calendar weekday and asks the planner to exclude the actual lessons. The school-scope and automatic-school timetable suites passed 29 tests, including Saturday and the Taipei Sunday boundary while UTC is still Saturday. The classroom landing fixture now matches the typed connection/course-index contract and isolates its persistent store between tests. Its timetable, course and attendance links remain asserted; remounting the same login preserves the timetable with only one enriched read. The classroom/import pair passed all 97 tests. The lightweight course-directory request still omits schedule enrichment; the concurrent old three-argument expectation is not retained.

## Source availability and synchronization

The PU course and home UI inspected in this session did not expose a date-timetable entry. The shared `user-time-table` module is loaded only when the server selects that Angular application; its presence in a common registry does not prove the school's feature is enabled. The inspected public configuration also has several timetable-related flags disabled, without enough evidence to identify a single definitive flag for this module.

The repository has a separate E-campus course reader for `alcat.pu.edu.tw/stu_query/query_course.html`, which includes class times and locations. It is subject to the existing explicit pause in `puEcampusDataPolicy.ts`; this PR does not silently remove that pause. Restoring a limited timetable source requires its own scope, valid E-campus sign-in and the corresponding transport/relay policy. Existing broad E-campus sign-in code also reads grades and other data, so it cannot simply be re-enabled for a timetable-only scope.

### Login-time timetable synchronization

The Web login bridge, homepage, timetable and import preview share one timetable store for the authenticated platform owner, school and login context. The store first checks the application's current school binding, then makes one explicit timetable read for that binding. A late `loginRevision` hint does not create another store; a genuinely new binding is checked and synchronized once. Ordinary page navigation, focus, visibility changes and coursework refreshes do not repeat the school timetable query. They may still check the application's current session/binding. The explicit update action is the only repeat read for the same login/binding.

The browser persists a bounded display snapshot and attempt marker under a SHA-256 scope key that also includes the verified binding revision. Raw login context, school cookies and passwords are not stored in this snapshot. Only authenticated student courses enter it; `courseRole` and `studentAuthorized` are removed, and persisted input carrying either field is rejected. Saved rows do not authorize course actions, extend a school grant or populate the live coursework cache.

Transient synchronization failures retain the previous timetable and its timestamp. Partial reads preserve the last complete snapshot; when the existing snapshot is itself partial, newly confirmed courses and meetings can be added without claiming a new complete coverage window or a newer successful timestamp. An explicit school/session rejection hides the affected revision and records that refusal, including across reloads and tabs. Logout or owner/context replacement clears the saved boundary and aborts old requests. A normal provider cleanup or page change does not erase the saved timetable.

Only the source's actual date window is known. A saved two-week timetable does not turn later weeks into confirmed free time or create weekly repeats from dated occurrences. The interface offers manual update when the known window no longer covers today. Assignments, announcements, activities and current membership retain their separate live refresh behavior.

This synchronization model does not unpause E-campus or establish that the primary PU date source publishes every enrolled course. The final-head CI and authenticated production acceptance remain separate release requirements.

Local lifecycle verification passed all 380 tests in ten store/hook/client/Today/timetable/import suites, plus 46 existing Session/CampusProviders tests in three files. These include persisted display-only decoding, a single shared read, navigation and focus behavior, manual refresh, stale-response isolation, weekend editing, cold-reload rejection and cross-tab revocation. An independent review also passed nine boundary fixtures. The changed roots and transitive dependencies passed TypeScript; changed-file lint had no errors and eight existing warnings. The interface copy gate passed. Test groups overlap earlier coverage and are not added into a claimed unique grand total.

## Publication

The change is prepared on `fix/tronclass-profile-timetable-20261214` in [PR #1263](https://github.com/Miiduoa/graduation/pull/1263). On 2026-12-14 the user explicitly authorized a one-time owner exception for this PR's disabled `nuni-merge-gate` App context, conditional on every other required check and discussion passing on the current version, followed by the existing production Web release. No protection rule is changed. The earlier exception for PR #1159 is not reused. This record is authorization and preparation evidence, not a claim that the PR has merged or the release has completed.
