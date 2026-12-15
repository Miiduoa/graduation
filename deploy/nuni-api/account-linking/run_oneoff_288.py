"""Plan and run Fly one-off machines for migration 288.

Modes:
  precheck   — 288 duplicate precheck (must return 0 rows). Read-only.
  readonly   — report whether 288 is registered and its checksum (ee03d488…). Read-only.
  probe-root — candidate-image machine with the same root exec wiring as migrate.
               exec runs launch-288-migrate.mjs --probe-root: print root id, then the
               launcher's Node drop, then the dropped child prints uid/gid/groups.
               No secrets, owner URL, or DB env. No auto_destroy: record logs and
               exit, then destroy like other modes.
  timeout-preflight — candidate-image machine, same root drop / inject / owner+session
               preloads as migrate. fly-migrate-288.mjs --timeout-preflight connects as
               neondb_owner, BEGIN, SET LOCAL the three timeouts, checks pg_settings,
               ROLLBACK. Does not apply 288. Live migrate runs this immediately before
               migrate.
  migrate    — apply 288 via fly-migrate.mjs → dist/migrate.js as neondb_owner, not nuni_migrator.
               Refuses unless a successful probe-root record for the same image digest exists.
               Sequence is precheck, readonly, timeout-preflight, migrate.
  grantsB    — apply-288-grants.mjs --section=B --confirm=apply-288-grants.
  readonly290 — candidate-image machine running readonly-290.mjs (BEGIN READ ONLY):
               288/290 registration and checksums, plus the image's
               dist/migrations files compared with every schema_migrations row
               (pending, unexpected records, checksum drift). 001_initial
               must be registered with sha256(utf8(dist/schema.sql)); it is
               not unexpected and not a pending runtime file. Missing,
               unreadable, or drifted baseline fails closed. Read-only.
  migrate290 — apply only 290 when 288 is already registered. Sequence is
               readonly290, gate, Neon restore point (neonctl branches create
               pre-290-prod-<Taipei time>), timeout-preflight, migrate,
               readonly290 again. The gate refuses unless 288 is registered with
               ee03d488…, 290 is unregistered, the image's 290 file is 0f920ad8…,
               290 is the only pending migration (no 289 or other), no
               registered migration is missing from the image (except the
               API's known 001_initial baseline, which must match the image
               schema.sql checksum), and no registered checksum drifted.
               No restore point, no migrate. Needs a probe-root
               record for the same image and --confirm=run-290-oneoff. Success
               needs 290 registered with 0f920ad8… afterwards. Never switches
               images or sets env: those stay manual (README).
  migrate287289 — apply 287 then 289 when 288 and 290 are already registered
               (out-of-order gap fill). Same inject / launch-288-migrate.mjs →
               fly-migrate-288.mjs → dist/migrate.js path as 290. Sequence is
               readonly290, gate, Neon restore point (reuse
               pre-287289-prod-20261215-0134 when that branch exists; otherwise
               create pre-287289-prod-<Taipei time>), timeout-preflight,
               migrate, readonly290 again. The gate refuses unless 288 and 290
               are registered with ee03d488… / 0f920ad8…, pending is exactly
               287 then 289, 286 is absent from the image and from
               schema_migrations (not only from pending), unexpected is empty after
               dropping the API's known 001_initial baseline, that baseline
               matches dist/schema.sql, checksumDrift is empty, and the image's
               287 / 289 files hash to b3b2b66d… / dfdbf4c6…. After apply, both
               registered rows and image hashes must still equal those
               constants (image==registered of a different hash is not enough).
               platform_assistant_permissions must be owned by nuni_migrator.
               readonly290 / probe-root report whether neondb_owner is already
               a MEMBER of nuni_migrator and must not GRANT. migrate287289 with
               --confirm=run-287289-oneoff GRANTs nuni_migrator TO neondb_owner
               only when that membership is missing (no password or other role
               change). GRANT runs inside the same transaction as 287/289 DDL,
               after BEGIN and after 286-absence and checksum checks pass.
               SET LOCAL ROLE nuni_migrator before 287/289 DDL, RESET ROLE
               before inserting schema_migrations. Failure rolls GRANT back.
               Needs a probe-root record. --mode=migrate and --mode=migrate290
               both refuse this pending set.

Must run on a new Fly one-off machine (same pattern as 285 / composed RUNBOOK).
Never prints secrets or connection strings. Never targets serving or do-not-touch
machines. --dry-run prints the planned fly commands only.

Fly init chowns --file-local files to 1000:1000. MachineInit has no user field.
migrate and probe-root use init.exec (full override, not cmd appended to the image
ENTRYPOINT) and a single processes[] row with the same exec plus user=root.
entrypoint and cmd are empty so no second process can run the image default CMD.
The launcher copies owner/session preloads into /opt/release/root-readonly
(0444, root:root), reads the owner URL while still root, seals the secret files,
then Node-drops (setgroups([]), spawn uid=1000/gid=1000; never an external helper)
before fly-migrate-288.mjs. The writable check is not removed.

`fly machine wait` is not success and must not decide destroy. flyctl wait has a
server-side cap (often ~90s) even when `--wait-timeout` is larger, so every mode
polls `fly machines list --json` state in a loop, tolerating wait errors, until
stopped/destroyed or a total budget expires (migrate 30 min). When the budget
expires the runner re-lists state and fetches logs before classifying: stopped
plus `database.migrate.completed` and `migration.job.exit` 0 is success (then
destroy_if_stopped). Still `started`, missing those events, or any post-start
ambiguity is UNKNOWN (`oneoff.288.unknown`, exit 3) — not a clean failure, no
image switch, no restore/rerun. Destroy only after confirmed `stopped`. Success
is machine exit 0 plus log events: migrate requires `database.migrate.completed`
and `migration.job.exit` code 0; grantsB requires grants.completed without
grants.failed. Live `--mode=migrate` on UNKNOWN or failure after the migrator
started re-runs readonly and reports whether 288 (`ee03d488…`) is registered:
registered → applied, proceed to image switch path (runner does not switch
unless success was fully confirmed); unregistered + confirmed stopped/destroyed
→ failed; unregistered + any unconfirmed stop (`started`/`stopping`/`unknown`/
missing state, list API failure, or gone) → UNKNOWN with keep-waiting
guidance — never a clean failure that would invite a rerun.
`fly logs --json` on v0.4.118 is pretty-printed concatenated JSON, not NDJSON.
v0.4.118 `fly logs` has no `--max-entries` or `--since` (unknown flag →
`oneoff.288.fly_unknown_flag` / `fly-unknown-flag`). The runner fetches once
with `--no-tail --machine --region --json` (and `-a`). The default buffer is
about 100 records; a truncated fetch that lacks `database.migrate.completed` or
`migration.job.exit` stays UNKNOWN and live migrate lets readonly decide.
Prefixed text logs remain a fallback if `--json` is unknown. Only the one-off
machine id counts. Redacted logs are saved to
--record-dir before destroy. No mode sets auto_destroy: a sub-second probe-root
would otherwise vanish before wait. If the machine is already gone after a
successful start, probe-root accepts only that exact id's `Main child exited
normally with code: 0` plus probe.root uid=0/gid=0 and probe.dropped
uid=1000/gid=1000 groups empty or [1000]; otherwise fail closed.

Live migrate refuses unless this invocation's precheck is 0 rows and readonly
shows 288 unregistered. Live runs require --confirm=run-288-oneoff.

nuni-api has no MIGRATION_DATABASE_URL secret. Every mode except probe-root
accepts --owner-url-file or --neon-token-file plus --neon-owner-request,
injected via --file-local. Those files are REQUIRED unless an inherited
migrator URL is known to exist (it does not on nuni-api). Never fall back
to DATABASE_URL. probe-root must not receive secrets or owner URL files.

dist/migrate.js rejects DATABASE_URL sslmode / other query params and requires
DATABASE_TLS_MODE=verify-full. inject-owner-url / the launcher strip libpq TLS
query params. This runner copies non-secret DATABASE_TLS_* from serving machine
config (or hardcodes verify-full) onto the one-off. disable / unverified TLS
fails closed as tls-not-enforced. probe-root runs the API config parser dry
against a dummy sanitized URL (no secrets, no connect).
"""
import argparse
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
API = HERE.parent
ROOT = API.parents[1]
COMPOSED = API / 'composed'
APP = 'nuni-api'
REGION = 'nrt'
DO_NOT_TOUCH = ('8303d0c7191918',)
SERVING = ('857656ef1e7798', 'd897e35f345428')
FORBIDDEN_MACHINES = DO_NOT_TOUCH + SERVING
PRODUCTION_IMAGE = (
    'registry.fly.io/nuni-api@sha256:'
    '8e615c8eb44e9d9d4ec0fe97bc707eddaff65aed7cd5fecbdc9bd0af22823ba7'
)
MIGRATION_ID = '288_platform_tronclass_entry_and_google_link'
MIGRATION_CHECKSUM = 'ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a'
REQUIRED_ROLE = 'neondb_owner'
FORBIDDEN_ROLE = 'nuni_migrator'
LIVE_CONFIRM = 'run-288-oneoff'
LIVE_CONFIRM_290 = 'run-290-oneoff'
LIVE_CONFIRM_287289 = 'run-287289-oneoff'
SCHOOLS_MIGRATION_ID = '290_platform_tronclass_login_schools'
SCHOOLS_MIGRATION_CHECKSUM = '0f920ad87d234a0f41f7b553a4306168a06c21d806e9013519a849de1ff8eadd'
ASSIGNMENT_MIGRATION_ID = '287_platform_assistant_assignment_permission'
ASSIGNMENT_MIGRATION_CHECKSUM = 'b3b2b66d013df5a5a988032fafd45b1823bc41c75e03a6b05abc83c2cec85aaf'
TRONCLASS_PERMISSION_ID = '289_platform_assistant_tronclass_permission'
TRONCLASS_PERMISSION_CHECKSUM = 'dfdbf4c62063e5ab77f3f7c112b83593f3a5a120b13278df54c2ededd7e96a75'
PENDING_287_289 = (ASSIGNMENT_MIGRATION_ID, TRONCLASS_PERMISSION_ID)
SET_OBJECT_OWNER_ENV = 'NUNI_287289_SET_OBJECT_OWNER'
ALTER_TABLES_287289 = ('platform_assistant_permissions',)
MANIFEST_TABLE = 'schema_migrations'
# apps/api database.ts initialSchemaMigrationId. schema.sql bootstrap, not a
# file under dist/migrations. Boot verify expects this one id with
# schemaMigrationChecksum(utf8(dist/schema.sql)); any other registered id
# without a matching file still fails.
INITIAL_SCHEMA_MIGRATION_ID = '001_initial'
CHECKSUM_HEX_RE = re.compile(r'^[0-9a-f]{64}$')
RESTORE_POINT_290_PREFIX = 'pre-290-prod'
RESTORE_POINT_290_RECORD = 'restore-point-290.json'
RESTORE_POINT_287289_PREFIX = 'pre-287289-prod'
RESTORE_POINT_287289_RECORD = 'restore-point-287289.json'
RESTORE_POINT_287289_EXISTING = 'pre-287289-prod-20261215-0134'
GRANTS_CONFIRM = 'apply-288-grants'
MODES = (
    'precheck', 'readonly', 'probe-root', 'timeout-preflight', 'migrate', 'grantsB',
    'readonly290', 'migrate290', 'migrate287289',
)
OWNER_MODES = (
    'precheck', 'readonly', 'timeout-preflight', 'migrate', 'grantsB',
    'readonly290', 'migrate290', 'migrate287289',
)
MODES_290 = ('readonly290', 'migrate290')
MODES_287289 = ('migrate287289',)
MIGRATE_MODES = ('migrate', 'migrate290', 'migrate287289')
CANDIDATE_MIGRATE_MODES = ('migrate290', 'migrate287289')
TIMEOUT_PREFLIGHT_FLAG = '--timeout-preflight'
NODE_UID = 1000
NODE_GID = 1000
PROBE_ROOT_EXEC = ['node', '/opt/release/launch-288-migrate.mjs', '--probe-root']
PROBE_RECORD_NAME = 'probe-root.json'
# Identity must start the line (optional fly text prefix or JSON "message"),
# so `notprobe.root` cannot match.
PROBE_LINE_PREFIX = (
    r'(?:[^\n]*?(?:app|runner|proxy)\[[0-9a-f]{14}\][^\n]*?\[[^\]]+\]|"message":\s*")'
)
PROBE_ROOT_LINE_RE = re.compile(
    r'(?m)^[ \t]*(?:' + PROBE_LINE_PREFIX + r')?probe\.root\s+'
    r'uid=(\d+)\s+gid=(\d+)\s+groups=([\d,]*)(?:\s+getgroups=([\d ]*))?'
)
PROBE_DROPPED_LINE_RE = re.compile(
    r'(?m)^[ \t]*(?:' + PROBE_LINE_PREFIX + r')?probe\.dropped\s+'
    r'uid=(\d+)\s+gid=(\d+)\s+groups=([\d,]*)(?:\s+getgroups=([\d ]*))?'
)
# nuni-api does not inject MIGRATION_DATABASE_URL (285 passed a URI per run).
APP_HAS_MIGRATION_DATABASE_URL = False
TLS_MODE_KEY = 'DATABASE_TLS_MODE'
REQUIRED_TLS_MODE = 'verify-full'
TLS_ENV_PREFIX = 'DATABASE_TLS_'
NEON_PROJECT_ID = 'orange-breeze-10512949'
NEON_PRODUCTION_BRANCH = 'br-broad-cell-b33p2qst'
URL_RE = re.compile(r'[A-Za-z][A-Za-z0-9+.-]*://[^\s\'"]+|postgres(?:ql)?://[^\s\'"]+', re.I)
OWNER_REQUEST_SECRET_KEYS = ('uri', 'url', 'password', 'token', 'connectionString', 'apiKey')
UNKNOWN_FLAG_RE = re.compile(
    r'(?i)unknown (?:shorthand )?flag(?:\s*:\s*(\S+))?|flag provided but not defined(?:\s*:\s*(\S+))?'
)
EXIT_CODE_FIELD_RE = re.compile(r'exit_code=(-?\d+)')
EXIT_CODE_LABEL_RE = re.compile(r'(?im)^Exit Code:\s*(-?\d+)\s*$')
MAIN_CHILD_EXIT_RE = re.compile(r'Main child exited normally with code:\s*(-?\d+)')
ANSI_RE = re.compile(r'\x1b\[[0-9;]*m')
LOG_INSTANCE_RE = re.compile(r'(?i)(?:app|runner|proxy)\[([a-f0-9]{14})\]')
WAIT_SLICE_DEFAULT = '60s'
MIGRATE_TOTAL_WAIT_SECONDS = 1800
DEFAULT_TOTAL_WAIT_SECONDS = 300
TOTAL_WAIT_SECONDS = {
    'precheck': DEFAULT_TOTAL_WAIT_SECONDS,
    'readonly': DEFAULT_TOTAL_WAIT_SECONDS,
    'probe-root': DEFAULT_TOTAL_WAIT_SECONDS,
    'timeout-preflight': DEFAULT_TOTAL_WAIT_SECONDS,
    'migrate': MIGRATE_TOTAL_WAIT_SECONDS,
    'grantsB': DEFAULT_TOTAL_WAIT_SECONDS,
    'readonly290': DEFAULT_TOTAL_WAIT_SECONDS,
}
STOPPED_STATES = frozenset({'stopped', 'destroyed'})
STARTED_STATES = frozenset({'started', 'starting', 'created', 'replacing'})
LOG_DEFAULT_PAGE = 100
# flyctl v0.4.118 `fly logs` flags (internal/command/logs/logs.go). No
# --max-entries / --since: those are unknown flags on this version.
FLYCTL_V04118_LOGS_FLAGS = frozenset({
    '-a', '--app', '-c', '--config', '-h', '--help',
    '-j', '--json', '-m', '--machine', '-n', '--no-tail',
    '-r', '--region', '-s', '--select',
})
FLY_LOGS_UNSUPPORTED_FLAGS = ('--max-entries', '--since')
EXIT_OK = 0
EXIT_FAILED = 1
EXIT_UNKNOWN = 3
UNKNOWN_EVENT = 'oneoff.288.unknown'
READONLY_APPLIED_DECISION = 'applied, proceed to image switch path'
READONLY_APPLIED_DECISION_290 = '290 applied, switch both serving machines to this image by hand'
TAIPEI = ZoneInfo('Asia/Taipei')
NEON_BRANCH_ID_RE = re.compile(r'br-[a-z0-9-]+')
KEEP_WAITING_GUIDANCE = 'keep-waiting'
MIGRATE_UNKNOWN_REASONS = frozenset({
    'migrate-exit-unconfirmed',
    'migrate-completed-unconfirmed',
    'machine-exit-unconfirmed',
    'wait-timeout-still-running',
})


