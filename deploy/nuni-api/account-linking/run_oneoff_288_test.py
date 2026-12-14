import contextlib
from datetime import datetime, timedelta, timezone
import importlib.util
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
import unittest.mock

HERE = Path(__file__).resolve().parent
SQL_SHA256 = 'ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a'
OWNER_URI = 'postgresql://neondb_owner:placeholder@ep-direct.neon.tech/nuni_database'


def load():
    spec = importlib.util.spec_from_file_location('run_oneoff_288', HERE / 'run_oneoff_288.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


oneoff = load()


SERVING_ID = '857656ef1e7798'
DO_NOT_TOUCH_ID = '8303d0c7191918'


def flyctl_v04118_unknown_json_flag():
    return "Error: unknown flag: --json\n"


def flyctl_v04118_exit_event(exit_code, timestamp=1734000000000):
    payload = {
        'oom_killed': False,
        'requested_stop': False,
        'restarting': False,
        'exited_at': '2026-12-12T18:40:00Z',
    }
    if exit_code != 0:
        payload['exit_code'] = exit_code
    return {
        'type': 'exit',
        'status': 'stopped',
        'source': 'flyd',
        'timestamp': timestamp,
        'request': {'exit_event': payload, 'restart_count': 0},
    }


def flyctl_v04118_list_json(machine_id, exit_code=0, extra=None, state='stopped',
                            include_state=True):
    start_event = {
        'type': 'start',
        'status': 'started',
        'source': 'flyd',
        'timestamp': 1733999940000,
    }
    events = [start_event]
    if state in ('stopped', 'destroyed'):
        events = [flyctl_v04118_exit_event(exit_code, 1734000000000), start_event]
    oneoff = {
        'id': machine_id,
        'name': 'nuni-288-precheck-20261212T104000Z',
        'region': 'nrt',
        'instance_id': '01KFLYONEOFFINSTANCE',
        'private_ip': 'fdaa:0:1:a7b:1:2:3:4',
        'created_at': '2026-12-12T10:39:50Z',
        'updated_at': '2026-12-12T10:40:00Z',
        'events': events,
        'config': {'init': {'cmd': ['node', '/opt/release/inject-owner-url.mjs']}, 'restart': {'policy': 'no'}},
    }
    if include_state:
        oneoff['state'] = state
    serving = {
        'id': SERVING_ID,
        'name': 'nuni-api',
        'state': 'started',
        'region': 'nrt',
        'events': [{'type': 'start', 'status': 'started', 'source': 'flyd', 'timestamp': 1700000000000}],
    }
    parked = {
        'id': DO_NOT_TOUCH_ID,
        'name': 'nuni-api-parked',
        'state': 'stopped',
        'region': 'nrt',
        'events': [flyctl_v04118_exit_event(1, 1600000000000)],
    }
    rows = [oneoff, serving, parked]
    if extra:
        rows.extend(extra)
    return json.dumps(rows)


def flyctl_v04118_status_table(machine_id, exit_code=0):
    return (
        f'Machine ID: {machine_id}\n'
        'Version: 01\n'
        'State: stopped\n'
        'HostStatus: ok\n'
        '\n'
        f'Event Logs\n'
        f'stopped  exit   flyd  2026-12-12T10:40:00.000Z  '
        f'exit_code={exit_code},oom_killed=false,requested_stop=false\n'
        'started  start  flyd  2026-12-12T10:39:50.000Z  \n'
    )


def flyctl_v04118_log_line(machine_id, payload, timestamp='2026-12-12T10:54:52Z'):
    body = json.dumps(payload, separators=(',', ':'))
    faint, green, blue, reset = '\x1b[2m', '\x1b[32m', '\x1b[34m', '\x1b[0m'
    return (
        f'{faint}{timestamp}{reset} app[{machine_id}] {green}nrt{reset} '
        f'[{blue}info{reset}]{body}'
    )


def flyctl_v04118_log_json(machine_id, payload, timestamp='2026-12-12T10:54:52Z'):
    return json.dumps({
        'level': 'info',
        'instance': machine_id,
        'region': 'nrt',
        'timestamp': timestamp,
        'message': json.dumps(payload, separators=(',', ':')),
        'meta': {'instance': machine_id, 'Event': {'Provider': 'app'}},
    }, separators=(',', ':'))


def flyctl_v04118_log_json_pretty(machine_id, payload, timestamp='2026-12-12T10:54:52Z'):
    record = {
        'timestamp': timestamp,
        'message': json.dumps(payload, separators=(',', ':')),
        'level': 'info',
        'instance': machine_id,
        'region': 'nrt',
        'meta': {
            'Instance': machine_id,
            'Region': 'nrt',
            'Event': {'Provider': 'app'},
            'HTTP': {
                'Request': {'ID': '', 'Method': '', 'Version': ''},
                'Response': {'status_code': 0},
            },
            'Error': {'Code': 0, 'Message': ''},
            'URL': {'Full': ''},
        },
    }
    return json.dumps(record, indent=1, ensure_ascii=False)


def wrap_logs_for_flyctl(text, machine_id, json_output=False):
    lines = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        payload = None
        if stripped.startswith('{'):
            try:
                parsed = json.loads(stripped)
            except json.JSONDecodeError:
                parsed = None
            if isinstance(parsed, dict) and parsed.get('event'):
                payload = parsed
        if payload is None:
            lines.append(line)
            continue
        rendered = (
            flyctl_v04118_log_json_pretty(machine_id, payload)
            if json_output else flyctl_v04118_log_line(machine_id, payload)
        )
        lines.append(rendered)
    return '\n'.join(lines) + ('\n' if lines else '')


def paged_log_entries(text):
    base = datetime(2026, 12, 12, 14, 22, 44, tzinfo=timezone.utc)
    entries = []
    index = 0
    for line in text.splitlines():
        if not line.strip():
            continue
        stamp = (base + timedelta(seconds=index)).strftime('%Y-%m-%dT%H:%M:%SZ')
        entries.append((stamp, line))
        index += 1
    return entries


def wrap_paged_logs_for_flyctl(text, machine_id, json_output=False, since=None, page_size=100,
                               stamps=None):
    if stamps is None:
        entries = paged_log_entries(text)
    else:
        lines = [line for line in text.splitlines() if line.strip()]
        entries = list(zip(stamps, lines))
    if since:
        entries = [entry for entry in entries if entry[0] >= since]
    page = entries[:page_size]
    chunks = []
    for stamp, line in page:
        stripped = line.strip()
        payload = None
        if stripped.startswith('{'):
            try:
                parsed = json.loads(stripped)
            except json.JSONDecodeError:
                parsed = None
            if isinstance(parsed, dict) and parsed.get('event'):
                payload = parsed
        if payload is None:
            chunks.append(flyctl_v04118_text_log_line(machine_id, stripped, timestamp=stamp)
                          if 'app[' not in stripped else line)
            continue
        rendered = (
            flyctl_v04118_log_json_pretty(machine_id, payload, timestamp=stamp)
            if json_output else flyctl_v04118_log_line(machine_id, payload, timestamp=stamp)
        )
        chunks.append(rendered)
    return '\n'.join(chunks) + ('\n' if chunks else '')


def flyctl_v04118_status_display_config(machine_id):
    return json.dumps({
        'init': {'cmd': ['node', '/opt/release/inject-owner-url.mjs']},
        'restart': {'policy': 'no'},
        'guest': {'cpu_kind': 'shared', 'cpus': 1, 'memory_mb': 256},
        'metadata': {'fly_machine_id': machine_id},
    }, indent=1) + '\n'


def flyctl_v04118_text_log_line(machine_id, message, timestamp='2026-12-12T10:54:52Z'):
    faint, green, blue, reset = '\x1b[2m', '\x1b[32m', '\x1b[34m', '\x1b[0m'
    return (
        f'{faint}{timestamp}{reset} app[{machine_id}] {green}nrt{reset} '
        f'[{blue}info{reset}]{message}'
    )


def prefix_text_logs(text, machine_id):
    lines = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        if 'app[' in stripped or 'runner[' in stripped or stripped.startswith('{'):
            lines.append(line)
            continue
        lines.append(flyctl_v04118_text_log_line(machine_id, stripped))
    return '\n'.join(lines) + ('\n' if lines else '')


def probe_identity_logs(root_uid=0, root_gid=0, dropped_uid=1000, dropped_gid=1000,
                        dropped_groups='', root_groups='0'):
    return (
        f'probe.root uid={root_uid} gid={root_gid} groups={root_groups} getgroups={root_groups}\n'
        f'probe.dropped uid={dropped_uid} gid={dropped_gid} groups={dropped_groups} '
        f'getgroups={dropped_groups.replace(",", " ")}\n'
    )


PROBE_ROOT_OK_LOGS = (
    probe_identity_logs()
    + 'Main child exited normally with code: 0\n'
)

TIMEOUT_PREFLIGHT_OK_LOGS = (
    json.dumps({'event': 'migration.288.owner_verified', 'role': 'neondb_owner'}) + '\n'
    + json.dumps({
        'event': 'migration.session_timeouts_verified',
        'settings': [
            {'name': 'idle_in_transaction_session_timeout', 'setting': '90000', 'unit': 'ms'},
            {'name': 'lock_timeout', 'setting': '5000', 'unit': 'ms'},
            {'name': 'statement_timeout', 'setting': '60000', 'unit': 'ms'},
        ],
    }) + '\n'
    + json.dumps({'event': 'migration.session_timeouts_preflight_ok', 'rolledBack': True}) + '\n'
    + json.dumps({'event': 'migration.job.exit', 'code': 0}) + '\n'
)

MIGRATE_COMPLETED_EVENT = {'event': 'database.migrate.completed'}
MIGRATE_JOB_OK_EVENT = {'event': 'migration.job.exit', 'code': 0}


def migrate_success_logs():
    return (
        json.dumps(MIGRATE_COMPLETED_EVENT) + '\n'
        + json.dumps(MIGRATE_JOB_OK_EVENT) + '\n'
    )


def migrate_sequence_logs(migrate_log=None):
    return {
        'precheck': json.dumps({'event': 'grants.precheck_completed', 'duplicateAccounts': 0}) + '\n',
        'readonly': json.dumps({
            'event': 'migration.288.readonly_completed',
            'registered': False,
            'checksum': None,
            'matchesExpected': False,
        }) + '\n',
        'timeout-preflight': TIMEOUT_PREFLIGHT_OK_LOGS,
        'migrate': migrate_success_logs() if migrate_log is None else migrate_log,
    }


def fly_run_name(call):
    if '--name' not in call:
        return ''
    return call[call.index('--name') + 1]


def is_machine_run(call, mode):
    if call[:3] != ['fly', 'machine', 'run']:
        return False
    name = fly_run_name(call)
    if mode == 'migrate':
        return 'migrate' in name and 'timeout-preflight' not in name
    return mode in name


class FakeFly:
    def __init__(
        self, logs_by_mode, exit_code=0, wait_ok=True, status_payload=None, list_payload=None,
        destroyed_before_wait=False, started_polls=0, log_page_size=100, log_stamps=None,
        list_state=None, omit_from_list=None, list_unreadable=None,
        raise_on_list=None, raise_on_logs=None, raise_on_status=None,
    ):
        self.logs_by_mode = logs_by_mode
        self.exit_code = exit_code
        self.wait_ok = wait_ok
        self.status_payload = status_payload
        self.list_payload = list_payload
        self.destroyed_before_wait = destroyed_before_wait
        self.started_polls = started_polls
        self.log_page_size = log_page_size
        self.log_stamps = log_stamps
        self.list_state = list_state
        self.omit_from_list = omit_from_list
        self.list_unreadable = list_unreadable
        self.raise_on_list = raise_on_list
        self.raise_on_logs = raise_on_logs
        self.raise_on_status = raise_on_status
        self.calls = []
        self._next_id = 0
        self._last_machine = None
        self._started_seen = {}
        self._mode_run_count = {}
        self._logs_by_machine = {}
        self._mode_by_machine = {}

    def _started_limit(self, mode):
        if isinstance(self.started_polls, dict):
            return self.started_polls.get(mode, 0)
        return self.started_polls

    def _take_logs(self, mode):
        raw = self.logs_by_mode[mode]
        if isinstance(raw, list):
            idx = self._mode_run_count.get(mode, 0)
            self._mode_run_count[mode] = idx + 1
            return raw[idx] if idx < len(raw) else raw[-1]
        return raw

    def _stamps_for_mode(self, mode):
        if isinstance(self.log_stamps, dict):
            return self.log_stamps.get(mode)
        return self.log_stamps

    def _exit_for_mode(self, mode):
        if isinstance(self.exit_code, dict):
            return self.exit_code.get(mode, 0)
        return self.exit_code

    def _flag_for_mode(self, mapping, mode):
        if mapping is None:
            return False
        if isinstance(mapping, dict):
            return bool(mapping.get(mode))
        if isinstance(mapping, (set, frozenset, tuple, list)):
            return mode in mapping
        return bool(mapping)

    def _forced_list_state(self, mode):
        if isinstance(self.list_state, dict):
            if mode not in self.list_state:
                return Ellipsis
            return self.list_state[mode]
        if self.list_state is None:
            return Ellipsis
        return self.list_state

    def _raise_if_mapped(self, mapping, mode, default_reason):
        if not self._flag_for_mode(mapping, mode):
            return
        reason = default_reason
        if isinstance(mapping, dict):
            value = mapping.get(mode)
            if isinstance(value, str) and value:
                reason = value
        raise ValueError(reason)

    def _mode_from_last_run(self):
        mode = 'precheck'
        for call in reversed(self.calls):
            if call[:3] == ['fly', 'machine', 'run']:
                name = call[call.index('--name') + 1]
                if 'precheck' in name:
                    mode = 'precheck'
                elif 'readonly' in name:
                    mode = 'readonly'
                elif 'grants' in name:
                    mode = 'grantsB'
                elif 'probe' in name:
                    mode = 'probe-root'
                elif 'timeout-preflight' in name:
                    mode = 'timeout-preflight'
                else:
                    mode = 'migrate'
                break
        return mode

    def __call__(self, argv):
        self.calls.append(list(argv))
        if argv[:3] == ['fly', 'machine', 'run']:
            self._next_id += 1
            machine = f'{self._next_id:014x}'
            self._last_machine = machine
            name = fly_run_name(argv)
            if 'precheck' in name:
                mode = 'precheck'
            elif 'readonly' in name:
                mode = 'readonly'
            elif 'grants' in name:
                mode = 'grantsB'
            elif 'probe' in name:
                mode = 'probe-root'
            elif 'timeout-preflight' in name:
                mode = 'timeout-preflight'
            else:
                mode = 'migrate'
            self._mode_by_machine[machine] = mode
            self._logs_by_machine[machine] = self._take_logs(mode)
            return SimpleNamespace(returncode=0, stdout=f'Machine {machine} started\n', stderr='')
        if argv[:3] == ['fly', 'machine', 'wait']:
            machine = argv[3] if len(argv) > 3 else self._last_machine
            mode = self._mode_by_machine.get(machine) or self._mode_from_last_run()
            if self.destroyed_before_wait or self._flag_for_mode(self.omit_from_list, mode):
                return SimpleNamespace(
                    returncode=1, stdout='',
                    stderr='Error: could not wait for machine: not found\n')
            return SimpleNamespace(returncode=0 if self.wait_ok else 1, stdout='', stderr='')
        if argv[:3] in (['fly', 'machines', 'list'], ['fly', 'machine', 'list']):
            if self.destroyed_before_wait:
                gone = json.dumps([
                    {
                        'id': SERVING_ID, 'name': 'nuni-api', 'state': 'started', 'region': 'nrt',
                        'events': [{'type': 'start', 'status': 'started', 'source': 'flyd',
                                    'timestamp': 1700000000000}],
                    },
                    {
                        'id': DO_NOT_TOUCH_ID, 'name': 'nuni-api-parked', 'state': 'stopped',
                        'region': 'nrt',
                        'events': [flyctl_v04118_exit_event(1, 1600000000000)],
                    },
                ])
                return SimpleNamespace(returncode=0, stdout=gone, stderr='')
            if self.list_payload is not None:
                return SimpleNamespace(returncode=0, stdout=self.list_payload, stderr='')
            machine = self._last_machine or f'{self._next_id:014x}'
            mode = self._mode_by_machine.get(machine) or self._mode_from_last_run()
            self._raise_if_mapped(self.raise_on_list, mode, 'list-api-failed')
            if self._flag_for_mode(self.list_unreadable, mode):
                return SimpleNamespace(
                    returncode=1, stdout='',
                    stderr='Error: failed to list machines\n')
            if self._flag_for_mode(self.omit_from_list, mode):
                gone = json.dumps([
                    {
                        'id': SERVING_ID, 'name': 'nuni-api', 'state': 'started', 'region': 'nrt',
                        'events': [{'type': 'start', 'status': 'started', 'source': 'flyd',
                                    'timestamp': 1700000000000}],
                    },
                    {
                        'id': DO_NOT_TOUCH_ID, 'name': 'nuni-api-parked', 'state': 'stopped',
                        'region': 'nrt',
                        'events': [flyctl_v04118_exit_event(1, 1600000000000)],
                    },
                ])
                return SimpleNamespace(returncode=0, stdout=gone, stderr='')
            forced = self._forced_list_state(mode)
            include_state = True
            if forced is Ellipsis:
                state = 'stopped'
                if machine in self._mode_by_machine or self._last_machine is not None:
                    seen = self._started_seen.get(mode, 0)
                    if seen < self._started_limit(mode):
                        self._started_seen[mode] = seen + 1
                        state = 'started'
            elif forced is None:
                state = 'started'
                include_state = False
            else:
                state = forced
            return SimpleNamespace(
                returncode=0,
                stdout=flyctl_v04118_list_json(
                    machine, self._exit_for_mode(mode), state=state,
                    include_state=include_state),
                stderr='',
            )
        if argv[:3] == ['fly', 'machine', 'status']:
            if '--json' in argv:
                return SimpleNamespace(
                    returncode=1, stdout='', stderr=flyctl_v04118_unknown_json_flag())
            machine = argv[3] if len(argv) > 3 else (self._last_machine or '0' * 14)
            mode = self._mode_by_machine.get(machine) or self._mode_from_last_run()
            self._raise_if_mapped(self.raise_on_status, mode, 'status-read-failed')
            if self.destroyed_before_wait or self._flag_for_mode(self.omit_from_list, mode):
                return SimpleNamespace(
                    returncode=1, stdout='', stderr='Error: machine could not be found\n')
            if self.status_payload is not None:
                return SimpleNamespace(returncode=0, stdout=self.status_payload, stderr='')
            return SimpleNamespace(
                returncode=0,
                stdout=flyctl_v04118_status_table(
                    machine, self._exit_for_mode(mode)),
                stderr='',
            )
        if argv[:2] == ['fly', 'logs']:
            machine = argv[argv.index('--machine') + 1] if '--machine' in argv else self._last_machine
            mode = self._mode_by_machine.get(machine) or self._mode_from_last_run()
            self._raise_if_mapped(self.raise_on_logs, mode, 'log-read-failed')
            raw = self._logs_by_machine.get(machine)
            if raw is None:
                raw = self._take_logs(mode)
            if self.destroyed_before_wait or self._flag_for_mode(self.omit_from_list, mode):
                raw = prefix_text_logs(raw, machine)
            since = argv[argv.index('--since') + 1] if '--since' in argv else None
            stdout = wrap_paged_logs_for_flyctl(
                raw, machine, json_output='--json' in argv, since=since,
                page_size=self.log_page_size, stamps=self._stamps_for_mode(mode))
            return SimpleNamespace(returncode=0, stdout=stdout, stderr='')
        if argv[:3] == ['fly', 'machine', 'destroy']:
            return SimpleNamespace(returncode=0, stdout='', stderr='')
        return SimpleNamespace(returncode=1, stdout='', stderr='unexpected')


class Oneoff288Tests(unittest.TestCase):
    def capture(self, argv, runner=None, env=None):
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            code = oneoff.main(
                argv,
                runner=runner or (lambda argv: SimpleNamespace(
                    returncode=1, stdout='', stderr='no-runner')),
                env={} if env is None else env,
            )
        return code, buffer.getvalue()

    def events(self, output):
        rows = []
        for line in output.splitlines():
            if line.startswith('{'):
                rows.append(json.loads(line))
        return rows

    def owner_url(self, directory):
        path = Path(directory) / 'owner-url'
        path.write_text(OWNER_URI + '\n')
        path.chmod(0o600)
        return path

    def neon_files(self, directory):
        token = Path(directory) / 'neon.token'
        token.write_text('neon-token-placeholder\n')
        token.chmod(0o600)
        request = Path(directory) / 'neon-owner-request.json'
        request.write_text(json.dumps({
            'projectId': 'proj',
            'branchId': 'br-main',
            'databaseName': 'nuni_database',
            'roleName': 'neondb_owner',
        }) + '\n')
        return token, request

    def write_probe(self, record_dir, image, uid=0, gid=0, ok=True,
                    dropped_uid=1000, dropped_gid=1000, dropped_groups=None,
                    include_dropped=True):
        record_dir = Path(record_dir)
        record_dir.mkdir(parents=True, exist_ok=True)
        payload = {
            'ok': ok,
            'image': image,
            'digest': oneoff.image_digest(image),
            'uid': uid,
            'gid': gid,
        }
        if include_dropped:
            payload['droppedUid'] = dropped_uid
            payload['droppedGid'] = dropped_gid
            payload['droppedGroups'] = [] if dropped_groups is None else dropped_groups
        (record_dir / oneoff.PROBE_RECORD_NAME).write_text(json.dumps(payload) + '\n')

    def test_dry_run_precheck_prints_fly_commands_only(self):
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            code, output = self.capture([
                '--mode=precheck', '--dry-run', f'--owner-url-file={owner}',
            ])
        self.assertEqual(code, 0, output)
        self.assertIn('fly', output)
        self.assertIn('machine', output)
        self.assertIn('run', output)
        self.assertIn('--file-local', output)
        self.assertIn('apply-288-grants.mjs', output)
        self.assertIn('inject-owner-url.mjs', output)
        self.assertIn('owner-database-url', output)
        self.assertIn('--precheck', output)
        self.assertIn(f'--confirm={oneoff.GRANTS_CONFIRM}', output)
        self.assertNotIn('placeholder', output)
        events = self.events(output)
        self.assertTrue(any(row.get('event') == 'oneoff.288.dry_run' for row in events))
        self.assertTrue(any(row.get('waitIsNotSuccess') for row in events))
        plan = [row for row in events if row.get('event') == 'oneoff.288.plan'][0]
        self.assertEqual(plan['ownerSource'], 'file')
        self.assertEqual(plan['init'][1], '/opt/release/inject-owner-url.mjs')
        self.assertEqual(plan['status'], ['fly', 'machines', 'list', '-a', oneoff.APP, '--json'])
        self.assertNotIn('--json', ' '.join(plan['wait']))

    def test_dry_run_readonly_reports_expected_checksum(self):
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            code, output = self.capture([
                '--mode=readonly', '--dry-run', f'--owner-url-file={owner}',
            ])
        self.assertEqual(code, 0, output)
        self.assertIn('readonly-288.mjs', output)
        self.assertIn('inject-owner-url.mjs', output)
        self.assertIn(SQL_SHA256, output)
        self.assertIn('ee03d488', output)
        self.assertIn(oneoff.PRODUCTION_IMAGE, output)

    def test_dry_run_migrate_requires_owner_credential_and_candidate_image(self):
        code, output = self.capture(['--mode=migrate', '--dry-run'])
        self.assertEqual(code, 1)
        self.assertIn('migrate-image-required', output)

        image = 'registry.fly.io/nuni-api@sha256:' + 'ab' * 32
        code, output = self.capture(['--mode=migrate', '--dry-run', f'--image={image}'])
        self.assertEqual(code, 1)
        self.assertIn('owner-credential-required', output)

        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            code, output = self.capture([
                '--mode=migrate', '--dry-run', f'--image={image}', f'--owner-url-file={owner}',
            ])
        self.assertEqual(code, 0, output)
        self.assertIn('precheck', output)
        self.assertIn('readonly', output)
        self.assertIn('fly-migrate-288.mjs', output)
        self.assertIn('launch-288-migrate.mjs', output)
        self.assertIn('inject-owner-url.mjs', output)
        self.assertNotIn('/opt/release/inject-owner-url.mjs', json.dumps(
            [row.get('init') for row in self.events(output) if row.get('mode') == 'migrate']))
        self.assertIn('verify-288-owner.mjs', output)
        self.assertIn('verify-migration-session.mjs', output)
        self.assertIn('/app/apps/api/dist/migrate.js', Path(HERE / 'fly-migrate-288.mjs').read_text())
        self.assertIn('root-readonly', Path(HERE / 'fly-migrate-288.mjs').read_text())
        self.assertIn('verifier-is-writable', Path(HERE / 'fly-migrate-288.mjs').read_text())
        self.assertIn(oneoff.REQUIRED_ROLE, output)
        self.assertIn(oneoff.FORBIDDEN_ROLE, output)
        self.assertIn(image, output)
        self.assertIn('owner-database-url', output)
        self.assertNotIn('placeholder', output)
        self.assertNotIn(OWNER_URI, output)
        plan_modes = [row['mode'] for row in self.events(output) if row.get('event') == 'oneoff.288.plan']
        self.assertEqual(plan_modes, ['precheck', 'readonly', 'timeout-preflight', 'migrate'])
        plans = [row for row in self.events(output) if row.get('event') == 'oneoff.288.plan']
        for plan in plans:
            self.assertEqual(plan['ownerSource'], 'file')
            if plan['mode'] in ('migrate', 'timeout-preflight'):
                expected_init = [
                    'node',
                    '/opt/release/launch-288-migrate.mjs',
                    '/opt/release/fly-migrate-288.mjs',
                ]
                if plan['mode'] == 'timeout-preflight':
                    expected_init.append('--timeout-preflight')
                self.assertEqual(plan['init'], expected_init)
                self.assertEqual(plan['initExec'], plan['init'])
                self.assertEqual(plan['processExec'], plan['init'])
                self.assertEqual(plan['initCmd'], [])
                self.assertEqual(plan['initEntrypoint'], [])
                self.assertEqual(plan['processUser'], 'root')
                self.assertEqual(plan['processCount'], 1)
            else:
                self.assertEqual(plan['init'][1], '/opt/release/inject-owner-url.mjs')
                self.assertIsNone(plan.get('processUser'))
                self.assertEqual(plan.get('processCount'), 0)
        migrate_plan = [row for row in plans if row.get('mode') == 'migrate'][0]
        self.assertTrue(migrate_plan['waitIsNotSuccess'])

    def test_dry_run_grants_b_uses_section_b_confirm_token_and_owner_inject(self):
        with tempfile.TemporaryDirectory() as directory:
            token, request = self.neon_files(directory)
            code, output = self.capture([
                '--mode=grantsB', '--dry-run',
                f'--neon-token-file={token}', f'--neon-owner-request={request}',
            ])
        self.assertEqual(code, 0, output)
        self.assertIn('--section=B', output)
        self.assertIn(f'--confirm={oneoff.GRANTS_CONFIRM}', output)
        self.assertIn('288_runtime_grants.review-only.sql', output)
        self.assertIn('inject-owner-url.mjs', output)
        self.assertIn('neon-api-token', output)
        self.assertIn('neon-owner-request.json', output)
        self.assertNotIn('neon-token-placeholder', output)
        grants_plan = [row for row in self.events(output)
                       if row.get('event') == 'oneoff.288.plan'][0]
        self.assertEqual(grants_plan['ownerSource'], 'neon-api')

    def test_dry_run_never_prints_secrets_or_connection_strings(self):
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            code, output = self.capture([
                '--mode=precheck', '--dry-run', f'--owner-url-file={owner}',
            ])
        self.assertEqual(code, 0, output)
        self.assertNotIn('postgresql://', output)
        self.assertNotIn('postgres://', output)
        self.assertNotIn('placeholder', output)
        self.assertNotIn(OWNER_URI, output)
        self.assertNotIn('DATABASE_URL', ''.join(
            json.dumps(row.get('config', {})) for row in self.events(output)))
        env_keys = [row.get('envKeys') for row in self.events(output) if row.get('event') == 'oneoff.288.plan'][0]
        self.assertNotIn('DATABASE_URL', env_keys)
        self.assertNotIn('MIGRATION_DATABASE_URL', env_keys)
        self.assertIn('DATABASE_TLS_MODE', env_keys)
        self.assertEqual(oneoff.machine_env('precheck')['DATABASE_TLS_MODE'], 'verify-full')

    def test_serving_tls_env_hardcodes_verify_full_and_refuses_disable(self):
        self.assertEqual(
            oneoff.serving_tls_env([{'id': SERVING_ID, 'config': {}}]),
            {'DATABASE_TLS_MODE': 'verify-full'},
        )
        self.assertEqual(
            oneoff.serving_tls_env([{
                'id': SERVING_ID,
                'config': {'env': {'DATABASE_TLS_MODE': 'verify-full'}},
            }]),
            {'DATABASE_TLS_MODE': 'verify-full'},
        )
        with self.assertRaisesRegex(ValueError, 'tls-not-enforced'):
            oneoff.serving_tls_env([{
                'id': SERVING_ID,
                'config': {'env': {'DATABASE_TLS_MODE': 'disable'}},
            }])
        with self.assertRaisesRegex(ValueError, 'tls-not-enforced'):
            oneoff.machine_env('migrate', tls_env={'DATABASE_TLS_MODE': 'disable'})
        env = oneoff.machine_env('grantsB')
        self.assertEqual(env['DATABASE_TLS_MODE'], 'verify-full')
        self.assertEqual(oneoff.machine_env('probe-root'), {})

    def test_precheck_and_readonly_require_owner_credentials_and_never_fall_back_to_database_url(self):
        empty = {'url': None, 'token': None, 'request': None}
        self.assertFalse(oneoff.APP_HAS_MIGRATION_DATABASE_URL)
        for mode in ('precheck', 'readonly', 'timeout-preflight', 'migrate', 'grantsB'):
            with self.assertRaisesRegex(ValueError, 'owner-credential-required'):
                oneoff.validate_owner_files(mode, empty, inherited_migration_url=False, env={})
        with self.assertRaisesRegex(ValueError, 'database-url-fallback-forbidden'):
            oneoff.validate_owner_files(
                'precheck', empty, inherited_migration_url=False, env={'DATABASE_URL': OWNER_URI})
        with self.assertRaisesRegex(ValueError, 'owner-credential-required'):
            oneoff.validate_owner_files('migrate', empty, inherited_migration_url=True, env={})
        self.assertEqual(
            oneoff.validate_owner_files('precheck', empty, inherited_migration_url=True, env={}),
            'inherit-migrator',
        )
        self.assertEqual(
            oneoff.validate_owner_files('readonly', empty, inherited_migration_url=True, env={}),
            'inherit-migrator',
        )
        code, output = self.capture(['--mode=precheck', '--dry-run'])
        self.assertEqual(code, 1)
        self.assertIn('owner-credential-required', output)
        code, output = self.capture(['--mode=readonly', '--dry-run'])
        self.assertEqual(code, 1)
        self.assertIn('owner-credential-required', output)
        code, output = self.capture(
            ['--mode=precheck', '--dry-run'], env={'DATABASE_URL': OWNER_URI})
        self.assertEqual(code, 1)
        self.assertIn('database-url-fallback-forbidden', output)
        self.assertNotIn('placeholder', output)
        self.assertNotIn(OWNER_URI, output)
        with tempfile.TemporaryDirectory() as directory:
            token, request = self.neon_files(directory)
            code, output = self.capture([
                '--mode=precheck', '--dry-run',
                f'--neon-token-file={token}', f'--neon-owner-request={request}',
            ])
        self.assertEqual(code, 0, output)
        plan = [row for row in self.events(output) if row.get('event') == 'oneoff.288.plan'][0]
        self.assertEqual(plan['ownerSource'], 'neon-api')
        self.assertIn('inject-owner-url.mjs', output)
        self.assertIn('neon-api-token', output)

    def test_owner_url_file_must_be_0600_and_python_does_not_read_it(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'owner-url'
            path.write_text(OWNER_URI + '\n')
            path.chmod(0o600)
            files = {'url': path, 'token': None, 'request': None}
            reads = []
            original = Path.read_text

            def spy(self, *args, **kwargs):
                reads.append(self)
                return original(self, *args, **kwargs)

            with unittest.mock.patch.object(Path, 'read_text', spy):
                self.assertEqual(
                    oneoff.validate_owner_files('precheck', files, env={}), 'file')
            self.assertEqual(reads, [])
            path.chmod(0o644)
            with self.assertRaisesRegex(ValueError, 'owner-url-file-mode'):
                oneoff.validate_owner_files('precheck', files, env={})
            path.chmod(0o600)
            token = Path(directory) / 'neon.token'
            token.write_text('neon-token-placeholder\n')
            token.chmod(0o644)
            request = Path(directory) / 'neon-owner-request.json'
            request.write_text(json.dumps({
                'projectId': 'proj',
                'branchId': 'br-main',
                'databaseName': 'nuni_database',
                'roleName': 'neondb_owner',
            }))
            with self.assertRaisesRegex(ValueError, 'neon-token-file-mode'):
                oneoff.validate_owner_files(
                    'readonly', {'url': None, 'token': token, 'request': request}, env={})
            token.chmod(0o600)
            self.assertEqual(
                oneoff.validate_owner_files(
                    'readonly', {'url': None, 'token': token, 'request': request}, env={}),
                'neon-api',
            )

    def test_inherit_migrator_skips_inject_when_app_has_secret(self):
        jobs = oneoff.planned_jobs(
            'precheck', oneoff.PRODUCTION_IMAGE, owner_source='inherit-migrator')
        argv = ' '.join(jobs[0]['argv'])
        self.assertNotIn('inject-owner-url.mjs', argv)
        self.assertNotIn('owner-database-url', argv)
        self.assertEqual(jobs[0]['config']['init']['cmd'][1], '/opt/release/apply-288-grants.mjs')

    def test_migrate_oneoff_starts_root_launcher_then_inject(self):
        image = 'registry.fly.io/nuni-api@sha256:' + 'ab' * 32
        jobs = oneoff.planned_jobs(
            'migrate', image, files={'url': Path('/tmp/owner-url'), 'token': None, 'request': None})
        migrate = [job for job in jobs if job['mode'] == 'migrate'][0]
        cmd = [
            'node',
            '/opt/release/launch-288-migrate.mjs',
            '/opt/release/fly-migrate-288.mjs',
        ]
        self.assertEqual(migrate['config']['init']['exec'], cmd)
        self.assertEqual(migrate['config']['init']['cmd'], [])
        self.assertEqual(migrate['config']['init']['entrypoint'], [])
        self.assertEqual(migrate['config']['processes'], [{'user': 'root', 'exec': cmd}])
        self.assertEqual(len(migrate['config']['processes']), 1)
        self.assertEqual(migrate['config']['processes'][0]['exec'], migrate['config']['init']['exec'])
        self.assertEqual(migrate['config']['init']['exec'], oneoff.machine_cmd('migrate'))
        self.assertEqual(migrate['config']['services'], [])
        argv = ' '.join(migrate['argv'])
        self.assertIn('launch-288-migrate.mjs', argv)
        self.assertIn('inject-owner-url.mjs', argv)
        self.assertIn('verify-288-owner.mjs', argv)
        self.assertIn('verify-migration-session.mjs', argv)
        self.assertNotIn('placeholder', argv)
        precheck = [job for job in jobs if job['mode'] == 'precheck'][0]
        self.assertNotIn('processes', precheck['config'])
        self.assertNotIn('exec', precheck['config']['init'])
        self.assertEqual(
            [job['mode'] for job in jobs],
            ['precheck', 'readonly', 'timeout-preflight', 'migrate'],
        )
        preflight = [job for job in jobs if job['mode'] == 'timeout-preflight'][0]
        self.assertEqual(preflight['image'], image)
        self.assertEqual(migrate['image'], image)
        self.assertEqual(precheck['image'], oneoff.PRODUCTION_IMAGE)

    def test_timeout_preflight_uses_same_root_drop_and_verifier_then_rollback(self):
        image = 'registry.fly.io/nuni-api@sha256:' + 'ab' * 32
        files = {'url': Path('/tmp/owner-url'), 'token': None, 'request': None}
        jobs = oneoff.planned_jobs('timeout-preflight', image, files=files)
        job = jobs[0]
        cmd = [
            'node',
            '/opt/release/launch-288-migrate.mjs',
            '/opt/release/fly-migrate-288.mjs',
            '--timeout-preflight',
        ]
        self.assertEqual(job['config']['init']['exec'], cmd)
        self.assertEqual(job['config']['processes'], [{'user': 'root', 'exec': cmd}])
        self.assertEqual(job['config']['env']['DATABASE_STATEMENT_TIMEOUT_MS'], '60000')
        self.assertEqual(job['config']['env']['DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS'], '90000')
        self.assertNotIn('DATABASE_LOCK_TIMEOUT_MS', job['config']['env'])
        argv = ' '.join(job['argv'])
        self.assertIn('timeout-preflight-288.mjs', argv)
        self.assertIn('verify-migration-session.mjs', argv)
        self.assertIn('verify-288-owner.mjs', argv)
        remotes = [remote for remote, _local in oneoff.file_locals('timeout-preflight', files)]
        self.assertIn('/opt/release/timeout-preflight-288.mjs', remotes)
        self.assertEqual(
            oneoff.machine_env('timeout-preflight')['NUNI_288_REQUIRED_ROLE'],
            'neondb_owner',
        )
        with self.assertRaisesRegex(ValueError, 'timeout-preflight-image-required'):
            oneoff.default_image('timeout-preflight', None)

    def test_probe_root_uses_identical_exec_override_without_secrets_or_db_env(self):
        image = 'registry.fly.io/nuni-api@sha256:' + 'ab' * 32
        jobs = oneoff.planned_jobs('probe-root', image)
        job = jobs[0]
        cmd = list(oneoff.PROBE_ROOT_EXEC)
        self.assertEqual(cmd, [
            'node', '/opt/release/launch-288-migrate.mjs', '--probe-root',
        ])
        self.assertEqual(job['config']['init']['exec'], cmd)
        self.assertEqual(job['config']['init']['cmd'], [])
        self.assertEqual(job['config']['init']['entrypoint'], [])
        self.assertEqual(job['config']['processes'], [{
            'user': 'root',
            'exec': cmd,
            'ignore_app_secrets': True,
        }])
        self.assertEqual(len(job['config']['processes']), 1)
        self.assertEqual(job['config']['processes'][0]['exec'], job['config']['init']['exec'])
        self.assertEqual(job['config']['services'], [])
        self.assertEqual(job['config']['env'], {})
        self.assertNotIn('auto_destroy', job['config'])
        argv = ' '.join(job['argv'])
        self.assertIn('--file-local', argv)
        self.assertIn('launch-288-migrate.mjs', argv)
        self.assertNotIn('owner-database-url', argv)
        self.assertNotIn('inject-owner-url.mjs', argv)
        self.assertNotIn('fly-migrate-288.mjs', argv)
        self.assertNotIn('DATABASE_', json.dumps(job['config']))
        self.assertEqual(oneoff.file_locals('probe-root'), [
            ('/opt/release/launch-288-migrate.mjs', HERE / 'launch-288-migrate.mjs'),
        ])
        launcher_src = (HERE / 'launch-288-migrate.mjs').read_text()
        self.assertNotIn("from './inject-owner-url.mjs'", launcher_src)
        self.assertIn("import('./inject-owner-url.mjs')", launcher_src)

    def test_launcher_loads_from_only_the_mode_file_locals(self):
        with tempfile.TemporaryDirectory() as directory:
            secrets = Path(directory) / 'secrets'
            secrets.mkdir()
            owner = self.owner_url(secrets)
            cases = (
                ('probe-root', None),
                ('migrate', {'url': owner, 'token': None, 'request': None}),
            )
            for mode, files in cases:
                dest = Path(directory) / mode
                dest.mkdir()
                remotes = []
                for remote, local in oneoff.file_locals(mode, files):
                    target = dest / str(remote).lstrip('/')
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(local, target)
                    remotes.append(remote)
                if mode == 'probe-root':
                    self.assertEqual(remotes, ['/opt/release/launch-288-migrate.mjs'])
                    self.assertNotIn('/opt/release/inject-owner-url.mjs', remotes)
                    self.assertFalse((dest / 'opt/release/inject-owner-url.mjs').exists())
                else:
                    self.assertIn('/opt/release/launch-288-migrate.mjs', remotes)
                    self.assertIn('/opt/release/inject-owner-url.mjs', remotes)
                    self.assertTrue((dest / 'opt/release/inject-owner-url.mjs').is_file())
                launcher = dest / 'opt/release/launch-288-migrate.mjs'
                self.assertTrue(launcher.is_file(), mode)
                href = launcher.resolve().as_uri()
                loaded = subprocess.run(
                    ['node', '--input-type=module', '-e', f'await import({json.dumps(href)})'],
                    cwd=dest, capture_output=True, text=True,
                )
                blob = loaded.stdout + loaded.stderr
                self.assertEqual(loaded.returncode, 0, blob)
                self.assertNotIn('ERR_MODULE_NOT_FOUND', blob)
                printed = subprocess.run(
                    ['node', str(launcher), '--print-dropped-identity'],
                    cwd=dest, capture_output=True, text=True,
                )
                printed_blob = printed.stdout + printed.stderr
                self.assertNotIn('ERR_MODULE_NOT_FOUND', printed_blob)
                self.assertNotIn('Cannot find module', printed_blob)
                if printed.returncode == 0:
                    self.assertIn('probe.dropped uid=', printed.stdout)
                else:
                    self.assertIn('privilege-drop-failed', printed_blob)

    def test_parse_gone_machine_exit_requires_this_machine_main_child_and_root(self):
        machine = 'aaaaaaaaaaaa01'
        other = SERVING_ID
        root_line = 'probe.root uid=0 gid=0 groups=0 getgroups=0'
        dropped_line = 'probe.dropped uid=1000 gid=1000 groups= getgroups='
        ok = '\n'.join((
            flyctl_v04118_text_log_line(machine, root_line),
            flyctl_v04118_text_log_line(machine, dropped_line),
            flyctl_v04118_text_log_line(machine, 'Main child exited normally with code: 0'),
        )) + '\n'
        self.assertEqual(oneoff.parse_gone_machine_exit('probe-root', ok, machine), 0)
        json_ok = ''.join(
            json.dumps({
                'timestamp': '2026-12-12T10:54:52Z',
                'message': msg,
                'level': 'info',
                'instance': machine,
                'region': 'nrt',
                'meta': {'Instance': machine},
            }, indent=1, ensure_ascii=False) + '\n'
            for msg in (
                root_line,
                dropped_line,
                'Main child exited normally with code: 0',
            )
        )
        self.assertEqual(oneoff.parse_gone_machine_exit('probe-root', json_ok, machine), 0)
        with self.assertRaisesRegex(ValueError, 'probe-root-not-root'):
            oneoff.parse_gone_machine_exit('probe-root', '\n'.join((
                flyctl_v04118_text_log_line(machine, 'probe.root uid=1000 gid=1000 groups=1000 getgroups=1000'),
                flyctl_v04118_text_log_line(machine, dropped_line),
                flyctl_v04118_text_log_line(machine, 'Main child exited normally with code: 0'),
            )) + '\n', machine)
        with self.assertRaisesRegex(ValueError, 'probe-root-drop-failed'):
            oneoff.parse_gone_machine_exit('probe-root', '\n'.join((
                flyctl_v04118_text_log_line(machine, root_line),
                flyctl_v04118_text_log_line(machine, 'probe.dropped uid=0 gid=0 groups=0 getgroups=0'),
                flyctl_v04118_text_log_line(machine, 'Main child exited normally with code: 0'),
            )) + '\n', machine)
        self.assertIsNone(oneoff.parse_gone_machine_exit(
            'probe-root',
            flyctl_v04118_text_log_line(machine, root_line)
            + '\n' + flyctl_v04118_text_log_line(machine, dropped_line) + '\n',
            machine,
        ))
        stolen = '\n'.join((
            flyctl_v04118_text_log_line(other, root_line),
            flyctl_v04118_text_log_line(other, dropped_line),
            flyctl_v04118_text_log_line(other, 'Main child exited normally with code: 0'),
        )) + '\n'
        self.assertIsNone(oneoff.parse_gone_machine_exit('probe-root', stolen, machine))
        for mode in ('precheck', 'readonly', 'timeout-preflight', 'migrate', 'grantsB'):
            self.assertIsNone(oneoff.parse_gone_machine_exit(mode, ok, machine), mode)

    def test_parse_probe_root_logs_requires_root_and_dropped_child(self):
        ok = probe_identity_logs()
        self.assertEqual(oneoff.parse_probe_root_logs(ok), {
            'uid': 0, 'gid': 0, 'droppedUid': 1000, 'droppedGid': 1000, 'droppedGroups': [],
        })
        grouped = probe_identity_logs(dropped_groups='1000')
        self.assertEqual(oneoff.parse_probe_root_logs(grouped)['droppedGroups'], [1000])
        with self.assertRaisesRegex(ValueError, 'probe-root-not-root'):
            oneoff.parse_probe_root_logs(probe_identity_logs(root_uid=1000, root_gid=1000, root_groups='1000'))
        with self.assertRaisesRegex(ValueError, 'probe-root-drop-failed'):
            oneoff.parse_probe_root_logs(probe_identity_logs(dropped_uid=0, dropped_gid=0, dropped_groups='0'))
        with self.assertRaisesRegex(ValueError, 'probe-root-drop-failed'):
            oneoff.parse_probe_root_logs(probe_identity_logs(dropped_groups='0,1000'))
        with self.assertRaisesRegex(ValueError, 'probe-root-unconfirmed'):
            oneoff.parse_probe_root_logs('probe.root uid=0 gid=0 groups=0 getgroups=0\n')
        with self.assertRaisesRegex(ValueError, 'probe-root-unconfirmed'):
            oneoff.parse_probe_root_logs(
                'uid=0(root) gid=0(root) groups=0(root)\n'
                'uid=1000(node) gid=1000(node) groups=1000(node)\ngetgroups=0\n')
        with self.assertRaisesRegex(ValueError, 'probe-root-unconfirmed'):
            oneoff.parse_probe_root_logs('machine started\n')
        oneoff_id = 'aaaaaaaaaaaa01'
        wrapped = (
            flyctl_v04118_log_line(oneoff_id, {'event': 'noise'}) + '\n'
            + flyctl_v04118_text_log_line(oneoff_id, 'probe.root uid=0 gid=0 groups=0 getgroups=0') + '\n'
            + flyctl_v04118_text_log_line(oneoff_id, 'probe.dropped uid=1000 gid=1000 groups= getgroups=') + '\n'
        )
        self.assertEqual(
            oneoff.parse_probe_root_logs(wrapped, machine_id=oneoff_id),
            {'uid': 0, 'gid': 0, 'droppedUid': 1000, 'droppedGid': 1000, 'droppedGroups': []},
        )
        pretty = ''.join(
            json.dumps({
                'timestamp': '2026-12-12T10:54:52Z',
                'message': line.strip(),
                'level': 'info',
                'instance': oneoff_id,
                'region': 'nrt',
                'meta': {'Instance': oneoff_id},
            }, indent=1, ensure_ascii=False) + '\n'
            for line in probe_identity_logs().splitlines() if line.strip()
        )
        self.assertEqual(
            oneoff.parse_probe_root_logs(pretty, machine_id=oneoff_id)['droppedUid'],
            1000,
        )
        with self.assertRaisesRegex(ValueError, 'probe-root-unconfirmed'):
            oneoff.parse_probe_root_logs(
                'notprobe.root uid=0 gid=0 groups=0 getgroups=0\n'
                'notprobe.dropped uid=1000 gid=1000 groups= getgroups=\n')
        with self.assertRaisesRegex(ValueError, 'probe-root-unconfirmed'):
            oneoff.parse_probe_root_logs(
                flyctl_v04118_text_log_line(oneoff_id, 'notprobe.root uid=0 gid=0 groups=0 getgroups=0')
                + '\n' + flyctl_v04118_text_log_line(
                    oneoff_id, 'notprobe.dropped uid=1000 gid=1000 groups= getgroups=')
                + '\n',
                machine_id=oneoff_id,
            )

    def test_dry_run_probe_root_requires_image_and_forbids_owner_files(self):
        code, output = self.capture(['--mode=probe-root', '--dry-run'])
        self.assertEqual(code, 1)
        self.assertIn('probe-root-image-required', output)
        image = 'registry.fly.io/nuni-api@sha256:' + 'ab' * 32
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            code, output = self.capture([
                '--mode=probe-root', '--dry-run', f'--image={image}',
                f'--owner-url-file={owner}',
            ])
        self.assertEqual(code, 1)
        self.assertIn('probe-root-must-not-include-secrets', output)
        code, output = self.capture(['--mode=probe-root', '--dry-run', f'--image={image}'])
        self.assertEqual(code, 0, output)
        plan = [row for row in self.events(output) if row.get('event') == 'oneoff.288.plan'][0]
        self.assertEqual(plan['mode'], 'probe-root')
        self.assertEqual(plan['init'], oneoff.PROBE_ROOT_EXEC)
        self.assertEqual(plan['processExec'], plan['initExec'])
        self.assertEqual(plan['processCount'], 1)
        self.assertEqual(plan['envKeys'], [])
        self.assertFalse(plan.get('autoDestroy'))
        self.assertIn('launch-288-migrate.mjs', output)
        self.assertIn('--probe-root', output)
        self.assertNotIn('owner-database-url', output)
        self.assertNotIn('placeholder', output)

    def test_parse_migrate_logs_includes_non_secret_precondition_reason(self):
        logs = json.dumps({
            'event': 'migration.job.precondition_failed',
            'reason': 'verifier-is-writable',
        }) + '\n' + json.dumps({'event': 'migration.job.exit', 'code': 1}) + '\n'
        with self.assertRaisesRegex(ValueError, r'migrate-precondition-failed:verifier-is-writable'):
            oneoff.parse_migrate_logs(logs)
        with self.assertRaisesRegex(ValueError, r'^migrate-precondition-failed$'):
            oneoff.parse_migrate_logs(json.dumps({
                'event': 'migration.job.precondition_failed',
            }))

    def test_neonctl_connection_string_and_restore_argv(self):
        argv = oneoff.neonctl_connection_string_argv('br-broad-cell-b33p2qst', 'nuni_database')
        self.assertEqual(argv[:2], ['neonctl', 'connection-string'])
        self.assertIn('br-broad-cell-b33p2qst', argv)
        self.assertIn('--role-name', argv)
        self.assertEqual(argv[argv.index('--role-name') + 1], 'neondb_owner')
        self.assertEqual(argv[argv.index('--project-id') + 1], 'orange-breeze-10512949')
        restore = oneoff.neonctl_restore_point_argv('pre-288-prod-20261212-1752')
        self.assertEqual(restore[:3], ['neonctl', 'branches', 'create'])
        self.assertEqual(restore[restore.index('--parent') + 1], 'br-broad-cell-b33p2qst')
        self.assertEqual(restore[restore.index('--project-id') + 1], 'orange-breeze-10512949')
        self.assertEqual(restore[restore.index('--name') + 1], 'pre-288-prod-20261212-1752')
        self.assertNotIn('postgresql://', ' '.join(argv + restore))

    def test_live_run_requires_confirm(self):
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            oneoff.parse_args(['--mode=precheck'])

    def test_never_targets_do_not_touch_or_serving_machines(self):
        for machine in oneoff.FORBIDDEN_MACHINES:
            with self.assertRaisesRegex(ValueError, 'forbidden-machine'):
                oneoff.refuse_forbidden_target(f'fly machine update {machine} -a nuni-api')
        with self.assertRaisesRegex(ValueError, 'secrets-set-forbidden'):
            oneoff.refuse_forbidden_target('fly secrets set NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY=x -a nuni-api')
        with self.assertRaisesRegex(ValueError, 'secrets-deploy-forbidden'):
            oneoff.refuse_forbidden_target('fly secrets deploy -a nuni-api')
        with self.assertRaisesRegex(ValueError, 'plain-deploy-forbidden'):
            oneoff.refuse_forbidden_target('fly deploy -a nuni-api')

    def test_migrate_allowed_only_when_precheck_zero_and_unregistered(self):
        self.assertTrue(oneoff.migrate_allowed(
            {'duplicateAccounts': 0}, {'registered': False}))
        self.assertFalse(oneoff.migrate_allowed(
            {'duplicateAccounts': 1}, {'registered': False}))
        self.assertFalse(oneoff.migrate_allowed(
            {'duplicateAccounts': 0}, {'registered': True}))

    def test_parse_precheck_and_readonly_logs_redact_urls(self):
        precheck = oneoff.parse_precheck_logs(
            json.dumps({'event': 'grants.precheck_completed', 'duplicateAccounts': 0}) + '\n')
        self.assertEqual(precheck['duplicateAccounts'], 0)
        readonly = oneoff.parse_readonly_logs('\n'.join((
            json.dumps({
                'event': 'migration.288.readonly',
                'registered': False,
                'checksum': None,
                'matchesExpected': False,
            }),
            json.dumps({
                'event': 'migration.288.readonly_completed',
                'registered': False,
                'checksum': None,
                'matchesExpected': False,
            }),
        )))
        self.assertEqual(readonly['registered'], False)
        leaked = 'connect postgresql://neondb_owner:placeholder@db.example.internal/nuni_database\n'
        leaked += json.dumps({'event': 'grants.failed', 'code': 'x'})
        with self.assertRaisesRegex(ValueError, 'precheck-failed'):
            oneoff.parse_precheck_logs(leaked)

    def test_parse_timeout_preflight_logs_requires_verified_rollback_and_refuses_writes(self):
        ok = TIMEOUT_PREFLIGHT_OK_LOGS
        report = oneoff.parse_timeout_preflight_logs(ok)
        self.assertEqual(report['jobExit'], 0)
        self.assertTrue(report['verified'])
        self.assertTrue(report['preflightOk'])
        with self.assertRaisesRegex(ValueError, 'timeout-preflight-mismatch'):
            oneoff.parse_timeout_preflight_logs(
                json.dumps({
                    'event': 'migration.session_timeouts_mismatch',
                    'settings': [
                        {'name': 'statement_timeout', 'setting': '0', 'unit': 'ms'},
                    ],
                }) + '\n'
                + json.dumps({'event': 'migration.job.exit', 'code': 1}) + '\n',
            )
        with self.assertRaisesRegex(ValueError, 'timeout-preflight-wrote'):
            oneoff.parse_timeout_preflight_logs(
                TIMEOUT_PREFLIGHT_OK_LOGS
                + json.dumps({'event': 'database.migrate.completed'}) + '\n',
            )
        with self.assertRaisesRegex(ValueError, 'timeout-preflight-unverified'):
            oneoff.parse_timeout_preflight_logs(
                json.dumps({'event': 'migration.session_timeouts_preflight_ok', 'rolledBack': True})
                + '\n' + json.dumps({'event': 'migration.job.exit', 'code': 0}) + '\n',
            )
        self.assertEqual(
            oneoff.evaluate_job('timeout-preflight', ok, 0),
            report,
        )

    def test_parse_migrate_and_grants_and_machine_exit(self):
        self.assertEqual(
            oneoff.parse_migrate_logs(migrate_success_logs()),
            {'jobExit': 0, 'completed': True},
        )
        with self.assertRaisesRegex(ValueError, 'migrate-completed-unconfirmed'):
            oneoff.parse_migrate_logs(json.dumps({'event': 'migration.job.exit', 'code': 0}) + '\n')
        with self.assertRaisesRegex(ValueError, 'migrate-exit-nonzero'):
            oneoff.parse_migrate_logs(
                json.dumps(MIGRATE_COMPLETED_EVENT) + '\n'
                + json.dumps({'event': 'migration.job.exit', 'code': 1}) + '\n')
        with self.assertRaisesRegex(ValueError, 'migrate-exit-unconfirmed'):
            oneoff.parse_migrate_logs('wait succeeded but runner was silent\n')
        with self.assertRaisesRegex(ValueError, 'grants-failed'):
            oneoff.parse_grants_logs('\n'.join((
                json.dumps({'event': 'grants.completed', 'section': 'B'}),
                json.dumps({'event': 'grants.failed', 'code': 'x'}),
            )))
        with self.assertRaisesRegex(ValueError, 'grants-unconfirmed'):
            oneoff.parse_grants_logs('fly machine wait returned 0\n')
        self.assertEqual(
            oneoff.parse_grants_logs(json.dumps({'event': 'grants.completed', 'section': 'B'}) + '\n'),
            {'completed': True},
        )
        status = json.dumps({
            'events': [{'type': 'exit', 'request': {'exit_event': {'exit_code': 0}}}],
        })
        self.assertEqual(oneoff.parse_machine_exit(status), 0)
        with self.assertRaisesRegex(ValueError, 'machine-exit-nonzero'):
            oneoff.evaluate_job('migrate', migrate_success_logs(), 1)
        with self.assertRaises(oneoff.OneoffUnknown) as missing:
            oneoff.evaluate_job('migrate', 'wait succeeded but runner was silent\n', 0)
        self.assertEqual(str(missing.exception), 'migrate-exit-unconfirmed')
        with self.assertRaises(oneoff.OneoffUnknown) as incomplete:
            oneoff.evaluate_job(
                'migrate', json.dumps({'event': 'migration.job.exit', 'code': 0}) + '\n', 0)
        self.assertEqual(str(incomplete.exception), 'migrate-completed-unconfirmed')

    def test_fly_logs_prefixed_and_json_parse_only_the_oneoff_machine(self):
        oneoff_id = 'aaaaaaaaaaaa01'
        other = SERVING_ID
        precheck_ok = {'event': 'grants.precheck_completed', 'duplicateAccounts': 0}
        precheck_fail = {'event': 'grants.failed', 'code': 'other-machine'}
        readonly_ok = {
            'event': 'migration.288.readonly_completed',
            'registered': False, 'checksum': None, 'matchesExpected': False,
        }
        readonly_noise = {
            'event': 'migration.288.readonly_completed',
            'registered': True, 'checksum': 'deadbeef', 'matchesExpected': False,
        }
        migrate_ok = MIGRATE_JOB_OK_EVENT
        migrate_done = MIGRATE_COMPLETED_EVENT
        migrate_fail = {'event': 'migration.job.exit', 'code': 1}
        grants_ok = {'event': 'grants.completed', 'section': 'B'}
        grants_fail = {'event': 'grants.failed', 'code': 'other-machine'}

        prefixed = '\n'.join((
            flyctl_v04118_log_line(other, precheck_fail),
            flyctl_v04118_log_line(oneoff_id, precheck_ok),
            f'2026-12-12T10:54:52Z app[{other}] nrt [info]kernel: boot',
        ))
        self.assertIn('\x1b[', prefixed)
        self.assertEqual(
            oneoff.parse_precheck_logs(prefixed, machine_id=oneoff_id)['duplicateAccounts'], 0)
        with self.assertRaisesRegex(ValueError, 'precheck-unconfirmed'):
            oneoff.parse_precheck_logs(
                flyctl_v04118_log_line(other, precheck_ok), machine_id=oneoff_id)
        with self.assertRaisesRegex(ValueError, 'precheck-unconfirmed'):
            oneoff.parse_precheck_logs(json.dumps(precheck_ok) + '\n', machine_id=oneoff_id)

        readonly_text = '\n'.join((
            flyctl_v04118_log_line(other, readonly_noise),
            flyctl_v04118_log_line(oneoff_id, readonly_ok),
        ))
        self.assertEqual(
            oneoff.parse_readonly_logs(readonly_text, machine_id=oneoff_id)['registered'], False)

        migrate_text = '\n'.join((
            flyctl_v04118_log_line(other, migrate_fail),
            flyctl_v04118_log_line(oneoff_id, migrate_done),
            flyctl_v04118_log_line(oneoff_id, migrate_ok),
        ))
        self.assertEqual(
            oneoff.parse_migrate_logs(migrate_text, machine_id=oneoff_id),
            {'jobExit': 0, 'completed': True},
        )

        grants_text = '\n'.join((
            flyctl_v04118_log_line(other, grants_fail),
            flyctl_v04118_log_line(oneoff_id, grants_ok),
        ))
        self.assertEqual(oneoff.parse_grants_logs(grants_text, machine_id=oneoff_id), {'completed': True})
        with self.assertRaisesRegex(ValueError, 'grants-unconfirmed'):
            oneoff.parse_grants_logs(
                flyctl_v04118_log_line(other, grants_ok), machine_id=oneoff_id)

        json_logs = '\n'.join((
            flyctl_v04118_log_json(other, precheck_fail),
            flyctl_v04118_log_json(oneoff_id, precheck_ok),
        ))
        self.assertEqual(
            oneoff.parse_precheck_logs(json_logs, machine_id=oneoff_id)['duplicateAccounts'], 0)
        self.assertEqual(
            oneoff.parse_readonly_logs(
                flyctl_v04118_log_json(oneoff_id, readonly_ok), machine_id=oneoff_id)['registered'],
            False,
        )
        self.assertEqual(
            oneoff.parse_migrate_logs(
                flyctl_v04118_log_json(oneoff_id, migrate_done)
                + '\n' + flyctl_v04118_log_json(oneoff_id, migrate_ok),
                machine_id=oneoff_id),
            {'jobExit': 0, 'completed': True},
        )
        self.assertEqual(
            oneoff.parse_grants_logs(
                flyctl_v04118_log_json(oneoff_id, grants_ok), machine_id=oneoff_id),
            {'completed': True},
        )

    def test_pretty_printed_fly_logs_json_is_a_stream_not_ndjson(self):
        oneoff_id = 'aaaaaaaaaaaa01'
        other = SERVING_ID
        checksum = oneoff.MIGRATION_CHECKSUM
        precheck_noise = {
            'event': 'grants.failed', 'code': 'tronclass-credential-duplicates',
        }
        precheck_dup = {
            'event': 'grants.duplicate_precheck',
            'role': 'neondb_owner', 'duplicateAccounts': 0,
        }
        precheck_ok = {
            'event': 'grants.precheck_completed',
            'role': 'neondb_owner', 'duplicateAccounts': 0,
        }
        readonly_ok = {
            'event': 'migration.288.readonly',
            'role': 'neondb_owner',
            'registered': False,
            'checksum': None,
            'expectedChecksum': checksum,
            'matchesExpected': False,
            'unregistered': True,
        }
        readonly_done = {
            'event': 'migration.288.readonly_completed',
            'role': 'neondb_owner',
            'registered': False,
            'checksum': None,
            'matchesExpected': False,
        }
        readonly_noise = {
            'event': 'migration.288.readonly',
            'role': 'nuni_migrator',
            'registered': True,
            'checksum': checksum,
            'expectedChecksum': checksum,
            'matchesExpected': True,
            'unregistered': False,
        }
        migrate_ok = MIGRATE_JOB_OK_EVENT
        migrate_done = MIGRATE_COMPLETED_EVENT
        migrate_fail = {'event': 'migration.job.exit', 'code': 1}
        grants_ok = {
            'event': 'grants.completed',
            'section': 'B',
            'role': 'neondb_owner',
            'statements': 1,
            'alreadyHeld': 0,
            'requiredRole': 'neondb_owner',
        }
        grants_fail = {'event': 'grants.failed', 'code': 'section-b-owner-required'}

        precheck_blob = 'connect [redacted]\n' + '\n'.join((
            flyctl_v04118_log_json_pretty(other, precheck_noise),
            flyctl_v04118_log_json_pretty(oneoff_id, precheck_dup),
            flyctl_v04118_log_json_pretty(oneoff_id, precheck_ok),
        )) + '\n'
        self.assertTrue(precheck_blob.lstrip().startswith('connect'))
        self.assertIn('\n{\n', precheck_blob)
        self.assertIn('\n "timestamp":', precheck_blob)
        self.assertIn('\n "message":', precheck_blob)
        self.assertIn('\n "instance":', precheck_blob)
        self.assertIn('"Instance": "%s"' % oneoff_id, precheck_blob)
        self.assertGreater(precheck_blob.count('\n{'), 0)
        line_hits = 0
        for line in precheck_blob.splitlines():
            try:
                parsed = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(parsed, dict) and parsed.get('event') == 'grants.precheck_completed':
                line_hits += 1
        self.assertEqual(line_hits, 0)
        self.assertEqual(
            oneoff.parse_precheck_logs(precheck_blob, machine_id=oneoff_id)['duplicateAccounts'],
            0,
        )
        with self.assertRaisesRegex(ValueError, 'precheck-unconfirmed'):
            oneoff.parse_precheck_logs(
                flyctl_v04118_log_json_pretty(other, precheck_ok) + '\n',
                machine_id=oneoff_id,
            )

        readonly_blob = '\n'.join((
            flyctl_v04118_log_json_pretty(other, readonly_noise),
            flyctl_v04118_log_json_pretty(oneoff_id, readonly_ok),
            flyctl_v04118_log_json_pretty(oneoff_id, readonly_done),
        )) + '\n'
        readonly = oneoff.parse_readonly_logs(readonly_blob, machine_id=oneoff_id)
        self.assertEqual(readonly['registered'], False)
        with self.assertRaisesRegex(ValueError, 'readonly-unconfirmed'):
            oneoff.parse_readonly_logs(
                flyctl_v04118_log_json_pretty(other, readonly_ok) + '\n',
                machine_id=oneoff_id,
            )

        migrate_blob = '\n'.join((
            flyctl_v04118_log_json_pretty(other, migrate_fail),
            flyctl_v04118_log_json_pretty(oneoff_id, migrate_done),
            flyctl_v04118_log_json_pretty(oneoff_id, migrate_ok),
        )) + '\n'
        self.assertEqual(
            oneoff.parse_migrate_logs(migrate_blob, machine_id=oneoff_id),
            {'jobExit': 0, 'completed': True},
        )
        with self.assertRaisesRegex(ValueError, 'migrate-exit-unconfirmed'):
            oneoff.parse_migrate_logs(
                flyctl_v04118_log_json_pretty(other, migrate_ok) + '\n',
                machine_id=oneoff_id,
            )

        grants_blob = '\n'.join((
            flyctl_v04118_log_json_pretty(other, grants_fail),
            flyctl_v04118_log_json_pretty(oneoff_id, grants_ok),
        )) + '\n'
        self.assertEqual(
            oneoff.parse_grants_logs(grants_blob, machine_id=oneoff_id),
            {'completed': True},
        )
        with self.assertRaisesRegex(ValueError, 'grants-unconfirmed'):
            oneoff.parse_grants_logs(
                flyctl_v04118_log_json_pretty(other, grants_ok) + '\n',
                machine_id=oneoff_id,
            )

    def test_parse_machine_exit_reads_v04118_list_json_last_exit_and_ignores_other_machines(self):
        oneoff_id = 'aaaaaaaaaaaa01'
        listed = flyctl_v04118_list_json(oneoff_id, exit_code=0)
        oneoff_event = json.loads(listed)[0]['events'][0]['request']['exit_event']
        self.assertNotIn('exit_code', oneoff_event)
        self.assertEqual(oneoff.parse_machine_exit(listed, machine_id=oneoff_id), 0)
        listed_fail = flyctl_v04118_list_json(oneoff_id, exit_code=1)
        self.assertIn('"exit_code": 1', listed_fail)
        self.assertEqual(oneoff.parse_machine_exit(listed_fail, machine_id=oneoff_id), 1)
        older = flyctl_v04118_exit_event(3, 1733000000000)
        newer = flyctl_v04118_exit_event(0, 1734000000000)
        payload = json.loads(flyctl_v04118_list_json(oneoff_id, exit_code=1))
        payload[0]['events'] = [older, newer, {'type': 'start', 'timestamp': 1733990000000}]
        self.assertEqual(oneoff.parse_machine_exit(json.dumps(payload), machine_id=oneoff_id), 0)
        with self.assertRaisesRegex(ValueError, 'machine-exit-unconfirmed'):
            oneoff.parse_machine_exit(listed, machine_id='bbbbbbbbbbbb02')
        missing_events = json.dumps([{'id': oneoff_id, 'state': 'stopped', 'events': []}])
        with self.assertRaisesRegex(ValueError, 'machine-exit-unconfirmed'):
            oneoff.parse_machine_exit(missing_events, machine_id=oneoff_id)
        with self.assertRaisesRegex(ValueError, 'machine-exit-unconfirmed'):
            oneoff.parse_machine_exit(json.dumps([]), machine_id=oneoff_id)
        table = flyctl_v04118_status_table(oneoff_id, exit_code=0)
        self.assertEqual(oneoff.parse_machine_exit(table, machine_id=oneoff_id), 0)
        with self.assertRaisesRegex(ValueError, 'machine-exit-unconfirmed'):
            oneoff.parse_machine_exit(flyctl_v04118_status_display_config(oneoff_id), machine_id=oneoff_id)
        self.assertTrue(oneoff.unknown_flag_error(flyctl_v04118_unknown_json_flag()))
        self.assertEqual(oneoff.unknown_flag_error(flyctl_v04118_unknown_json_flag()), '--json')
        with self.assertRaisesRegex(ValueError, 'fly-unknown-flag'):
            oneoff.parse_machine_exit(flyctl_v04118_unknown_json_flag(), machine_id=oneoff_id)

    def test_run_fly_detects_v04118_unknown_json_flag_on_machine_status(self):
        def runner(argv):
            self.assertEqual(argv[:3], ['fly', 'machine', 'status'])
            self.assertIn('--json', argv)
            return SimpleNamespace(returncode=1, stdout='', stderr=flyctl_v04118_unknown_json_flag())
        with self.assertRaisesRegex(ValueError, 'fly-unknown-flag'):
            oneoff.run_fly(
                ['fly', 'machine', 'status', 'aaaaaaaaaaaa01', '-a', 'nuni-api', '--json'],
                runner, allow_failure=True,
            )

    def test_live_precheck_confirms_exit_from_machines_list_json_not_status_json(self):
        logs = {
            'precheck': json.dumps({'event': 'grants.precheck_completed', 'duplicateAccounts': 0}) + '\n',
        }
        fly = FakeFly(logs)
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            code, output = self.capture(
                ['--mode=precheck', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
            self.assertEqual(code, 0, output)
            self.assertIn('oneoff.288.precheck', output)
            self.assertNotIn('machine-exit-unconfirmed', output)
            self.assertNotIn('fly-unknown-flag', output)
            self.assertTrue(any(call[:3] == ['fly', 'machines', 'list'] and '--json' in call for call in fly.calls))
            self.assertFalse(any(call[:3] == ['fly', 'machine', 'status'] and '--json' in call for call in fly.calls))
            saved = (record / 'precheck-machine-status.txt').read_text()
            self.assertIn(fly._last_machine, saved)
            self.assertIn(SERVING_ID, saved)
            self.assertNotIn('placeholder', saved)

    def test_falls_back_to_human_status_table_when_list_omits_the_oneoff(self):
        logs = {
            'precheck': json.dumps({'event': 'grants.precheck_completed', 'duplicateAccounts': 0}) + '\n',
        }
        fly = FakeFly(logs, list_payload=json.dumps([
            {'id': SERVING_ID, 'state': 'started', 'events': []},
        ]))
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            code, output = self.capture(
                ['--mode=precheck', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
            self.assertEqual(code, 0, output)
            self.assertTrue(any(
                call[:3] == ['fly', 'machine', 'status'] and '--json' not in call
                for call in fly.calls))
            self.assertFalse(any(
                call[:3] == ['fly', 'machine', 'status'] and '--json' in call
                for call in fly.calls))

    def test_live_migrate_refuses_when_precheck_finds_duplicates(self):
        logs = {
            'precheck': json.dumps({'event': 'grants.duplicate_precheck', 'duplicateAccounts': 2}) + '\n'
            + json.dumps({'event': 'grants.failed', 'code': 'tronclass-credential-duplicates'}) + '\n',
            'readonly': json.dumps({'event': 'migration.288.readonly_completed',
                                    'registered': False, 'checksum': None, 'matchesExpected': False}) + '\n',
            'migrate': '',
        }
        fly = FakeFly(logs)
        image = 'registry.fly.io/nuni-api@sha256:' + 'cd' * 32
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            self.write_probe(record, image)
            code, output = self.capture(
                ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
        self.assertEqual(code, 1)
        self.assertIn('precheck-failed', output)
        migrate_runs = [call for call in fly.calls
                        if call[:3] == ['fly', 'machine', 'run']
                        and any('fly-migrate-288.mjs' in part for part in call)]
        self.assertEqual(migrate_runs, [])
        self.assertNotIn('placeholder', output)

    def test_live_migrate_refuses_when_288_already_registered(self):
        logs = {
            'precheck': json.dumps({'event': 'grants.precheck_completed', 'duplicateAccounts': 0}) + '\n',
            'readonly': json.dumps({
                'event': 'migration.288.readonly_completed',
                'registered': True,
                'checksum': SQL_SHA256,
                'matchesExpected': True,
            }) + '\n',
            'migrate': '',
        }
        fly = FakeFly(logs)
        image = 'registry.fly.io/nuni-api@sha256:' + 'ef' * 32
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            self.write_probe(record, image)
            code, output = self.capture(
                ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
        self.assertEqual(code, 1)
        self.assertIn('migrate_refused', output)
        migrate_runs = [call for call in fly.calls
                        if call[:3] == ['fly', 'machine', 'run']
                        and any('fly-migrate-288.mjs' in part for part in call)]
        self.assertEqual(migrate_runs, [])

    def test_live_migrate_runs_after_clean_precheck_and_unregistered_readonly(self):
        logs = migrate_sequence_logs()
        fly = FakeFly(logs)
        image = 'registry.fly.io/nuni-api@sha256:' + 'aa' * 32
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            self.write_probe(record, image)
            code, output = self.capture(
                ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
            self.assertEqual(code, 0, output)
            self.assertIn('migrate_completed', output)
            self.assertIn('timeout_preflight', output)
            self.assertTrue((record / 'migrate.log').is_file())
            self.assertTrue((record / 'timeout-preflight.log').is_file())
            self.assertNotIn('placeholder', (record / 'migrate.log').read_text())
        preflight_runs = [call for call in fly.calls if is_machine_run(call, 'timeout-preflight')]
        migrate_runs = [call for call in fly.calls if is_machine_run(call, 'migrate')]
        self.assertEqual(len(preflight_runs), 1)
        self.assertEqual(len(migrate_runs), 1)
        self.assertTrue(any('timeout-preflight-288.mjs' in part for part in preflight_runs[0]))
        self.assertTrue(any('launch-288-migrate.mjs' in part for part in migrate_runs[0]))
        self.assertTrue(any('inject-owner-url.mjs' in part for part in migrate_runs[0]))
        self.assertLess(
            fly.calls.index(preflight_runs[0]),
            fly.calls.index(migrate_runs[0]),
        )
        self.assertEqual(oneoff.machine_env('migrate')['NUNI_288_FORBIDDEN_ROLE'], 'nuni_migrator')
        self.assertEqual(oneoff.machine_env('migrate')['DATABASE_TLS_MODE'], 'verify-full')
        migrate_env = oneoff.machine_env('migrate')
        self.assertEqual(migrate_env['DATABASE_STATEMENT_TIMEOUT_MS'], '60000')
        self.assertEqual(migrate_env['DATABASE_QUERY_TIMEOUT_MS'], '70000')
        self.assertEqual(migrate_env['DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS'], '90000')
        self.assertNotIn('DATABASE_LOCK_TIMEOUT_MS', migrate_env)
        self.assertNotIn('PGOPTIONS', migrate_env)
        wait_index = next(i for i, call in enumerate(fly.calls) if call[:3] == ['fly', 'machine', 'wait']
                          and fly.calls[i - 1][:3] == ['fly', 'machine', 'run']
                          and is_machine_run(fly.calls[i - 1], 'migrate'))
        destroy_index = next(i for i, call in enumerate(fly.calls) if i > wait_index
                             and call[:3] == ['fly', 'machine', 'destroy'])
        logs_index = next(i for i, call in enumerate(fly.calls) if i > wait_index and call[:2] == ['fly', 'logs'])
        status_index = next(i for i, call in enumerate(fly.calls)
                            if i > wait_index and call[:3] == ['fly', 'machines', 'list'])
        self.assertLess(status_index, logs_index)
        self.assertLess(logs_index, destroy_index)
        self.assertTrue(any(call[:3] == ['fly', 'machines', 'list'] and '--json' in call for call in fly.calls))
        self.assertFalse(any('--json' in call and call[:3] == ['fly', 'machine', 'status'] for call in fly.calls))

    def test_live_migrate_fails_when_job_exit_nonzero_even_if_wait_succeeds(self):
        logs = migrate_sequence_logs(json.dumps({'event': 'migration.job.exit', 'code': 1}) + '\n')
        fly = FakeFly(logs)
        image = 'registry.fly.io/nuni-api@sha256:' + '11' * 32
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            self.write_probe(record, image)
            code, output = self.capture(
                ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
            self.assertEqual(code, 1, output)
            self.assertIn('migrate-exit-nonzero', output)
            self.assertNotIn('migrate_completed', output)
            self.assertTrue((record / 'migrate.log').is_file())
            self.assertTrue(any(call[:3] == ['fly', 'machine', 'destroy'] for call in fly.calls))

    def test_live_migrate_fails_when_verifier_is_writable(self):
        logs = migrate_sequence_logs(
            json.dumps({
                'event': 'migration.job.precondition_failed',
                'reason': 'verifier-is-writable',
            }) + '\n' + json.dumps({'event': 'migration.job.exit', 'code': 1}) + '\n',
        )
        fly = FakeFly(logs)
        image = 'registry.fly.io/nuni-api@sha256:' + '44' * 32
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            self.write_probe(record, image)
            code, output = self.capture(
                ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
            self.assertEqual(code, 1, output)
            self.assertIn('migrate-precondition-failed:verifier-is-writable', output)
            self.assertNotIn('migrate_completed', output)
            self.assertNotIn('placeholder', output)
            self.assertTrue((record / 'migrate.log').is_file())

    def test_live_migrate_fails_when_job_exit_missing(self):
        logs = migrate_sequence_logs('fly machine wait returned 0 with no runner event\n')
        fly = FakeFly(logs)
        image = 'registry.fly.io/nuni-api@sha256:' + '22' * 32
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            self.write_probe(record, image)
            code, output = self.capture(
                ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
        self.assertEqual(code, 1)
        self.assertIn('migrate-exit-unconfirmed', output)
        self.assertNotIn('migrate_completed', output)

    def test_live_migrate_fails_when_machine_exit_nonzero(self):
        logs = migrate_sequence_logs()
        fly = FakeFly(logs, exit_code={'precheck': 0, 'readonly': 0, 'timeout-preflight': 0, 'migrate': 1})
        image = 'registry.fly.io/nuni-api@sha256:' + '33' * 32
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            self.write_probe(record, image)
            code, output = self.capture(
                ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
        self.assertEqual(code, 1)
        self.assertIn('machine-exit-nonzero', output)
        self.assertNotIn('migrate_completed', output)

    def test_live_migrate_refuses_without_probe_record(self):
        logs = {
            'precheck': json.dumps({'event': 'grants.precheck_completed', 'duplicateAccounts': 0}) + '\n',
            'readonly': json.dumps({
                'event': 'migration.288.readonly_completed',
                'registered': False, 'checksum': None, 'matchesExpected': False,
            }) + '\n',
            'migrate': json.dumps({'event': 'migration.job.exit', 'code': 0}) + '\n',
        }
        fly = FakeFly(logs)
        image = 'registry.fly.io/nuni-api@sha256:' + '55' * 32
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            code, output = self.capture(
                ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
        self.assertEqual(code, 1)
        self.assertIn('probe-root-required', output)
        self.assertEqual([call for call in fly.calls if call[:3] == ['fly', 'machine', 'run']], [])
        other = 'registry.fly.io/nuni-api@sha256:' + '66' * 32
        fly = FakeFly(logs)
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            self.write_probe(record, other)
            code, output = self.capture(
                ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
        self.assertEqual(code, 1)
        self.assertIn('probe-root-image-mismatch', output)
        self.assertEqual([call for call in fly.calls if call[:3] == ['fly', 'machine', 'run']], [])
        fly = FakeFly(logs)
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            self.write_probe(record, image, include_dropped=False)
            code, output = self.capture(
                ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
        self.assertEqual(code, 1)
        self.assertIn('probe-root-required', output)
        self.assertEqual([call for call in fly.calls if call[:3] == ['fly', 'machine', 'run']], [])
        fly = FakeFly(logs)
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            self.write_probe(record, image, dropped_groups=[0, 1000])
            code, output = self.capture(
                ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
        self.assertEqual(code, 1)
        self.assertIn('probe-root-required', output)
        self.assertEqual([call for call in fly.calls if call[:3] == ['fly', 'machine', 'run']], [])

    def test_live_migrate_stops_when_timeout_preflight_mismatches(self):
        logs = migrate_sequence_logs()
        logs['timeout-preflight'] = (
            json.dumps({
                'event': 'migration.session_timeouts_mismatch',
                'settings': [
                    {'name': 'idle_in_transaction_session_timeout', 'setting': '0', 'unit': 'ms'},
                    {'name': 'lock_timeout', 'setting': '5000', 'unit': 'ms'},
                    {'name': 'statement_timeout', 'setting': '0', 'unit': 'ms'},
                ],
            }) + '\n'
            + json.dumps({'event': 'migration.job.exit', 'code': 1}) + '\n'
        )
        fly = FakeFly(logs)
        image = 'registry.fly.io/nuni-api@sha256:' + '88' * 32
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            self.write_probe(record, image)
            code, output = self.capture(
                ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
            self.assertEqual(code, 1, output)
            self.assertIn('timeout-preflight-mismatch', output)
            self.assertNotIn('migrate_completed', output)
            self.assertTrue((record / 'timeout-preflight.log').is_file())
        self.assertEqual([call for call in fly.calls if is_machine_run(call, 'migrate')], [])
        self.assertEqual(len([call for call in fly.calls if is_machine_run(call, 'timeout-preflight')]), 1)

    def test_no_oneoff_mode_sets_auto_destroy(self):
        image = 'registry.fly.io/nuni-api@sha256:' + 'ab' * 32
        files = {'url': Path('/tmp/owner-url'), 'token': None, 'request': None}
        for mode in oneoff.MODES:
            jobs = oneoff.planned_jobs(
                mode, image, files=None if mode == 'probe-root' else files)
            for job in jobs:
                self.assertNotIn('auto_destroy', job['config'], job['mode'])
                self.assertIn('destroy', job)
                self.assertEqual(job['destroy'][:3], ['fly', 'machine', 'destroy'])

    def test_live_probe_root_writes_record_for_matching_digest(self):
        image = 'registry.fly.io/nuni-api@sha256:' + '77' * 32
        fly = FakeFly({
            'probe-root': probe_identity_logs(),
        })
        with tempfile.TemporaryDirectory() as directory:
            record = Path(directory) / 'record'
            code, output = self.capture(
                ['--mode=probe-root', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--image={image}', f'--record-dir={record}'],
                runner=fly,
            )
            self.assertEqual(code, 0, output)
            self.assertIn('probe_root_completed', output)
            self.assertNotIn('"code": "wait-unsuccessful"', output)
            saved = json.loads((record / oneoff.PROBE_RECORD_NAME).read_text())
            self.assertEqual(saved['ok'], True)
            self.assertEqual(saved['digest'], oneoff.image_digest(image))
            self.assertEqual(saved['uid'], 0)
            self.assertEqual(saved['gid'], 0)
            self.assertEqual(saved['droppedUid'], 1000)
            self.assertEqual(saved['droppedGid'], 1000)
            self.assertEqual(saved['droppedGroups'], [])
            run = next(call for call in fly.calls if call[:3] == ['fly', 'machine', 'run'])
            self.assertIn('--file-local', ' '.join(run))
            self.assertIn('launch-288-migrate.mjs', ' '.join(run))
            self.assertNotIn('owner-database-url', ' '.join(run))
            self.assertTrue(any('probe' in part for part in run))
            prefixes = [tuple(call[:3]) for call in fly.calls]
            self.assertEqual(prefixes[0], ('fly', 'machines', 'list'))
            self.assertEqual(prefixes[1], ('fly', 'machine', 'run'))
            self.assertEqual(prefixes[2], ('fly', 'machine', 'wait'))
            self.assertTrue(any(call[:3] == ['fly', 'machines', 'list'] and '--json' in call
                                for call in fly.calls[3:]))
            wait_at = next(i for i, call in enumerate(fly.calls) if call[:3] == ['fly', 'machine', 'wait'])
            logs_at = next(i for i, call in enumerate(fly.calls) if call[:2] == ['fly', 'logs'])
            destroy_at = next(i for i, call in enumerate(fly.calls) if call[:3] == ['fly', 'machine', 'destroy'])
            self.assertLess(wait_at, logs_at)
            self.assertLess(logs_at, destroy_at)
            self.assertIn('--no-tail', fly.calls[logs_at])
            self.assertIn('--machine', fly.calls[logs_at])
            self.assertNotIn('--max-entries', fly.calls[logs_at])
            self.assertNotIn('--since', fly.calls[logs_at])
            rejected = FakeFly({
                'probe-root': probe_identity_logs(root_uid=1000, root_gid=1000, root_groups='1000'),
            })
            bad = Path(directory) / 'bad'
            code, output = self.capture(
                ['--mode=probe-root', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--image={image}', f'--record-dir={bad}'],
                runner=rejected,
            )
            self.assertEqual(code, 1, output)
            self.assertIn('probe-root-not-root', output)
            self.assertFalse((bad / oneoff.PROBE_RECORD_NAME).is_file())
            drop_fail = FakeFly({
                'probe-root': probe_identity_logs(dropped_uid=0, dropped_gid=0, dropped_groups='0'),
            })
            dropped_bad = Path(directory) / 'dropped-bad'
            code, output = self.capture(
                ['--mode=probe-root', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--image={image}', f'--record-dir={dropped_bad}'],
                runner=drop_fail,
            )
            self.assertEqual(code, 1, output)
            self.assertIn('probe-root-drop-failed', output)
            self.assertFalse((dropped_bad / oneoff.PROBE_RECORD_NAME).is_file())

    def test_live_probe_root_destroyed_before_wait_recovers_from_logs(self):
        image = 'registry.fly.io/nuni-api@sha256:' + '88' * 32
        fly = FakeFly({'probe-root': PROBE_ROOT_OK_LOGS}, destroyed_before_wait=True)
        with tempfile.TemporaryDirectory() as directory:
            record = Path(directory) / 'record'
            code, output = self.capture(
                ['--mode=probe-root', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--image={image}', f'--record-dir={record}'],
                runner=fly,
            )
            self.assertEqual(code, 0, output)
            self.assertIn('probe_root_completed', output)
            self.assertNotIn('"code": "wait-unsuccessful"', output)
            self.assertNotIn('"code": "fly-failed"', output)
            saved = json.loads((record / oneoff.PROBE_RECORD_NAME).read_text())
            self.assertEqual(saved['ok'], True)
            self.assertEqual(saved['uid'], 0)
            self.assertEqual(saved['gid'], 0)
            self.assertEqual(saved['droppedUid'], 1000)
            self.assertEqual(saved['droppedGid'], 1000)
            self.assertEqual(saved['droppedGroups'], [])
            self.assertTrue((record / 'probe-root.log').is_file())
            self.assertIn('probe.root uid=0', (record / 'probe-root.log').read_text())
            self.assertIn('probe.dropped uid=1000', (record / 'probe-root.log').read_text())
            self.assertIn('Main child exited normally with code: 0',
                          (record / 'probe-root.log').read_text())
            self.assertFalse(any(call[:3] == ['fly', 'machine', 'destroy'] for call in fly.calls))
            self.assertTrue(any(
                call[:3] == ['fly', 'machines', 'list'] and '--json' in call for call in fly.calls))

    def test_live_probe_root_destroyed_before_wait_fails_without_main_child_or_root(self):
        image = 'registry.fly.io/nuni-api@sha256:' + '99' * 32
        missing_child = FakeFly({
            'probe-root': probe_identity_logs(),
        }, destroyed_before_wait=True)
        with tempfile.TemporaryDirectory() as directory:
            record = Path(directory) / 'missing-child'
            code, output = self.capture(
                ['--mode=probe-root', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--image={image}', f'--record-dir={record}'],
                runner=missing_child,
            )
            self.assertEqual(code, 1, output)
            self.assertIn('machine-exit-unconfirmed', output)
            self.assertNotIn('probe_root_completed', output)
            self.assertFalse((record / oneoff.PROBE_RECORD_NAME).is_file())

            not_root = FakeFly({
                'probe-root': (
                    probe_identity_logs(root_uid=1000, root_gid=1000, root_groups='1000')
                    + 'Main child exited normally with code: 0\n'
                ),
            }, destroyed_before_wait=True)
            bad = Path(directory) / 'not-root'
            code, output = self.capture(
                ['--mode=probe-root', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--image={image}', f'--record-dir={bad}'],
                runner=not_root,
            )
            self.assertEqual(code, 1, output)
            self.assertIn('probe-root-not-root', output)
            self.assertNotIn('probe_root_completed', output)
            self.assertFalse((bad / oneoff.PROBE_RECORD_NAME).is_file())

            other_id = 'bbbbbbbbbbbb02'
            crossed = FakeFly({
                'probe-root': (
                    flyctl_v04118_text_log_line(other_id, 'probe.root uid=0 gid=0 groups=0 getgroups=0')
                    + '\n' + flyctl_v04118_text_log_line(
                        other_id, 'probe.dropped uid=1000 gid=1000 groups= getgroups=')
                    + '\n' + flyctl_v04118_text_log_line(
                        other_id, 'Main child exited normally with code: 0') + '\n'
                ),
            }, destroyed_before_wait=True)
            stolen = Path(directory) / 'stolen'
            code, output = self.capture(
                ['--mode=probe-root', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--image={image}', f'--record-dir={stolen}'],
                runner=crossed,
            )
            self.assertEqual(code, 1, output)
            self.assertIn('machine-exit-unconfirmed', output)
            self.assertFalse((stolen / oneoff.PROBE_RECORD_NAME).is_file())

    def test_live_precheck_destroyed_before_wait_stays_fail_closed(self):
        logs = {
            'precheck': json.dumps({'event': 'grants.precheck_completed', 'duplicateAccounts': 0})
            + '\nMain child exited normally with code: 0\n',
        }
        fly = FakeFly(logs, destroyed_before_wait=True)
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            code, output = self.capture(
                ['--mode=precheck', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
            self.assertEqual(code, 1, output)
            self.assertIn('machine-exit-unconfirmed', output)
            self.assertFalse(any(
                row.get('event') == 'oneoff.288.precheck' for row in self.events(output)))
            self.assertTrue((record / 'precheck.log').is_file())
            self.assertFalse(any(call[:3] == ['fly', 'machine', 'destroy'] for call in fly.calls))

    def test_live_grants_b_requires_completed_and_fails_on_grants_failed(self):
        image_unused = oneoff.PRODUCTION_IMAGE
        with tempfile.TemporaryDirectory() as directory:
            token, request = self.neon_files(directory)
            record = Path(directory) / 'record'
            ok = FakeFly({
                'grantsB': json.dumps({'event': 'grants.completed', 'section': 'B'}) + '\n',
            })
            code, output = self.capture(
                ['--mode=grantsB', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--neon-token-file={token}', f'--neon-owner-request={request}',
                 f'--record-dir={record}'],
                runner=ok,
            )
            self.assertEqual(code, 0, output)
            self.assertIn('grantsB_completed', output)
            self.assertTrue((record / 'grantsB.log').is_file())

            failed = FakeFly({
                'grantsB': json.dumps({'event': 'grants.failed', 'code': 'section-b-owner-required'}) + '\n',
            })
            code, output = self.capture(
                ['--mode=grantsB', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--neon-token-file={token}', f'--neon-owner-request={request}',
                 f'--record-dir={record / "fail"}'],
                runner=failed,
            )
            self.assertEqual(code, 1)
            self.assertIn('grants-failed', output)
            self.assertNotIn('grantsB_completed', output)

            missing = FakeFly({'grantsB': 'wait ok\n'})
            code, output = self.capture(
                ['--mode=grantsB', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--neon-token-file={token}', f'--neon-owner-request={request}',
                 f'--record-dir={record / "missing"}'],
                runner=missing,
            )
            self.assertEqual(code, 1)
            self.assertIn('grants-unconfirmed', output)
            self.assertNotIn('grantsB_completed', output)
        self.assertEqual(image_unused, oneoff.PRODUCTION_IMAGE)

    def test_wait_failure_while_started_keeps_polling_and_destroys_only_after_stopped(self):
        logs = {
            'precheck': json.dumps({'event': 'grants.precheck_completed', 'duplicateAccounts': 0}) + '\n',
        }
        fly = FakeFly(logs, wait_ok=False, started_polls=1)
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            code, output = self.capture(
                ['--mode=precheck', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
            self.assertEqual(code, 0, output)
            self.assertIn('wait_unsuccessful', output)
            self.assertNotIn('wait-timeout-still-running', output)
            self.assertTrue((record / 'precheck.log').is_file())
            waits = [i for i, call in enumerate(fly.calls) if call[:3] == ['fly', 'machine', 'wait']]
            destroys = [i for i, call in enumerate(fly.calls) if call[:3] == ['fly', 'machine', 'destroy']]
            self.assertGreaterEqual(len(waits), 2)
            self.assertEqual(len(destroys), 1)
            lists_after_first_wait = [
                i for i, call in enumerate(fly.calls)
                if call[:3] == ['fly', 'machines', 'list'] and i > waits[0]
            ]
            self.assertGreaterEqual(len(lists_after_first_wait), 2)
            self.assertLess(waits[1], destroys[0])
            self.assertFalse(any(
                call[:3] == ['fly', 'machine', 'destroy'] and call_i < waits[1]
                for call_i, call in enumerate(fly.calls)))

    def test_total_timeout_does_not_destroy_a_started_machine(self):
        logs = {
            'precheck': json.dumps({'event': 'grants.precheck_completed', 'duplicateAccounts': 0}) + '\n',
        }
        fly = FakeFly(logs, wait_ok=False, started_polls=99)

        class Clock:
            def __init__(self):
                self.t = 0.0

            def __call__(self):
                return self.t

            def sleep(self, seconds):
                self.t += max(float(seconds), 1.0)

        clock = Clock()
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            job = oneoff.planned_jobs(
                'precheck', oneoff.PRODUCTION_IMAGE,
                files={'url': Path(owner), 'token': None, 'request': None},
            )[0]
            with self.assertRaisesRegex(ValueError, 'wait-timeout-still-running'):
                oneoff.execute_job(
                    job, fly, '60s', record, clock=clock, sleep=clock.sleep, total_seconds=1)
            self.assertTrue((record / 'precheck.log').is_file())
            self.assertFalse(any(call[:3] == ['fly', 'machine', 'destroy'] for call in fly.calls))
            self.assertTrue(any(
                call[:3] == ['fly', 'machine', 'wait'] for call in fly.calls))

    def test_logs_longer_than_100_records_are_paged_and_include_migrate_tail(self):
        verified = json.dumps({
            'event': 'migration.session_timeouts_verified',
            'settings': [
                {'name': 'idle_in_transaction_session_timeout', 'setting': '90000', 'unit': 'ms'},
                {'name': 'lock_timeout', 'setting': '5000', 'unit': 'ms'},
                {'name': 'statement_timeout', 'setting': '60000', 'unit': 'ms'},
            ],
        })
        lines = [verified] * 120 + [
            json.dumps(MIGRATE_COMPLETED_EVENT),
            json.dumps(MIGRATE_JOB_OK_EVENT),
        ]
        raw = '\n'.join(lines) + '\n'
        fly = FakeFly({'migrate': raw}, log_page_size=oneoff.LOG_DEFAULT_PAGE)
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            image = 'registry.fly.io/nuni-api@sha256:' + 'ab' * 32
            job = oneoff.planned_jobs(
                'migrate', image,
                files={'url': Path(owner), 'token': None, 'request': None},
            )[-1]
            # v0.4.118 cannot page with --since / --max-entries. The 100-record
            # buffer drops the tail, so this stays UNKNOWN rather than success.
            with self.assertRaises(oneoff.OneoffUnknown) as raised:
                oneoff.execute_job(job, fly, '60s', record)
            self.assertIn(str(raised.exception), {
                'migrate-exit-unconfirmed',
                'migrate-completed-unconfirmed',
            })
            saved = (record / 'migrate.log').read_text()
            self.assertNotIn('database.migrate.completed', saved)
            self.assertNotIn('migration.job.exit', saved)
            self.assertGreaterEqual(saved.count('migration.session_timeouts_verified'), 100)
            log_calls = [call for call in fly.calls if call[:2] == ['fly', 'logs']]
            self.assertGreaterEqual(len(log_calls), 1)
            self.assertFalse(any('--since' in call for call in log_calls))
            self.assertFalse(any('--max-entries' in call for call in log_calls))
            self.assertTrue(any('--machine' in call for call in log_calls))
            self.assertTrue(any('--no-tail' in call for call in log_calls))

    def _clock(self):
        class Clock:
            def __init__(self):
                self.t = 0.0

            def __call__(self):
                return self.t

            def monotonic(self):
                return self.t

            def sleep(self, seconds):
                self.t += max(float(seconds), 1.0)

        return Clock()

    def _live_migrate(self, fly, directory, image=None):
        image = image or ('registry.fly.io/nuni-api@sha256:' + 'ab' * 32)
        owner = self.owner_url(directory)
        record = Path(directory) / 'record'
        self.write_probe(record, image)
        code, output = self.capture(
            ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}',
             f'--owner-url-file={owner}', f'--record-dir={record}'],
            runner=fly,
        )
        return code, output, record

    def test_incomplete_migrate_logs_are_unknown_not_failure(self):
        logs = json.dumps({'event': 'migration.job.exit', 'code': 0}) + '\n'
        fly = FakeFly({'migrate': logs})
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            image = 'registry.fly.io/nuni-api@sha256:' + 'ab' * 32
            job = oneoff.planned_jobs(
                'migrate', image,
                files={'url': Path(owner), 'token': None, 'request': None},
            )[-1]
            with self.assertRaises(oneoff.OneoffUnknown) as raised:
                oneoff.execute_job(job, fly, '60s', record)
            self.assertEqual(str(raised.exception), 'migrate-completed-unconfirmed')
            self.assertNotEqual(str(raised.exception), 'machine-exit-nonzero')
            self.assertTrue((record / 'migrate.log').is_file())

    def test_live_migrate_unknown_readonly_registered_does_not_switch(self):
        logs = migrate_sequence_logs('fly machine wait returned 0 with no runner event\n')
        logs['readonly'] = [
            logs['readonly'],
            json.dumps({
                'event': 'migration.288.readonly_completed',
                'registered': True,
                'checksum': SQL_SHA256,
                'matchesExpected': True,
            }) + '\n',
        ]
        fly = FakeFly(logs)
        image = 'registry.fly.io/nuni-api@sha256:' + 'a1' * 32
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self._live_migrate(fly, directory, image)
            self.assertEqual(code, oneoff.EXIT_UNKNOWN, output)
            self.assertIn(oneoff.UNKNOWN_EVENT, output)
            self.assertIn(oneoff.READONLY_APPLIED_DECISION, output)
            self.assertIn(SQL_SHA256, output)
            self.assertNotIn('migrate_completed', output)
            self.assertNotIn('"restore"', output)
            self.assertNotIn('"rerun"', output)
            self.assertTrue((record / 'migrate.log').is_file())
        self.assertFalse(any(call[:3] == ['fly', 'machine', 'update'] for call in fly.calls))
        readonly_runs = [call for call in fly.calls if is_machine_run(call, 'readonly')]
        self.assertEqual(len(readonly_runs), 2)

    def test_live_migrate_failure_readonly_registered_is_not_clean_failure(self):
        logs = migrate_sequence_logs(json.dumps({'event': 'migration.job.exit', 'code': 1}) + '\n')
        logs['readonly'] = [
            logs['readonly'],
            json.dumps({
                'event': 'migration.288.readonly_completed',
                'registered': True,
                'checksum': SQL_SHA256,
                'matchesExpected': True,
            }) + '\n',
        ]
        fly = FakeFly(logs)
        image = 'registry.fly.io/nuni-api@sha256:' + 'a2' * 32
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self._live_migrate(fly, directory, image)
            self.assertEqual(code, oneoff.EXIT_UNKNOWN, output)
            self.assertIn(oneoff.READONLY_APPLIED_DECISION, output)
            self.assertIn('migrate-exit-nonzero', output)
            self.assertNotIn('migrate_completed', output)
            self.assertNotIn('"restore"', output)
            self.assertNotIn('"rerun"', output)
        self.assertFalse(any(call[:3] == ['fly', 'machine', 'update'] for call in fly.calls))
        self.assertEqual(len([call for call in fly.calls if is_machine_run(call, 'readonly')]), 2)

    def test_live_migrate_unknown_readonly_unregistered_stopped_is_failed(self):
        logs = migrate_sequence_logs('fly machine wait returned 0 with no runner event\n')
        fly = FakeFly(logs)
        image = 'registry.fly.io/nuni-api@sha256:' + 'a3' * 32
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self._live_migrate(fly, directory, image)
            self.assertEqual(code, oneoff.EXIT_FAILED, output)
            self.assertIn(oneoff.UNKNOWN_EVENT, output)
            self.assertIn('migrate-exit-unconfirmed', output)
            self.assertIn('"decision": "failed"', output)
            self.assertNotIn('migrate_completed', output)
            self.assertNotIn(oneoff.READONLY_APPLIED_DECISION, output)
        self.assertEqual(len([call for call in fly.calls if is_machine_run(call, 'readonly')]), 2)

    def test_live_migrate_unknown_readonly_unregistered_started_keeps_waiting(self):
        logs = migrate_sequence_logs('checksum pass still running\n')
        fly = FakeFly(logs, started_polls={'migrate': 99})
        image = 'registry.fly.io/nuni-api@sha256:' + 'a4' * 32
        clock = self._clock()
        with tempfile.TemporaryDirectory() as directory:
            with unittest.mock.patch.object(oneoff.time, 'monotonic', clock.monotonic):
                with unittest.mock.patch.object(oneoff.time, 'sleep', clock.sleep):
                    with unittest.mock.patch.dict(oneoff.TOTAL_WAIT_SECONDS, {
                        'precheck': 30, 'readonly': 30, 'timeout-preflight': 30,
                        'migrate': 1, 'grantsB': 30,
                    }):
                        code, output, record = self._live_migrate(fly, directory, image)
            self.assertEqual(code, oneoff.EXIT_UNKNOWN, output)
            self.assertIn(oneoff.UNKNOWN_EVENT, output)
            self.assertIn(oneoff.KEEP_WAITING_GUIDANCE, output)
            self.assertNotIn('migrate_completed', output)
            self.assertNotIn('"restore"', output)
            self.assertNotIn('"rerun"', output)
            self.assertTrue((record / 'migrate.log').is_file())
        migrate_ids = [mid for mid, mode in fly._mode_by_machine.items() if mode == 'migrate']
        destroy_ids = [call[3] for call in fly.calls if call[:3] == ['fly', 'machine', 'destroy']]
        self.assertTrue(migrate_ids)
        for mid in migrate_ids:
            self.assertNotIn(mid, destroy_ids)
        self.assertFalse(any(call[:3] == ['fly', 'machine', 'update'] for call in fly.calls))
        self.assertEqual(len([call for call in fly.calls if is_machine_run(call, 'readonly')]), 2)

    def _assert_unregistered_keep_waiting(self, code, output, fly):
        self.assertEqual(code, oneoff.EXIT_UNKNOWN, output)
        self.assertIn(oneoff.UNKNOWN_EVENT, output)
        self.assertIn(oneoff.KEEP_WAITING_GUIDANCE, output)
        self.assertNotIn('migrate_completed', output)
        self.assertNotIn('"restore"', output)
        self.assertNotIn('"rerun"', output)
        self.assertNotIn(oneoff.READONLY_APPLIED_DECISION, output)
        self.assertFalse(any(call[:3] == ['fly', 'machine', 'update'] for call in fly.calls))
        migrate_ids = [mid for mid, mode in fly._mode_by_machine.items() if mode == 'migrate']
        destroy_ids = [call[3] for call in fly.calls if call[:3] == ['fly', 'machine', 'destroy']]
        self.assertTrue(migrate_ids)
        for mid in migrate_ids:
            self.assertNotIn(mid, destroy_ids)
            self.assertIn(mid, output)
        self.assertEqual(len([call for call in fly.calls if is_machine_run(call, 'readonly')]), 2)

    def _live_migrate_short_budget(self, fly, directory, image):
        clock = self._clock()
        with unittest.mock.patch.object(oneoff.time, 'monotonic', clock.monotonic):
            with unittest.mock.patch.object(oneoff.time, 'sleep', clock.sleep):
                with unittest.mock.patch.dict(oneoff.TOTAL_WAIT_SECONDS, {
                    'precheck': 30, 'readonly': 30, 'timeout-preflight': 30,
                    'migrate': 1, 'grantsB': 30,
                }):
                    return self._live_migrate(fly, directory, image)

    def test_live_migrate_unknown_readonly_unregistered_none_state_keeps_waiting(self):
        logs = migrate_sequence_logs('checksum pass still running\n')
        fly = FakeFly(logs, list_state={'migrate': None})
        image = 'registry.fly.io/nuni-api@sha256:' + 'b1' * 32
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self._live_migrate_short_budget(fly, directory, image)
            self._assert_unregistered_keep_waiting(code, output, fly)

    def test_live_migrate_unknown_readonly_unregistered_unknown_state_keeps_waiting(self):
        logs = migrate_sequence_logs('checksum pass still running\n')
        fly = FakeFly(logs, list_state={'migrate': 'unknown'})
        image = 'registry.fly.io/nuni-api@sha256:' + 'b2' * 32
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self._live_migrate_short_budget(fly, directory, image)
            self._assert_unregistered_keep_waiting(code, output, fly)
            self.assertIn('"state": "unknown"', output)

    def test_live_migrate_unknown_readonly_unregistered_stopping_keeps_waiting(self):
        logs = migrate_sequence_logs('checksum pass still running\n')
        fly = FakeFly(logs, list_state={'migrate': 'stopping'})
        image = 'registry.fly.io/nuni-api@sha256:' + 'b3' * 32
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self._live_migrate_short_budget(fly, directory, image)
            self._assert_unregistered_keep_waiting(code, output, fly)
            self.assertIn('"state": "stopping"', output)

    def test_live_migrate_valueerror_without_state_is_unknown_not_failed(self):
        logs = migrate_sequence_logs('checksum pass still running\n')
        fly = FakeFly(logs, raise_on_list={'migrate': 'list-api-failed'})
        image = 'registry.fly.io/nuni-api@sha256:' + 'b4' * 32
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self._live_migrate(fly, directory, image)
            self._assert_unregistered_keep_waiting(code, output, fly)
            self.assertIn('list-api-failed', output)
            events = [row for row in self.events(output) if row.get('event') == oneoff.UNKNOWN_EVENT]
            self.assertTrue(events)
            self.assertTrue(any(row.get('machine') for row in events))
            self.assertFalse(any(row.get('state') in oneoff.STOPPED_STATES for row in events))

    def test_live_migrate_log_read_error_keeps_machine_id_and_is_unknown_if_unstopped(self):
        logs = migrate_sequence_logs('checksum pass still running\n')
        fly = FakeFly(logs, started_polls={'migrate': 99}, raise_on_logs={'migrate': 'log-read-failed'})
        image = 'registry.fly.io/nuni-api@sha256:' + 'b5' * 32
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self._live_migrate_short_budget(fly, directory, image)
            self._assert_unregistered_keep_waiting(code, output, fly)
            self.assertIn('log-read-failed', output)
            events = [row for row in self.events(output) if row.get('event') == oneoff.UNKNOWN_EVENT]
            self.assertTrue(any(row.get('machine') for row in events))
            self.assertTrue(any(row.get('state') == 'started' for row in events))

    def test_list_api_failure_keeps_polling_and_is_not_treated_as_gone(self):
        logs = migrate_sequence_logs('checksum pass still running\n')
        fly = FakeFly(logs, list_unreadable={'migrate': True})
        image = 'registry.fly.io/nuni-api@sha256:' + 'b6' * 32
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self._live_migrate_short_budget(fly, directory, image)
            self._assert_unregistered_keep_waiting(code, output, fly)
            self.assertIn('"state": "unknown"', output)
            waits = [call for call in fly.calls if call[:3] == ['fly', 'machine', 'wait']]
            lists = [call for call in fly.calls if call[:3] == ['fly', 'machines', 'list']]
            self.assertGreaterEqual(len(waits), 2)
            self.assertGreaterEqual(len(lists), 2)

    def test_live_migrate_gone_machine_unregistered_is_unknown_not_failed(self):
        logs = migrate_sequence_logs('checksum pass still running\n')
        fly = FakeFly(logs, omit_from_list={'migrate': True})
        image = 'registry.fly.io/nuni-api@sha256:' + 'b7' * 32
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self._live_migrate(fly, directory, image)
            self._assert_unregistered_keep_waiting(code, output, fly)

    def test_live_migrate_unknown_readonly_unregistered_destroyed_is_failed(self):
        logs = migrate_sequence_logs('fly machine wait returned 0 with no runner event\n')
        fly = FakeFly(logs, list_state={'migrate': 'destroyed'})
        image = 'registry.fly.io/nuni-api@sha256:' + 'b8' * 32
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self._live_migrate(fly, directory, image)
            self.assertEqual(code, oneoff.EXIT_FAILED, output)
            self.assertIn('"decision": "failed"', output)
            self.assertNotIn('migrate_completed', output)
            self.assertNotIn(oneoff.READONLY_APPLIED_DECISION, output)
            self.assertNotIn(oneoff.KEEP_WAITING_GUIDANCE, output)
        migrate_ids = [mid for mid, mode in fly._mode_by_machine.items() if mode == 'migrate']
        destroy_ids = [call[3] for call in fly.calls if call[:3] == ['fly', 'machine', 'destroy']]
        for mid in migrate_ids:
            self.assertNotIn(mid, destroy_ids)
        self.assertEqual(len([call for call in fly.calls if is_machine_run(call, 'readonly')]), 2)

    def test_inspect_machine_list_distinguishes_gone_from_list_api_failure(self):
        machine = '28794d0a93d0d8'
        gone = json.dumps([
            {'id': SERVING_ID, 'state': 'started', 'events': []},
            {'id': DO_NOT_TOUCH_ID, 'state': 'stopped', 'events': []},
        ])
        self.assertEqual(oneoff.inspect_machine_list(gone, machine)[0], 'gone')
        self.assertIsNone(oneoff.machine_state(gone, machine))
        unreadable = 'Error: failed to list machines\n'
        self.assertEqual(oneoff.inspect_machine_list(unreadable, machine)[0], 'list-unconfirmed')
        self.assertEqual(oneoff.machine_state(unreadable, machine), 'unknown')
        unknown_flag = flyctl_v04118_unknown_json_flag()
        self.assertEqual(oneoff.inspect_machine_list(unknown_flag, machine)[0], 'list-unconfirmed')
        listed = flyctl_v04118_list_json(machine, state='stopping')
        self.assertEqual(oneoff.inspect_machine_list(listed, machine)[0], 'listed')
        self.assertEqual(oneoff.machine_state(listed, machine), 'stopping')
        missing_state = flyctl_v04118_list_json(machine, state='started', include_state=False)
        self.assertEqual(oneoff.inspect_machine_list(missing_state, machine)[0], 'listed')
        self.assertEqual(oneoff.machine_state(missing_state, machine), 'unknown')

    def test_total_timeout_with_complete_logs_and_stopped_is_success(self):
        fly = FakeFly({'migrate': migrate_success_logs()}, wait_ok=False, started_polls=1)
        clock = self._clock()
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            image = 'registry.fly.io/nuni-api@sha256:' + 'a5' * 32
            job = oneoff.planned_jobs(
                'migrate', image,
                files={'url': Path(owner), 'token': None, 'request': None},
            )[-1]
            result = oneoff.execute_job(
                job, fly, '60s', record, clock=clock, sleep=clock.sleep, total_seconds=1)
            self.assertEqual(result['evaluation']['jobExit'], 0)
            self.assertTrue(result['evaluation']['completed'])
            self.assertEqual(result['state'], 'stopped')
            self.assertTrue((record / 'migrate.log').is_file())
            self.assertTrue(any(call[:3] == ['fly', 'machine', 'destroy'] for call in fly.calls))

    def test_same_second_log_pagination_does_not_drop_entries(self):
        verified = json.dumps({
            'event': 'migration.session_timeouts_verified',
            'settings': [
                {'name': 'idle_in_transaction_session_timeout', 'setting': '90000', 'unit': 'ms'},
                {'name': 'lock_timeout', 'setting': '5000', 'unit': 'ms'},
                {'name': 'statement_timeout', 'setting': '60000', 'unit': 'ms'},
            ],
        })
        boundary = '2026-12-12T14:22:44Z'
        same_second = [verified, verified, json.dumps(MIGRATE_COMPLETED_EVENT),
                       json.dumps(MIGRATE_JOB_OK_EVENT)]
        stamps = [boundary] * len(same_second)
        raw = '\n'.join(same_second) + '\n'
        fly = FakeFly({'migrate': raw}, log_page_size=100, log_stamps=stamps)
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            image = 'registry.fly.io/nuni-api@sha256:' + 'a6' * 32
            job = oneoff.planned_jobs(
                'migrate', image,
                files={'url': Path(owner), 'token': None, 'request': None},
            )[-1]
            result = oneoff.execute_job(job, fly, '60s', record)
            self.assertEqual(result['evaluation']['jobExit'], 0)
            self.assertTrue(result['evaluation']['completed'])
            saved = (record / 'migrate.log').read_text()
            self.assertIn('database.migrate.completed', saved)
            self.assertIn('migration.job.exit', saved)
            self.assertGreaterEqual(saved.count('migration.session_timeouts_verified'), 2)
            log_calls = [call for call in fly.calls if call[:2] == ['fly', 'logs']]
            self.assertEqual(len(log_calls), 1)
            self.assertFalse(any('--since' in call for call in log_calls))
            self.assertFalse(any('--max-entries' in call for call in log_calls))

    def test_fly_logs_never_passes_unsupported_v04118_flags(self):
        argv = oneoff.machine_logs_argv('aaaaaaaaaaaa01')
        self.assertEqual(argv[:2], ['fly', 'logs'])
        self.assertIn('--no-tail', argv)
        self.assertIn('--machine', argv)
        self.assertIn('--json', argv)
        self.assertIn('--region', argv)
        self.assertIn('-a', argv)
        self.assertNotIn('--max-entries', argv)
        self.assertNotIn('--since', argv)
        for name in oneoff.argv_flag_names(argv):
            self.assertIn(name, oneoff.FLYCTL_V04118_LOGS_FLAGS)
        fly = FakeFly({
            'precheck': json.dumps({'event': 'grants.precheck_completed', 'duplicateAccounts': 0}) + '\n',
        })
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            code, output = self.capture(
                ['--mode=precheck', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
            self.assertEqual(code, 0, output)
        log_calls = [call for call in fly.calls if call[:2] == ['fly', 'logs']]
        self.assertTrue(log_calls)
        for call in log_calls:
            self.assertNotIn('--max-entries', call)
            self.assertNotIn('--since', call)
            self.assertIn('--no-tail', call)
            self.assertIn('--machine', call)
            for name in oneoff.argv_flag_names(call):
                self.assertIn(name, oneoff.FLYCTL_V04118_LOGS_FLAGS, call)
        with self.assertRaisesRegex(ValueError, 'fly-unknown-flag'):
            oneoff.refuse_unsupported_logs_flags([
                'fly', 'logs', '-a', oneoff.APP, '--machine', 'aaaaaaaaaaaa01',
                '--no-tail', '--max-entries', '5000',
            ])
        with self.assertRaisesRegex(ValueError, 'fly-unknown-flag'):
            oneoff.refuse_unsupported_logs_flags([
                'fly', 'logs', '-a', oneoff.APP, '--machine', 'aaaaaaaaaaaa01',
                '--no-tail', '--since', '2026-12-12T00:00:00Z',
            ])

    def test_record_dir_redacts_urls_before_destroy(self):
        leaked = 'connect ' + OWNER_URI + '\n' + json.dumps({
            'event': 'grants.precheck_completed', 'duplicateAccounts': 0,
        }) + '\n'
        fly = FakeFly({'precheck': leaked})
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            record = Path(directory) / 'record'
            code, output = self.capture(
                ['--mode=precheck', f'--confirm={oneoff.LIVE_CONFIRM}',
                 f'--owner-url-file={owner}', f'--record-dir={record}'],
                runner=fly,
            )
            self.assertEqual(code, 0, output)
            saved = (record / 'precheck.log').read_text()
            self.assertNotIn('placeholder', saved)
            self.assertNotIn('postgresql://', saved)
            self.assertIn('[redacted]', saved)

    def test_oneoff_files_are_not_in_the_packaged_overlay(self):
        spec = importlib.util.spec_from_file_location('prepare', HERE / 'prepare.py')
        prepare = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prepare)
        for name in (
            'run_oneoff_288.py', 'readonly-288.mjs', 'fly-migrate-288.mjs',
            'launch-288-migrate.mjs', 'timeout-preflight-288.mjs',
            'verify-288-owner.mjs', 'create_restore_point.py',             'inject-owner-url.mjs',
            'database-runtime-config.fixture.mjs',
        ):
            self.assertTrue((HERE / name).is_file(), name)
            self.assertNotIn(f'deploy/nuni-api/account-linking/{name}', prepare.OVERLAY_PATHS)

    def test_redact_strips_connection_strings(self):
        text = oneoff.redact('fail postgresql://neondb_owner:placeholder@db.example.internal/nuni_database')
        self.assertNotIn('placeholder', text)
        self.assertNotIn('postgresql://', text)

    def test_readme_documents_key_setup_and_288_rollback(self):
        readme = (HERE / 'README.md').read_text()
        self.assertIn('fly machine update 857656ef1e7798', readme)
        self.assertIn('fly machine update d897e35f345428', readme)
        self.assertIn('8303d0c7191918', readme)
        self.assertIn('fly secrets set --app nuni-web --stage', readme)
        self.assertIn('Never `fly secrets set`', readme)
        self.assertIn('pre-288-prod-', readme)
        self.assertIn('create_restore_point.py', readme)
        self.assertIn('no down sql', readme.lower())
        self.assertIn('run_oneoff_288.py', readme)
        self.assertIn('inject-owner-url.mjs', readme)
        self.assertIn('launch-288-migrate.mjs', readme)
        self.assertIn('root-readonly', readme)
        self.assertIn('1000:1000', readme)
        self.assertIn('verifier-is-writable', readme)
        self.assertIn('chmod 0444', readme)
        self.assertIn('--mode=probe-root', readme)
        self.assertIn('statically import', readme)
        self.assertIn('init.exec', readme)
        self.assertIn("user=root", readme)
        self.assertIn('entrypoint', readme)
        self.assertIn('getgroups', readme)
        self.assertIn('uid=0', readme)
        self.assertIn('uid=1000', readme)
        self.assertIn('probe.root', readme)
        self.assertIn('probe.dropped', readme)
        self.assertIn('probe.tls-config ok', readme)
        self.assertIn('--preflight-tls', readme)
        self.assertIn('sslmode', readme)
        self.assertIn('DATABASE_TLS_MODE', readme)
        self.assertIn('verify-full', readme)
        self.assertIn('tls-not-enforced', readme)
        self.assertIn('probe-root-required', readme)
        self.assertIn('setgroups', readme)
        self.assertIn('BusyBox', readme)
        self.assertIn('Do **not** set `auto_destroy`', readme)
        self.assertIn('Main child exited normally with code: 0', readme)
        self.assertIn('chmod 000', readme)
        self.assertNotIn('su-exec', (HERE / 'launch-288-migrate.mjs').read_text())
        self.assertIn('--owner-url-file', readme)
        self.assertIn('--neon-token-file', readme)
        self.assertIn('neonctl connection-string', readme)
        self.assertIn('--role-name neondb_owner', readme)
        self.assertIn('--project-id orange-breeze-10512949', readme)
        self.assertIn('chmod 0600', readme)
        self.assertIn('neonctl branches create', readme)
        self.assertIn('--parent br-broad-cell-b33p2qst', readme)
        self.assertIn('owner-credential-required', readme)
        self.assertIn('Never fall back to `DATABASE_URL`', readme)
        self.assertIn('nuni-api has **no** `MIGRATION_DATABASE_URL`', readme)
        self.assertIn('migration.job.exit', readme)
        self.assertIn('database.migrate.completed', readme)
        self.assertIn('DURATION-MEASUREMENT.md', readme)
        self.assertIn('checksum', readme)
        self.assertIn('30 分鐘', readme)
        self.assertIn('--max-entries', readme)
        self.assertIn('--since', readme)
        self.assertIn('**沒有** `--max-entries`', readme)
        self.assertIn('**沒有** `--since`', readme)
        self.assertIn('oneoff.288.unknown', readme)
        self.assertIn('applied, proceed to image switch path', readme)
        self.assertIn('keep-waiting', readme)
        self.assertIn('stopping', readme)
        self.assertIn('未確認停止', readme)
        self.assertIn('ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a', readme)
        self.assertIn('**不** destroy', readme)
        self.assertIn('只表示狀態，不能當 runner 退出碼', readme)
        self.assertIn('fly machines list', readme)
        self.assertIn('v0.4.118', readme)
        self.assertIn('unknown flag', readme)
        self.assertIn('fly-unknown-flag', readme)
        self.assertIn('app[<id>]', readme)
        self.assertIn('fly logs --no-tail', readme)
        self.assertIn('precheck-unconfirmed', readme)
        self.assertIn('不是** NDJSON', readme)
        self.assertIn('raw_decode', readme)
        self.assertIn('meta.Instance', readme)
        self.assertIn('44963b6d1b9e85219f7b18612c7b75ee7d64c008', readme)
        self.assertIn('apps/web/src/lib/server/tronClassCampusSignIn.ts', readme)
        self.assertIn('1–64', readme)
        self.assertIn('f1106d8b63a4a583d1a6ba1a621d550858f0d282', readme)
        self.assertIn('bd1f3a2d03f3550f5fcc32242c05b97ee6bbff90', readme)
        self.assertIn('dae036adfc8d49bfdf9b6ee3bc6af624da85185e', readme)
        self.assertIn('live deploy evidence', readme)
        self.assertNotIn('still has no Web signer file', readme)
        order = readme.split('### Recommended production order', 1)[1].split('This overlay', 1)[0]
        probe_at = order.index('--mode=probe-root')
        migrate_at = order.index('--mode=migrate')
        switch_at = order.index('fly machine update 857656ef1e7798')
        grants_at = order.index('--mode=grantsB')
        self.assertLess(probe_at, migrate_at)
        self.assertLess(migrate_at, switch_at)
        self.assertLess(switch_at, grants_at)
        self.assertIsNone(re.search(r'NUNI_API_PRODUCTION_DIGEST=[0-9a-fA-F]{64}', readme))
        host = (HERE / 'platform-entry-host.mjs').read_text()
        self.assertIn('env.NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY', host)
        self.assertIn('env.NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID', host)
        self.assertIn('env = process.env', host)
        wrapper = (HERE / 'fly-migrate-288.mjs').read_text()
        self.assertIn('/app/apps/api/dist/migrate.js', wrapper)
        self.assertIn('root-readonly/verify-288-owner.mjs', wrapper)
        self.assertIn('reason', wrapper)
        self.assertIn('ownerChildEnv', wrapper)
        launcher = (HERE / 'launch-288-migrate.mjs').read_text()
        self.assertIn('chown', launcher)
        self.assertIn('0o444', launcher)
        self.assertIn('0o000', launcher)
        self.assertNotIn('setpriv', launcher)
        self.assertNotIn('--reuid', launcher)
        self.assertIn('uid: NODE_UID', launcher)
        self.assertIn('gid: NODE_GID', launcher)
        self.assertIn('setgroups', launcher)
        self.assertIn('launcher-not-root', launcher)
        self.assertIn('privilege-drop-failed', launcher)
        self.assertIn('--probe-root', launcher)
        self.assertIn('--print-dropped-identity', launcher)
        self.assertIn('--preflight-tls', launcher)
        self.assertIn('readDatabaseRuntimeConfig', launcher)
        self.assertIn('/app/apps/api/dist/migrate.js', launcher)
        self.assertNotIn('/app/apps/api/dist/database-runtime-config.js', launcher)
        self.assertIn('loadReadDatabaseRuntimeConfig', launcher)
        self.assertIn('relativeImportPaths', launcher)
        dockerfile = (HERE / 'testdata/apps-api-Dockerfile').read_text()
        self.assertIn('COPY --from=build /app/apps/api/dist ./apps/api/dist', dockerfile)
        self.assertIn('CMD ["node", "apps/api/dist/index.js"]', dockerfile)
        self.assertNotIn('database-runtime-config', dockerfile)
        tsup = (HERE / 'testdata/apps-api-tsup.config.ts').read_text()
        self.assertIn('src/migrate.ts', tsup)
        self.assertIn('format: ["esm"]', tsup)
        self.assertNotIn('database-runtime-config', tsup)
        split = (HERE / 'testdata/api-dist-split/migrate.js').read_text()
        self.assertIn('from "./chunk-4S45VAVE.js"', split)
        self.assertNotIn('export function readDatabaseRuntimeConfig', split)
        self.assertIn(
            'export function readDatabaseRuntimeConfig',
            (HERE / 'testdata/api-dist-split/chunk-4S45VAVE.js').read_text(),
        )
        self.assertIn('walk relative ESM imports', readme)
        self.assertIn('chunk-*.js', readme)
        self.assertIn('re-wrap', readme)
        self.assertIn("SET LOCAL lock_timeout = '5s'", readme)
        self.assertIn("SET LOCAL statement_timeout = '60s'", readme)
        self.assertIn("SET LOCAL idle_in_transaction_session_timeout = '90s'", readme)
        self.assertIn('timeout-preflight', readme)
        self.assertIn('migration.session_timeouts_mismatch', readme)
        self.assertIn('migration.session_timeouts_preflight_ok', readme)
        self.assertIn('every', readme.lower())
        self.assertIn('ACCESS EXCLUSIVE', readme)
        self.assertIn('migration-transaction-start-unverified', readme)
        self.assertIn('DATABASE_LOCK_TIMEOUT_MS', readme)
        self.assertIn('Serving API machines connect as **`neondb_owner`**', readme)
        self.assertNotIn('--mode=role-lock-timeout', (HERE / 'run_oneoff_288.py').read_text())
        self.assertNotIn('role-lock-timeout', (HERE / 'run_oneoff_288.py').read_text())
        verifier = (HERE.parent / 'composed' / 'verify-migration-session.mjs').read_text()
        self.assertIn("SET LOCAL lock_timeout = '5s'", verifier)
        self.assertIn("SET LOCAL statement_timeout = '60s'", verifier)
        self.assertIn("SET LOCAL idle_in_transaction_session_timeout = '90s'", verifier)
        self.assertIn('migration.session_timeouts_mismatch', verifier)
        self.assertIn('interceptClientQuery', verifier)
        self.assertIn('classifyTransactionStart', verifier)
        self.assertNotIn('WeakSet', verifier)
        self.assertNotIn('checked.has', verifier)
        self.assertNotIn('ALTER ROLE', verifier)
        self.assertNotIn('DATABASE_LOCK_TIMEOUT_MS', verifier)
        self.assertNotIn('PGOPTIONS', verifier)
        self.assertNotIn('lock_timeout', (HERE / '288_platform_tronclass_entry_and_google_link.sql').read_text())
        fixture = (HERE / 'database-runtime-config.fixture.mjs').read_text()
        self.assertNotIn('DATABASE_LOCK_TIMEOUT_MS', fixture)
        self.assertNotIn('lock_timeout', fixture)
        self.assertNotIn("from './inject-owner-url.mjs'", launcher)
        self.assertIn("import('./inject-owner-url.mjs')", launcher)
        self.assertNotIn('su-exec', launcher)
        owner = (HERE / 'verify-288-owner.mjs').read_text()
        self.assertIn("REQUIRED_ROLE = 'neondb_owner'", owner)
        self.assertIn("FORBIDDEN_ROLE = 'nuni_migrator'", owner)
        inject = (HERE / 'inject-owner-url.mjs').read_text()
        self.assertIn('owner-database-url', inject)
        self.assertIn('console.neon.tech', inject)
        self.assertIn('connection_uri', inject)
        self.assertIn('FETCH_TIMEOUT_MS', inject)
        self.assertIn('neon-connection-uri-timeout', inject)
        self.assertIn('sanitizeOwnerUrl', inject)
        self.assertIn('sslmode', inject)
        self.assertIn('channel_binding', inject)
        self.assertIn('DATABASE_TLS_MODE', inject)
        self.assertIn('verify-full', inject)
        self.assertIn('tls-not-enforced', inject)
        grants = (HERE / 'apply-288-grants.mjs').read_text()
        self.assertIn('postgresTlsClientOptions', grants)
        self.assertIn('rejectUnauthorized', inject)
        readonly = (HERE / 'readonly-288.mjs').read_text()
        self.assertIn('postgresTlsClientOptions', readonly)
        signer = HERE.parents[2] / 'apps/web/src/lib/server/tronClassCampusSignIn.ts'
        self.assertTrue(signer.exists())
        signer_blob = subprocess.check_output(['git', 'hash-object', str(signer)], text=True).strip()
        self.assertEqual(signer_blob, 'dae036adfc8d49bfdf9b6ee3bc6af624da85185e')


if __name__ == '__main__':
    unittest.main()
