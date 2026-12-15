# Unified account: campus entry and Google linking candidates

The API source overlay registers TronClass sign-in and optional Google linking on the existing Fastify host. Both use the same platform account and session store. This directory packages that overlay for the current production API (image `sha256:8e615c8e…`, tree `ce60150a`). It does not deploy, migrate, grant, or push images. The dated sections below describe earlier candidate stages.

## Production packaging (288)

`register-host.patch` is rebased for the production `app.ts` public-route block (lost-found, then assistant, then personal-import). The archived `b0a10ac` patch is kept at `testdata/register-host.b0a10ac.patch` and must fail `git apply --check` on that host. `prepare.py` copies migration `288_platform_tronclass_entry_and_google_link.sql` (SHA-256 `ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a`) and `290_platform_tronclass_login_schools.sql` (SHA-256 `0f920ad87d234a0f41f7b553a4306168a06c21d806e9013519a849de1ff8eadd`). PR #1137 keeps `287_platform_assistant_assignment_permission.sql`; #1238 adds `289_platform_assistant_tronclass_permission.sql`. Occupied 287 or 289 no longer stops assembly. An occupied 288 or 290 does.

The migration runner applies missing files by id. Boot verify compares the on-disk migration file set with `schema_migrations`. A numeric gap is allowed, so 288 may ship before 286 or 287; later 287 applies independently. Extra database records without a matching file fail boot (`unexpected migration records`).

```sh
python3 deploy/nuni-api/account-linking/prepare.py --verify-only
python3 deploy/nuni-api/account-linking/prepare_test.py
python3 deploy/nuni-api/build.py --campus-login-candidate --campus-login-source /path/to/ce60150a --prepare-only --output-dir /tmp/nuni-entry
cd /tmp/nuni-entry
pnpm --filter @campus/api... install --frozen-lockfile
pnpm --filter @campus/api exec vitest run src/account-linking/platform-entry-host.test.ts
pnpm --filter @campus/api typecheck
pnpm --filter @campus/api build
```

`--require-production-tree` / `build.py --campus-login-candidate` refuse any input tree other than `ce60150ace32def36e1565952e4b63313fb05794`. This repository cannot export `a5f9512c`; tests reconstruct the production public-route shape by applying `assistant.patch_app` then `lost-found.patch_app` onto the archived `b0a10ac` fixture. Security patches 0001/0003/0004 and the agent-awareness overlay do not touch `app.ts`.

### Other TronClass schools (290, default off)

`campus-login-schools.mjs` lists the schools whose TronClass sign-in can own a platform account, keyed by the same school IDs as `packages/shared/src/tronClassLoginSchools.ts` (a test keeps the two lists equal). Each school's TronClass origin is its source issuer, so the same TronClass user ID at two schools is two different identities.

- **Opening a school takes two settings.** The API host accepts new sign-ins only from PU plus the schools in `NUNI_CAMPUS_LOGIN_SCHOOLS` (comma-separated IDs; unknown IDs are ignored). The Web side has its own `TRONCLASS_LOGIN_SCHOOLS`. With neither set, behaviour is the same as before: PU only.
- **One TronClass link per account.** Unchanged from 288. Linking a second school's TronClass to an account that already has one is `CAMPUS_LOGIN_CONFLICT`, not a database error.
- **Owner checks.** `verify-owner` accepts `{ subject }` (a PU check, as before) or `{ subject, schoolId }`. The Web side sends `schoolId` only for schools other than PU, so a PU check is byte-for-byte unchanged and works against an API without this change.
- **Migration 290** (`290_platform_tronclass_login_schools.sql`, not 289, which is assistant permissions) only widens `platform_account_credentials_tronclass_source_check` to the listed issuers. It changes no rows and existing PU rows already pass. `prepare.py` packages it beside 288 and refuses an occupied 290. Run it as the owner of `platform_account_credentials`, like 288. `290_platform_tronclass_login_schools.rollback.sql` restores the PU-only check and fails, changing nothing, while any other school's credential exists.
- **Compatible rollback after 290.** `rollback-source.json` and `Dockerfile.rollback` checksum-lock both 288 and 290. The 288-only rollback cannot boot once 290 is registered (`unexpected migration records`). #1238's 287/289 overlay composes with this 288/290 overlay from the same production tree; boot verify must see every registered migration and both runtimes. Do not cover one feature with an older independent candidate of the other.

Until 290 is applied and the serving API image carries these modules, sign-ins from other schools fail closed even if the Web side lists them.

### Assertion keys

| Side | Names |
| --- | --- |
| Web | `NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY`, `NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID` |
| API | `NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY`, `NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID` |

