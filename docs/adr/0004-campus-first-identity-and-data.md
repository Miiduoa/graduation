# ADR 0004 — 校園優先、統一帳號與逐項授權的資料同步

Status: Proposed. The draft implements entry, mobile session handling and course-list receipts. Production identity migration is pending.
Baseline: 322d42e045c4dfc23f46abe69a6da84046500e6f

## Decision

For students, choose school once and prefer the school's approved sign-in (TronClass or its identity provider when supported). Create/resume one nuni person account only after authoritative proof. Google is an optional sign-in credential linked to that same person, not automatic proof of enrollment or a second personal data partition. Keep Google-first for public platform tasks, merchants and unverified participants; maintain guest access and existing users. Teacher and staff roles require independent school or course authority.

The present PU student adapter is form-password against E campus; teacher LMS adapter uses TronClass proof. The Web runtime student-login flag and App release/provider/LMS flags are deliberately not flipped. A working LMS read adapter does not establish approval for direct student SSO or unrestricted site crawling.

## Integration evidence

The [TronClass website](https://www.tronclass.com/platform.html) links to its [public institution finder](https://az.tronclass.com/login#/). On 2026-12-01 a browser search for 海洋 returned 國立台灣海洋大學. Web and App can open this directory before a nuni school is selected. Choosing an institution opens its portal. Identity verification and permission to read records take place separately.

Each school publishes its own sign-in destination. The directory links to the official TronClass portals for PU, FJU, THU, NCUE, STU, NTOU and TTU. Following one of these links opens the school site. Each tenant still needs an approved identity provider, a stable subject, and a verified data grant before nuni can import personal records. [TTU login instructions](https://cc.ttu.edu.tw/p/405-1016-35460,c657.php) · [NTOU login instructions](https://ctl.ntou.edu.tw/p/412-1105-12156.php?Lang=zh-tw) · [TronClass institution login FAQ](https://support.tronclass.com/tw/question/login/) · [Higher education integration](https://www.tronclass.com/solutions-higher-education.html)

On general Web and App entry, a selected TronClass school leads with its official portal or, for PU when enabled, its nuni workspace. Opening a connected PU workspace reads the current user's course list. The student can then choose the assignment overview or read assignments, announcements and materials for one course. Reconnecting or changing accounts requires a fresh list under the current binding.

Personal Google sign-in currently resolves a platform account. The pinned API also supports adding a school-configured credential to a tenant-local campus account. That endpoint requires an existing campus-account session in the same tenant. A PU Firebase school session and a consumer Google platform account still need an explicit ownership mapping, collision handling, and lookup at subsequent login. The first pilot should demonstrate that both sign-in methods return the same person and that disconnecting TronClass revokes future LMS reads. [Platform sign-in service](https://github.com/Miiduoa/nuni-prod/blob/9de47b4b3492325e430562c37bcad552867162db/apps/api/src/accounts/platform-account-service.ts#L171-L225) · [Tenant credential linking](https://github.com/Miiduoa/nuni-prod/blob/9de47b4b3492325e430562c37bcad552867162db/apps/api/src/accounts/account-service.ts#L246-L303)

## Course context increment — 2026-12-04

The implementation now carries authenticated **per-course** `student`, `teacher` or `unknown` context through the course directory, Web/App workspace, personal deadlines and TronClass Agent. This context controls presentation, not campus membership or permission to submit. Explicitly conflicting source aliases are rejected by the independent student-operation gate. Missing source roles stay absent in the raw adapter so the existing positive HTML enrollment check can still establish student-operation authority; the display contract marks that context as unknown.

New complete course directories retire older coursework when course membership or role changes. Agent suggestions require explicit student context, and teacher coursework stays outside personal pending/overdue counts. Student-card recovery distinguishes expired sessions from unconfirmed evidence/membership and account suspension; it does not issue a school credential from a course role.

`courseContextVersion: 1` negotiates the additional response field. Deploy the new BFF before releasing the new App; older clients keep their existing response shape and need an App upgrade for role-aware presentation. Direct student TronClass sign-in, canonical account linking and official student-card issuance remain pending. See the [implementation and verification record](../nuni/tronclass-course-identity-2026-12-04.md).

## Canonical campus account entry candidate — 2026-12-04

The next increment implements a default-off PU campus entry at `/auth/platform/campus`.
It reuses the existing platform account/credential/session authority. A pinned,
authenticated TronClass numeric profile subject identifies the source account; the
matching submitted account is evidence of control, never a campus role or enrollment
grant. A dedicated, short-lived Ed25519 assertion binds this evidence to a single API
transaction. A newly issued 180-second session is promoted to 24 hours only after a
one-use browser handoff and active-principal recheck. Explicit linking preserves the
original session and rejects a subject owned by a different platform account.

The Web adapter, entry UI and account-linking API candidate are implemented together.
The candidate SQL and API handlers still require the reviewed production host overlay,
runtime ACLs, key provisioning, cleanup and exact-head deployment evidence. Feature
flags stay off. This is not a claim of an official third-party OIDC service from
TronClass, completed legacy Firebase migration, or formal school-issued card authority.

Successful sign-in connects the same authenticated source session to the canonical
platform owner's existing encrypted LMS binding. A partial LMS failure remains a
recoverable connection state; a different existing binding is not overwritten.
Student/teacher membership and card issuance remain separate, sourced permissions.

See [implementation, trust boundaries and rollout evidence](../nuni/campus-account-login-2026-12-04.md).

## Target identity contract (partially implemented; rollout gates remain)

- Canonical person ID, provider identities with unique (issuer, school/tenant, subject), membership and role grants separately scoped. Reuse existing authority/mappings only after reconciling Nuni and Firebase sessions; no parallel replacement table before migration design.
- Linking transaction: authenticated person, recent reauthentication of both credentials, short-lived single-use nonce bound to account/tenant/provider, server-side issuer/audience/state/PKCE validation, atomic uniqueness and audit. A conflicting existing account requires a reviewed recovery path; do not match by email, name or student ID string alone. Prevent unlinking the last usable credential. Revoke source access independently of signing out and maintain migration rollback.
- A school/source connector declares allowed scopes, capability/read/write and session lifetime. Prefer official OAuth/SSO and documented APIs or a school-approved adapter. No storing raw passwords; any existing credential retention requires audit and removal before rollout. Do not bypass MFA, provider gates, account controls, or fetch records outside the signed-in user's permissions.
- After proof, consent screen lists scopes. Read own profile, course list, LMS assignments/status, announcements, learning materials, personal scores, attendance, calendar and other approved source data only. Course catalog is not proof of enrolled data. E campus official timetable, transcripts, credit audit, or other systems need separate authorized capability; never claim TronClass contains them. Avoid collecting unnecessary classmates' data. Write scopes (homework submission, discussion, etc.) are separately authorized and user-confirmed, with idempotency and authoritative receipt.
- Fast initial login; background incremental, bounded-concurrency sync. Persist receipt per canonical person + school + source + scope + run ID with source timestamp, last success, state (pending/partial/received/empty/denied/expired/failed/disabled), coverage, and retry metadata. Never overwrite a successful receipt with an ambiguous empty/error result. Recheck generation, membership and token on writes; cancel stale jobs on switch/revoke. Isolate storage/cache and clear access on disconnect/delete. Do not persist passwords, cookies, tokens or private records in logs.
- Agent tools query only authorized user-scoped projections through the same capability gate; no raw tokens or blanket site access. Cite source/freshness, handle missing data, and require explicit approval for external side effects. Web/App share the same account and connection contract.

## Rollout

1. Entry/receipt correctness (this slice): available selected school first for general entry, retain platform and task-specific routes, recover from transient provider lookup, distinguish course-list receipt from full LMS synchronization.
2. Verify school-authorized direct student flow in a dedicated test environment, provider contracts, exact authenticated subject and revocation. Inventory existing Firebase/Nuni identities; design transactional linking and migration tests before enabling account merge.
3. Build one real read-only school connector end to end (profile, owned courses, assignments and submission status), with owner/tenant scoped receipts and negative tests. Then add materials, announcements, scores, attendance and independent campus sources; measure coverage against authorized fixtures rather than assuming full-site parity.
4. Add Google link/unlink, cross-device login and recovery once both proofs and atomic uniqueness are tested. Use migration dry run, collision report, rollback and staged rollout. Keep existing Google-only accounts intact.
5. Expose connections, progress, last sync, retry and revoke in one account screen; then connect Agent and confirmed write actions.

Acceptance: school-first and Google-only routes remain usable; login works with partial source outage; no cross-account/tenant leak or stale sync overwrite; provider disable/revoke fails closed; duplicate linking, replay, wrong issuer, wrong person, unlinked Google, account switch, stale tokens, permission loss and recovery tested; no real user credentials or live writes in CI. Do not merge or enable production until runtime verification, CI/security checks and school/source authorization are available.