class OneoffUnknown(ValueError):
    """Ambiguous post-start outcome. Exit 3; never an image switch or restore."""

    def __init__(self, code, fields=None):
        super().__init__(code)
        self.fields = dict(fields or {})


def redact(value):
    return URL_RE.sub('[redacted]', str(value))


def log_event(event, fields=None):
    payload = {'event': event}
    if fields:
        payload.update(fields)
    print(json.dumps(payload, ensure_ascii=False))


def stamp():
    return datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode', required=True, choices=MODES)
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--confirm', default=None)
    parser.add_argument('--image', default=None, help='registry.fly.io/nuni-api@sha256:…')
    parser.add_argument('--app', default=APP)
    parser.add_argument('--region', default=REGION)
    parser.add_argument('--name', default=None)
    parser.add_argument(
        '--wait-timeout', default=WAIT_SLICE_DEFAULT,
        help='per-call fly machine wait slice; flyctl caps this server-side. '
             'migrate polls until stopped for 30 min; other modes 5 min.',
    )
    parser.add_argument('--record-dir', default=None)
    parser.add_argument(
        '--owner-url-file', default=None,
        help='0600 file of a direct neondb_owner URI; required for every mode unless an inherited MIGRATION_DATABASE_URL exists (nuni-api has none). Python stats mode only and never reads the bytes.',
    )
    parser.add_argument(
        '--neon-token-file', default=None,
        help='0600 Neon API token file; same inject path as --owner-url-file. Mutually exclusive with --owner-url-file.',
    )
    parser.add_argument('--neon-owner-request', default=None)
    args = parser.parse_args(argv)
    if args.app != APP:
        parser.error('app-must-be-nuni-api')
    if args.region != REGION:
        parser.error('region-must-be-nrt')
    if args.mode in MODES_287289:
        expected = LIVE_CONFIRM_287289
    elif args.mode in MODES_290:
        expected = LIVE_CONFIRM_290
    else:
        expected = LIVE_CONFIRM
    if not args.dry_run and args.confirm != expected:
        parser.error('confirm-required')
    return args


def default_image(mode, explicit):
    if explicit:
        return explicit
    if mode == 'migrate':
        raise ValueError('migrate-image-required')
    if mode == 'probe-root':
        raise ValueError('probe-root-image-required')
    if mode == 'timeout-preflight':
        raise ValueError('timeout-preflight-image-required')
    if mode in MODES_290 or mode in MODES_287289:
        # Candidate-image dist/migrations are compared with schema_migrations.
        raise ValueError(f'{mode}-image-required')
    return PRODUCTION_IMAGE


def refuse_forbidden_target(text):
    lowered = text.lower()
    for machine in FORBIDDEN_MACHINES:
        if machine in lowered:
            raise ValueError('forbidden-machine')
    if 'fly secrets set' in lowered or 'flyctl secrets set' in lowered:
        raise ValueError('secrets-set-forbidden')
    if 'fly secrets deploy' in lowered or 'flyctl secrets deploy' in lowered:
        raise ValueError('secrets-deploy-forbidden')
    if re.search(r'\bfly(?:ctl)? deploy\b', lowered) and 'nuni-api' in lowered:
        raise ValueError('plain-deploy-forbidden')


def assert_tls_enforced(env):
    mode = str(env.get(TLS_MODE_KEY) or '').strip()
    sidecar = str(env.get('DATABASE_TRUSTED_SIDECAR') or '').strip().lower()
    if mode != REQUIRED_TLS_MODE or sidecar == 'true':
        raise ValueError('tls-not-enforced')
    for key, value in env.items():
        if not str(key).startswith(TLS_ENV_PREFIX):
            continue
        text = str(value).strip().lower()
        if text in {'disable', 'allow', 'prefer', 'require', 'verify-ca', 'no-verify'}:
            raise ValueError('tls-not-enforced')


def serving_tls_env(machines, serving=SERVING):
    collected = {}
    found = False
    for row in machines or []:
        if not isinstance(row, dict) or row.get('id') not in serving:
            continue
        env = ((row.get('config') or {}).get('env') or {})
        if not isinstance(env, dict):
            continue
        tls = {key: value for key, value in env.items()
               if str(key).startswith(TLS_ENV_PREFIX)}
        if not tls:
            continue
        found = True
        for key, value in tls.items():
            collected.setdefault(key, set()).add(value)
    if not found:
        return {TLS_MODE_KEY: REQUIRED_TLS_MODE}
    resolved = {}
    for key, values in collected.items():
        if len(values) != 1:
            raise ValueError('tls-not-enforced')
        resolved[key] = next(iter(values))
    if TLS_MODE_KEY not in resolved:
        resolved[TLS_MODE_KEY] = REQUIRED_TLS_MODE
    assert_tls_enforced(resolved)
    return resolved


def parse_machines_list(text):
    text = strip_ansi(text)
    start = text.find('[')
    if start == -1:
        return []
    try:
        data, _ = json.JSONDecoder().raw_decode(text[start:])
    except json.JSONDecodeError:
        return []
    return data if isinstance(data, list) else []


def load_serving_tls_env(runner):
    try:
        stdout, stderr = run_fly(machine_list_argv(), runner, allow_failure=True)
    except ValueError:
        return {TLS_MODE_KEY: REQUIRED_TLS_MODE}
    return serving_tls_env(parse_machines_list(stdout + '\n' + stderr))


def machine_env(mode, tls_env=None, parent_mode=None):
    if mode == 'probe-root':
        return {}
    name = {
        'precheck': 'nuni-288-precheck',
        'readonly': 'nuni-288-readonly',
        'timeout-preflight': 'nuni-288-timeout-preflight',
        'migrate': 'nuni-288-migrate',
        'grantsB': 'nuni-288-grants-b',
        'readonly290': 'nuni-290-readonly',
    }[mode]
    env = {
        'EXPO_NO_DOTENV': '1',
        'NODE_ENV': 'production',
        'DATABASE_APPLICATION_NAME': name,
        'DATABASE_POOL_MAX': '1',
        'DATABASE_CONNECTION_TIMEOUT_MS': '5000',
        'DATABASE_STATEMENT_TIMEOUT_MS': '60000',
        'DATABASE_QUERY_TIMEOUT_MS': '70000',
        'DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS': '90000',
        TLS_MODE_KEY: REQUIRED_TLS_MODE,
    }
    if tls_env:
        for key, value in tls_env.items():
            if str(key).startswith(TLS_ENV_PREFIX):
                env[key] = value
    if mode in ('migrate', 'timeout-preflight'):
        env['NUNI_288_REQUIRED_ROLE'] = REQUIRED_ROLE
        env['NUNI_288_FORBIDDEN_ROLE'] = FORBIDDEN_ROLE
    if parent_mode == 'migrate287289' and mode == 'migrate':
        env[SET_OBJECT_OWNER_ENV] = '1'
    assert_tls_enforced(env)
    return env


def inner_cmd(mode):
    if mode == 'precheck':
        return ['/opt/release/apply-288-grants.mjs', '--precheck', f'--confirm={GRANTS_CONFIRM}']
    if mode == 'readonly':
        return ['/opt/release/readonly-288.mjs']
    if mode == 'readonly290':
        return ['/opt/release/readonly-290.mjs']
    if mode == 'timeout-preflight':
        return ['/opt/release/fly-migrate-288.mjs', TIMEOUT_PREFLIGHT_FLAG]
    if mode == 'migrate':
        return ['/opt/release/fly-migrate-288.mjs']
    if mode == 'grantsB':
        return ['/opt/release/apply-288-grants.mjs', '--section=B', f'--confirm={GRANTS_CONFIRM}']
    raise ValueError('unknown-mode')


def machine_cmd(mode, inject=True):
    if mode == 'probe-root':
        return list(PROBE_ROOT_EXEC)
    inner = inner_cmd(mode)
    if mode in ('migrate', 'timeout-preflight'):
        # Root launcher copies preloads, reads the owner URL, then drops to node
        # and runs only fly-migrate-288.mjs. Inject logic lives in the launcher.
        return ['node', '/opt/release/launch-288-migrate.mjs', *inner]
    if inject:
        return ['node', '/opt/release/inject-owner-url.mjs', *inner]
    return ['node', *inner]


def image_digest(image):
    match = re.search(r'@sha256:([0-9a-fA-F]{64})\b', str(image))
    if not match:
        raise ValueError('image-digest-required')
    return 'sha256:' + match.group(1).lower()


def probe_record_path(record_dir):
    return Path(record_dir) / PROBE_RECORD_NAME


def parse_group_ids(text, sep=','):
    if text is None:
        return None
    text = str(text).strip()
    if text == '':
        return []
    return [int(part) for part in text.split(sep) if part != '']


def dropped_groups_allowed(groups):
    unique = []
    for gid in groups or []:
        if gid not in unique:
            unique.append(gid)
    return unique == [] or unique == [NODE_GID]


def write_probe_record(record_dir, image, report):
    record_dir = Path(record_dir)
    record_dir.mkdir(parents=True, exist_ok=True)
    payload = {
        'ok': True,
        'image': image,
        'digest': image_digest(image),
        'uid': int(report['uid']),
        'gid': int(report['gid']),
        'droppedUid': int(report['droppedUid']),
        'droppedGid': int(report['droppedGid']),
        'droppedGroups': [int(gid) for gid in report['droppedGroups']],
    }
    dumped = json.dumps(payload, ensure_ascii=False) + '\n'
    if URL_RE.search(dumped):
        raise ValueError('record-leaked-url')
    path = probe_record_path(record_dir)
    path.write_text(dumped)
    return str(path)