The API host reads both names from `process.env` in `platform-entry-host.mjs` (`env.NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY` / `env.NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID`, defaulting to `process.env`). This repository includes `apps/web/src/lib/server/tronClassCampusSignIn.ts` (merged in #1159, `a81cdb51`). Git blob SHA `76569dcde60395e36bcc34304a070e645cb6cf75` matches this path after the optional official credit audit, the login-time historical grades and their MYPU cookie jar were added to the existing server-side timetable handoff; the assertion signer and environment-key contract are unchanged (the timetable-only owner-bound opaque receipt had `dae036adfc8d49bfdf9b6ee3bc6af624da85185e`; the initial login-time course reader had `bd1f3a2d03f3550f5fcc32242c05b97ee6bbff90`; the per-school TronClass login follow-up had `f1106d8b63a4a583d1a6ba1a621d550858f0d282`; the TronClass user-id reconnect follow-up had `fb05b15553ce61ede1acf99b76a5e59a68afebe7`; the CAS identity follow-up had `b28f5c3070e4411b507d3301fa6c1a7c45f99c91`); earlier main `44963b6d1b9e85219f7b18612c7b75ee7d64c008` still had the previous blob. That is source identity only: the serving nuni-web revision must be confirmed from live deploy evidence, not from this README. The campus-login JWT is signed only by `apps/web/src/lib/server/tronClassCampusSignIn.ts` (`readConfiguration` / `assertion`): `process.env.NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY` (Ed25519 PKCS#8 PEM) and `process.env.NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID` (`/^[A-Za-z0-9_-]{1,64}$/`). `campusLoginHandoff.ts` does not sign. Fly secrets and per-machine `--env` are the same at runtime: both become `process.env`. The process does not distinguish how a variable was injected.

The signer in this tree is **code-ready** for these names: setting the staged secrets and running the existing Web release is enough for the signer to see them. It is not flag-ready by secrets alone. `getTronClassCampusLoginCapability()` still returns `available: false` unless `NUNI_CAMPUS_LOGIN_ENABLED=true`, TronClass integration + retention are on, session secrets / Firebase Admin / closure worker config are already valid, and KEY_ID is 1–64 of `A–Z a–z 0–9 _ -`. Do not enable campus-login until those are already true on the serving Web image. This does not mean migration 288 is applied or that flags may be turned on.

#### Production key-setup plan

1. Generate a dedicated Ed25519 pair outside the repo. Do not reuse cookie, OAuth or session keys, and do not print PEM material:

```sh
openssl genpkey -algorithm Ed25519 -out /path/outside/repo/campus-login.p8
openssl pkey -in /path/outside/repo/campus-login.p8 -pubout -out /path/outside/repo/campus-login.pub
# Choose a short KEY_ID (1–64 of A–Z a–z 0–9 _ -; production signer rejects longer or '/'). Keep the files off the checkout.
```

2. **nuni-api** — public key and key ID as **per-machine env** on the two serving machines only. Never `fly secrets set`, never `fly secrets deploy`, never plain `fly deploy` on nuni-api (any of those creates an app-wide release and can restart every machine, including the do-not-touch box). Never touch `8303d0c7191918`.

```sh
export EXPO_NO_DOTENV=1
# Public key only. Do not put the private key on nuni-api.
fly machine update 857656ef1e7798 -a nuni-api \
  --env NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY="$(cat /path/outside/repo/campus-login.pub)" \
  --env NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID='<key-id>'
fly machine update d897e35f345428 -a nuni-api \
  --env NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY="$(cat /path/outside/repo/campus-login.pub)" \
  --env NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID='<key-id>'
```

3. **nuni-web** — private key and the same key ID via `fly secrets set --stage`. `--stage` does not restart machines. The existing Web release script (`.github/workflows/web-release.yml`) applies staged secrets on the next `flyctl deploy --app nuni-web --update-only` rolling update.

```sh
export EXPO_NO_DOTENV=1
fly secrets set --app nuni-web --stage \
  NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID='<key-id>'
# Private key from stdin / file, not from shell history. Then the Web release workflow.
```

Do this after the candidate API image is serving with flags still off. An unrecognized `KEY_ID` fails closed. Do not enable `NUNI_CAMPUS_LOGIN_ENABLED` until both sides have the matching pair.

#### Pitfalls

- `fly secrets set` without `--stage` on nuni-api, `fly secrets deploy`, and `fly deploy -a nuni-api` are forbidden here: they are app-wide and can restart `8303d0c7191918`.
- `fly machine update --env` restarts that one machine. Set keys before flipping flags. `--env` values can appear in `fly machine status` JSON; that is why the **public** key is per-machine env and the **private** key is a Fly secret on web.
- `--stage` secrets are invisible until the next Web deploy. Staging KEY_ID on web and setting KEY_ID on API machines in different windows leaves a mismatch.
- PEM newlines: keep the public key in a file and let `$(cat …)` pass it; do not paste private key material into argv or this README.
- Runtime equality of secret vs env does not make them equal operationally. A machine `--env` of the same name as a secret is overridden by the secret on Fly. Do not set the API public key both ways.
- Production Web KEY_ID is 1–64 (`A–Z a–z 0–9 _ -`). A longer id that this README previously allowed would fail closed in `tronClassCampusSignIn.ts`.

### Migration role, duplicate precheck, grants

288 `ALTER`/`INDEX`/`REFERENCES` `platform_account_credentials` (and FKs to `platform_accounts` / `platform_account_sessions`). 285 run logs showed `nuni_migrator` is not the owner of those platform tables. Run 288 as that owner (recommended: `neondb_owner`). The unique index is created without `CONCURRENTLY`; duplicate TronClass credentials on one account fail the whole migration transaction. There is no silent dedupe.

Read-only precheck (zero rows required) is `288_duplicate_precheck.sql`, also `apply-288-grants.mjs --precheck`. Grants are review-only and are not packaged into the image:

```sh
MIGRATION_DATABASE_URL=... node deploy/nuni-api/account-linking/apply-288-grants.mjs --precheck --confirm=apply-288-grants
MIGRATION_DATABASE_URL=... node deploy/nuni-api/account-linking/apply-288-grants.mjs --section=B --confirm=apply-288-grants
```

Section A is empty: serving already has account/credential/session DML. Section B grants `SELECT, INSERT, UPDATE, DELETE` on the two new transaction tables to `neondb_owner`, only after 288 is recorded with checksum `ee03d488…`, and only as the owner of those tables. Serving API machines connect as **`neondb_owner`** (grants target that role; 285’s dedicated `nuni_migrator` is not the serving login). Do **not** `ALTER ROLE neondb_owner … SET lock_timeout` — that would change new serving sessions. 288 SQL has no lock/statement/idle timeout of its own; all three timeouts are `SET LOCAL` per transaction (`lock_timeout='5s'`, `statement_timeout='60s'`, `idle_in_transaction_session_timeout='90s'`).

### Compatible rollback and database rollback reality

288 has **no down SQL**. The numbered file is additive: method CHECK, TronClass source CHECK, one-tronclass unique index, two transaction tables, `REVOKE PUBLIC`. The runner cannot un-apply it. Do not DELETE from `schema_migrations`, DROP the new tables, or restore a pre-288 image that lacks the 288 file: boot verify fails with `unexpected migration records`.

Image rollback after 288 and 290 is recorded: build the compatibility image from the live digest plus the same 288 and 290 SQL. That image can boot; it does not undo DDL. Once 290 is registered, the 288-only rollback refuses to run. Do not reuse `composed/Dockerfile.rollback` or digest `be815455` / `a0b2bd6c`. Read the full current digest from the registry at build time; do not paste it into this file:

```sh
python3 deploy/nuni-api/build.py --campus-login-compatible-rollback --prepare-only --output-dir /tmp/nuni-288-290-rollback
# Image build (do not push from this tree):
# NUNI_API_PRODUCTION_DIGEST=<current-production-image-digest> \
#   python3 deploy/nuni-api/build.py --campus-login-compatible-rollback
```

Database rollback is a Neon restore of a point taken **before** 288, not this overlay:

```sh
python3 deploy/nuni-api/account-linking/create_restore_point.py --dry-run \
  --project-id orange-breeze-10512949 --branch-id br-broad-cell-b33p2qst
# Live (operator machine with NEON_API_KEY; never print it):
# python3 deploy/nuni-api/account-linking/create_restore_point.py \
#   --confirm=create-288-restore-point \
#   --project-id orange-breeze-10512949 --branch-id br-broad-cell-b33p2qst
```

Without `NEON_API_KEY` (OAuth `neonctl` on the operator machine), create a named branch off production instead of calling the restore-points API. Do not echo the result:

```sh
neonctl branches create \
  --project-id orange-breeze-10512949 \
  --parent br-broad-cell-b33p2qst \
  --name pre-288-prod-<Taipei YYYYMMDD-HHMM>
```

The created name is `pre-288-prod-<Taipei time>` (Asia/Taipei `YYYYMMDD-HHMM`). Restoring that point is a DBA operation on Neon. Take it after duplicate precheck is clean and before migrate.

### Fly one-off runner (288)

`run_oneoff_288.py` is the 288 counterpart of the 285 one-off path (`fly machine run` + `--file-local`, modeled on `composed/fly-migrate.mjs` → `dist/migrate.js`). It never prints secrets or connection strings, never targets serving machines `857656ef1e7798` / `d897e35f345428` or do-not-touch `8303d0c7191918`, and `--dry-run` prints planned fly commands only.

Fly init chowns every `--file-local` file to the image user `1000:1000` (log: `chowning file, /opt/release/verify-288-owner.mjs, to 1000:1000`, same for `verify-migration-session.mjs`). The image is `node:24` alpine with `USER node`, so those copies are writable and `fly-migrate-288.mjs` must refuse them (`verifier-is-writable`). The writable check stays. Migrate does **not** bake the verifiers into the candidate image (no image rebuild).

flyctl v0.4.118 `MachineInit` has no `user` field. `cmd` is appended to the image `ENTRYPOINT`; migrate, timeout-preflight, and probe-root therefore use a full `init.exec` override with empty `entrypoint` and `cmd`, and a **single** `processes[]` row that carries both `user=root` and the same `exec` (so no second process can run the image default `CMD`):

```json
{
  "init": {"exec": ["node", "/opt/release/launch-288-migrate.mjs", "/opt/release/fly-migrate-288.mjs"], "entrypoint": [], "cmd": []},
  "processes": [{"user": "root", "exec": ["node", "/opt/release/launch-288-migrate.mjs", "/opt/release/fly-migrate-288.mjs"]}]
}
```

`--mode=probe-root` starts a candidate-image machine with that same init/process wiring. `exec` is `node /opt/release/launch-288-migrate.mjs --probe-root` (the launcher is `--file-local`'d; no `inject-owner-url.mjs`, owner URL, neon token, or migrate wrapper — the launcher must not statically import inject). As root it prints `probe.root uid=0 gid=0 groups=… getgroups=…`, then runs the **same** Node drop as migrate (`setgroups([])`, then `spawn(process.execPath, …, {uid:1000, gid:1000})`). The dropped child prints `probe.dropped uid=1000 gid=1000 groups=… getgroups=…`, then `--preflight-tls`: walk relative ESM imports from `/app/apps/api/dist/migrate.js` (tsup `format: ["esm"]` splits `readDatabaseRuntimeConfig` into a hashed `chunk-*.js`; there is no `dist/database-runtime-config.js`) and run that export against a dummy sanitized URL plus `DATABASE_TLS_MODE=verify-full` (no connect, no secrets, do not execute migrate). It must accept that pair, reject `sslmode` in the URL, and reject `DATABASE_TLS_MODE=disable`; success logs `probe.tls-config ok`. Missing parser or a parser that would reject the sanitized pair / accept sslmode fails closed (`tls-config-parser-unavailable` / `tls-config-rejected` / `tls-config-accepted-sslmode` / `tls-not-enforced`). The dropped child logs that inner reason; the root parent must not re-wrap a non-zero child exit as `privilege-drop-failed` (`privilege-drop-failed` is only setgroups/spawn/uid failure). No secrets, no owner URL, no DB env, `ignore_app_secrets`, `services: []`. Do **not** set `auto_destroy`: the probe is short-lived, so the machine is often already gone before `fly machine wait --state stopped`, and the runner would report `wait-unsuccessful` / `fly-failed` without writing `probe-root.json`. Destroy explicitly after redacted logs and exit, same as precheck / readonly / migrate / grantsB. Logs must show **both** `probe.root` `uid=0` `gid=0` **and** `probe.dropped` `uid=1000` `gid=1000` with groups empty or `[1000]`. Exit comes from `fly machines list --json` `exit_code` / events for this machine id. If the machine is already gone after a successful start, probe-root recovers only when **that exact id** has `Main child exited normally with code: 0` plus both identities; otherwise fail closed. Live `--mode=migrate` refuses unless `--record-dir` already has a successful `probe-root.json` for the same image digest that includes both root and dropped identities (`probe-root-required`).

`launch-288-migrate.mjs` (still root) copies owner/session preloads into `/opt/release/root-readonly` (`chown root:root`, `chmod 0444`), reads the owner URL (and any neon token file) into the child env, `chmod 000` those files, then drops. The candidate image is `node:24` alpine: BusyBox `/bin/setpriv` v1.38.0 does not support `--reuid`/`--regid`/`--clear-groups`, so the launcher **never** calls `setpriv` (or `su-exec`). It `setgroups([])` as root (throw on failure), then `spawn(process.execPath, argv, {uid:1000, gid:1000})`. Any drop/spawn failure logs `{"event":"migration.job.precondition_failed","reason":"privilege-drop-failed"}` (no secrets) and exits non-zero. `fly-migrate-288.mjs` must self-check `getuid()===1000`, `getgid()===1000`, `getgroups()` empty or `[1000]`, and that the sealed secret files are unreadable, before any DB connection; failure is the same `privilege-drop-failed` event. The child is only `fly-migrate-288.mjs` (inject logic stays in the launcher). URI never goes on argv or logs. If the launcher is not root it exits 1 with `{"event":"migration.job.precondition_failed","reason":"launcher-not-root"}`. The wrapper still checks `W_OK` on the root-owned copies and logs a non-secret reason, e.g. `{"event":"migration.job.precondition_failed","reason":"verifier-is-writable"}`.

`fly machine wait` 只表示狀態，不能當 runner 退出碼（同 `composed/RUNBOOK.md` 與 285 grants runbook）。flyctl wait 有伺服器端上限（常見約 90s），`--wait-timeout 300s` 仍可能提早失敗。所有模式都輪詢 `fly machines list --json` 的 state：wait 出錯就再等，migrate 總時限 30 分鐘，其餘 5 分鐘。總時限到時先再 list 一次並抓日誌再分類：機器已 `stopped` 且日誌同時有 `database.migrate.completed` 與 `migration.job.exit` code 0 → 成功，然後 `destroy_if_stopped`。仍 `started`、缺這兩筆事件、或任何啟動後無法判定 → `oneoff.288.unknown`（退出碼 3）。UNKNOWN 不當失敗：不發 restore／rerun 建議，runner 不切 serving image。只在確認 `stopped` 後才 destroy。成功看 machine exit 與日誌事件，不看 wait 的退出碼。migrate 成功必須同時有 `database.migrate.completed` 與 `migration.job.exit` code 0；grantsB 必須有 `grants.completed` 且沒有 `grants.failed`。缺事件或非零都不發 `*_completed`。live `--mode=migrate` 在 UNKNOWN、以及 job 已啟動後的失敗，會再跑既有 readonly，核對 288（checksum `ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a`）是否已登記：已登記 → `applied, proceed to image switch path`（success 未完全確認時仍不自動切 image）；未登記且機器已確認 `stopped`／`destroyed` → failed；未登記且未確認停止（`started`／`stopping`／`unknown`／缺 state、list API 失敗、或機器已從 list 消失）→ UNKNOWN，指引 `keep-waiting`，不當乾淨失敗、不建議重跑。redacted 日誌先寫入 `--record-dir`，然後才 `fly machine destroy`。任何模式都不要 `auto_destroy`。機器若在 wait 前已消失：probe-root 只在該 id 同時有 `Main child exited normally with code: 0`、`probe.root` `uid=0`/`gid=0` 與 `probe.dropped` `uid=1000`/`gid=1000`（groups 空或 `[1000]`）才算成功；其他模式 fail closed（`machine-exit-unconfirmed`）。

flyctl v0.4.118 的 `fly machine status` **沒有** `--json`（unknown flag）。runner 用 `fly machines list -a nuni-api --json` 依本次 one-off id 過濾，讀最後一次 exit event 的 `exit_code`（fly-go `omitempty` 時 0 會省略，視為 0）。讀不到再解析 `fly machine status <id>` 的 Event Logs 表（`exit_code=N`）。`status -d` 只印 config、沒有 exit。無法判定則 fail closed（`machine-exit-unconfirmed`）。若 flyctl 回 unknown flag，事件為 `oneoff.288.fly_unknown_flag`／`fly-unknown-flag`。

`fly logs --no-tail` 預設只回約 100 筆。checksum pass 會對每筆已登記 migration 打一次 `BEGIN`（rec11 約 0.77s／筆），100 筆會截掉後面的 `database.migrate.completed`／`migration.job.exit`。flyctl v0.4.118 的 `fly logs` **沒有** `--max-entries`、**沒有** `--since`（unknown flag → `oneoff.288.fly_unknown_flag`／`fly-unknown-flag`）。runner 只傳 v0.4.118 有的旗標：`--no-tail`、`--machine`、`--region`、`--json`、`-a`。不翻頁。緩衝區截斷、缺那兩筆事件 → UNKNOWN（退出碼 3），live migrate 再跑 readonly 判定。行有時間戳、`app[<id>]`、region、`[info]` 前綴，且可能帶 ANSI。runner 先剝 CSI 色碼（`ESC [ … m`），再從該行第一個 `{` 解析 JSON。flyctl v0.4.118 的 `fly logs --json` **不是** NDJSON，而是 pretty-print、前後相接的多行 JSON 物件；runner 用 `JSONDecoder.raw_decode` 掃描整段輸出，讀每筆 `message`（剝色碼後從第一個 `{` 解內層事件），並以 `instance`／`meta.Instance` 對上本次 one-off id。其他機器忽略。讀不到則 fail closed（`precheck-unconfirmed`／`readonly-unconfirmed`／`migrate-exit-unconfirmed`／`migrate-completed-unconfirmed`／`grants-unconfirmed`／`probe-root-unconfirmed`）；migrate 缺 `database.migrate.completed` 或 `migration.job.exit` 是 UNKNOWN（退出碼 3），不是乾淨失敗。

| Mode | What it does |
| --- | --- |
| `precheck` | `inject-owner-url.mjs` then `apply-288-grants.mjs --precheck` (read-only; must be 0 rows) |
| `readonly` | `inject-owner-url.mjs` then `readonly-288.mjs` (read-only; registered? checksum vs `ee03d488…`) |
| `probe-root` | throwaway candidate image; same `init.exec` / single `processes[].user=root` wiring as migrate; launcher `--probe-root` exercises the Node drop then a dry API TLS-config preflight; logs must show `probe.root` uid=0, `probe.dropped` uid=1000, and `probe.tls-config ok`; no secrets / owner URL / DB env |
| `timeout-preflight` | candidate image; same root drop / inject / owner+session preloads as migrate; `fly-migrate-288.mjs --timeout-preflight` connects as `neondb_owner` with the injected TLS Client (URL + `ssl`, no pool timeout keys), `BEGIN`, verifier `SET LOCAL` lock/statement/idle, `pg_settings` check, `ROLLBACK`; must log `migration.session_timeouts_verified` and `migration.session_timeouts_preflight_ok`; must not apply 288 |
| `migrate` | refuses without a successful probe-root record for this digest; then re-runs precheck, readonly, and timeout-preflight; applies 288 only if precheck=0, 288 is unregistered, and timeout-preflight verified; root `launch-288-migrate.mjs` reads owner URL, seals files, drops, then `fly-migrate-288.mjs`; owner preload refuses `nuni_migrator`; session verifier `SET LOCAL lock_timeout='5s'`, `statement_timeout='60s'`, `idle_in_transaction_session_timeout='90s'` after **every** migrate `BEGIN` (each registered migration is its own transaction; 288 is not the first) |
| `grantsB` | `inject-owner-url.mjs` then `apply-288-grants.mjs --section=B --confirm=apply-288-grants` |

nuni-api has **no** `MIGRATION_DATABASE_URL` secret (285 fetched a per-run URI with `neonctl` and passed it in). Every mode except `probe-root` requires `--owner-url-file` or `--neon-token-file` + `--neon-owner-request`. Missing credentials fail closed (`owner-credential-required`). Never fall back to `DATABASE_URL`. `probe-root` must not receive owner files.

```sh
export EXPO_NO_DOTENV=1
# Produce a 0600 owner URI file on the operator machine. Redirect only; do not echo or `cat`.
umask 077
neonctl connection-string br-broad-cell-b33p2qst \
  --role-name neondb_owner \
  --database-name <db> \
  --project-id orange-breeze-10512949 \
  > /path/outside/repo/neondb-owner-url
chmod 0600 /path/outside/repo/neondb-owner-url
python3 deploy/nuni-api/account-linking/run_oneoff_288.py --mode=precheck --dry-run \
  --owner-url-file /path/outside/repo/neondb-owner-url
python3 deploy/nuni-api/account-linking/run_oneoff_288.py --mode=readonly --dry-run \
  --owner-url-file /path/outside/repo/neondb-owner-url
python3 deploy/nuni-api/account-linking/run_oneoff_288.py --mode=probe-root --dry-run \
  --image registry.fly.io/nuni-api@sha256:<candidate-with-288>
python3 deploy/nuni-api/account-linking/run_oneoff_288.py --mode=migrate --dry-run \
  --image registry.fly.io/nuni-api@sha256:<candidate-with-288> \
  --owner-url-file /path/outside/repo/neondb-owner-url
python3 deploy/nuni-api/account-linking/run_oneoff_288.py --mode=grantsB --dry-run \
  --neon-token-file /path/outside/repo/neon.token \
  --neon-owner-request /path/outside/repo/neon-owner-request.json
# Live one-offs:
# python3 deploy/nuni-api/account-linking/run_oneoff_288.py --mode=precheck --confirm=run-288-oneoff \
#   --owner-url-file /path/outside/repo/neondb-owner-url
# python3 deploy/nuni-api/account-linking/run_oneoff_288.py --mode=readonly --confirm=run-288-oneoff \
#   --owner-url-file /path/outside/repo/neondb-owner-url
# python3 deploy/nuni-api/account-linking/run_oneoff_288.py --mode=probe-root --confirm=run-288-oneoff \
#   --image registry.fly.io/nuni-api@sha256:<candidate-with-288> \
#   --record-dir "$RECORD"
# python3 deploy/nuni-api/account-linking/run_oneoff_288.py --mode=migrate --confirm=run-288-oneoff \
#   --image registry.fly.io/nuni-api@sha256:<candidate-with-288> \
#   --owner-url-file /path/outside/repo/neondb-owner-url \
#   --record-dir "$RECORD"
# python3 deploy/nuni-api/account-linking/run_oneoff_288.py --mode=grantsB --confirm=run-288-oneoff \
#   --neon-token-file /path/outside/repo/neon.token \
#   --neon-owner-request /path/outside/repo/neon-owner-request.json \
#   --record-dir "$RECORD"
```

#### Owner URL (every mode)

Do not `fly secrets set` / `fly secrets deploy` a replacement URL on nuni-api (app-wide, can restart `8303d0c7191918`). Do not put the URI on fly argv, machine env, or logs. Do not use `DATABASE_URL`.

`inject-owner-url.mjs` sets `MIGRATION_DATABASE_URL` inside the one-off only and deletes `DATABASE_URL`. `neonctl connection-string` includes `sslmode=require` (and often `channel_binding`); `dist/migrate.js` / `readDatabaseRuntimeConfig` reject those query params (`DATABASE_URL must not set sslmode; use the dedicated DATABASE_TLS_* settings`). inject, the root launcher, and `fly-migrate-288.mjs` strip `sslmode` / other libpq ssl and `channel_binding` query params (and any leftover query) before exporting the URL. The runner sets `DATABASE_TLS_MODE=verify-full` on owner-mode machines (copied from serving `DATABASE_TLS_*` machine env when `fly machines list --json` has it; otherwise hardcoded). `disable` / unverified TLS fails closed (`tls-not-enforced`). precheck, readonly and grantsB use the same sanitized URL plus `ssl: { rejectUnauthorized: true }` on the `pg` Client (they do not go through `dist/migrate.js`, but must not connect without verified TLS). On migrate, the root launcher calls that same resolve path, `chmod 000` the injected files, then Node-spawns only `fly-migrate-288.mjs` as uid 1000. That child verifies the files are unreadable before connecting. Choose **one**:

1. **`--owner-url-file`** — operator writes the **direct** (non-pooler) `neondb_owner` URI to a `0600` file outside the checkout (`neonctl connection-string <branch> --role-name neondb_owner --database-name <db> --project-id orange-breeze-10512949 > file`, then `chmod 0600`; never `echo` / `cat`). `--file-local` copies it to `/opt/release/owner-database-url`. Python `lstat`s `0600` and never reads the file bytes.
2. **`--neon-token-file` + `--neon-owner-request`** — token file (`0600`) plus a JSON of ids only (`projectId`, `branchId`, `databaseName`, `roleName: neondb_owner`). The one-off `GET https://console.neon.tech/api/v2/projects/{id}/connection_uri?role_name=neondb_owner&pooled=false` with a 15s timeout. The request JSON must not contain `uri` / password / token. Needs egress from the one-off to `console.neon.tech`; if that is blocked, use option 1 (fetch the URI on an operator machine that can reach Neon, then inject the file).

`verify-288-owner.mjs` still fails closed if `current_user` is not `neondb_owner`.

### Recommended production order

1. Build and keep the compatible rollback image (288 SQL on current digest). Do not enable flags.
2. Create Neon restore point `pre-288-prod-<Taipei time>` with `create_restore_point.py`, or `neonctl branches create --project-id orange-breeze-10512949 --parent br-broad-cell-b33p2qst --name pre-288-prod-<Taipei YYYYMMDD-HHMM>` when `NEON_API_KEY` is absent.
3. `run_oneoff_288.py --mode=precheck`. If any row exists, stop; reconcile by hand. Do not run 288.
4. `run_oneoff_288.py --mode=readonly` must show 288 unregistered.
5. `run_oneoff_288.py --mode=probe-root` on the candidate image (same `--record-dir` you will use for migrate). Logs must show `probe.root` `uid=0` `gid=0` **and** `probe.dropped` `uid=1000` `gid=1000` with `getgroups` empty or `[1000]`, plus `probe.tls-config ok`; stop if either identity is missing or wrong, or if the dry TLS-config preflight fails.
6. `run_oneoff_288.py --mode=migrate` as `neondb_owner` (not `nuni_migrator`) through root `launch-288-migrate.mjs` → `fly-migrate-288.mjs` → `dist/migrate.js`. Refuses without the probe-root record for this digest (`probe-root-required`). The migrate mode itself re-runs precheck and readonly and refuses unless precheck=0 and 288 is still unregistered. Immediately before migrate it runs `--mode=timeout-preflight` on the candidate image (same inject / drop / owner+session preloads): `BEGIN` → verifier `SET LOCAL` → `pg_settings` → `ROLLBACK`. Stop if that machine is missing `migration.session_timeouts_verified` / `migration.session_timeouts_preflight_ok`, or if it logs `migration.session_timeouts_mismatch`. Runner env supplies statement=60000 / query=70000 / idle-in-transaction=90000; production `readDatabaseRuntimeConfig` maps those onto **pool** `statement_timeout` / `idle_in_transaction_session_timeout` / client-side `query_timeout`. It has **no** `DATABASE_LOCK_TIMEOUT_MS` and forbids `PGOPTIONS` / URL query. Candidate `dist/migrate.js` runs **each** registered migration in its own transaction (`BEGIN` → `SET TRANSACTION ISOLATION LEVEL READ COMMITTED` → search_path / advisory lock / control table / checksum → `COMMIT`; 288 DDL is a later transaction, not the first `BEGIN`) and does **not** `SET` those GUCs in SQL. The injected TLS Client (`postgresTlsClientOptions`) is URL + `ssl` only. Neon `neondb_owner` has no dedicated lock/statement/idle role default (285 measurement: role/database timeout entries=0), so env→pool session SET is not relied on at the first `BEGIN`. `--import verify-migration-session.mjs` therefore runs `SET LOCAL lock_timeout = '5s'`, `SET LOCAL statement_timeout = '60s'`, `SET LOCAL idle_in_transaction_session_timeout = '90s'` (originalQuery) and checks `pg_settings` lock=5000ms / statement=60000ms / idle=90000ms **after every** `BEGIN` / `START TRANSACTION` (including `BEGIN ISOLATION LEVEL …`) on that client, before any later statement in that transaction (`migration.session_timeouts_verified` each time). `SET LOCAL` does not survive `COMMIT`; a first-transaction-only hook would leave 288’s `ACCESS EXCLUSIVE` on `platform_account_credentials` with only the session defaults. An unmatched transaction-start form fails closed (`migration-transaction-start-unverified`) and is not executed. Missing or wrong values log `migration.session_timeouts_mismatch` with the observed `{name, setting, unit}` rows (non-secret) then fail closed (`Migration session timeout verification failed`) and the runner ROLLBACK. No `ALTER ROLE` and no candidate rebuild. Candidate `dist/migrate.js` 對每筆已登記 migration 自己開一筆交易做 checksum（`BEGIN` → isolation → search_path → advisory lock → 控制表 → checksum SELECT → `COMMIT`；符合就不重跑 SQL）。這不是 lock-retry 迴圈。`composed/DURATION-MEASUREMENT.md` 在 277 筆、無 SET LOCAL 時量到約 134s；rec11 約 0.77s／BEGIN，277 筆約 3–4 分鐘，再加上 288 DDL。`fly machine wait` 的伺服器上限遠短於此，所以 migrate 輪詢 30 分鐘；總時限到先再 list／抓日誌，已停且兩筆成功事件齊全才當成功。flyctl v0.4.118 沒有 `fly logs --max-entries`／`--since`，只抓 `--no-tail --machine` 緩衝區；缺完成事件則 UNKNOWN，由 readonly 判定。仍 `started` 或日誌不齊是 `oneoff.288.unknown`（退出碼 3），**不** destroy、**不**切 image。UNKNOWN 與 job 已啟動後的失敗會自動再跑 `--mode=readonly`：288 已登記（checksum `ee03d488…`）→ `applied, proceed to image switch path`（success 未完全確認時 runner 不自動 `fly machine update`）；未登記且已確認 `stopped`／`destroyed` → failed；未登記且未確認停止 → UNKNOWN，`keep-waiting`。Success is `database.migrate.completed` **and** `migration.job.exit` code 0 **and** machine exit 0, not `fly machine wait`. If logs show `migration.job.precondition_failed` with `reason: verifier-is-writable`, `launcher-not-root`, or `privilege-drop-failed`, stop; do not rebuild the candidate solely to embed the verifiers. UNKNOWN 不是乾淨失敗，不要 restore、不要當失敗重跑。
7. **Immediately** switch both serving machines to the candidate image that contains 288. Flags stay off. 288 一登記，缺 288 SQL 的舊映像重啟會失敗（同 285 runbook：先 migration、立刻切 API）。Never touch `8303d0c7191918`.

```sh
fly machine update 857656ef1e7798 -a nuni-api --image registry.fly.io/nuni-api@sha256:<candidate-with-288>
fly machine update d897e35f345428 -a nuni-api --image registry.fly.io/nuni-api@sha256:<candidate-with-288>
```

8. `run_oneoff_288.py --mode=grantsB` as `neondb_owner`. Success is `grants.completed` with no `grants.failed`, and machine exit 0.
9. Set matching assertion `KEY_ID`, Web private key (`fly secrets set --stage` + Web release), API public key (`fly machine update --env` on the two serving machines). See key-setup plan above.
10. Enable `NUNI_CAMPUS_LOGIN_ENABLED` then `NUNI_GOOGLE_ACCOUNT_LINK_ENABLED` on Web and API. Web also needs the TronClass integration/retention/closure config already required by `tronClassCampusSignIn.ts` on `44963b6d`.

### Applying only 290 when 288 is already registered (`migrate290`)

`--mode=migrate` refuses once 288 is registered, so 290 has its own modes. Both need `--confirm=run-290-oneoff` and an explicit `--image` of the candidate that carries 288 and 290 (built with `build.py --campus-login-candidate` from the current production API source, composed with any other registered overlay such as 287/289). Every step runs in that candidate image.

1. `run_oneoff_288.py --mode=readonly290` (read-only, `readonly-290.mjs`): reports 288/290 registration and checksums, and compares the candidate's `/app/apps/api/dist/migrations/*.sql` with every `schema_migrations` row: `pending` (in the image, not registered), `unexpected` (registered, missing from the image) and `checksumDrift`. It prints `gateOpen` and the refusal reasons. If 288 is not registered, stop: that is the bigger 288 change, not this one.
2. `run_oneoff_288.py --mode=probe-root --confirm=run-288-oneoff` on the same image and `--record-dir`.
3. `run_oneoff_288.py --mode=migrate290`. It re-runs `readonly290` and refuses (`oneoff.290.migrate_refused`, nothing created or written) unless the role is `neondb_owner`, 288 is registered with `ee03d488…`, the image's 288 file matches, 290 is unregistered, the image's 290 file is `0f920ad8…`, `pending` is exactly `[290]` (so no 289 or any other migration runs with it), and `unexpected` and `checksumDrift` are empty. Then it creates the Neon restore point itself with `neonctl branches create --project-id orange-breeze-10512949 --parent br-broad-cell-b33p2qst --name pre-290-prod-<Taipei YYYYMMDD-HHMM> --no-compute --output json` (neonctl must be signed in; the runner passes no `NEON_API_KEY`), saves `restore-point-290.json`, and stops if that fails. After that it runs the same timeout preflight and owner-only migrate as 288, then `readonly290` again into `<record-dir>/after-migrate/`. Success (`oneoff.290.migrate_completed`, exit 0) needs 290 registered with `0f920ad8…` and nothing pending. A migrate that is unclear but shows 290 registered afterwards is exit 3 with `290 applied, switch both serving machines to this image by hand`; it never switches images.
4. **Immediately** switch both serving machines (`857656ef1e7798`, `d897e35f345428`) to that candidate image. Once 290 is registered, an image without the 290 file fails boot verify (`unexpected migration records`) on its next restart. Never touch `8303d0c7191918`.
5. Then `NUNI_CAMPUS_LOGIN_SCHOOLS` on both serving machines with `fly machine update <id> -a nuni-api --env`, and last the Web `TRONCLASS_LOGIN_SCHOOLS`.

```sh
# python3 deploy/nuni-api/account-linking/run_oneoff_288.py --mode=readonly290 --confirm=run-290-oneoff \
#   --image registry.fly.io/nuni-api@sha256:<candidate-with-288-and-290> \
#   --owner-url-file /path/outside/repo/neondb-owner-url --record-dir "$RECORD"
# python3 deploy/nuni-api/account-linking/run_oneoff_288.py --mode=migrate290 --confirm=run-290-oneoff \
#   --image registry.fly.io/nuni-api@sha256:<candidate-with-288-and-290> \
#   --owner-url-file /path/outside/repo/neondb-owner-url --record-dir "$RECORD"
```

This overlay still produces local source only. The one-off runner plans Fly commands; it does not push images.

## Prepare and exercise the host

The archived reconstruction from `Miiduoa/nuni-prod@9de47b4b` plus `deploy/nuni-api/security/patches/0000-production-tree-b0a10ac.patch` remains tree `b0a10ac814cd03fbfb45132566035acce8339f17`. That tree does not match current production and the rebased host patch will not apply to it. Use the production packaging commands above for release. The most recent production bind is [the current-base host manifest](../security/current-base/source.json): tree `ce60150ace32def36e1565952e4b63313fb05794`, image `sha256:8e615c8e…`.

Set `NUNI_CAMPUS_LOGIN_ENABLED=true` on both Web and API to use the new platform routes. Use a matching assertion key ID on both, the Ed25519 private key on Web and its public key on API. Set `NUNI_GOOGLE_ACCOUNT_LINK_ENABLED=true` on both to enable the account page's optional Google OAuth flow. Configure the existing Google provider and its dedicated linking callback. The API host reuses its existing platform account session resolver, Google ID-token verifier and Fastify rate-limit plugin.

The migration adds the two transaction tables and the TronClass credential constraints. The serving database role needs SELECT, INSERT, UPDATE and DELETE on both transaction tables and its existing platform account, credential and session access. A deployment with separate owner and serving roles needs these table permissions after migration. The assembly command produces local source only.

## Source and decision

The existing archived API source `Miiduoa/nuni-prod@9de47b4b3492325e430562c37bcad552867162db` already defines `platform_accounts`, `platform_account_credentials` (global unique issuer/subject), `platform_login_transactions`, `platform_account_sessions` and separate campus membership in migration 146. `platform-account-service.ts` normal login creates an account if a verified subject is unknown; `platform-idp.ts` verifies the provider signature, issuer, audience, expiry and nonce. The current production reconstruction is documented separately by `../security/source.json` and its production-tree patch, not the archived base alone. This candidate targets the existing account/credential tables rather than introducing a duplicate account database.

## Implemented boundary

`google-link-service.mjs` takes only a trusted server actor (account ID, credential ID, hash of the current validated session), existing DB transaction adapter, and existing platform token verifier. The caller must never build the actor from request JSON. It requires an active, recently created session (five minutes), an active verified Google/Apple or pinned PU TronClass credential, and excludes active platform operators pending role assurance review. The TronClass method is admitted only by the separate campus-entry candidate below; an arbitrary school/password/QA credential is not a proof. It returns a link transaction with fixed Google trust roots and a random nonce, stores hashes only, replaces any previous link request for this account, and rechecks account, credential, session, provider settings, request hash, nonce and expiry after remote verification. The completed link reuses the existing account and credential uniqueness constraint. A collision is consumed and returned as generic conflict; no automatic email match, account merge, revocation, reactivation, session creation or role grant. The normal Google login path already resolves the issuer/subject to the associated platform account, but this integration must be verified on the actual reconstructed API.

`schema.candidate.sql` is an unnumbered additive schema proposal with no runtime grants, not attached to the deployment builder. Session deletion cascades. Do not install this on production. A production overlay needs a checked migration ID/manifest, actual DB ACLs, cleanup and integration with the authoritative account-closure/revocation flows.

## Validation

`node --test deploy/nuni-api/account-linking/google-link-service.test.mjs`

The suite is a transactional fixture, not a PostgreSQL engine or live OAuth. Twelve checks cover expected linking, replay, other-account conflict, email collisions, revoked/different Google, nonce and session mismatch, request replacement, expiry, account closure during verification, provider change, privilege/issuer rejection, and malformed input/unverified email. Full database, typecheck/build, actual OAuth, cross-device and production CI are still required. Confirm locking with the existing normal login, account closure, provider changes and concurrent operator grants; prove PostgreSQL uniqueness and rollback under concurrent requests before route registration. Use an isolated database only.

## Next integration gates

- Obtain approved TronClass/tenant issuer proof and stable subject; identify supported scope and explicit consent. Neither password submission nor a cookie is itself permission to mint a platform session.
- Inventory existing Firebase UID/owned data and platform account/persona references. Use verified dual-ownership migration and reversible reconciliation; never merge by email, student number, guessed ID, or profile name.
- Add dedicated link start/callback endpoints (never reuse the existing login endpoint, which revokes the current handle), same-origin/CSRF/state/PKCE, short-lived browser transaction, rate limiting and cleanup, cancellation, explicit confirmation, safe failure copy, and role-aware step-up. Review role changes and revocation/closure across both stores. No raw provider tokens or session values in logs.
- The campus-entry candidate below adds a pinned school source credential and tests Google linking on that same account. Production enablement still requires an approved source contract, migration tests and actual reconstructed-host verification. Data sync, agent access and unlink/recovery remain separate gates.


## Dedicated API candidate and cancellation

`enabled: true` registers the authenticated status GET. Only an additional literal `writesEnabled: true` registers three POST endpoints under `/v1/auth/platform/account-links/google/`: start, complete and cancel. The adapter derives the actor and session hash from the same existing Platform session credential. It rejects caller-defined identity and query strings, applies bounded request bodies, fixed safe error messages and private no-store headers. The current service cancels only a matching unconsumed transaction, including when Google is disabled; cancellation cannot unlink an existing credential.

This remains an isolated adapter, not a registered production route. Host integration must add the exact route classifier to its campus-auth bypass while retaining Platform authentication inside the handler; enable the existing rate limiter, enforce header/body redaction, and verify actual host middleware/ACLs. Web state/PKCE, confirmation, school credential proof, account migration and full deployment remain gated. Run both fixture suites with `node --test deploy/nuni-api/account-linking/google-link-service.test.mjs deploy/nuni-api/account-linking/google-link-routes.test.mjs`. The service suite contains 15 scenarios; the route suite contains 10 fixture checks, not actual Fastify injection or PostgreSQL evidence.

## Actual database acceptance gate

The Security Gates workflow invokes both Node fixture suites and `google-link-postgres.ci.mjs` using the existing CI loopback PostgreSQL and pinned Fastify/pg test dependencies. The script rejects any non-test connection string, creates a unique random schema, executes the selected source migrations and the actual candidate DDL, and drops only its own schema. The original four database scenarios passed on exact commit `322e93bdf59836ab2038ec35423819ef0f5de5e9`: [Security Gates log](https://github.com/Miiduoa/graduation/actions/runs/45424218896/job/138561031951). These cover concurrent ownership conflicts, duplicate callback serialization, cancellation/logout during verification, and actual Fastify HTTP injection.

The platform schema fixture now loads complete, byte-preserved migrations 146, 206, 245 and 268 from `Miiduoa/nuni-prod@9de47b4b3492325e430562c37bcad552867162db`, plus complete migration 275 from the checksummed production-bind patch for tree `b0a10ac814cd03fbfb45132566035acce8339f17`. [The fixture manifest](./test-fixtures/source.json) records each source path, revision, Git blob SHA-1 and SHA-256; the runner checks both file hashes before opening the database. The only synthetic prerequisite tables provide the existing `tenants(id)` and `identity_subjects(tenant_id,id)` keys required by migration 146. These selected migrations retain the account deletion/suspension, credential revocation, provider trust-root, session-lifetime and operator role/revocation constraints. They do not reconstruct all campus tables, the API host, the migration runner or runtime grants. These test copies are not attached to the deployment builder.

Ten constraint regressions require PostgreSQL `23514` for invalid states and proofs that the former unconstrained fixture accepted. Closure uses `deleted` with `deleted_at`, clears `suspended_at`, revokes credentials with `revoked_at`, and removes sessions under the account-first lock. The pending-verification race also covers this schema-valid synthetic closure. No test uses the nonexistent account state `closed` except the explicit rejection regression; service and route behavior and production flags remain unchanged.

The inventory increment adds two database scenarios and expands HTTP assertions. They must pass again on the resulting commit; the previous head's success is not evidence for new code. The verifier and account resolver are fixtures: these tests are not live Google verification, complete production-schema compatibility, host rate-limiter testing or proof that the API is deployed. Production packaging, credential methods and grants are unchanged.

## Web browser candidate (default off)

The separate Next.js routes at `/auth/platform/link/google/{start,callback}` and the gated account-management page use the existing encrypted cookie and current platform session, not ordinary Google login. Start requires an exact same-origin form, explicit consent and current session context. OAuth uses a separate five-minute sealed link cookie, fixed Google trust roots, PKCE-S256, state, nonce and a fixed dedicated callback. The callback requires the same session, never revokes or replaces a platform session or normal login cookie, and routes provider access-denied to the matching cancellation transaction. No link write or token exchange is automatically retried. Ambiguous responses and not-pending cancellations remain unknown; stale callbacks never clear a potentially newer link cookie. Link cookie expires naturally and backend transaction is single-use. The page does not treat its URL result as authoritative proof of an existing credential; it reads the authenticated inventory described below.

`NUNI_GOOGLE_ACCOUNT_LINK_ENABLED` defaults off. No production flag, OAuth registration or API deployment is changed here. Only enable in isolated staging once the dedicated API is registered and the exact callback is approved. The candidate accepts only already verified platform credentials, including the separately gated pinned campus method below. Actual account migration, rate-limit/ACL review and end-to-end tests remain required. Tests use mocked HTTP transport with real Next request/cookie primitives; they do not establish live OAuth acceptance. Exact-head CI is required.

## Authenticated inventory and return verification (2026-11-25)

`GET /v1/auth/platform/account-links/google/status` resolves the current Platform bearer and then rechecks the account, current verified credential and unexpired session inside a read transaction. It returns only the account ID, current method, supported active methods and the current Google-link capability. It never returns a provider subject, credential ID, email, nonce or token. Account-first read locks follow the mutation's lock ordering. An old but valid session may still read; the five-minute step-up rule only marks a new link as `reauth-required`. Operators may inspect their own methods. Inactive, ambiguous or untrusted Google history never enables replacement through this feature.

The Web BFF at `/api/nuni/account/login-methods` requires the encrypted session and matching `X-Campus-Session`. It accepts no account selector, query string or request body; performs one fixed, bounded, uncached upstream GET; projects the response through the same pure parser used by the client; and returns the current session context. The management view remains readable if the Google provider or client secret is disabled, while starting a new link remains unavailable. The separate candidate rollout flag still gates both.

After any callback, the page reads this inventory before showing linked methods or a new-link form. URL result values cannot establish success. An unknown response followed by an unlinked snapshot does not prove the earlier write failed: the user may recheck without writing, or explicitly start a new transaction that replaces the unfinished one. New consent is required after every refresh or identity change. Account/session changes, revalidation, pending logout, page hiding and return all invalidate the prior inventory and consent. Aborted or late requests cannot restore another account's state. A read failure offers only a read retry; no callback or write is replayed automatically.

Targeted reproduction from the repository root:

```sh
node --test deploy/nuni-api/account-linking/google-link-service.test.mjs deploy/nuni-api/account-linking/google-link-routes.test.mjs
pnpm --filter web exec vitest run src/lib/nuni/googleAccountLink.test.ts src/lib/nuni/accountLoginMethods.test.ts src/app/auth/platform/link/google/GoogleLinkEntry.test.tsx
pnpm --filter web typecheck
```

The PostgreSQL/Fastify acceptance script runs in the existing Security Gates job with its isolated service and explicit test connection. The status route is additive and uses existing account tables; it does not require a new inventory table or schema migration. Production host registration, middleware/rate-limit integration, real OAuth callbacks, school issuer proof and cross-store migration remain separate delivery gates.


## Proof and transport hardening follow-up (2026-11-25)

Read-only adapter registration no longer also opens writes. With `enabled: true` alone, only the existing status GET is registered; the three POST routes return 404 until `writesEnabled: true` is explicitly provided. Read-only mode requires only the status service dependency. Its status response marks new-link capability unavailable while preserving an existing linked fact, so the Web page cannot offer an unregistered write. This option does not register anything in the production host or change Web feature flags.

Write authorization now requires the same fixed-issuer, verified Google/Apple current credential as the status query, and rejects sessions whose creation timestamp is in the future. These checks apply to start, cancellation and both phases of completion. Malformed or changed proofs cannot mutate link transactions or add credentials. PostgreSQL/Fastify regression coverage includes the independent write gate and invalid-proof boundaries in addition to the six pre-existing scenarios; new code needs results from its own exact CI head.

## Campus-first canonical entry candidate (2026-12-04)

This increment implements the API half of the explicit Web campus-entry flow. `campus-login-assertion.mjs` verifies a short-lived, pinned Ed25519 assertion from the Web BFF. `campus-login-service.mjs` resolves **only** the authenticated source issuer and immutable numeric subject into `platform_account_credentials`. Unknown subjects create an existing `platform_accounts` row and an existing credential/session; known subjects return that same account. No identity mirror, email/student-number match, tenant identity, campus membership, teacher/student role or digital-card grant is created. The display name is the neutral `校園使用者`; submitted account names and source profiles are not copied into the platform account.

`platform-entry-credential.mjs` shares the exact credential-proof predicate with Google linking. A verified active `tronclass` credential must use `https://tronclass.pu.edu.tw` and a canonical positive safe-integer subject. The authenticated inventory may report `currentMethod: "tronclass"` and methods in `google`, `apple`, `tronclass` order. Google proof, collision rules and recent-session checks remain unchanged. A source account is not evidence of current enrollment or a global teacher role.

### Protocol and ownership

`registerCampusLoginRoutes` is default-off. Only literal `enabled: true` registers the exact POST paths below; absence remains HTTP 404. The host must derive optional linking ownership from the existing validated `Authorization: Platform ps_…` header. The Web BFF sends that header only for an explicit `link-existing` intent and checks its existing session context. With no header, these endpoints perform independent sign-in; an invalid header must fail, never fall back to anonymous sign-in.

| Path under `/v1/auth/platform/campus-login/` | Exact request body | Response |
| --- | --- | --- |
| `start` | `{}` | `transactionId`, `nonce`, `expiresInSeconds: 300` |
| `complete` | `{ transactionId, nonce, assertion }` | `sessionHandle`, `expiresInSeconds`, `platformAccountId`, `created` |
| `cancel` | `{ transactionId, nonce }` | `{ status: "cancelled" }` or `{ status: "not-pending" }` |
| `deliver` | `{}` plus the newly issued Platform bearer | `sessionHandle`, `expiresInSeconds: 86400` |
| `verify-owner` | `{ subject }` plus the current delivered Platform bearer | `platformAccountId`, `matched: true` |

The signed JWT header is exactly `{ alg: "EdDSA", typ: "JWT", kid: configuredKeyId }`. Claims are exactly `iss: "https://nuni.tw"`, `aud: "nuni-platform-campus-login"`, `sub: authenticatedNumericSubject`, `schoolId: "pu"`, `sourceIssuer: "https://tronclass.pu.edu.tw"`, `source: "authenticated-profile"`, `jti: transactionId`, `nonce`, integer `iat` and `exp`. Lifetime is at most 60 seconds, with at most five seconds of future clock tolerance. No caller-supplied key URL, alternate algorithm, role/membership claim or subject override is accepted. The BFF obtains this subject only from its pinned, authenticated source-profile check, never from submitted student ID or email.

The assertion's `jti` and nonce bind to a five-minute transaction. Completion verifies the proof outside a DB lock, then reacquires a transaction, locks the issuer/subject with `pg_advisory_xact_lock(hashtextextended(...))`, rechecks any current actor, consumes the exact request and resolves the canonical credential. The global unique issuer/subject constraint is the final ownership boundary. Existing actors use the account-first account/credential/session order after the source lock. All pending requests bind to the original actor or to anonymous sign-in; a caller cannot switch modes or sessions mid-flow. An actor's fresh session must be active, no more than five minutes old and not future-dated. Active platform operators are excluded. A source already owned by another account produces a consumed conflict; a different or revoked source on the current account cannot be replaced or restored through this path.

Pure sign-in creates one **180-second staged platform session** and stores only its hash in the login transaction. Explicit linking preserves the current session handle and returns its remaining TTL, capped at 24 hours; it never rotates, revokes or extends that session. The BFF reads `sessions/current` and requires the same platform account before connecting LMS data. Browser sign-in then requires an additional short-lived, one-use Web handoff before the ordinary session cookie is installed.

After consuming that handoff and verifying the same principal, the BFF sends a single `deliver` request with this staged Platform bearer. The API rechecks the active owner, credential and fresh unexpired session, locks its consumed login transaction, requires no prior delivery, and atomically extends **the same handle** to 24 hours while marking delivery. An existing unrelated Platform session cannot be promoted; expired staging, canceled transactions and duplicate delivery fail. Linking never calls `deliver`. A handoff that never reaches delivery leaves only the 180-second staged handle. Delivery is never automatically retried; a lost delivery response remains unknown and the BFF attempts session cleanup.

Cancellation may remove pending work while remote source verification is in flight. If pure sign-in committed but its response was lost, cancellation with the same transaction/nonce also removes **only that transaction's newly minted session**, including after delivery. This handles ambiguous delivery without deleting the created account/credential. A completed explicit link has no newly minted session to remove, so cancellation returns `not-pending` and cannot log out its current owner. Completed-session cancellation locks the resolved account, then session, then transaction, consistent with delivery, account closure and normal logout's FK updates. If pending work completes during the initial unlocked owner lookup, cancellation re-reads that local transition before locking the owner; it does not replay source verification or delivery. Neither cancellation nor a transport failure rolls back an already authorized credential link. These semantics are distinct from Google-link cancellation, which never creates a session.

API errors are fixed projections: `CAMPUS_LOGIN_CONFLICT` (409), `CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE` (403), `CAMPUS_LOGIN_REAUTH_REQUIRED` (401, or 403 for a restricted operator), `CAMPUS_LOGIN_INPUT_INVALID` (422), and `CAMPUS_LOGIN_UNAVAILABLE` (503). Invalid proofs, nonce/session mismatch and replay share the reauthentication projection. Error messages never return upstream text, source account IDs, nonce, assertion, credentials or SQL details. Responses are private/no-store; request bodies are bounded and each route carries a 10/minute rate-limit configuration, which still requires the host's actual limiter plugin.

### Schema and deployment wiring

`campus-login-schema.candidate.sql` is an unnumbered **candidate**, not a production migration. It extends the existing method check to `google`, `apple`, `qa`, `password`, `tronclass`, preserves existing QA/password values and adds a fixed-source constraint. A new `platform_campus_login_transactions` table contains only expiring transaction hashes, optional original actor/session references, consumption/delivery time and an optional unique newly minted session hash. Actor/session deletion cascades; deletion of a newly minted session clears its delivery reference. No runtime grants or production builder changes are included.

A reviewed host overlay must assign a migration ID and checksum, verify the actual reconstructed host's schema, set narrow runtime ACLs and install the lifecycle adapter below. The existing `platform_login_transactions` is deliberately unchanged: its provider FK permits only Google/Apple OIDC configurations, so reusing it for a BFF source assertion would misrepresent the trust contract. Cleanup must allow a bounded recovery window for a lost completion response before deleting delivery references. The Web one-use handoff also needs deployed cleanup and abandoned-session recovery acceptance; this API candidate does not claim browser delivery by itself.

Required host wiring after review is equivalent to:

```js
// After the host's real @fastify/rate-limit plugin is registered. Imports are
// from the reviewed, packaged account-linking candidate directory.
if (env.NUNI_CAMPUS_LOGIN_ENABLED === "true") {
  installCampusLoginHost(app, {
    enabled: true,
    db,
    accounts,
    publicKey: env.NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY,
    keyId: env.NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID,
    rateLimit: app.rateLimit({ max: 10, timeWindow: "1 minute" }),
  });
}
```

The BFF holds only `NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY`; the API needs only the corresponding public key. Both pin `NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID`. Generate a dedicated Ed25519 pair in the deployment secret manager, do not reuse cookie/OAuth/session keys, and do not commit or print key material. Rotation must update the paired deployment deliberately; an unrecognized key ID fails closed. Disabling API registration immediately blocks new campus entries; account/credential suspension and normal session revocation retain their existing meaning. Retiring the method requires a reviewed recovery plan for campus-only accounts, not a blind schema rollback that removes an existing login method.

Add `isCampusLoginRoute` only to the host's exact campus-auth bypass; the handler still validates any explicit Platform bearer. Register the real rate limiter and header/body redaction. Independently review source approval, key provisioning, actual closure/operator-grant races, account recovery/unlink rules, browser handoff cleanup, runtime ACLs and migration rollback before enabling either API or Web flags. Existing Firebase accounts/owned data are **not** auto-migrated: dual-ownership reconciliation and collisions remain a separate reviewed migration.

### Bounded transaction cleanup and host lifecycle (2026-12-04)

`campus-login-retention.mjs` deletes at most 100 temporary transaction rows per invocation (an explicit maintenance caller may request 1–500). A row becomes eligible **24 hours after the latest of its expiry, consumption and delivery timestamps**, covering pending, consumed and delivered receipts. It also excludes every receipt whose newly created session is still active, even if the transaction timestamps are old. Delivery checks the original expiry before extending its session by at most 24 hours; the later timestamps and active-session guard cover delayed SQL steps without inferring session expiry from transaction time alone. A response lost during completion or delivery can still be cancelled with its exact transaction/nonce during the entire recovery window. Cleanup never deletes or updates a platform account, credential or session; expired platform sessions remain the existing session subsystem's responsibility.

The SQL uses the dedicated `(expires_at, token_sha256)` candidate index, ordered bounded selection and `FOR UPDATE OF receipt SKIP LOCKED`. The session guard is a non-locking primary-key lookup; it does not reverse the account/session/transaction write-lock order. A separate indexed backlog read uses the same eligibility conditions and includes locked old rows, so contention cannot incorrectly report a completed sweep. Every invocation has transaction-local one-second lock and five-second statement limits. It commits all deletions and its backlog result together. Multiple replicas can share work without waiting on each other's selected receipts. Pool acquisition and the outer host's transaction lifetime still require their own finite timeouts.

`campus-login-host.mjs` is an executable Fastify lifecycle installer, still default-off and **not yet patched into the production host**. Enabling it requires the pinned verifier key, existing canonical account/session resolver and an actual rate-limit hook; a route `config.rateLimit` object alone is insufficient. The supplied hook is installed as `preHandler` for all five actions, including owner verification, cancellation and paused requests. Automatic config-based limiting is disabled for those routes to avoid double charging the same request. The production hook must use the host's trusted proxy/IP and shared limiter policy; the [official plugin's manual preHandler](https://github.com/fastify/fastify-rate-limit#preventing-guessing-of-urls-through-404s) is the expected binding.

On `app.ready()` the installer performs a bounded sweep, then schedules one non-overlapping sweep every 60 seconds. `start`, `complete`, `deliver` and `verify-owner` return the existing safe 503 until a sweep has completed without backlog. Cleanup failure, a still-present old row or five minutes without a successful sweep closes that admission again. The BFF already treats these failures as unsuccessful delivery and attempts its exact transaction/session cleanup. `cancel` stays available under the same limiter and the existing transaction/nonce and optional current-session validation; pausing new login never grants cancellation of another person's session. Housekeeping does not replay any login or delivery. `app.close()` stops the timer, immediately closes admission and awaits the current bounded transaction before the caller closes its DB pool; late completion cannot reopen it.

The installer emits only an event name, readiness outcome, deletion count and backlog boolean. It never logs caught exceptions or request values. A route-level error handler also projects failures that occur before the handler: async and callback limiter failures become the fixed 503, while actual 429 and known parser/body-size 400/413/415 errors keep their status with safe messages. Existing limiter retry headers remain intact. This does not replace the actual host's request/error logging and telemetry review: bearer headers, assertions, nonces, transaction IDs and full request/response bodies must remain excluded from outer logs as well.

Production packaging remains blocked on the actual complete source. The current closure overlay requires input tree prefix `2e7cc189`; the reachable `Miiduoa/nuni-prod` main is the archived `9de47b4b` source, and the older composed/security manifests reconstruct different trees. This change deliberately does not attach itself to those historical builders, assign a speculative migration number, invent runtime role grants or claim a current host image. The next packaging step must use the real source tree, preserve its full migration/checksum manifest and runtime ACL inventory, connect the exact auth bypass and limiter, and prove compatible rollback before rollout.

### Reproducible validation

```sh
node --test deploy/nuni-api/account-linking/google-link-service.test.mjs deploy/nuni-api/account-linking/google-link-routes.test.mjs
```

These suites pass 51 Node tests locally, including six host lifecycle/retention boundary tests. Assertions use real generated Ed25519 keys; service and route unit suites use transactional SQL/HTTP fixtures. They prove fixed trust roots, signature/claim rejection, single-use bindings, no automatic merge, same-owner resume, explicit-session preservation, revoked/inactive/operator rejection, cancellation before/after completion, one-time staged-session delivery, safe failures and Google linking from a verified campus credential. The host suite covers default-off registration, required executable limiter, startup/failure/stale-clock/backlog admission, cancellation during failure, non-overlap and closing during an in-flight sweep. They do not prove PostgreSQL lock behavior or live school/OAuth acceptance.

`apps/web/src/lib/server/tronClassCampusContract.test.ts` additionally calls the actual Web `createTronClassCampusSignIn` signer and passes its resulting assertion directly to the real `campus-login-assertion.mjs` verifier imported from this directory. Four tests pass: student and nonstudent account routes verify successfully; a differently configured API key ID and an expired API-side assertion fail closed and cancel before any LMS binding. The same real proof also rejects substituted nonce and transaction ID. Only source login, API transport and binding storage are synthetic; the JWT producer and consumer are the actual implementation modules. Reproduce from `apps/web` with `node ../../node_modules/vitest/vitest.mjs run src/lib/server/tronClassCampusContract.test.ts`.

The existing Security Gates loopback PostgreSQL runner imports `campus-login-postgres.cases.mjs` after its Google cases. It applies the actual campus candidate DDL over the byte-pinned migrations and runs sixteen additional scenarios: the original ten account/proof/delivery boundaries, the 290 listed-school sign-in and one-link-per-account check, plus bounded retention of pending/consumed/delivered receipts and unchanged canonical stores, locked-row/parallel-worker cleanup, real Fastify lifecycle admission with cancellation and an executed limiting hook, async/callback limiter error projection, and parser/body-limit redaction. The hook fixture verifies invocation and rejection, not the production limiter plugin or cross-replica limit store. Use the existing isolated CI service and command; never point this test runner at production:

```sh
GOOGLE_LINK_TEST_DATABASE_URL=postgresql://cafeteria_test:cafeteria_test_only@127.0.0.1:5432/cafeteria_test GOOGLE_LINK_TEST_DEPS=/path/to/isolated-test/node_modules node --test deploy/nuni-api/account-linking/google-link-postgres.ci.mjs
```

The runner rejects every other connection string and drops only its own random schema. Report actual local and CI results with their corresponding source version; previous Google-only successes are not evidence for new cases. Selected-schema PostgreSQL and real Fastify injection still do not prove the full current host's schema, middleware, grants or production limiter. No production migration, registration, key provisioning, permission, feature flag or live school request was performed.


### Canonical campus ownership invariant (2026-12-09)

The candidate now enforces both directions for the pinned PU issuer: global issuer/subject uniqueness (existing schema) and one TronClass credential per platform account (new partial unique index, including revoked history). The resolver checks the same owner inventory even on returning sign-ins and refuses ambiguous legacy rows without choosing, merging, deleting or reactivating a credential. A migration encountering conflicting historical rows must fail and require independently verified reconciliation; the index does not alter Google/Apple/QA/password credentials. The SQL remains a candidate, not a production migration. The fixture adds active/revoked ambiguity cases and the isolated PostgreSQL runner checks direct duplicate inserts. Exact-head tests and actual host migration/release review remain required.


### Canonical owner verification (2026-12-09)

The default-off host now exposes exact authenticated POST `/v1/auth/platform/campus-login/verify-owner` with only `{ subject }`. It derives the account, credential and session from the current Platform bearer; locks the active account, checks the trusted current credential and live delivered session, excludes operators, and requires exactly one active verified pinned TronClass credential matching the subject. Old sessions remain eligible without five-minute step-up because this is read-only; a staged undelivered session cannot authorize campus access. Success projects only `{ platformAccountId, matched: true }`; conflicts do not disclose other owners. This check is a point-in-time ownership receipt, not proof of role, enrollment, fresh LMS possession, or a cross-store atomic grant. The Web BFF must independently obtain the authenticated school profile, use this receipt before Firebase issuance and recheck before token delivery; lifecycle invalidation and existing-grant reconciliation remain explicit release gates. No production registration, Firebase rule or student-card grant is changed.

### Owner verification regression (2026-12-11)

The real PostgreSQL/Fastify contract now exercises `verify-owner` through the registered route: staged sessions are rejected, delivery permits the exact owner, client account selectors and query parameters are rejected, another account or subject cannot match, and cancellation immediately removes access. Successful and failed reads leave the login-transaction count unchanged. A separate database race holds the account lock while suspending the account, revoking its source credential or deleting its session; a waiting verification must observe the committed revocation instead of trusting an earlier session resolution.

Local validation used Node 22.23.5, PostgreSQL 17.12, Fastify 5.10.0 and pg 8.22.0. The two built-in Node suites passed 56 tests; the isolated PostgreSQL/Fastify harness passed 39 tests, with no failures or skips. The database was a temporary UTF-8 cluster bound only to loopback, using the harness's synthetic credentials and checksummed selected migration fixtures. These results do not establish production registration or live school/OAuth acceptance; any later code change requires validation on the resulting head.
