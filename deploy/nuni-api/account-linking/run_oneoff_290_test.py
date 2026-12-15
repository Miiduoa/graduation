"""Tests for run_oneoff_288.py --mode=readonly290 / --mode=migrate290.

Reuses the flyctl v0.4.118 fake from run_oneoff_288_test.py. Nothing here talks
to Fly, Neon or a database.
"""
import contextlib
from datetime import datetime, timezone
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest

HERE = Path(__file__).resolve().parent


def load_module(name, filename):
    spec = importlib.util.spec_from_file_location(name, HERE / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


fixtures = load_module('run_oneoff_288_test_fixtures', 'run_oneoff_288_test.py')
oneoff = fixtures.oneoff
FakeFly = fixtures.FakeFly
is_machine_run = fixtures.is_machine_run
fly_run_name = fixtures.fly_run_name

CHECKSUM_288 = 'ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a'
CHECKSUM_290 = '0f920ad87d234a0f41f7b553a4306168a06c21d806e9013519a849de1ff8eadd'
CHECKSUM_287 = 'b3b2b66d013df5a5a988032fafd45b1823bc41c75e03a6b05abc83c2cec85aaf'
CHECKSUM_289 = 'dfdbf4c62063e5ab77f3f7c112b83593f3a5a120b13278df54c2ededd7e96a75'
BASELINE_CHECKSUM = 'f' * 64
ID_288 = '288_platform_tronclass_entry_and_google_link'
ID_290 = '290_platform_tronclass_login_schools'
ID_287 = '287_platform_assistant_assignment_permission'
ID_289 = '289_platform_assistant_tronclass_permission'
OWNER_URI = 'postgresql://neondb_owner:placeholder@ep-direct.neon.tech/nuni_database'
RESTORE_ID = 'br-quiet-lake-a1b2c3d4'


def default_object_owners(owner='nuni_migrator'):
    return [
        {
            'schema': 'public',
            'name': 'platform_assistant_permissions',
            'kind': 'table',
            'owner': owner,
        },
        {
            'schema': 'public',
            'name': 'schema_migrations',
            'kind': 'table',
            'owner': owner,
        },
    ]


def readonly290_logs(registered288=True, checksum288=CHECKSUM_288, registered290=False,
                     checksum290=None, image288=CHECKSUM_288, image290=CHECKSUM_290,
                     registered287=False, checksum287=None, image287=CHECKSUM_287,
                     registered289=False, checksum289=None, image289=CHECKSUM_289,
                     pending=None, unexpected=None, drift=None, role='neondb_owner',
                     baseline_registered=True, baseline_checksum=BASELINE_CHECKSUM,
                     baseline_expected=BASELINE_CHECKSUM,
                     object_owners=None, object_owner_settable=True,
                     object_owner_member=None,
                     manifest_insert_held=True, object_owner_gate=None,
                     object_owner_role=None, manifest_owner=None,
                     includes_286=None):
    if pending is None:
        pending = [] if registered290 else [ID_290]
    owners = default_object_owners() if object_owners is None else object_owners
    alter_owner = None
    for row in owners:
        if row.get('name') == 'platform_assistant_permissions':
            alter_owner = row.get('owner')
            break
    if object_owner_role is None:
        object_owner_role = alter_owner
    if manifest_owner is None:
        for row in owners:
            if row.get('name') == 'schema_migrations':
                manifest_owner = row.get('owner')
                break
    if object_owner_gate is None:
        if alter_owner != 'nuni_migrator':
            object_owner_gate = 'object-owner-mismatch'
        elif object_owner_settable is not True:
            object_owner_gate = 'owner-role-not-settable'
    event = {
        'event': 'migration.290.readonly_completed',
        'role': role,
        'migration287': {
            'registered': registered287,
            'checksum': checksum287 if registered287 else None,
            'matchesExpected': registered287 and checksum287 == CHECKSUM_287,
            'imageChecksum': image287,
            'imageMatchesExpected': image287 == CHECKSUM_287,
        },
        'migration289': {
            'registered': registered289,
            'checksum': checksum289 if registered289 else None,
            'matchesExpected': registered289 and checksum289 == CHECKSUM_289,
            'imageChecksum': image289,
            'imageMatchesExpected': image289 == CHECKSUM_289,
        },
        'migration288': {
            'registered': registered288,
            'checksum': checksum288 if registered288 else None,
            'matchesExpected': registered288 and checksum288 == CHECKSUM_288,
            'imageChecksum': image288,
            'imageMatchesExpected': image288 == CHECKSUM_288,
        },
        'migration290': {
            'registered': registered290,
            'checksum': checksum290,
            'matchesExpected': checksum290 == CHECKSUM_290,
            'imageChecksum': image290,
            'imageMatchesExpected': image290 == CHECKSUM_290,
        },
        'baseline': {
            'registered': baseline_registered,
            'checksum': baseline_checksum if baseline_registered else None,
            'expectedChecksum': baseline_expected,
            'matchesExpected': (
                baseline_registered
                and baseline_checksum == baseline_expected
            ),
        },
        'pending': pending,
        'unexpected': unexpected or [],
        'checksumDrift': drift or [],
        'includes286': (
            any(
                str(item).startswith('286_')
                for group in (pending, unexpected or [], drift or [])
                for item in group
            ) if includes_286 is None else bool(includes_286)
        ),
        'imageCount': 290,
        'registeredCount': 289,
        'objectOwners': owners,
        'objectOwnerRole': object_owner_role,
        'objectOwnerSettable': object_owner_settable,
        'objectOwnerMember': (
            object_owner_settable if object_owner_member is None else object_owner_member
        ),
        'manifestOwner': manifest_owner,
        'manifestInsertHeld': manifest_insert_held,
        'objectOwnerGate': object_owner_gate,
    }
    return json.dumps(event) + '\n'


def ready_then_applied():
    return [
        readonly290_logs(),
        readonly290_logs(registered290=True, checksum290=CHECKSUM_290),
    ]


def sequence_logs(readonly=None, migrate_log=None):
    return {
        'readonly': ready_then_applied() if readonly is None else readonly,
        'timeout-preflight': fixtures.TIMEOUT_PREFLIGHT_OK_LOGS,
        'migrate': fixtures.migrate_success_logs() if migrate_log is None else migrate_log,
    }


def neonctl_ok(name_from_argv=True, branch=None, wrap=True, extra=''):
    def answer(argv):
        name = argv[argv.index('--name') + 1] if name_from_argv else 'someone-else'
        payload = branch or {
            'id': RESTORE_ID,
            'name': name,
            'parent_id': oneoff.NEON_PRODUCTION_BRANCH,
            'created_at': '2026-12-14T16:00:00Z',
        }
        body = {'branch': payload} if wrap else payload
        return SimpleNamespace(returncode=0, stdout=json.dumps(body) + extra, stderr='')
    return answer


class Runner:
    """Sends neonctl calls to a fake and everything else to FakeFly, keeping order."""

    def __init__(self, fly, neonctl=None):
        self.fly = fly
        self.neonctl = neonctl or neonctl_ok()
        self.order = []
        self.neon_calls = []

    def __call__(self, argv):
        if argv and argv[0] == 'neonctl':
            self.neon_calls.append(list(argv))
            self.order.append('neonctl')
            return self.neonctl(argv)
        if argv[:3] == ['fly', 'machine', 'run']:
            self.order.append(fly_run_name(argv))
        return self.fly(argv)

    def runs(self):
        return [step for step in self.order if step != 'neonctl']


class Oneoff290Tests(unittest.TestCase):
    image = 'registry.fly.io/nuni-api@sha256:' + '29' * 32

    def capture(self, argv, runner=None):
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            code = oneoff.main(
                argv,
                runner=runner or (lambda argv: SimpleNamespace(
                    returncode=1, stdout='', stderr='no-runner')),
                env={},
            )
        return code, buffer.getvalue()

    def events(self, output):
        return [json.loads(line) for line in output.splitlines() if line.startswith('{')]

    def owner_url(self, directory):
        path = Path(directory) / 'owner-url'
        path.write_text(OWNER_URI + '\n')
        path.chmod(0o600)
        return path

    def write_probe(self, record_dir, image):
        record_dir = Path(record_dir)
        record_dir.mkdir(parents=True, exist_ok=True)
        (record_dir / oneoff.PROBE_RECORD_NAME).write_text(json.dumps({
            'ok': True,
            'image': image,
            'digest': oneoff.image_digest(image),
            'uid': 0,
            'gid': 0,
            'droppedUid': 1000,
            'droppedGid': 1000,
            'droppedGroups': [],
        }) + '\n')

    def live_migrate290(self, runner, directory, probe=True):
        owner = self.owner_url(directory)
        record = Path(directory) / 'record'
        if probe:
            self.write_probe(record, self.image)
        code, output = self.capture(
            ['--mode=migrate290', f'--confirm={oneoff.LIVE_CONFIRM_290}',
             f'--image={self.image}', f'--owner-url-file={owner}', f'--record-dir={record}'],
            runner=runner,
        )
        return code, output, record

    def assert_no_write(self, runner, code, output):
        self.assertEqual(code, oneoff.EXIT_FAILED, output)
        self.assertEqual(runner.neon_calls, [])
        self.assertFalse(any('timeout-preflight' in step for step in runner.runs()))
        self.assertFalse(any('migrate' in step for step in runner.runs()))
        self.assertNotIn('migrate_completed', output)

    def test_checksums_are_pinned_to_the_packaged_sql_and_readonly_script(self):
        self.assertEqual(oneoff.SCHOOLS_MIGRATION_ID, ID_290)
        self.assertEqual(oneoff.SCHOOLS_MIGRATION_CHECKSUM, CHECKSUM_290)
        self.assertEqual(
            hashlib.sha256((HERE / f'{ID_290}.sql').read_bytes()).hexdigest(), CHECKSUM_290)
        self.assertEqual(
            hashlib.sha256((HERE / f'{ID_288}.sql').read_bytes()).hexdigest(), CHECKSUM_288)
        script = (HERE / 'readonly-290.mjs').read_text()
        self.assertIn(f"'{ID_290}'", script)
        self.assertIn(CHECKSUM_290, script)

    def test_290_modes_require_an_explicit_candidate_image(self):
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            for mode in ('readonly290', 'migrate290'):
                code, output = self.capture(
                    [f'--mode={mode}', '--dry-run', f'--owner-url-file={owner}'])
                self.assertEqual(code, oneoff.EXIT_FAILED, output)
                self.assertIn(f'{mode}-image-required', output)

    def test_live_290_needs_its_own_confirm_token(self):
        buffer = io.StringIO()
        for token in (None, oneoff.LIVE_CONFIRM):
            argv = ['--mode=migrate290', f'--image={self.image}']
            if token:
                argv.append(f'--confirm={token}')
            with contextlib.redirect_stderr(buffer), self.assertRaises(SystemExit):
                oneoff.parse_args(argv)
        args = oneoff.parse_args([
            '--mode=migrate290', f'--confirm={oneoff.LIVE_CONFIRM_290}', f'--image={self.image}'])
        self.assertEqual(args.mode, 'migrate290')
        with contextlib.redirect_stderr(buffer), self.assertRaises(SystemExit):
            oneoff.parse_args([
                '--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM_290}', f'--image={self.image}'])

    def test_dry_run_migrate290_plans_readonly_preflight_migrate_on_the_candidate(self):
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            code, output = self.capture([
                '--mode=migrate290', '--dry-run', f'--image={self.image}',
                f'--owner-url-file={owner}',
            ])
        self.assertEqual(code, 0, output)
        events = self.events(output)
        plans = [event for event in events if event['event'] == 'oneoff.288.plan']
        self.assertEqual([plan['mode'] for plan in plans],
                         ['readonly290', 'timeout-preflight', 'migrate'])
        for plan in plans:
            self.assertEqual(plan['image'], self.image)
            self.assertTrue(plan['name'].startswith('nuni-290-'), plan['name'])
            self.assertNotIn(oneoff.PRODUCTION_IMAGE, plan['argv'])
        readonly_argv = ' '.join(plans[0]['argv'])
        self.assertIn('/opt/release/readonly-290.mjs=', readonly_argv)
        self.assertIn('/opt/release/inject-owner-url.mjs=', readonly_argv)
        self.assertEqual(plans[0]['expectedChecksum'], CHECKSUM_290)
        dry = next(event for event in events if event['event'] == 'oneoff.288.dry_run')
        self.assertTrue(dry['restorePointFirst'])
        self.assertTrue(dry['probeRequired'])
        self.assertTrue(dry['restorePoint'].startswith('pre-290-prod-'))
        self.assertEqual(dry['restorePointArgv'][:3], ['neonctl', 'branches', 'create'])
        self.assertIn('--no-compute', dry['restorePointArgv'])
        self.assertEqual(
            dry['restorePointArgv'][dry['restorePointArgv'].index('--parent') + 1],
            oneoff.NEON_PRODUCTION_BRANCH)
        migrate_plan = next(plan for plan in plans if plan['mode'] == 'migrate')
        self.assertNotIn(oneoff.SET_OBJECT_OWNER_ENV, migrate_plan['envKeys'])
        self.assertNotIn('object-owner-287289.mjs', ' '.join(migrate_plan['argv']))
        self.assertIn('object-owner-287289.mjs', ' '.join(plans[0]['argv']))
        self.assertNotIn('placeholder', output)
        self.assertNotIn('postgresql://', output)
        for machine in oneoff.FORBIDDEN_MACHINES:
            self.assertNotIn(machine, output)

    def test_restore_point_name_uses_taipei_time(self):
        moment = datetime(2026, 12, 14, 16, 5, tzinfo=timezone.utc)
        self.assertEqual(oneoff.restore_point_290_name(moment), 'pre-290-prod-20261215-0005')

    def test_live_migrate290_refuses_without_probe_record(self):
        runner = Runner(FakeFly(sequence_logs()))
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self.live_migrate290(runner, directory, probe=False)
        self.assertEqual(code, oneoff.EXIT_FAILED, output)
        self.assertIn('probe-root-required', output)
        self.assertEqual(runner.order, [])

    def test_gate_refuses_every_unsafe_shape_before_restore_point_or_writes(self):
        cases = {
            '288-not-registered': readonly290_logs(
                registered288=False, pending=[ID_288, ID_290]),
            '288-checksum-mismatch': readonly290_logs(checksum288='0' * 64),
            'image-288-checksum-mismatch': readonly290_logs(image288=None),
            '290-already-registered': readonly290_logs(
                registered290=True, checksum290=CHECKSUM_290),
            'image-290-checksum-mismatch': readonly290_logs(image290='1' * 64),
            'other-pending-migrations': readonly290_logs(pending=[ID_289, ID_290]),
            'unexpected-migration-records': readonly290_logs(unexpected=[ID_289]),
            'registered-checksum-drift': readonly290_logs(drift=['287_platform_x']),
            'role-not-owner': readonly290_logs(role='nuni_migrator'),
            'initial-schema-missing': readonly290_logs(baseline_registered=False),
            'initial-schema-checksum-mismatch': readonly290_logs(
                baseline_checksum='0' * 64),
            'initial-schema-checksum-unverified': readonly290_logs(
                baseline_expected='not-a-hash'),
        }
        for reason, logs in cases.items():
            with self.subTest(reason=reason):
                runner = Runner(FakeFly(sequence_logs(readonly=logs)))
                with tempfile.TemporaryDirectory() as directory:
                    code, output, record = self.live_migrate290(runner, directory)
                    self.assertFalse((record / oneoff.RESTORE_POINT_290_RECORD).exists())
                self.assert_no_write(runner, code, output)
                refused = next(event for event in self.events(output)
                               if event['event'] == 'oneoff.290.migrate_refused')
                self.assertIn(reason, refused['reasons'])
                self.assertFalse(refused['restorePointCreated'])

    def test_gate_lists_the_other_pending_migration(self):
        report = oneoff.parse_readonly290_logs(readonly290_logs(pending=[ID_289, ID_290]))
        self.assertEqual(oneoff.migrate290_refusals(report), ['other-pending-migrations'])
        ready = oneoff.parse_readonly290_logs(readonly290_logs())
        self.assertEqual(oneoff.migrate290_refusals(ready), [])

    def test_gate_allows_the_api_schema_sql_baseline_and_refuses_any_other_unexpected(self):
        self.assertEqual(oneoff.INITIAL_SCHEMA_MIGRATION_ID, '001_initial')
        baseline = oneoff.parse_readonly290_logs(
            readonly290_logs(unexpected=['001_initial']))
        self.assertEqual(oneoff.migrate290_refusals(baseline), [])
        other = oneoff.parse_readonly290_logs(
            readonly290_logs(unexpected=['001_initial', ID_289]))
        self.assertEqual(oneoff.migrate290_refusals(other), ['unexpected-migration-records'])
        unknown = oneoff.parse_readonly290_logs(
            readonly290_logs(unexpected=['001_not_the_baseline']))
        self.assertEqual(oneoff.migrate290_refusals(unknown), ['unexpected-migration-records'])
        applied = oneoff.parse_readonly290_logs(readonly290_logs(
            registered290=True, checksum290=CHECKSUM_290, pending=[],
            unexpected=['001_initial']))
        self.assertTrue(oneoff.migrate290_verified(applied))
        drifted = oneoff.parse_readonly290_logs(readonly290_logs(
            registered290=True, checksum290=CHECKSUM_290, pending=[],
            unexpected=['001_initial', ID_289]))
        self.assertFalse(oneoff.migrate290_verified(drifted))
        missing = oneoff.parse_readonly290_logs(readonly290_logs(baseline_registered=False))
        self.assertEqual(oneoff.migrate290_refusals(missing), ['initial-schema-missing'])
        wrong = oneoff.parse_readonly290_logs(readonly290_logs(baseline_checksum='0' * 64))
        self.assertEqual(oneoff.migrate290_refusals(wrong), ['initial-schema-checksum-mismatch'])
        null = oneoff.parse_readonly290_logs(readonly290_logs(baseline_checksum=None))
        self.assertEqual(oneoff.migrate290_refusals(null), ['initial-schema-checksum-mismatch'])
        unverified = oneoff.parse_readonly290_logs(readonly290_logs(baseline_expected='not-a-hash'))
        self.assertEqual(
            oneoff.migrate290_refusals(unverified), ['initial-schema-checksum-unverified'])
        applied_missing = oneoff.parse_readonly290_logs(readonly290_logs(
            registered290=True, checksum290=CHECKSUM_290, pending=[],
            baseline_registered=False))
        self.assertFalse(oneoff.migrate290_verified(applied_missing))
        applied_wrong = oneoff.parse_readonly290_logs(readonly290_logs(
            registered290=True, checksum290=CHECKSUM_290, pending=[],
            baseline_checksum='0' * 64))
        self.assertFalse(oneoff.migrate290_verified(applied_wrong))

    def test_live_migrate290_allows_001_initial(self):
        runner = Runner(FakeFly(sequence_logs(readonly=[
            readonly290_logs(unexpected=['001_initial']),
            readonly290_logs(
                registered290=True, checksum290=CHECKSUM_290, pending=[],
                unexpected=['001_initial']),
        ])))
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate290(runner, directory)
            self.assertEqual(code, oneoff.EXIT_OK, output)
            self.assertTrue((record / oneoff.RESTORE_POINT_290_RECORD).exists())

    def test_live_migrate290_refuses_baseline_checksum_drift_before_restore(self):
        runner = Runner(FakeFly(sequence_logs(
            readonly=readonly290_logs(baseline_checksum='0' * 64))))
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate290(runner, directory)
            self.assertFalse((record / oneoff.RESTORE_POINT_290_RECORD).exists())
        self.assert_no_write(runner, code, output)
        refused = next(event for event in self.events(output)
                       if event['event'] == 'oneoff.290.migrate_refused')
        self.assertIn('initial-schema-checksum-mismatch', refused['reasons'])
        self.assertFalse(refused['restorePointCreated'])

    def test_live_migrate290_runs_restore_point_then_preflight_then_migrate_then_verifies(self):
        runner = Runner(FakeFly(sequence_logs()))
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate290(runner, directory)
            self.assertEqual(code, oneoff.EXIT_OK, output)
            saved = json.loads((record / oneoff.RESTORE_POINT_290_RECORD).read_text())
            self.assertEqual(saved['id'], RESTORE_ID)
            self.assertTrue(saved['name'].startswith('pre-290-prod-'))
            self.assertTrue((record / 'migrate.log').is_file())
            self.assertTrue((record / 'readonly290.log').is_file())
            self.assertTrue((record / 'after-migrate' / 'readonly290.log').is_file())
            self.assertNotIn('placeholder', (record / 'migrate.log').read_text())
        steps = [step.rsplit('-', 1)[0] for step in runner.order]
        self.assertEqual(steps, [
            'nuni-290-readonly', 'neonctl', 'nuni-290-timeout-preflight',
            'nuni-290-migrate', 'nuni-290-readonly',
        ])
        neon = runner.neon_calls[0]
        self.assertEqual(neon[:3], ['neonctl', 'branches', 'create'])
        self.assertEqual(neon[neon.index('--project-id') + 1], oneoff.NEON_PROJECT_ID)
        self.assertEqual(neon[neon.index('--parent') + 1], oneoff.NEON_PRODUCTION_BRANCH)
        self.assertIn('--no-compute', neon)
        machine_runs = [call for call in runner.fly.calls if call[:3] == ['fly', 'machine', 'run']]
        for call in machine_runs:
            self.assertEqual(call[3], self.image)
        migrate_run = next(call for call in machine_runs if is_machine_run(call, 'migrate'))
        self.assertTrue(any('launch-288-migrate.mjs' in part for part in migrate_run))
        self.assertFalse(any(call[:3] == ['fly', 'machine', 'update'] for call in runner.fly.calls))
        self.assertFalse(any('secrets' in call for call in runner.fly.calls))
        completed = next(event for event in self.events(output)
                         if event['event'] == 'oneoff.290.migrate_completed')
        self.assertTrue(completed['verified'])
        self.assertEqual(completed['checksum290'], CHECKSUM_290)
        self.assertEqual(completed['restorePointId'], RESTORE_ID)
        self.assertFalse(completed['switchImage'])
        self.assertNotIn('placeholder', output)

    def test_restore_point_failure_stops_before_any_write(self):
        def refused(argv):
            return SimpleNamespace(returncode=1, stdout='', stderr='Error: not authenticated\n')
        runner = Runner(FakeFly(sequence_logs()), neonctl=refused)
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate290(runner, directory)
            self.assertFalse((record / oneoff.RESTORE_POINT_290_RECORD).exists())
        self.assertEqual(code, oneoff.EXIT_FAILED, output)
        self.assertIn('restore-point-failed', output)
        self.assertIn('not authenticated', output)
        self.assertEqual(len(runner.neon_calls), 1)
        self.assertFalse(any('timeout-preflight' in step for step in runner.runs()))
        self.assertFalse(any('migrate' in step for step in runner.runs()))

    def test_missing_neonctl_stops_before_any_write(self):
        def missing(argv):
            raise FileNotFoundError('neonctl')
        runner = Runner(FakeFly(sequence_logs()), neonctl=missing)
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self.live_migrate290(runner, directory)
        self.assertEqual(code, oneoff.EXIT_FAILED, output)
        self.assertIn('restore-point-failed', output)
        self.assertFalse(any('migrate' in step for step in runner.runs()))

    def test_unconfirmed_restore_point_stops_and_never_prints_a_connection_uri(self):
        leaky = neonctl_ok(
            name_from_argv=False,
            extra='\n{"connection_uris": [{"connection_uri": "' + OWNER_URI + '"}]}',
        )
        runner = Runner(FakeFly(sequence_logs()), neonctl=leaky)
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate290(runner, directory)
            self.assertFalse((record / oneoff.RESTORE_POINT_290_RECORD).exists())
        self.assertEqual(code, oneoff.EXIT_FAILED, output)
        self.assertIn('restore-point-name-mismatch', output)
        self.assertNotIn('placeholder', output)
        self.assertFalse(any('migrate' in step for step in runner.runs()))

    def test_parse_neonctl_branch_accepts_wrapped_or_bare_and_refuses_production(self):
        name = 'pre-290-prod-20261215-0005'
        wrapped = json.dumps({'branch': {
            'id': RESTORE_ID, 'name': name, 'parent_id': oneoff.NEON_PRODUCTION_BRANCH}})
        self.assertEqual(oneoff.parse_neonctl_branch(wrapped, name)['id'], RESTORE_ID)
        bare = json.dumps({'id': RESTORE_ID, 'name': name})
        self.assertEqual(oneoff.parse_neonctl_branch(bare, name)['parentId'],
                         oneoff.NEON_PRODUCTION_BRANCH)
        with self.assertRaisesRegex(ValueError, 'restore-point-is-production'):
            oneoff.parse_neonctl_branch(
                json.dumps({'id': oneoff.NEON_PRODUCTION_BRANCH, 'name': name}), name)
        with self.assertRaisesRegex(ValueError, 'restore-point-parent-mismatch'):
            oneoff.parse_neonctl_branch(
                json.dumps({'id': RESTORE_ID, 'name': name, 'parent_id': 'br-other-1'}), name)
        with self.assertRaisesRegex(ValueError, 'restore-point-unconfirmed'):
            oneoff.parse_neonctl_branch('Error: something went wrong', name)

    def test_timeout_preflight_failure_stops_before_migrate(self):
        logs = sequence_logs()
        logs['timeout-preflight'] = (
            json.dumps({'event': 'migration.session_timeouts_mismatch'}) + '\n'
            + json.dumps({'event': 'migration.job.exit', 'code': 1}) + '\n'
        )
        runner = Runner(FakeFly(logs))
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self.live_migrate290(runner, directory)
        self.assertEqual(code, oneoff.EXIT_FAILED, output)
        self.assertEqual(len(runner.neon_calls), 1)
        self.assertFalse(any('nuni-290-migrate' in step for step in runner.runs()))

    def test_migrate_success_without_290_registered_afterwards_is_unknown(self):
        runner = Runner(FakeFly(sequence_logs(readonly=[readonly290_logs(), readonly290_logs()])))
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self.live_migrate290(runner, directory)
        self.assertEqual(code, oneoff.EXIT_UNKNOWN, output)
        self.assertIn('290-unverified-after-migrate', output)
        self.assertNotIn('migrate_completed', output)

    def test_migrate_unknown_but_290_registered_is_reported_as_applied_without_switching(self):
        runner = Runner(FakeFly(sequence_logs(
            migrate_log='fly machine wait returned 0 with no runner event\n')))
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self.live_migrate290(runner, directory)
        self.assertEqual(code, oneoff.EXIT_UNKNOWN, output)
        self.assertIn(oneoff.READONLY_APPLIED_DECISION_290, output)
        self.assertNotIn('migrate_completed', output)
        self.assertFalse(any(call[:3] == ['fly', 'machine', 'update'] for call in runner.fly.calls))

    def test_migrate_failure_with_290_unregistered_and_stopped_is_failed(self):
        runner = Runner(FakeFly(sequence_logs(
            readonly=[readonly290_logs(), readonly290_logs()],
            migrate_log=json.dumps({'event': 'migration.job.exit', 'code': 1}) + '\n',
        )))
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self.live_migrate290(runner, directory)
        self.assertEqual(code, oneoff.EXIT_FAILED, output)
        decision = next(event for event in self.events(output)
                        if event['event'] == 'oneoff.290.readonly_decision')
        self.assertEqual(decision['decision'], 'failed')
        self.assertTrue(decision['restorePoint'].startswith('pre-290-prod-'))

    def test_live_readonly290_reports_the_gate_without_writing(self):
        for logs, gate_open in (
            (readonly290_logs(), True),
            (readonly290_logs(unexpected=['001_initial']), True),
            (readonly290_logs(pending=[ID_289, ID_290]), False),
            (readonly290_logs(unexpected=['001_not_the_baseline']), False),
            (readonly290_logs(baseline_registered=False), False),
            (readonly290_logs(baseline_checksum='0' * 64), False),
        ):
            with self.subTest(gate_open=gate_open):
                runner = Runner(FakeFly({'readonly': logs}))
                with tempfile.TemporaryDirectory() as directory:
                    owner = self.owner_url(directory)
                    code, output = self.capture(
                        ['--mode=readonly290', f'--confirm={oneoff.LIVE_CONFIRM_290}',
                         f'--image={self.image}', f'--owner-url-file={owner}',
                         f'--record-dir={Path(directory) / "record"}'],
                        runner=runner,
                    )
                self.assertEqual(code, oneoff.EXIT_OK, output)
                report = next(event for event in self.events(output)
                              if event['event'] == 'oneoff.290.readonly')
                self.assertEqual(report['gateOpen'], gate_open)
                self.assertEqual(runner.neon_calls, [])
                self.assertEqual([step.rsplit('-', 1)[0] for step in runner.order],
                                 ['nuni-290-readonly'])

    def test_parse_readonly290_logs_fails_closed(self):
        with self.assertRaisesRegex(ValueError, 'readonly290-unconfirmed'):
            oneoff.parse_readonly290_logs('nothing here\n')
        with self.assertRaisesRegex(ValueError, 'readonly290-failed'):
            oneoff.parse_readonly290_logs(
                json.dumps({'event': 'migration.290.readonly_failed', 'code': 'x'}) + '\n')
        with self.assertRaisesRegex(ValueError, 'readonly290-incomplete'):
            oneoff.parse_readonly290_logs(
                json.dumps({'event': 'migration.290.readonly_completed', 'role': 'neondb_owner'})
                + '\n')
        with self.assertRaisesRegex(ValueError, 'readonly290-incomplete'):
            oneoff.parse_readonly290_logs(json.dumps({
                'event': 'migration.290.readonly_completed',
                'role': 'neondb_owner',
                'migration288': {},
                'migration290': {},
                'pending': [ID_290],
                'unexpected': [],
                'checksumDrift': [],
            }) + '\n')


if __name__ == '__main__':
    unittest.main()