def require_probe_record(record_dir, image):
    if not record_dir:
        raise ValueError('probe-root-required')
    path = probe_record_path(record_dir)
    if not path.is_file():
        raise ValueError('probe-root-required')
    try:
        data = json.loads(path.read_text())
    except json.JSONDecodeError as error:
        raise ValueError('probe-root-required') from error
    if not isinstance(data, dict) or not data.get('ok'):
        raise ValueError('probe-root-required')
    if data.get('digest') != image_digest(image):
        raise ValueError('probe-root-image-mismatch')
    if int(data.get('uid', -1)) != 0 or int(data.get('gid', -1)) != 0:
        raise ValueError('probe-root-required')
    if int(data.get('droppedUid', -1)) != NODE_UID or int(data.get('droppedGid', -1)) != NODE_GID:
        raise ValueError('probe-root-required')
    groups = data.get('droppedGroups')
    if not isinstance(groups, list) or not dropped_groups_allowed(groups):
        raise ValueError('probe-root-required')
    return data


def neonctl_connection_string_argv(branch=NEON_PRODUCTION_BRANCH, database='<db>'):
    return [
        'neonctl', 'connection-string', branch,
        '--role-name', REQUIRED_ROLE,
        '--database-name', database,
        '--project-id', NEON_PROJECT_ID,
    ]


def neonctl_restore_point_argv(name, project_id=NEON_PROJECT_ID, parent=NEON_PRODUCTION_BRANCH):
    return [
        'neonctl', 'branches', 'create',
        '--project-id', project_id,
        '--parent', parent,
        '--name', name,
    ]


def restore_point_290_name(now=None):
    moment = now or datetime.now(TAIPEI)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=TAIPEI)
    return f"{RESTORE_POINT_290_PREFIX}-{moment.astimezone(TAIPEI).strftime('%Y%m%d-%H%M')}"


def restore_point_287289_name(now=None):
    moment = now or datetime.now(TAIPEI)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=TAIPEI)
    return f"{RESTORE_POINT_287289_PREFIX}-{moment.astimezone(TAIPEI).strftime('%Y%m%d-%H%M')}"


def neonctl_restore_point_290_argv(name):
    # --no-compute: a restore point needs no endpoint, so neonctl prints no connection URI.
    return neonctl_restore_point_argv(name) + ['--no-compute', '--output', 'json']


def neonctl_branches_list_argv(project_id=NEON_PROJECT_ID):
    return [
        'neonctl', 'branches', 'list',
        '--project-id', project_id,
        '--output', 'json',
    ]


def parse_neonctl_branch(text, name):
    text = strip_ansi(redact(text))
    start = text.find('{')
    if start == -1:
        raise ValueError('restore-point-unconfirmed')
    try:
        data, _ = json.JSONDecoder().raw_decode(text[start:])
    except json.JSONDecodeError as error:
        raise ValueError('restore-point-unconfirmed') from error
    if not isinstance(data, dict):
        raise ValueError('restore-point-unconfirmed')
    branch = data.get('branch') if isinstance(data.get('branch'), dict) else data
    branch_id = branch.get('id')
    if not isinstance(branch_id, str) or not NEON_BRANCH_ID_RE.fullmatch(branch_id):
        raise ValueError('restore-point-unconfirmed')
    if branch_id == NEON_PRODUCTION_BRANCH:
        raise ValueError('restore-point-is-production')
    if branch.get('name') != name:
        raise ValueError('restore-point-name-mismatch')
    parent = branch.get('parent_id')
    if parent is not None and parent != NEON_PRODUCTION_BRANCH:
        raise ValueError('restore-point-parent-mismatch')
    created = branch.get('created_at')
    return {
        'id': branch_id,
        'name': name,
        'parentId': NEON_PRODUCTION_BRANCH,
        'createdAt': created if isinstance(created, str) else None,
    }


def parse_neonctl_branches(text):
    text = strip_ansi(redact(text))
    start_obj = text.find('{')
    start_arr = text.find('[')
    if start_obj == -1 and start_arr == -1:
        raise ValueError('restore-point-unconfirmed')
    if start_arr != -1 and (start_obj == -1 or start_arr < start_obj):
        start = start_arr
    else:
        start = start_obj
    try:
        data, _ = json.JSONDecoder().raw_decode(text[start:])
    except json.JSONDecodeError as error:
        raise ValueError('restore-point-unconfirmed') from error
    if isinstance(data, list):
        rows = data
    elif isinstance(data, dict):
        if isinstance(data.get('branches'), list):
            rows = data['branches']
        elif isinstance(data.get('items'), list):
            rows = data['items']
        else:
            rows = []
    else:
        raise ValueError('restore-point-unconfirmed')
    branches = []
    for item in rows:
        if not isinstance(item, dict):
            continue
        branch = item.get('branch') if isinstance(item.get('branch'), dict) else item
        name = branch.get('name')
        branch_id = branch.get('id')
        if not isinstance(name, str) or not isinstance(branch_id, str):
            continue
        branches.append({
            'id': branch_id,
            'name': name,
            'parent_id': branch.get('parent_id') or branch.get('parentId'),
            'created_at': branch.get('created_at') or branch.get('createdAt'),
        })
    return branches


def existing_restore_point_287289(text, name=RESTORE_POINT_287289_EXISTING):
    for row in parse_neonctl_branches(text):
        if row.get('name') != name:
            continue
        dumped = json.dumps({
            'branch': {
                'id': row.get('id'),
                'name': row.get('name'),
                'parent_id': row.get('parent_id'),
                'created_at': row.get('created_at'),
            },
        })
        return parse_neonctl_branch(dumped, name)
    return None


def create_restore_point_290(runner, record_dir, now=None):
    """Create the pre-290 Neon branch, or raise before anything is written."""
    name = restore_point_290_name(now)
    argv = neonctl_restore_point_290_argv(name)
    refuse_forbidden_target(' '.join(argv))
    log_event('oneoff.290.restore_point_plan', {'name': name, 'argv': argv})
    try:
        result = runner(argv)
    except (OSError, ValueError) as error:
        log_event('oneoff.290.restore_point_failed', {'code': redact(type(error).__name__)})
        raise ValueError('restore-point-failed') from error
    stdout = redact(getattr(result, 'stdout', '') or '')
    stderr = redact(getattr(result, 'stderr', '') or '')
    if result.returncode != 0:
        log_event('oneoff.290.restore_point_failed', {
            'code': result.returncode,
            'stderr': stderr.strip()[:300],
        })
        raise ValueError('restore-point-failed')
    branch = parse_neonctl_branch(stdout + '\n' + stderr, name)
    record_dir = Path(record_dir)
    record_dir.mkdir(parents=True, exist_ok=True)
    dumped = json.dumps(branch, ensure_ascii=False) + '\n'
    if URL_RE.search(dumped):
        raise ValueError('record-leaked-url')
    (record_dir / RESTORE_POINT_290_RECORD).write_text(dumped)
    log_event('oneoff.290.restore_point', branch)
    return branch


def _write_restore_point_287289(record_dir, branch, reused=False):
    record_dir = Path(record_dir)
    record_dir.mkdir(parents=True, exist_ok=True)
    dumped = json.dumps(branch, ensure_ascii=False) + '\n'
    if URL_RE.search(dumped):
        raise ValueError('record-leaked-url')
    (record_dir / RESTORE_POINT_287289_RECORD).write_text(dumped)
    log_event('oneoff.287289.restore_point', {**branch, 'reused': reused})
    return branch


def create_restore_point_287289(runner, record_dir, now=None):
    """Reuse pre-287289-prod-20261215-0134 if present; otherwise create a branch."""
    list_argv = neonctl_branches_list_argv()
    refuse_forbidden_target(' '.join(list_argv))
    log_event('oneoff.287289.restore_point_list', {
        'name': RESTORE_POINT_287289_EXISTING,
        'argv': list_argv,
    })
    try:
        listed = runner(list_argv)
    except (OSError, ValueError) as error:
        log_event('oneoff.287289.restore_point_failed', {'code': redact(type(error).__name__)})
        raise ValueError('restore-point-failed') from error
    list_out = redact(getattr(listed, 'stdout', '') or '')
    list_err = redact(getattr(listed, 'stderr', '') or '')
    if listed.returncode != 0:
        log_event('oneoff.287289.restore_point_failed', {
            'code': listed.returncode,
            'stderr': list_err.strip()[:300],
        })
        raise ValueError('restore-point-failed')
    existing = existing_restore_point_287289(list_out + '\n' + list_err)
    if existing:
        return _write_restore_point_287289(record_dir, existing, reused=True)

    name = restore_point_287289_name(now)
    argv = neonctl_restore_point_290_argv(name)
    refuse_forbidden_target(' '.join(argv))
    log_event('oneoff.287289.restore_point_plan', {'name': name, 'argv': argv})
    try:
        result = runner(argv)
    except (OSError, ValueError) as error:
        log_event('oneoff.287289.restore_point_failed', {'code': redact(type(error).__name__)})
        raise ValueError('restore-point-failed') from error
    stdout = redact(getattr(result, 'stdout', '') or '')
    stderr = redact(getattr(result, 'stderr', '') or '')
    if result.returncode != 0:
        log_event('oneoff.287289.restore_point_failed', {
            'code': result.returncode,
            'stderr': stderr.strip()[:300],
        })
        raise ValueError('restore-point-failed')
    branch = parse_neonctl_branch(stdout + '\n' + stderr, name)
    return _write_restore_point_287289(record_dir, branch, reused=False)


def require_secret_mode(path, code='owner-url-file-mode'):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode):
        raise ValueError('owner-url-file-missing')
    if stat.S_IMODE(info.st_mode) != 0o600:
        raise ValueError(code)


def local_file_arg(path):
    path = Path(path)
    try:
        return str(path.relative_to(ROOT))
    except ValueError:
        return str(path)


def owner_files(args):
    return {
        'url': Path(args.owner_url_file) if args.owner_url_file else None,
        'token': Path(args.neon_token_file) if args.neon_token_file else None,
        'request': Path(args.neon_owner_request) if args.neon_owner_request else None,
    }


def validate_owner_request(path):
    text = Path(path).read_text()
    if URL_RE.search(text):
        raise ValueError('owner-request-must-not-contain-urls')
    spec = json.loads(text)
    if not isinstance(spec, dict):
        raise ValueError('owner-request-invalid')
    for key in OWNER_REQUEST_SECRET_KEYS:
        if key in spec:
            raise ValueError('owner-request-must-not-contain-secrets')
    if spec.get('roleName') != REQUIRED_ROLE:
        raise ValueError('owner-request-role')
    if spec.get('pooled') is True:
        raise ValueError('owner-request-must-not-be-pooled')
    if spec.get('host') not in (None, 'console.neon.tech'):
        raise ValueError('owner-request-host')
    if not spec.get('projectId') or not spec.get('branchId') or not spec.get('databaseName'):
        raise ValueError('owner-request-incomplete')


def validate_owner_files(mode, files, inherited_migration_url=APP_HAS_MIGRATION_DATABASE_URL, env=None):
    env = os.environ if env is None else env
    has_url = files['url'] is not None
    has_neon = files['token'] is not None and files['request'] is not None
    if has_url and has_neon:
        raise ValueError('owner-credential-conflict')
    if files['token'] is not None and files['request'] is None:
        raise ValueError('owner-credential-required')
    if files['request'] is not None and files['token'] is None:
        raise ValueError('owner-credential-required')
    if not has_url and not has_neon:
        if inherited_migration_url and mode in ('precheck', 'readonly'):
            return 'inherit-migrator'
        if env.get('DATABASE_URL'):
            raise ValueError('database-url-fallback-forbidden')
        raise ValueError('owner-credential-required')
    if has_url:
        path = files['url']
        if not path.is_file():
            raise ValueError('owner-url-file-missing')
        require_secret_mode(path, 'owner-url-file-mode')
        return 'file'
    if not files['token'].is_file() or not files['request'].is_file():
        raise ValueError('owner-neon-files-missing')
    require_secret_mode(files['token'], 'neon-token-file-mode')
    validate_owner_request(files['request'])
    return 'neon-api'


def file_locals(mode, files=None, parent_mode=None):
    grants = HERE / 'apply-288-grants.mjs'
    sql = HERE / '288_runtime_grants.review-only.sql'
    readonly = HERE / 'readonly-288.mjs'
    readonly290 = HERE / 'readonly-290.mjs'
    wrapper = HERE / 'fly-migrate-288.mjs'
    launcher = HERE / 'launch-288-migrate.mjs'
    owner = HERE / 'verify-288-owner.mjs'
    inject_js = HERE / 'inject-owner-url.mjs'
    fly_migrate = COMPOSED / 'fly-migrate.mjs'
    verifier = COMPOSED / 'verify-migration-session.mjs'
    timeout_preflight = HERE / 'timeout-preflight-288.mjs'
    object_owner = HERE / 'object-owner-287289.mjs'
    files = files or {'url': None, 'token': None, 'request': None}
    inject = bool(files['url'] or files['token'] or files['request'])
    if mode == 'precheck':
        rows = [('/opt/release/apply-288-grants.mjs', grants)]
    elif mode == 'readonly':
        rows = [
            ('/opt/release/readonly-288.mjs', readonly),
            ('/opt/release/apply-288-grants.mjs', grants),
        ]
    elif mode == 'readonly290':
        rows = [
            ('/opt/release/readonly-290.mjs', readonly290),
            ('/opt/release/apply-288-grants.mjs', grants),
            ('/opt/release/object-owner-287289.mjs', object_owner),
        ]
        # readonly-290.mjs imports inject-owner-url.mjs for its TLS options.
        if not inject:
            rows.append(('/opt/release/inject-owner-url.mjs', inject_js))
    elif mode == 'timeout-preflight':
        rows = [
            ('/opt/release/launch-288-migrate.mjs', launcher),
            ('/opt/release/fly-migrate-288.mjs', wrapper),
            ('/opt/release/timeout-preflight-288.mjs', timeout_preflight),
            ('/opt/release/verify-288-owner.mjs', owner),
            ('/opt/release/verify-migration-session.mjs', verifier),
            ('/opt/release/fly-migrate.mjs', fly_migrate),
        ]
    elif mode == 'migrate':
        rows = [
            ('/opt/release/launch-288-migrate.mjs', launcher),
            ('/opt/release/fly-migrate-288.mjs', wrapper),
            ('/opt/release/verify-288-owner.mjs', owner),
            ('/opt/release/verify-migration-session.mjs', verifier),
            ('/opt/release/fly-migrate.mjs', fly_migrate),
        ]
        if parent_mode == 'migrate287289':
            rows.append(('/opt/release/object-owner-287289.mjs', object_owner))
    elif mode == 'grantsB':
        rows = [
            ('/opt/release/apply-288-grants.mjs', grants),
            ('/opt/release/288_runtime_grants.review-only.sql', sql),
        ]
    elif mode == 'probe-root':
        return [('/opt/release/launch-288-migrate.mjs', launcher)]
    else:
        raise ValueError('unknown-mode')
    if inject:
        rows.insert(0, ('/opt/release/inject-owner-url.mjs', inject_js))
    if files['url'] is not None:
        rows.append(('/opt/release/owner-database-url', files['url']))
    if files['token'] is not None:
        rows.append(('/opt/release/neon-api-token', files['token']))
    if files['request'] is not None:
        rows.append(('/opt/release/neon-owner-request.json', files['request']))
    return rows


def root_exec_config(cmd, env, *, ignore_app_secrets=False):
    exec_cmd = list(cmd)
    process = {'user': 'root', 'exec': exec_cmd}
    if ignore_app_secrets:
        process['ignore_app_secrets'] = True
    config = {
        'init': {'exec': exec_cmd, 'entrypoint': [], 'cmd': []},
        'processes': [process],
        'services': [],
        'mounts': [],
        'restart': {'policy': 'no'},
        'env': env,
    }
    if len(config['processes']) != 1:
        raise ValueError('extra-process-forbidden')
    if config['init']['exec'] != config['processes'][0]['exec']:
        raise ValueError('process-exec-mismatch')
    return config


def machine_config(mode, inject=True, tls_env=None, parent_mode=None):
    cmd = machine_cmd(mode, inject=inject)
    env = machine_env(mode, tls_env=tls_env, parent_mode=parent_mode)
    if mode in ('migrate', 'timeout-preflight', 'probe-root'):
        # flyctl v0.4.118 MachineInit has no user field. processes[].user must
        # sit on the same process that has the full exec override. Empty
        # entrypoint/cmd so the image default CMD cannot run as a second process.
        # Never auto_destroy: probe-root's id is sub-second and would be gone
        # before wait. Destroy explicitly after logs, same as other modes.
        config = root_exec_config(
            cmd,
            env,
            ignore_app_secrets=(mode == 'probe-root'),
        )
    else:
        config = {
            'init': {'cmd': cmd},
            'services': [],
            'mounts': [],
            'restart': {'policy': 'no'},
            'env': env,
        }
    dumped = json.dumps(config)
    refuse_forbidden_target(dumped)
    if URL_RE.search(dumped):
        raise ValueError('config-must-not-contain-urls')
    return config


def fly_run_argv(mode, image, name, files, parent_mode=None):
    argv = [
        'fly', 'machine', 'run', image,
        '-a', APP, '--region', REGION,
        '--name', name, '--restart', 'no', '--autostart=false',
        '--skip-dns-registration', '--detach',
        '--machine-config', f'/tmp/nuni-288-{mode}-machine.json',
    ]
    for remote, local in file_locals(mode, files, parent_mode=parent_mode):
        argv.extend(['--file-local', f'{remote}={local_file_arg(local)}'])
    refuse_forbidden_target(' '.join(argv))
    if URL_RE.search(' '.join(argv)):
        raise ValueError('argv-must-not-contain-urls')
    return argv


def planned_jobs(mode, image, name=None, files=None, owner_source='file', tls_env=None):
    when = stamp()
    jobs = []
    inject = owner_source != 'inherit-migrator'
    empty = {'url': None, 'token': None, 'request': None}
    if mode == 'migrate':
        sequence = ('precheck', 'readonly', 'timeout-preflight', 'migrate')
    elif mode in CANDIDATE_MIGRATE_MODES:
        sequence = ('readonly290', 'timeout-preflight', 'migrate')
    else:
        sequence = (mode,)
    candidate_steps = ('migrate', 'timeout-preflight')
    if mode in MODES_287289:
        prefix = 'nuni-287289'
    elif mode in MODES_290:
        prefix = 'nuni-290'
    else:
        prefix = 'nuni-288'
    for step in sequence:
        # Every 290 step runs in the candidate image: readonly290 must see its dist/migrations.
        step_image = image if (step in candidate_steps or mode != 'migrate') else PRODUCTION_IMAGE
        step_label = 'readonly' if step == 'readonly290' else step
        step_name = name if (name and step == mode) else f'{prefix}-{step_label}-{when}'
        step_files = files if inject else empty
        jobs.append({
            'mode': step,
            'name': step_name,
            'image': step_image,
            'argv': fly_run_argv(
                step, step_image, step_name, step_files, parent_mode=mode,
            ),
            'config': machine_config(
                step, inject=inject, tls_env=tls_env, parent_mode=mode,
            ),
            'wait': ['fly', 'machine', 'wait', '<one-off-id>', '-a', APP, '--state', 'stopped',
                     '--wait-timeout', WAIT_SLICE_DEFAULT],
            'status': ['fly', 'machines', 'list', '-a', APP, '--json'],
            'logs': machine_logs_argv('<one-off-id>'),
            'destroy': ['fly', 'machine', 'destroy', '<one-off-id>', '-a', APP, '--force'],
            'totalWaitSeconds': TOTAL_WAIT_SECONDS[step],
        })
    return jobs


def strip_ansi(text):
    return ANSI_RE.sub('', str(text))


def decode_json_object(text):
    text = strip_ansi(text)
    start = text.find('{')
    if start == -1:
        return None
    try:
        data, _ = json.JSONDecoder().raw_decode(text[start:])
    except json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


def first_present(record, keys):
    if not isinstance(record, dict):
        return None
    for key in keys:
        value = record.get(key)
        if value:
            return str(value)
    lowered = {str(key).lower(): value for key, value in record.items()}
    for key in keys:
        value = lowered.get(str(key).lower())
        if value:
            return str(value)
    return None


def record_instance(record, line=''):
    if isinstance(record, dict):
        found = first_present(record, ('instance', 'Instance', 'machine', 'machine_id'))
        if found:
            return found
        meta = record.get('meta') or record.get('Meta') or {}
        found = first_present(meta, ('instance', 'Instance'))
        if found:
            return found
        fly = record.get('fly') or record.get('Fly') or {}
        app = fly.get('app') if isinstance(fly, dict) else None
        if not isinstance(app, dict) and isinstance(fly, dict):
            app = fly.get('App')
        found = first_present(app if isinstance(app, dict) else {}, ('instance', 'Instance'))
        if found:
            return found
    match = LOG_INSTANCE_RE.search(strip_ansi(line))
    if match:
        return match.group(1)
    return None


def is_fly_log_record(record):
    if not isinstance(record, dict) or 'message' not in record:
        return False
    return any(key in record for key in (
        'instance', 'Instance', 'level', 'timestamp', 'region', 'meta', 'Meta',
    ))


def payload_from_message(message):
    if isinstance(message, dict):
        if isinstance(message.get('event'), str):
            return message
        return payload_from_record(message)
    if not isinstance(message, str):
        return None
    inner = decode_json_object(message)
    if isinstance(inner, dict) and isinstance(inner.get('event'), str):
        return inner
    if isinstance(inner, dict):
        return payload_from_record(inner)
    return None


def payload_from_record(record):
    if not isinstance(record, dict):
        return None
    if is_fly_log_record(record):
        return payload_from_message(record.get('message'))
    if isinstance(record.get('event'), str):
        return record
    return payload_from_message(record.get('message'))


def iter_concatenated_json(text):
    decoder = json.JSONDecoder()
    blob = redact(text)
    index = 0
    length = len(blob)
    while index < length:
        while index < length and blob[index] in ' \t\r\n':
            index += 1
        if index >= length:
            break
        try:
            value, end = decoder.raw_decode(blob, index)
        except json.JSONDecodeError:
            brace = blob.find('{', index)
            if brace == -1:
                break
            if brace == index:
                index += 1
            else:
                index = brace
            continue
        if end <= index:
            break
        if isinstance(value, dict):
            yield value
        index = end


def iter_prefixed_line_events(text, machine_id=None):
    wanted = str(machine_id) if machine_id else None
    for line in redact(text).splitlines():
        cleaned = strip_ansi(line).strip()
        if not cleaned:
            continue
        envelope = decode_json_object(cleaned)
        instance = record_instance(envelope, cleaned)
        payload = payload_from_record(envelope) if envelope else decode_json_object(cleaned)
        if not isinstance(payload, dict) or not isinstance(payload.get('event'), str):
            continue
        if wanted and instance != wanted:
            continue
        yield payload


def iter_events(text, machine_id=None):
    wanted = str(machine_id) if machine_id else None
    fly_records = []
    other_records = []
    for record in iter_concatenated_json(text):
        if is_fly_log_record(record):
            fly_records.append(record)
        else:
            other_records.append(record)
    records = fly_records or other_records
    yielded = False
    for record in records:
        payload = payload_from_record(record)
        instance = record_instance(record)
        if not isinstance(payload, dict) or not isinstance(payload.get('event'), str):
            continue
        if wanted and instance != wanted:
            continue
        yielded = True
        yield payload
    if fly_records or yielded or (other_records and not wanted):
        return
    yield from iter_prefixed_line_events(text, machine_id=machine_id)


def parse_precheck_logs(text, machine_id=None):
    duplicates = None
    failed = False
    for event in iter_events(text, machine_id=machine_id):
        name = event.get('event')
        if name == 'grants.precheck_completed':
            duplicates = int(event.get('duplicateAccounts', 0))
        if name == 'grants.duplicate_precheck' and 'duplicateAccounts' in event:
            duplicates = int(event['duplicateAccounts'])
        if name == 'grants.failed':
            failed = True
    if failed:
        raise ValueError('precheck-failed')
    if duplicates is None:
        raise ValueError('precheck-unconfirmed')
    return {'duplicateAccounts': duplicates}


def parse_readonly_logs(text, machine_id=None):
    report = None
    failed = False
    for event in iter_events(text, machine_id=machine_id):
        name = event.get('event')
        if name in {'migration.288.readonly', 'migration.288.readonly_completed'}:
            report = {
                'registered': bool(event.get('registered')),
                'checksum': event.get('checksum'),
                'matchesExpected': bool(event.get('matchesExpected')),
                'role': event.get('role'),
            }
        if name == 'migration.288.readonly_failed':
            failed = True
    if failed:
        raise ValueError('readonly-failed')
    if report is None:
        raise ValueError('readonly-unconfirmed')
    return report


def _string_list(value):
    if not isinstance(value, list):
        return None
    return [str(item) for item in value]


def _migration_entry(value):
    value = value if isinstance(value, dict) else {}
    return {
        'registered': bool(value.get('registered')),
        'checksum': value.get('checksum') if isinstance(value.get('checksum'), str) else None,
        'matchesExpected': bool(value.get('matchesExpected')),
        'imageChecksum': (
            value.get('imageChecksum') if isinstance(value.get('imageChecksum'), str) else None
        ),
        'imageMatchesExpected': bool(value.get('imageMatchesExpected')),
    }


def _baseline_entry(value):
    value = value if isinstance(value, dict) else {}
    expected = value.get('expectedChecksum')
    checksum = value.get('checksum')
    return {
        'registered': bool(value.get('registered')),
        'checksum': checksum if isinstance(checksum, str) else None,
        'expectedChecksum': expected if isinstance(expected, str) else None,
        'matchesExpected': bool(value.get('matchesExpected')),
    }


def parse_readonly290_logs(text, machine_id=None):
    report = None
    failed = False
    for event in iter_events(text, machine_id=machine_id):
        name = event.get('event')
        if name in {'migration.290.readonly', 'migration.290.readonly_completed'}:
            pending = _string_list(event.get('pending'))
            unexpected = _string_list(event.get('unexpected'))
            drift = _string_list(event.get('checksumDrift'))
            baseline = _baseline_entry(event.get('baseline'))
            if (
                pending is None
                or unexpected is None
                or drift is None
                or not isinstance(baseline.get('expectedChecksum'), str)
            ):
                raise ValueError('readonly290-incomplete')
            report = {
                'role': event.get('role'),
                'migration287': _migration_entry(event.get('migration287')),
                'migration289': _migration_entry(event.get('migration289')),
                'migration288': _migration_entry(event.get('migration288')),
                'migration290': _migration_entry(event.get('migration290')),
                'baseline': baseline,
                'pending': pending,
                'unexpected': unexpected,
                'checksumDrift': drift,
                'includes286': event.get('includes286') is True,
                'imageCount': event.get('imageCount'),
                'registeredCount': event.get('registeredCount'),
                'objectOwners': _object_owner_rows(event.get('objectOwners')),
                'objectOwnerRole': (
                    event.get('objectOwnerRole')
                    if isinstance(event.get('objectOwnerRole'), str) else None
                ),
                'objectOwnerSettable': event.get('objectOwnerSettable') is True,
                'objectOwnerMember': event.get('objectOwnerMember') is True,
                'manifestOwner': (
                    event.get('manifestOwner')
                    if isinstance(event.get('manifestOwner'), str) else None
                ),
                'manifestInsertHeld': event.get('manifestInsertHeld') is True,
                'objectOwnerGate': (
                    event.get('objectOwnerGate')
                    if isinstance(event.get('objectOwnerGate'), str) else None
                ),
            }
        if name == 'migration.290.readonly_failed':
            failed = True
    if failed:
        raise ValueError('readonly290-failed')
    if report is None:
        raise ValueError('readonly290-unconfirmed')
    return report


def _object_owner_rows(value):
    if not isinstance(value, list):
        return None
    rows = []
    for item in value:
        if not isinstance(item, dict):
            continue
        name = item.get('name')
        owner = item.get('owner')
        rows.append({
            'schema': item.get('schema') if isinstance(item.get('schema'), str) else None,
            'name': name if isinstance(name, str) else None,
            'kind': item.get('kind') if isinstance(item.get('kind'), str) else None,
            'owner': owner if isinstance(owner, str) else None,
        })
    return rows


def object_owner_gate_reason(report):
    """Refuse 287/289 unless the ALTER target is nuni_migrator and SET-able."""
    objects = report.get('objectOwners')
    if not isinstance(objects, list) or not objects:
        return 'object-owner-unreported'
    by_name = {row.get('name'): row for row in objects if isinstance(row, dict)}
    for name in ALTER_TABLES_287289:
        row = by_name.get(name)
        if not row or not row.get('owner'):
            return 'object-missing'
        if row.get('owner') != FORBIDDEN_ROLE:
            return 'object-owner-mismatch'
    if report.get('objectOwnerSettable') is not True:
        return 'owner-role-not-settable'
    manifest = by_name.get(MANIFEST_TABLE)
    if not manifest or not manifest.get('owner'):
        return 'object-missing'
    if (
        manifest.get('owner') != FORBIDDEN_ROLE
        and manifest.get('owner') != REQUIRED_ROLE
        and report.get('manifestInsertHeld') is not True
    ):
        return 'schema-migrations-insert-not-held'
    return None


def blocking_unexpected(report):
    """Registered ids missing from the image, excluding the API's known baseline.

    dist/migrate.js / database.ts boot verify expects 001_initial from
    schema.sql. Any other id without a matching dist/migrations file still
    blocks. probe-root does not read schema_migrations. Checksum of
    001_initial is a separate fail-closed gate (baseline_gate_reason).
    """
    return [
        item for item in (report.get('unexpected') or [])
        if item != INITIAL_SCHEMA_MIGRATION_ID
    ]


def baseline_gate_reason(report):
    """Refuse unless 001_initial is registered with the image schema.sql hash.

    Missing, non-hex, or drifted checksum blocks. Does not treat the
    baseline as a pending runtime migration.
    """
    baseline = report.get('baseline') if isinstance(report.get('baseline'), dict) else {}
    expected = baseline.get('expectedChecksum')
    actual = baseline.get('checksum')
    if not isinstance(expected, str) or CHECKSUM_HEX_RE.fullmatch(expected) is None:
        return 'initial-schema-checksum-unverified'
    if not baseline.get('registered'):
        return 'initial-schema-missing'
    if not isinstance(actual, str) or actual != expected or not baseline.get('matchesExpected'):
        return 'initial-schema-checksum-mismatch'
    return None


def migrate290_refusals(report):
    """Every reason 290 must not run now. Empty list means the gate is open."""
    reasons = []
    m288 = report.get('migration288') or {}
    m290 = report.get('migration290') or {}
    if report.get('role') != REQUIRED_ROLE:
        reasons.append('role-not-owner')
    if not m288.get('registered'):
        reasons.append('288-not-registered')
    elif m288.get('checksum') != MIGRATION_CHECKSUM:
        reasons.append('288-checksum-mismatch')
    if m288.get('imageChecksum') != MIGRATION_CHECKSUM:
        reasons.append('image-288-checksum-mismatch')
    if m290.get('registered'):
        reasons.append('290-already-registered')
    if m290.get('imageChecksum') != SCHOOLS_MIGRATION_CHECKSUM:
        reasons.append('image-290-checksum-mismatch')
    if list(report.get('pending') or []) != [SCHOOLS_MIGRATION_ID]:
        reasons.append('other-pending-migrations')
    if blocking_unexpected(report):
        reasons.append('unexpected-migration-records')
    if report.get('checksumDrift'):
        reasons.append('registered-checksum-drift')
    baseline_reason = baseline_gate_reason(report)
    if baseline_reason:
        reasons.append(baseline_reason)
    return reasons


def _hex64(value):
    return isinstance(value, str) and bool(CHECKSUM_HEX_RE.fullmatch(value))


def pinned_image_checksum_reason(entry, expected, *, unreported, mismatch):
    checksum = entry.get('imageChecksum') if isinstance(entry, dict) else None
    if not _hex64(checksum):
        return unreported
    if checksum != expected:
        return mismatch
    return None


def pinned_registered_checksum(entry, expected):
    if not isinstance(entry, dict):
        return False
    return (
        bool(entry.get('registered'))
        and entry.get('checksum') == expected
        and entry.get('imageChecksum') == expected
    )


def includes_286(report):
    """True when 286 is pending, already registered, or present in the image."""
    if report.get('includes286') is True:
        return True
    for key in ('pending', 'unexpected', 'checksumDrift'):
        values = report.get(key) or []
        if any(isinstance(item, str) and item.startswith('286_') for item in values):
            return True
    return False


def migrate287289_refusals(report):
    """Every reason 287/289 must not run now. Empty list means the gate is open."""
    reasons = []
    m288 = report.get('migration288') or {}
    m290 = report.get('migration290') or {}
    m287 = report.get('migration287') or {}
    m289 = report.get('migration289') or {}
    pending = list(report.get('pending') or [])
    if report.get('role') != REQUIRED_ROLE:
        reasons.append('role-not-owner')
    if not m288.get('registered'):
        reasons.append('288-not-registered')
    elif m288.get('checksum') != MIGRATION_CHECKSUM:
        reasons.append('288-checksum-mismatch')
    if m288.get('imageChecksum') != MIGRATION_CHECKSUM:
        reasons.append('image-288-checksum-mismatch')
    if not m290.get('registered'):
        reasons.append('290-not-registered')
    elif m290.get('checksum') != SCHOOLS_MIGRATION_CHECKSUM:
        reasons.append('290-checksum-mismatch')
    if m290.get('imageChecksum') != SCHOOLS_MIGRATION_CHECKSUM:
        reasons.append('image-290-checksum-mismatch')
    reason287 = pinned_image_checksum_reason(
        m287, ASSIGNMENT_MIGRATION_CHECKSUM,
        unreported='287-checksum-unreported',
        mismatch='image-287-checksum-mismatch',
    )
    if reason287:
        reasons.append(reason287)
    reason289 = pinned_image_checksum_reason(
        m289, TRONCLASS_PERMISSION_CHECKSUM,
        unreported='289-checksum-unreported',
        mismatch='image-289-checksum-mismatch',
    )
    if reason289:
        reasons.append(reason289)
    if includes_286(report):
        reasons.append('includes-286')
    if pending != list(PENDING_287_289):
        reasons.append('pending-not-287-289')
    if blocking_unexpected(report):
        reasons.append('unexpected-migration-records')
    if report.get('checksumDrift'):
        reasons.append('registered-checksum-drift')
    baseline_reason = baseline_gate_reason(report)
    if baseline_reason:
        reasons.append(baseline_reason)
    owner_reason = object_owner_gate_reason(report)
    if owner_reason == 'owner-role-not-settable':
        # Missing membership is fixed by GRANT nuni_migrator TO neondb_owner
        # under the same --confirm. Already a member but unable to SET ROLE
        # still blocks; GRANT would not change that role.
        if report.get('objectOwnerMember') is True:
            reasons.append(owner_reason)
    elif owner_reason:
        reasons.append(owner_reason)
    return reasons


def migrate287289_verified(report):
    if not migrate290_verified(report):
        return False
    return (
        pinned_registered_checksum(
            report.get('migration287') or {}, ASSIGNMENT_MIGRATION_CHECKSUM)
        and pinned_registered_checksum(
            report.get('migration289') or {}, TRONCLASS_PERMISSION_CHECKSUM)
    )


def migrate290_verified(report):
    if not report:
        return False
    m290 = report.get('migration290') or {}
    m288 = report.get('migration288') or {}
    return (
        bool(m290.get('registered'))
        and m290.get('checksum') == SCHOOLS_MIGRATION_CHECKSUM
        and bool(m288.get('registered'))
        and m288.get('checksum') == MIGRATION_CHECKSUM
        and not report.get('pending')
        and not blocking_unexpected(report)
        and not report.get('checksumDrift')
        and baseline_gate_reason(report) is None
    )


def readonly290_summary(report):
    m288 = report.get('migration288') or {}
    m290 = report.get('migration290') or {}
    m287 = report.get('migration287') or {}
    m289 = report.get('migration289') or {}
    baseline = report.get('baseline') if isinstance(report.get('baseline'), dict) else {}
    return {
        'role': report.get('role'),
        'registered288': bool(m288.get('registered')),
        'checksum288': m288.get('checksum'),
        'registered290': bool(m290.get('registered')),
        'checksum290': m290.get('checksum'),
        'image290Checksum': m290.get('imageChecksum'),
        'registered287': bool(m287.get('registered')),
        'checksum287': m287.get('checksum'),
        'image287Checksum': m287.get('imageChecksum'),
        'registered289': bool(m289.get('registered')),
        'checksum289': m289.get('checksum'),
        'image289Checksum': m289.get('imageChecksum'),
        'baselineRegistered': bool(baseline.get('registered')),
        'checksumInitial': baseline.get('checksum'),
        'expectedChecksumInitial': baseline.get('expectedChecksum'),
        'pending': list(report.get('pending') or []),
        'unexpected': list(report.get('unexpected') or []),
        'checksumDrift': list(report.get('checksumDrift') or []),
        'expectedChecksum287': ASSIGNMENT_MIGRATION_CHECKSUM,
        'expectedChecksum289': TRONCLASS_PERMISSION_CHECKSUM,
        'expectedChecksum288': MIGRATION_CHECKSUM,
        'expectedChecksum290': SCHOOLS_MIGRATION_CHECKSUM,
        'objectOwners': list(report.get('objectOwners') or []),
        'objectOwnerRole': report.get('objectOwnerRole'),
        'objectOwnerSettable': report.get('objectOwnerSettable'),
        'objectOwnerMember': report.get('objectOwnerMember'),
        'manifestOwner': report.get('manifestOwner'),
        'manifestInsertHeld': report.get('manifestInsertHeld'),
        'objectOwnerGate': report.get('objectOwnerGate'),
    }


def parse_timeout_preflight_logs(text, machine_id=None):
    job_exit = None
    verified = False
    preflight_ok = False
    mismatch = False
    migrated = False
    settings = None
    for event in iter_events(text, machine_id=machine_id):
        name = event.get('event')
        if name == 'migration.job.precondition_failed':
            reason = event.get('reason')
            if isinstance(reason, str) and reason:
                raise ValueError(f'timeout-preflight-precondition-failed:{reason}')
            raise ValueError('timeout-preflight-precondition-failed')
        if name == 'migration.session_timeouts_mismatch':
            mismatch = True
        if name == 'migration.session_timeouts_verified':
            verified = True
            settings = event.get('settings')
        if name == 'migration.session_timeouts_preflight_ok':
            preflight_ok = True
        if name == 'database.migrate.completed':
            migrated = True
        if name == 'migration.job.exit':
            job_exit = event.get('code')
    if migrated:
        raise ValueError('timeout-preflight-wrote')
    if mismatch:
        raise ValueError('timeout-preflight-mismatch')
    if job_exit is None:
        raise ValueError('timeout-preflight-exit-unconfirmed')
    if int(job_exit) != 0:
        raise ValueError('timeout-preflight-exit-nonzero')
    if not verified:
        raise ValueError('timeout-preflight-unverified')
    if not preflight_ok:
        raise ValueError('timeout-preflight-unconfirmed')
    return {
        'jobExit': 0,
        'verified': True,
        'preflightOk': True,
        'settings': settings,
    }


def parse_migrate_logs(text, machine_id=None):
    job_exit = None
    completed = False
    for event in iter_events(text, machine_id=machine_id):
        if event.get('event') == 'migration.job.precondition_failed':
            reason = event.get('reason')
            if isinstance(reason, str) and reason:
                raise ValueError(f'migrate-precondition-failed:{reason}')
            raise ValueError('migrate-precondition-failed')
        if event.get('event') == 'database.migrate.completed':
            completed = True
        if event.get('event') == 'migration.job.exit':
            job_exit = event.get('code')
    if job_exit is None:
        raise ValueError('migrate-exit-unconfirmed')
    if int(job_exit) != 0:
        raise ValueError('migrate-exit-nonzero')
    if not completed:
        raise ValueError('migrate-completed-unconfirmed')
    return {'jobExit': 0, 'completed': True}


def parse_grants_logs(text, machine_id=None):
    completed = False
    failed = False
    for event in iter_events(text, machine_id=machine_id):
        if event.get('event') == 'grants.completed':
            completed = True
        if event.get('event') == 'grants.failed':
            failed = True
    if failed:
        raise ValueError('grants-failed')
    if not completed:
        raise ValueError('grants-unconfirmed')
    return {'completed': True}


def parse_probe_root_logs(text, machine_id=None):
    blob = strip_ansi(redact(text))
    wanted = str(machine_id) if machine_id else None
    if wanted and LOG_INSTANCE_RE.search(blob):
        kept = []
        for line in blob.splitlines():
            instance = record_instance(None, line)
            if instance and instance != wanted:
                continue
            kept.append(line)
        blob = '\n'.join(kept)
    roots = list(PROBE_ROOT_LINE_RE.finditer(blob))
    dropped = list(PROBE_DROPPED_LINE_RE.finditer(blob))
    if len(roots) != 1 or len(dropped) != 1:
        raise ValueError('probe-root-unconfirmed')
    root_uid = int(roots[0].group(1))
    root_gid = int(roots[0].group(2))
    if root_uid != 0 or root_gid != 0:
        raise ValueError('probe-root-not-root')
    dropped_uid = int(dropped[0].group(1))
    dropped_gid = int(dropped[0].group(2))
    dropped_groups = parse_group_ids(dropped[0].group(3), ',')
    getgroups = parse_group_ids(dropped[0].group(4), ' ')
    if dropped_uid != NODE_UID or dropped_gid != NODE_GID:
        raise ValueError('probe-root-drop-failed')
    if not dropped_groups_allowed(dropped_groups):
        raise ValueError('probe-root-drop-failed')
    if getgroups is not None and not dropped_groups_allowed(getgroups):
        raise ValueError('probe-root-drop-failed')
    return {
        'uid': 0,
        'gid': 0,
        'droppedUid': NODE_UID,
        'droppedGid': NODE_GID,
        'droppedGroups': dropped_groups,
    }


def unknown_flag_error(text):
    text = redact(text)
    match = UNKNOWN_FLAG_RE.search(text)
    if not match:
        return None
    return (match.group(1) or match.group(2) or '').strip('.,\'"') or True


def exit_code_from_event(event):
    if not isinstance(event, dict):
        return None
    request = event.get('request') or {}
    monitor = request.get('MonitorEvent') or {}
    exit_event = None
    if isinstance(monitor, dict) and isinstance(monitor.get('exit_event'), dict):
        exit_event = monitor['exit_event']
    elif isinstance(request.get('exit_event'), dict):
        exit_event = request['exit_event']
    elif isinstance(event.get('exit_event'), dict):
        exit_event = event['exit_event']
    if exit_event is not None:
        if 'exit_code' in exit_event:
            return int(exit_event['exit_code'])
        return 0
    if event.get('type') == 'exit' and 'exit_code' in event:
        return int(event['exit_code'])
    return None


def latest_exit_code(events):
    found = []
    for index, event in enumerate(events or []):
        code = exit_code_from_event(event)
        if code is None:
            continue
        timestamp = event.get('timestamp') if isinstance(event, dict) else None
        found.append((timestamp, index, code))
    if not found:
        return None
    numbered = [row for row in found if isinstance(row[0], (int, float))]
    if numbered:
        numbered.sort(key=lambda row: (row[0], row[1]))
        return numbered[-1][2]
    return found[-1][2]


def machine_from_list(data, machine_id):
    if isinstance(data, dict):
        machines = data.get('machines') or data.get('Machines') or [data]
    elif isinstance(data, list):
        machines = data
    else:
        return None
    wanted = str(machine_id) if machine_id else None
    if wanted:
        for row in machines:
            if isinstance(row, dict) and str(row.get('id') or row.get('ID') or '') == wanted:
                return row
        return None
    if len(machines) == 1 and isinstance(machines[0], dict):
        return machines[0]
    return None


def load_machines_payload(text):
    text = redact(text)
    flag = unknown_flag_error(text)
    if flag:
        raise ValueError('fly-unknown-flag')
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    start = text.find('[')
    end = text.rfind(']')
    if start != -1 and end > start:
        try:
            return json.loads(text[start:end + 1])
        except json.JSONDecodeError:
            pass
    start = text.find('{')
    end = text.rfind('}')
    if start != -1 and end > start:
        try:
            return json.loads(text[start:end + 1])
        except json.JSONDecodeError:
            pass
    return None


def listed_machine(text, machine_id=None):
    data = load_machines_payload(text)
    if data is None:
        return None
    return machine_from_list(data, machine_id)


def inspect_machine_list(blob, machine_id):
    """Classify a machines-list blob for one id.

    listed — JSON list parsed and this machine is present.
    gone — JSON list parsed and this machine is absent (true absence).
    list-unconfirmed — payload missing/unparseable, or fly unknown-flag.
    """
    try:
        data = load_machines_payload(blob)
    except ValueError as error:
        if str(error) == 'fly-unknown-flag':
            return 'list-unconfirmed', None
        raise
    if data is None:
        return 'list-unconfirmed', None
    row = machine_from_list(data, machine_id)
    if not isinstance(row, dict):
        return 'gone', None
    return 'listed', row


def parse_machine_exit(text, machine_id=None):
    text = redact(text)
    data = load_machines_payload(text)
    if data is not None:
        machine = machine_from_list(data, machine_id)
        if isinstance(machine, dict):
            code = latest_exit_code(machine.get('events') or machine.get('Events'))
            if code is not None:
                return code
            if 'exit_code' in machine:
                return int(machine['exit_code'])
        elif isinstance(data, dict):
            code = latest_exit_code(data.get('events') or data.get('Events'))
            if code is not None:
                return code
            if 'exit_code' in data:
                return int(data['exit_code'])
    matches = EXIT_CODE_FIELD_RE.findall(text)
    if matches:
        return int(matches[0])
    labeled = EXIT_CODE_LABEL_RE.search(text)
    if labeled:
        return int(labeled.group(1))
    raise ValueError('machine-exit-unconfirmed')


def messages_for_machine(text, machine_id):
    wanted = str(machine_id)
    fly_records = [record for record in iter_concatenated_json(text) if is_fly_log_record(record)]
    if fly_records:
        parts = []
        for record in fly_records:
            if record_instance(record) != wanted:
                continue
            message = record.get('message')
            if isinstance(message, str):
                parts.append(strip_ansi(message))
            elif message is not None:
                parts.append(strip_ansi(json.dumps(message, ensure_ascii=False)))
        return '\n'.join(parts)
    parts = []
    for line in strip_ansi(redact(text)).splitlines():
        if record_instance(None, line) != wanted:
            continue
        parts.append(line)
    return '\n'.join(parts)


def parse_main_child_exit(text, machine_id):
    scoped = messages_for_machine(text, machine_id)
    if not scoped:
        return None
    matches = MAIN_CHILD_EXIT_RE.findall(scoped)
    if not matches:
        return None
    return int(matches[-1])


def parse_gone_machine_exit(mode, logs, machine_id):
    """Exit code when the one-off is already gone from machines list.

    Fail closed. Probe-root may recover only with that exact machine id's
    `Main child exited normally with code: 0`, probe.root uid=0/gid=0, and
    probe.dropped uid=1000/gid=1000 groups empty or [1000]. Other modes
    have no auto_destroy race and do not guess from logs.
    """
    if mode != 'probe-root':
        return None
    scoped = messages_for_machine(logs, machine_id)
    if not scoped:
        return None
    code = parse_main_child_exit(logs, machine_id)
    if code is None:
        return None
    parse_probe_root_logs(scoped)
    return code


def evaluate_job(mode, logs, machine_exit, machine_id=None):
    if mode == 'migrate':
        try:
            report = parse_migrate_logs(logs, machine_id=machine_id)
        except ValueError as error:
            reason = str(error)
            if reason.startswith('migrate-precondition-failed'):
                raise
            if reason in MIGRATE_UNKNOWN_REASONS:
                raise OneoffUnknown(reason) from error
            if machine_exit != 0:
                raise ValueError('machine-exit-nonzero')
            raise
        if machine_exit != 0:
            raise ValueError('machine-exit-nonzero')
        return report
    if mode == 'timeout-preflight':
        try:
            report = parse_timeout_preflight_logs(logs, machine_id=machine_id)
        except ValueError as error:
            specific = str(error)
            if (
                specific.startswith('timeout-preflight-precondition-failed')
                or specific in {
                    'timeout-preflight-mismatch',
                    'timeout-preflight-wrote',
                }
            ):
                raise
            if machine_exit != 0:
                raise ValueError('machine-exit-nonzero')
            raise
        if machine_exit != 0:
            raise ValueError('machine-exit-nonzero')
        return report
    if machine_exit != 0:
        raise ValueError('machine-exit-nonzero')
    if mode == 'grantsB':
        return parse_grants_logs(logs, machine_id=machine_id)
    if mode == 'precheck':
        return parse_precheck_logs(logs, machine_id=machine_id)
    if mode == 'readonly':
        return parse_readonly_logs(logs, machine_id=machine_id)
    if mode == 'probe-root':
        return parse_probe_root_logs(logs, machine_id=machine_id)
    if mode == 'readonly290':
        return parse_readonly290_logs(logs, machine_id=machine_id)
    raise ValueError('unknown-mode')


def migrate_allowed(precheck, readonly):
    if precheck.get('duplicateAccounts') != 0:
        return False
    if readonly.get('registered'):
        return False
    return True


def print_plan(jobs, owner_source=None, record_dir=None):
    for job in jobs:
        init = job['config']['init']
        process = (job['config'].get('processes') or [{}])[0]
        log_event('oneoff.288.plan', {
            'mode': job['mode'],
            'name': job['name'],
            'image': job['image'],
            'argv': job['argv'],
            'init': init.get('exec') or init.get('cmd'),
            'initExec': init.get('exec'),
            'initCmd': init.get('cmd'),
            'initEntrypoint': init.get('entrypoint'),
            'processUser': process.get('user'),
            'processExec': process.get('exec'),
            'processCount': len(job['config'].get('processes') or []),
            'autoDestroy': job['config'].get('auto_destroy'),
            'envKeys': sorted(job['config']['env']),
            'requiredRole': REQUIRED_ROLE if job['mode'] in (
                'migrate', 'timeout-preflight', 'grantsB', 'readonly290',
            ) else None,
            'forbiddenRole': FORBIDDEN_ROLE if job['mode'] in (
                'migrate', 'timeout-preflight', 'grantsB',
            ) else None,
            'ownerSource': owner_source,
            'expectedChecksum': (
                MIGRATION_CHECKSUM if job['mode'] == 'readonly'
                else SCHOOLS_MIGRATION_CHECKSUM if job['mode'] == 'readonly290'
                else None
            ),
            'wait': job['wait'],
            'status': job['status'],
            'destroy': job['destroy'],
            'recordDir': record_dir,
            'waitIsNotSuccess': True,
            'totalWaitSeconds': job.get('totalWaitSeconds'),
            'destroyOnlyWhenStopped': True,
        })


def write_config(path, config):
    path = Path(path)
    path.write_text(json.dumps(config, indent=2) + '\n')
    return path


def run_fly(argv, runner, allow_failure=False):
    refuse_unsupported_logs_flags(argv)
    rendered = [redact(part) for part in argv]
    refuse_forbidden_target(' '.join(rendered))
    result = runner(argv)
    stdout = redact(getattr(result, 'stdout', '') or '')
    stderr = redact(getattr(result, 'stderr', '') or '')
    flag = unknown_flag_error(stdout + '\n' + stderr)
    if flag:
        log_event('oneoff.288.fly_unknown_flag', {
            'flag': flag if flag is not True else 'unknown',
            'command': rendered[:4],
        })
        raise ValueError('fly-unknown-flag')
    code = result.returncode
    if code != 0 and not allow_failure:
        log_event('oneoff.288.fly_failed', {'code': code})
        raise ValueError('fly-failed')
    return stdout, stderr


def extract_machine_id(text):
    text = redact(text)
    match = re.search(r'\b([a-f0-9]{14})\b', text)
    if not match:
        raise ValueError('oneoff-id-missing')
    machine = match.group(1)
    if machine in FORBIDDEN_MACHINES:
        raise ValueError('forbidden-machine')
    return machine


def save_record(record_dir, mode, machine, create_out, status_out, logs):
    record_dir = Path(record_dir)
    record_dir.mkdir(parents=True, exist_ok=True)
    files = {
        f'{mode}-machine-id.txt': machine + '\n',
        f'{mode}-machine-create.txt': redact(create_out),
        f'{mode}-machine-status.txt': redact(status_out),
        f'{mode}.log': redact(logs),
    }
    for name, content in files.items():
        if URL_RE.search(content):
            raise ValueError('record-leaked-url')
        (record_dir / name).write_text(content)
    return str(record_dir)


def machine_list_argv():
    return ['fly', 'machines', 'list', '-a', APP, '--json']


def machine_status_argv(machine):
    return ['fly', 'machine', 'status', machine, '-a', APP]


def parse_wait_seconds(value):
    text = str(value).strip().lower()
    if text.endswith('ms'):
        return float(text[:-2]) / 1000.0
    if text.endswith('s'):
        return float(text[:-1])
    if text.endswith('m'):
        return float(text[:-1]) * 60.0
    if text.endswith('h'):
        return float(text[:-1]) * 3600.0
    return float(text)


def machine_state(blob, machine_id):
    kind, row = inspect_machine_list(blob, machine_id)
    if kind == 'list-unconfirmed':
        return 'unknown'
    if kind == 'gone':
        return None
    state = row.get('state') or row.get('State') or row.get('status') or row.get('Status')
    if not state:
        return 'unknown'
    return str(state).strip().lower()


def slice_wait_timeout(wait_timeout, remaining):
    slice_seconds = max(1, int(parse_wait_seconds(wait_timeout)))
    budget = max(1, int(remaining))
    return f'{min(slice_seconds, budget)}s'


def argv_flag_names(argv):
    names = []
    for part in argv:
        text = str(part)
        if text.startswith('-'):
            names.append(text.split('=', 1)[0])
    return names


def refuse_unsupported_logs_flags(argv):
    if len(argv) < 2 or argv[1] != 'logs':
        return
    for name in argv_flag_names(argv):
        if name in FLY_LOGS_UNSUPPORTED_FLAGS or name not in FLYCTL_V04118_LOGS_FLAGS:
            raise ValueError('fly-unknown-flag')


def machine_logs_argv(machine, json_output=True):
    argv = [
        'fly', 'logs', '-a', APP, '--region', REGION,
        '--machine', machine, '--no-tail',
    ]
    if json_output:
        argv.append('--json')
    refuse_unsupported_logs_flags(argv)
    return argv


def fetch_machine_logs(machine, runner, json_output=True):
    return run_fly(machine_logs_argv(machine, json_output), runner, allow_failure=True)


def read_machine_logs(machine, runner):
    try:
        stdout, stderr = fetch_machine_logs(machine, runner, True)
    except ValueError as error:
        if str(error) != 'fly-unknown-flag':
            raise
        stdout, stderr = fetch_machine_logs(machine, runner, False)
    return stdout + '\n' + stderr, ''


def read_machine_list(runner):
    listed_out, listed_err = run_fly(machine_list_argv(), runner, allow_failure=True)
    return listed_out, listed_err


def read_machine_status(machine, runner):
    listed_out, listed_err = read_machine_list(runner)
    listed = listed_out + '\n' + listed_err
    try:
        parse_machine_exit(listed, machine_id=machine)
        return listed_out, listed_err
    except ValueError as error:
        if str(error) == 'fly-unknown-flag':
            raise
    human_out, human_err = run_fly(machine_status_argv(machine), runner, allow_failure=True)
    return listed_out + '\n' + human_out, listed_err + '\n' + human_err


def wait_for_machine(machine, mode, runner, wait_timeout, total_seconds, clock, sleep):
    deadline = clock() + total_seconds
    last_blob = ''
    last_state = None
    while True:
        remaining = deadline - clock()
        if remaining <= 0:
            log_event('oneoff.288.wait_timeout', {
                'mode': mode,
                'machine': machine,
                'state': last_state,
            })
            raise ValueError('wait-timeout-still-running')
        slice_timeout = slice_wait_timeout(wait_timeout, remaining)
        wait = ['fly', 'machine', 'wait', machine, '-a', APP, '--state', 'stopped',
                '--wait-timeout', slice_timeout]
        wait_started = clock()
        run_fly(wait, runner, allow_failure=True)
        listed_out, listed_err = read_machine_list(runner)
        last_blob = listed_out + '\n' + listed_err
        kind, _row = inspect_machine_list(last_blob, machine)
        last_state = machine_state(last_blob, machine)
        if last_state in STOPPED_STATES or kind == 'gone':
            return last_state, last_blob
        log_event('oneoff.288.wait_unsuccessful', {
            'mode': mode,
            'machine': machine,
            'state': last_state,
        })
        waited = clock() - wait_started
        if waited < 1:
            nap = min(2.0, max(0.0, deadline - clock()))
            if nap > 0:
                sleep(nap)


def destroy_if_stopped(machine, state, runner):
    if state != 'stopped':
        return False
    destroy = ['fly', 'machine', 'destroy', machine, '-a', APP, '--force']
    run_fly(destroy, runner, allow_failure=True)
    return True


def resolve_machine_exit(mode, status_blob, logs, machine, wait_ok=True):
    listed = listed_machine(status_blob, machine)
    state = machine_state(status_blob, machine)
    if state and state not in STOPPED_STATES:
        raise ValueError('wait-timeout-still-running')
    try:
        return parse_machine_exit(status_blob, machine_id=machine)
    except ValueError as error:
        if str(error) == 'fly-unknown-flag':
            raise
        if listed is not None:
            raise
        gone_exit = parse_gone_machine_exit(mode, logs, machine)
        if gone_exit is not None:
            return gone_exit
        raise ValueError('machine-exit-unconfirmed')


def annotate_outcome(error, **fields):
    extra = getattr(error, 'fields', None)
    if extra is None:
        extra = {}
        error.fields = extra
    for key, value in fields.items():
        extra.setdefault(key, value)
    return error


def execute_job(job, runner, wait_timeout, record_dir, clock=None, sleep=None,
                total_seconds=None):
    clock = time.monotonic if clock is None else clock
    sleep = time.sleep if sleep is None else sleep
    config_path = Path(f"/tmp/nuni-288-{job['mode']}-machine.json")
    write_config(config_path, job['config'])
    stdout, stderr = run_fly(job['argv'], runner)
    machine = extract_machine_id(stdout + '\n' + stderr)
    budget = total_seconds if total_seconds is not None else TOTAL_WAIT_SECONDS[job['mode']]
    timed_out = False
    state = None
    list_blob = ''
    try:
        try:
            state, list_blob = wait_for_machine(
                machine, job['mode'], runner, wait_timeout, budget, clock, sleep)
        except ValueError as error:
            if str(error) != 'wait-timeout-still-running':
                raise
            timed_out = True
            listed_out, listed_err = read_machine_list(runner)
            list_blob = listed_out + '\n' + listed_err
            state = machine_state(list_blob, machine)
        status_out, status_err = read_machine_status(machine, runner)
        status_blob = status_out + '\n' + status_err
        if not status_blob.strip():
            status_blob = list_blob
        logs_out, logs_err = read_machine_logs(machine, runner)
        logs = logs_out + '\n' + logs_err
        save_record(record_dir, job['mode'], machine, stdout + stderr, status_blob or list_blob, logs)
        still_running = state not in STOPPED_STATES and state is not None
        if timed_out and still_running:
            raise OneoffUnknown('wait-timeout-still-running', {
                'mode': job['mode'],
                'machine': machine,
                'state': state,
            })
        destroy_if_stopped(machine, state, runner)
        try:
            machine_exit = resolve_machine_exit(job['mode'], status_blob, logs, machine)
            evaluation = evaluate_job(job['mode'], logs, machine_exit, machine_id=machine)
        except OneoffUnknown as error:
            raise annotate_outcome(error, mode=job['mode'], machine=machine, state=state)
        except ValueError as error:
            reason = str(error)
            if reason == 'wait-timeout-still-running' or (
                job['mode'] == 'migrate' and reason in MIGRATE_UNKNOWN_REASONS
            ):
                raise OneoffUnknown(reason, {
                    'mode': job['mode'],
                    'machine': machine,
                    'state': state,
                }) from error
            raise annotate_outcome(error, mode=job['mode'], machine=machine, state=state)
        return {
            'id': machine,
            'logs': logs,
            'exit': machine_exit,
            'evaluation': evaluation,
            'state': state,
        }
    except OneoffUnknown as error:
        raise annotate_outcome(error, mode=job['mode'], machine=machine, state=state)
    except ValueError as error:
        raise annotate_outcome(error, mode=job['mode'], machine=machine, state=state)


def outcome_fields(error):
    payload = {'code': redact(str(error)), 'switchImage': False}
    extra = getattr(error, 'fields', None) or {}
    for key in ('mode', 'machine', 'state'):
        if extra.get(key) is not None:
            payload[key] = extra[key]
    return payload


def emit_unknown(error, extra=None):
    payload = outcome_fields(error)
    if extra:
        payload.update(extra)
    payload['switchImage'] = False
    log_event(UNKNOWN_EVENT, payload)


def emit_failed(error, extra=None):
    payload = outcome_fields(error)
    if extra:
        payload.update(extra)
    log_event('oneoff.288.failed', payload)


def machine_still_started(state):
    if not state:
        return False
    return str(state).strip().lower() in STARTED_STATES


def readonly_288_registered(report):
    if not report or not report.get('registered'):
        return False
    checksum = report.get('checksum')
    if report.get('matchesExpected'):
        return True
    return checksum == MIGRATION_CHECKSUM


def conclude_migrate_job(error, files, owner_source, tls_env, runner, wait_timeout, record_dir):
    migrate_state = (getattr(error, 'fields', None) or {}).get('state')
    unknown = isinstance(error, OneoffUnknown)
    unknown = unknown or migrate_state not in STOPPED_STATES
    if unknown:
        emit_unknown(error)
    else:
        emit_failed(error)
    try:
        follow = planned_jobs(
            'readonly', PRODUCTION_IMAGE, files=files,
            owner_source=owner_source, tls_env=tls_env,
        )[0]
        readonly = execute_job(follow, runner, wait_timeout, record_dir)
        report = readonly['evaluation']
    except ValueError as readonly_error:
        emit_unknown(OneoffUnknown('readonly-after-migrate-unconfirmed', {
            'cause': redact(str(readonly_error)),
            'state': migrate_state,
            'machine': (getattr(error, 'fields', None) or {}).get('machine'),
        }))
        return EXIT_UNKNOWN
    registered = readonly_288_registered(report)
    log_event('oneoff.288.readonly', {
        'registered': bool(report.get('registered')),
        'checksum': report.get('checksum'),
        'matchesExpected': bool(report.get('matchesExpected')),
        'expectedChecksum': MIGRATION_CHECKSUM,
        'afterMigrate': True,
    })
    if registered:
        log_event('oneoff.288.readonly_decision', {
            'registered': True,
            'checksum': report.get('checksum'),
            'decision': READONLY_APPLIED_DECISION,
            'autoSwitch': False,
            'switchImage': False,
        })
        return EXIT_UNKNOWN
    if migrate_state not in STOPPED_STATES:
        log_event('oneoff.288.readonly_decision', {
            'registered': False,
            'state': migrate_state,
            'decision': 'unknown',
            'guidance': KEEP_WAITING_GUIDANCE,
            'switchImage': False,
        })
        emit_unknown(OneoffUnknown('wait-keep-waiting', {
            'state': migrate_state,
            'machine': (getattr(error, 'fields', None) or {}).get('machine'),
        }))
        return EXIT_UNKNOWN
    log_event('oneoff.288.readonly_decision', {
        'registered': False,
        'state': migrate_state,
        'decision': 'failed',
    })
    if unknown:
        emit_failed(error, extra={'decision': 'failed'})
    return EXIT_FAILED


def conclude_migrate290_job(error, files, owner_source, tls_env, runner, wait_timeout,
                            record_dir, image, restore):
    migrate_state = (getattr(error, 'fields', None) or {}).get('state')
    unknown = isinstance(error, OneoffUnknown)
    unknown = unknown or migrate_state not in STOPPED_STATES
    if unknown:
        emit_unknown(error)
    else:
        emit_failed(error)
    try:
        follow = planned_jobs(
            'readonly290', image, files=files,
            owner_source=owner_source, tls_env=tls_env,
        )[0]
        readonly = execute_job(
            follow, runner, wait_timeout, str(Path(record_dir) / 'after-migrate'))
        report = readonly['evaluation']
    except ValueError as readonly_error:
        emit_unknown(OneoffUnknown('readonly290-after-migrate-unconfirmed', {
            'cause': redact(str(readonly_error)),
            'state': migrate_state,
            'machine': (getattr(error, 'fields', None) or {}).get('machine'),
        }))
        return EXIT_UNKNOWN
    log_event('oneoff.290.readonly', {**readonly290_summary(report), 'afterMigrate': True})
    m290 = report.get('migration290') or {}
    if m290.get('registered'):
        log_event('oneoff.290.readonly_decision', {
            'registered': True,
            'checksum': m290.get('checksum'),
            'decision': READONLY_APPLIED_DECISION_290,
            'restorePoint': restore.get('name'),
            'autoSwitch': False,
            'switchImage': False,
        })
        return EXIT_UNKNOWN
    if migrate_state not in STOPPED_STATES:
        log_event('oneoff.290.readonly_decision', {
            'registered': False,
            'state': migrate_state,
            'decision': 'unknown',
            'guidance': KEEP_WAITING_GUIDANCE,
            'switchImage': False,
        })
        emit_unknown(OneoffUnknown('wait-keep-waiting', {
            'state': migrate_state,
            'machine': (getattr(error, 'fields', None) or {}).get('machine'),
        }))
        return EXIT_UNKNOWN
    log_event('oneoff.290.readonly_decision', {
        'registered': False,
        'state': migrate_state,
        'decision': 'failed',
        'restorePoint': restore.get('name'),
    })
    if unknown:
        emit_failed(error, extra={'decision': 'failed'})
    return EXIT_FAILED


def run_migrate290(args, image, jobs, files, owner_source, tls_env, runner, record_dir):
    require_probe_record(record_dir, image)
    readonly_job, preflight_job, migrate_job = jobs
    before = execute_job(readonly_job, runner, args.wait_timeout, record_dir)['evaluation']
    log_event('oneoff.290.readonly', {**readonly290_summary(before), 'afterMigrate': False})
    refusals = migrate290_refusals(before)
    if refusals:
        log_event('oneoff.290.migrate_refused', {
            'reasons': refusals,
            'pending': list(before.get('pending') or []),
            'unexpected': list(before.get('unexpected') or []),
            'checksumDrift': list(before.get('checksumDrift') or []),
            'restorePointCreated': False,
        })
        return EXIT_FAILED
    restore = create_restore_point_290(runner, record_dir)
    preflight = execute_job(preflight_job, runner, args.wait_timeout, record_dir)
    log_event('oneoff.290.timeout_preflight', {
        'jobExit': preflight['evaluation']['jobExit'],
        'verified': preflight['evaluation']['verified'],
        'preflightOk': preflight['evaluation']['preflightOk'],
        'machineExit': preflight['exit'],
    })
    try:
        migrated = execute_job(migrate_job, runner, args.wait_timeout, record_dir)
    except (OneoffUnknown, ValueError) as error:
        return conclude_migrate290_job(
            error, files, owner_source, tls_env, runner,
            args.wait_timeout, record_dir, image, restore,
        )
    try:
        follow = planned_jobs(
            'readonly290', image, files=files,
            owner_source=owner_source, tls_env=tls_env,
        )[0]
        after = execute_job(
            follow, runner, args.wait_timeout, str(Path(record_dir) / 'after-migrate'),
        )['evaluation']
    except ValueError as error:
        emit_unknown(OneoffUnknown('readonly290-after-migrate-unconfirmed', {
            'cause': redact(str(error)),
        }))
        return EXIT_UNKNOWN
    log_event('oneoff.290.readonly', {**readonly290_summary(after), 'afterMigrate': True})
    if not migrate290_verified(after):
        emit_unknown(OneoffUnknown('290-unverified-after-migrate'))
        return EXIT_UNKNOWN
    log_event('oneoff.290.migrate_completed', {
        'requiredRole': REQUIRED_ROLE,
        'jobExit': migrated['evaluation']['jobExit'],
        'machineExit': migrated['exit'],
        'verified': True,
        'checksum290': SCHOOLS_MIGRATION_CHECKSUM,
        'restorePoint': restore['name'],
        'restorePointId': restore['id'],
        'recordDir': record_dir,
        'switchImage': False,
    })
    return EXIT_OK


def run_migrate287289(args, image, jobs, files, owner_source, tls_env, runner, record_dir):
    require_probe_record(record_dir, image)
    readonly_job, preflight_job, migrate_job = jobs
    before = execute_job(readonly_job, runner, args.wait_timeout, record_dir)['evaluation']
    log_event('oneoff.287289.readonly', {**readonly290_summary(before), 'afterMigrate': False})
    refusals = migrate287289_refusals(before)
    if refusals:
        log_event('oneoff.287289.migrate_refused', {
            'reasons': refusals,
            'pending': list(before.get('pending') or []),
            'unexpected': list(before.get('unexpected') or []),
            'checksumDrift': list(before.get('checksumDrift') or []),
            'restorePointCreated': False,
        })
        return EXIT_FAILED
    restore = create_restore_point_287289(runner, record_dir)
    preflight = execute_job(preflight_job, runner, args.wait_timeout, record_dir)
    log_event('oneoff.287289.timeout_preflight', {
        'jobExit': preflight['evaluation']['jobExit'],
        'verified': preflight['evaluation']['verified'],
        'preflightOk': preflight['evaluation']['preflightOk'],
        'machineExit': preflight['exit'],
    })
    try:
        migrated = execute_job(migrate_job, runner, args.wait_timeout, record_dir)
    except (OneoffUnknown, ValueError) as error:
        return conclude_migrate290_job(
            error, files, owner_source, tls_env, runner,
            args.wait_timeout, record_dir, image, restore,
        )
    try:
        follow = planned_jobs(
            'readonly290', image, files=files,
            owner_source=owner_source, tls_env=tls_env,
        )[0]
        after = execute_job(
            follow, runner, args.wait_timeout, str(Path(record_dir) / 'after-migrate'),
        )['evaluation']
    except ValueError as error:
        emit_unknown(OneoffUnknown('readonly290-after-migrate-unconfirmed', {
            'cause': redact(str(error)),
        }))
        return EXIT_UNKNOWN
    log_event('oneoff.287289.readonly', {**readonly290_summary(after), 'afterMigrate': True})
    if not migrate287289_verified(after):
        emit_unknown(OneoffUnknown('287289-unverified-after-migrate'))
        return EXIT_UNKNOWN
    m287 = after.get('migration287') or {}
    m289 = after.get('migration289') or {}
    log_event('oneoff.287289.migrate_completed', {
        'requiredRole': REQUIRED_ROLE,
        'jobExit': migrated['evaluation']['jobExit'],
        'machineExit': migrated['exit'],
        'verified': True,
        'checksum287': m287.get('checksum'),
        'checksum289': m289.get('checksum'),
        'imageChecksum287': m287.get('imageChecksum'),
        'imageChecksum289': m289.get('imageChecksum'),
        'restorePoint': restore['name'],
        'restorePointId': restore['id'],
        'recordDir': record_dir,
        'switchImage': False,
    })
    return EXIT_OK


def default_runner(argv):
    env = {key: value for key, value in os.environ.items()
           if key not in {'DATABASE_URL', 'MIGRATION_DATABASE_URL', 'NEON_API_KEY'}}
    return subprocess.run(argv, capture_output=True, text=True, env=env)


def default_record_dir(explicit):
    if explicit:
        return Path(explicit)
    return Path('/tmp') / f'nuni-288-records-{stamp()}'


def main(argv=None, runner=default_runner, env=None):
    env = os.environ if env is None else env
    args = parse_args(argv)
    try:
        image = default_image(args.mode, args.image)
        files = owner_files(args)
        if args.mode == 'probe-root':
            if files['url'] is not None or files['token'] is not None or files['request'] is not None:
                raise ValueError('probe-root-must-not-include-secrets')
            owner_source = None
            files = {'url': None, 'token': None, 'request': None}
        else:
            owner_source = validate_owner_files(args.mode, files, env=env)
        tls_env = {TLS_MODE_KEY: REQUIRED_TLS_MODE}
        if not args.dry_run:
            tls_env = load_serving_tls_env(runner)
        jobs = planned_jobs(
            args.mode, image, args.name, files, owner_source=owner_source, tls_env=tls_env,
        )
        record_dir = str(default_record_dir(args.record_dir))
        if args.dry_run:
            print_plan(jobs, owner_source=owner_source, record_dir=record_dir)
            dry = {
                'mode': args.mode,
                'jobs': [job['mode'] for job in jobs],
                'migrateGated': args.mode in MIGRATE_MODES,
                'probeRequired': args.mode in MIGRATE_MODES,
                'ownerSource': owner_source,
                'waitIsNotSuccess': True,
            }
            if args.mode == 'migrate290':
                name = restore_point_290_name()
                dry['restorePointFirst'] = True
                dry['restorePoint'] = name
                dry['restorePointArgv'] = neonctl_restore_point_290_argv(name)
                dry['readonlyAfterMigrate'] = True
                dry['expectedChecksum290'] = SCHOOLS_MIGRATION_CHECKSUM
            if args.mode == 'migrate287289':
                name = restore_point_287289_name()
                dry['restorePointFirst'] = True
                dry['restorePoint'] = name
                dry['restorePointArgv'] = neonctl_restore_point_290_argv(name)
                dry['restorePointListArgv'] = neonctl_branches_list_argv()
                dry['restorePointReuseIfPresent'] = RESTORE_POINT_287289_EXISTING
                dry['readonlyAfterMigrate'] = True
                dry['expectedPending'] = list(PENDING_287_289)
            log_event('oneoff.288.dry_run', dry)
            return EXIT_OK
        if args.mode == 'migrate287289':
            return run_migrate287289(
                args, image, jobs, files, owner_source, tls_env, runner, record_dir,
            )
        if args.mode == 'migrate290':
            return run_migrate290(
                args, image, jobs, files, owner_source, tls_env, runner, record_dir,
            )
        if args.mode == 'migrate':
            require_probe_record(record_dir, image)
            precheck_job, readonly_job, preflight_job, migrate_job = jobs
            precheck = execute_job(precheck_job, runner, args.wait_timeout, record_dir)
            precheck_report = precheck['evaluation']
            log_event('oneoff.288.precheck', precheck_report)
            readonly = execute_job(readonly_job, runner, args.wait_timeout, record_dir)
            readonly_report = readonly['evaluation']
            log_event('oneoff.288.readonly', {
                'registered': readonly_report['registered'],
                'checksum': readonly_report['checksum'],
                'matchesExpected': readonly_report['matchesExpected'],
                'expectedChecksum': MIGRATION_CHECKSUM,
            })
            if not migrate_allowed(precheck_report, readonly_report):
                log_event('oneoff.288.migrate_refused', {
                    'reason': 'precheck-or-registered',
                    'duplicateAccounts': precheck_report['duplicateAccounts'],
                    'registered': readonly_report['registered'],
                })
                return EXIT_FAILED
            preflight = execute_job(preflight_job, runner, args.wait_timeout, record_dir)
            log_event('oneoff.288.timeout_preflight', {
                'jobExit': preflight['evaluation']['jobExit'],
                'verified': preflight['evaluation']['verified'],
                'preflightOk': preflight['evaluation']['preflightOk'],
                'machineExit': preflight['exit'],
            })
            try:
                migrated = execute_job(migrate_job, runner, args.wait_timeout, record_dir)
            except (OneoffUnknown, ValueError) as error:
                return conclude_migrate_job(
                    error, files, owner_source, tls_env, runner,
                    args.wait_timeout, record_dir,
                )
            log_event('oneoff.288.migrate_completed', {
                'requiredRole': REQUIRED_ROLE,
                'jobExit': migrated['evaluation']['jobExit'],
                'machineExit': migrated['exit'],
                'recordDir': record_dir,
            })
            return EXIT_OK
        result = execute_job(jobs[0], runner, args.wait_timeout, record_dir)
        if args.mode == 'precheck':
            report = result['evaluation']
            log_event('oneoff.288.precheck', report)
            return EXIT_OK if report['duplicateAccounts'] == 0 else EXIT_FAILED
        if args.mode == 'readonly290':
            report = result['evaluation']
            refusals = migrate290_refusals(report)
            log_event('oneoff.290.readonly', {
                **readonly290_summary(report),
                'gateOpen': not refusals,
                'refusals': refusals,
            })
            return EXIT_OK
        if args.mode == 'readonly':
            report = result['evaluation']
            log_event('oneoff.288.readonly', {
                'registered': report['registered'],
                'checksum': report['checksum'],
                'matchesExpected': report['matchesExpected'],
                'expectedChecksum': MIGRATION_CHECKSUM,
            })
            return EXIT_OK
        if args.mode == 'timeout-preflight':
            log_event('oneoff.288.timeout_preflight', {
                'jobExit': result['evaluation']['jobExit'],
                'verified': result['evaluation']['verified'],
                'preflightOk': result['evaluation']['preflightOk'],
                'machineExit': result['exit'],
                'recordDir': record_dir,
            })
            return EXIT_OK
        if args.mode == 'probe-root':
            write_probe_record(record_dir, image, result['evaluation'])
            log_event('oneoff.288.probe_root_completed', {
                'uid': result['evaluation']['uid'],
                'gid': result['evaluation']['gid'],
                'droppedUid': result['evaluation']['droppedUid'],
                'droppedGid': result['evaluation']['droppedGid'],
                'droppedGroups': result['evaluation']['droppedGroups'],
                'digest': image_digest(image),
                'machineExit': result['exit'],
                'recordDir': record_dir,
            })
            return EXIT_OK
        log_event('oneoff.288.grantsB_completed', {
            'confirm': GRANTS_CONFIRM,
            'machineExit': result['exit'],
            'recordDir': record_dir,
        })
        return EXIT_OK
    except OneoffUnknown as error:
        emit_unknown(error)
        return EXIT_UNKNOWN
    except ValueError as error:
        emit_failed(error)
        return EXIT_FAILED


if __name__ == '__main__':
    sys.exit(main())
