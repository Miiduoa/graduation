"""Tests for run_oneoff_288.py --mode=migrate287289 (gap fill after 288/290).

Reuses the flyctl v0.4.118 fake from run_oneoff_288_test.py. Nothing here talks
to Fly, Neon or a database.
"""
import contextlib
from datetime import datetime, timezone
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


fixtures = load_module('run_oneoff_288_test_fixtures_287289', 'run_oneoff_288_test.py')
oneoff = fixtures.oneoff
FakeFly = fixtures.FakeFly
two90 = load_module('run_oneoff_290_test_for_287289', 'run_oneoff_290_test.py')
Runner = two90.Runner
neonctl_ok = two90.neonctl_ok
readonly290_logs = two90.readonly290_logs
sequence_logs = two90.sequence_logs


def neonctl_list_then_create(existing=None, **kwargs):
    create = neonctl_ok(**kwargs)

    def answer(argv):
        if argv[:2] == ['neonctl', 'branches'] and 'list' in argv:
            payload = [] if existing is None else existing
            return SimpleNamespace(returncode=0, stdout=json.dumps(payload) + '\n', stderr='')
        return create(argv)

    return answer

CHECKSUM_288 = 'ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a'
CHECKSUM_290 = '0f920ad87d234a0f41f7b553a4306168a06c21d806e9013519a849de1ff8eadd'
CHECKSUM_287 = 'b3b2b66d013df5a5a988032fafd45b1823bc41c75e03a6b05abc83c2cec85aaf'
CHECKSUM_289 = 'dfdbf4c62063e5ab77f3f7c112b83593f3a5a120b13278df54c2ededd7e96a75'
ID_287 = '287_platform_assistant_assignment_permission'
ID_289 = '289_platform_assistant_tronclass_permission'
ID_290 = '290_platform_tronclass_login_schools'
OWNER_URI = 'postgresql://neondb_owner:placeholder@ep-direct.neon.tech/nuni_database'
RESTORE_ID = 'br-quiet-lake-a1b2c3d4'

def pending_287_289_logs(**kwargs):
    kwargs.setdefault('registered288', True)
    kwargs.setdefault('checksum288', CHECKSUM_288)
    kwargs.setdefault('registered290', True)
    kwargs.setdefault('checksum290', CHECKSUM_290)
    kwargs.setdefault('pending', [ID_287, ID_289])
    return readonly290_logs(**kwargs)


def applied_287_289_logs(**kwargs):
    kwargs.setdefault('registered288', True)
    kwargs.setdefault('checksum288', CHECKSUM_288)
    kwargs.setdefault('registered290', True)
    kwargs.setdefault('checksum290', CHECKSUM_290)
    kwargs.setdefault('pending', [])
    kwargs.setdefault('registered287', True)
    kwargs.setdefault('checksum287', CHECKSUM_287)
    kwargs.setdefault('registered289', True)
    kwargs.setdefault('checksum289', CHECKSUM_289)
    kwargs.setdefault('image287', CHECKSUM_287)
    kwargs.setdefault('image289', CHECKSUM_289)
    return readonly290_logs(**kwargs)


class Oneoff287289Tests(unittest.TestCase):
    image = 'registry.fly.io/nuni-api@sha256:' + '28' * 32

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

    def live_migrate(self, runner, directory, probe=True):
        owner = self.owner_url(directory)
        record = Path(directory) / 'record'
        if probe:
            self.write_probe(record, self.image)
        code, output = self.capture(
            ['--mode=migrate287289', f'--confirm={oneoff.LIVE_CONFIRM_287289}',
             f'--image={self.image}', f'--owner-url-file={owner}', f'--record-dir={record}'],
            runner=runner,
        )
        return code, output, record

    def test_migrate290_refuses_the_287_289_pending_set(self):
        report = oneoff.parse_readonly290_logs(pending_287_289_logs())
        self.assertIn('other-pending-migrations', oneoff.migrate290_refusals(report))
        self.assertEqual(oneoff.migrate287289_refusals(report), [])

    def test_gate_refuses_286_registered_or_in_image_not_only_pending(self):
        pending = oneoff.parse_readonly290_logs(pending_287_289_logs(
            pending=['286_forbidden', ID_287, ID_289]))
        self.assertIn('includes-286', oneoff.migrate287289_refusals(pending))
        registered = oneoff.parse_readonly290_logs(pending_287_289_logs(
            unexpected=['286_applied']))
        self.assertIn('includes-286', oneoff.migrate287289_refusals(registered))
        in_image = oneoff.parse_readonly290_logs(pending_287_289_logs(
            includes_286=True))
        self.assertEqual(in_image['pending'], [ID_287, ID_289])
        self.assertIn('includes-286', oneoff.migrate287289_refusals(in_image))
        clean = oneoff.parse_readonly290_logs(pending_287_289_logs())
        self.assertNotIn('includes-286', oneoff.migrate287289_refusals(clean))

    def test_gate_allows_the_api_schema_sql_baseline_and_refuses_any_other_unexpected(self):
        baseline = oneoff.parse_readonly290_logs(
            pending_287_289_logs(unexpected=['001_initial']))
        self.assertEqual(oneoff.migrate287289_refusals(baseline), [])
        other = oneoff.parse_readonly290_logs(
            pending_287_289_logs(unexpected=['001_initial', ID_289]))
        self.assertEqual(oneoff.migrate287289_refusals(other), ['unexpected-migration-records'])
        unknown = oneoff.parse_readonly290_logs(
            pending_287_289_logs(unexpected=['001_not_the_baseline']))
        self.assertEqual(oneoff.migrate287289_refusals(unknown), ['unexpected-migration-records'])
        applied = oneoff.parse_readonly290_logs(applied_287_289_logs(
            unexpected=['001_initial']))
        self.assertTrue(oneoff.migrate287289_verified(applied))
        leftover = oneoff.parse_readonly290_logs(applied_287_289_logs(
            unexpected=['mystery_record']))
        self.assertFalse(oneoff.migrate287289_verified(leftover))
        missing = oneoff.parse_readonly290_logs(pending_287_289_logs(baseline_registered=False))
        self.assertEqual(oneoff.migrate287289_refusals(missing), ['initial-schema-missing'])
        wrong = oneoff.parse_readonly290_logs(pending_287_289_logs(baseline_checksum='0' * 64))
        self.assertEqual(oneoff.migrate287289_refusals(wrong), ['initial-schema-checksum-mismatch'])
        applied_wrong = oneoff.parse_readonly290_logs(readonly290_logs(
            registered288=True, checksum288=CHECKSUM_288,
            registered290=True, checksum290=CHECKSUM_290, pending=[],
            baseline_checksum='0' * 64))
        self.assertFalse(oneoff.migrate287289_verified(applied_wrong))

    def test_gate_refuses_every_unsafe_shape_before_restore_point_or_writes(self):
        cases = {
            '288-not-registered': pending_287_289_logs(registered288=False),
            '290-not-registered': readonly290_logs(pending=[ID_287, ID_289]),
            'pending-not-287-289': readonly290_logs(
                registered290=True, checksum290=CHECKSUM_290, pending=[ID_290]),
            'includes-286': pending_287_289_logs(
                pending=['286_forbidden', ID_287, ID_289]),
            'unexpected-migration-records': pending_287_289_logs(unexpected=[ID_289]),
            'role-not-owner': pending_287_289_logs(role='nuni_migrator'),
            'initial-schema-missing': pending_287_289_logs(baseline_registered=False),
            'initial-schema-checksum-mismatch': pending_287_289_logs(
                baseline_checksum='0' * 64),
        }
        for reason, logs in cases.items():
            with self.subTest(reason=reason):
                runner = Runner(FakeFly(sequence_logs(readonly=logs)))
                with tempfile.TemporaryDirectory() as directory:
                    code, output, record = self.live_migrate(runner, directory)
                    self.assertFalse((record / oneoff.RESTORE_POINT_287289_RECORD).exists())
                self.assertEqual(code, oneoff.EXIT_FAILED, output)
                self.assertEqual(runner.neon_calls, [])
                refused = next(event for event in self.events(output)
                               if event['event'] == 'oneoff.287289.migrate_refused')
                self.assertIn(reason, refused['reasons'])
                self.assertFalse(refused['restorePointCreated'])

    def test_mode_requires_an_explicit_candidate_image_and_confirm(self):
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            code, output = self.capture(
                ['--mode=migrate287289', '--dry-run', f'--owner-url-file={owner}'])
            self.assertEqual(code, oneoff.EXIT_FAILED, output)
            self.assertIn('migrate287289-image-required', output)
        buffer = io.StringIO()
        with contextlib.redirect_stderr(buffer), self.assertRaises(SystemExit):
            oneoff.parse_args([
                '--mode=migrate287289', f'--confirm={oneoff.LIVE_CONFIRM_290}',
                f'--image={self.image}'])
        args = oneoff.parse_args([
            '--mode=migrate287289', f'--confirm={oneoff.LIVE_CONFIRM_287289}',
            f'--image={self.image}'])
        self.assertEqual(args.mode, 'migrate287289')

    def test_dry_run_plans_readonly_preflight_migrate_on_the_candidate(self):
        with tempfile.TemporaryDirectory() as directory:
            owner = self.owner_url(directory)
            code, output = self.capture([
                '--mode=migrate287289', '--dry-run', f'--image={self.image}',
                f'--owner-url-file={owner}',
            ])
        self.assertEqual(code, 0, output)
        events = self.events(output)
        plans = [event for event in events if event['event'] == 'oneoff.288.plan']
        self.assertEqual([plan['mode'] for plan in plans],
                         ['readonly290', 'timeout-preflight', 'migrate'])
        for plan in plans:
            self.assertEqual(plan['image'], self.image)
            self.assertTrue(plan['name'].startswith('nuni-287289-'), plan['name'])
        dry = next(event for event in events if event['event'] == 'oneoff.288.dry_run')
        self.assertTrue(dry['restorePointFirst'])
        self.assertTrue(dry['restorePoint'].startswith('pre-287289-prod-'))
        self.assertEqual(dry['restorePointReuseIfPresent'], oneoff.RESTORE_POINT_287289_EXISTING)
        self.assertEqual(dry['restorePointListArgv'][:3], ['neonctl', 'branches', 'list'])
        self.assertEqual(dry['expectedPending'], [ID_287, ID_289])
        migrate_plan = next(plan for plan in plans if plan['mode'] == 'migrate')
        preflight = next(plan for plan in plans if plan['mode'] == 'timeout-preflight')
        readonly = next(plan for plan in plans if plan['mode'] == 'readonly290')
        self.assertIn(oneoff.SET_OBJECT_OWNER_ENV, migrate_plan['envKeys'])
        self.assertNotIn(oneoff.SET_OBJECT_OWNER_ENV, preflight['envKeys'])
        self.assertIn('object-owner-287289.mjs', ' '.join(migrate_plan['argv']))
        self.assertIn('object-owner-287289.mjs', ' '.join(readonly['argv']))
        self.assertNotIn('object-owner-287289.mjs', ' '.join(preflight['argv']))
        self.assertNotIn('placeholder', output)
        self.assertNotIn('postgresql://', output)

    def test_live_refuses_without_probe_record(self):
        runner = Runner(FakeFly(sequence_logs(
            readonly=[pending_287_289_logs(), applied_287_289_logs()])))
        with tempfile.TemporaryDirectory() as directory:
            code, output, _record = self.live_migrate(runner, directory, probe=False)
        self.assertEqual(code, oneoff.EXIT_FAILED, output)
        self.assertIn('probe-root-required', output)

    def test_live_allows_001_initial_and_still_refuses_an_unknown_record(self):
        runner = Runner(FakeFly(sequence_logs(
            readonly=[
                pending_287_289_logs(unexpected=['001_initial']),
                applied_287_289_logs(),
            ])), neonctl=neonctl_list_then_create())
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate(runner, directory)
            self.assertEqual(code, oneoff.EXIT_OK, output)
            self.assertTrue((record / oneoff.RESTORE_POINT_287289_RECORD).exists())
        refused_runner = Runner(FakeFly(sequence_logs(
            readonly=pending_287_289_logs(unexpected=['mystery_record']))))
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate(refused_runner, directory)
            self.assertEqual(code, oneoff.EXIT_FAILED, output)
            self.assertFalse((record / oneoff.RESTORE_POINT_287289_RECORD).exists())
        refused = next(event for event in self.events(output)
                       if event['event'] == 'oneoff.287289.migrate_refused')
        self.assertIn('unexpected-migration-records', refused['reasons'])
        drifted_runner = Runner(FakeFly(sequence_logs(
            readonly=pending_287_289_logs(baseline_checksum='0' * 64))))
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate(drifted_runner, directory)
            self.assertEqual(code, oneoff.EXIT_FAILED, output)
            self.assertFalse((record / oneoff.RESTORE_POINT_287289_RECORD).exists())
        drifted = next(event for event in self.events(output)
                       if event['event'] == 'oneoff.287289.migrate_refused')
        self.assertIn('initial-schema-checksum-mismatch', drifted['reasons'])
        self.assertFalse(drifted['restorePointCreated'])

    def test_live_runs_restore_point_then_preflight_then_migrate_then_verifies(self):
        runner = Runner(FakeFly(sequence_logs(
            readonly=[pending_287_289_logs(), applied_287_289_logs()])),
            neonctl=neonctl_list_then_create())
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate(runner, directory)
            self.assertEqual(code, oneoff.EXIT_OK, output)
            saved = json.loads((record / oneoff.RESTORE_POINT_287289_RECORD).read_text())
            self.assertEqual(saved['id'], RESTORE_ID)
        steps = [step.rsplit('-', 1)[0] for step in runner.order]
        self.assertEqual(steps, [
            'nuni-287289-readonly', 'neonctl', 'neonctl',
            'nuni-287289-timeout-preflight',
            'nuni-287289-migrate', 'nuni-290-readonly',
        ])
        self.assertEqual(runner.neon_calls[0][:3], ['neonctl', 'branches', 'list'])
        self.assertEqual(runner.neon_calls[1][:3], ['neonctl', 'branches', 'create'])
        completed = next(event for event in self.events(output)
                         if event['event'] == 'oneoff.287289.migrate_completed')
        self.assertTrue(completed['verified'])
        self.assertEqual(completed['checksum287'], CHECKSUM_287)
        self.assertEqual(completed['checksum289'], CHECKSUM_289)
        self.assertEqual(completed['imageChecksum287'], CHECKSUM_287)
        self.assertEqual(completed['imageChecksum289'], CHECKSUM_289)
        self.assertFalse(completed['switchImage'])

    def test_reuses_existing_restore_point_instead_of_creating_another_branch(self):
        existing_id = 'br-existing-restore-1a2b'
        existing = [{
            'id': existing_id,
            'name': oneoff.RESTORE_POINT_287289_EXISTING,
            'parent_id': oneoff.NEON_PRODUCTION_BRANCH,
            'created_at': '2026-12-14T17:34:00Z',
        }]
        runner = Runner(FakeFly(sequence_logs(
            readonly=[pending_287_289_logs(), applied_287_289_logs()])),
            neonctl=neonctl_list_then_create(existing=existing))
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate(runner, directory)
            self.assertEqual(code, oneoff.EXIT_OK, output)
            saved = json.loads((record / oneoff.RESTORE_POINT_287289_RECORD).read_text())
            self.assertEqual(saved['id'], existing_id)
            self.assertEqual(saved['name'], oneoff.RESTORE_POINT_287289_EXISTING)
        self.assertEqual(len(runner.neon_calls), 1)
        self.assertEqual(runner.neon_calls[0][:3], ['neonctl', 'branches', 'list'])
        restored = next(event for event in self.events(output)
                        if event['event'] == 'oneoff.287289.restore_point')
        self.assertTrue(restored['reused'])
        self.assertNotIn('postgresql://', output)

    def test_gate_reports_owner_role_not_settable_and_grants_when_membership_is_missing(self):
        report = oneoff.parse_readonly290_logs(
            pending_287_289_logs(object_owner_settable=False, object_owner_member=False))
        self.assertEqual(oneoff.object_owner_gate_reason(report), 'owner-role-not-settable')
        self.assertFalse(report['objectOwnerMember'])
        self.assertEqual(oneoff.migrate287289_refusals(report), [])
        runner = Runner(FakeFly(sequence_logs(
            readonly=[
                pending_287_289_logs(object_owner_settable=False, object_owner_member=False),
                applied_287_289_logs(),
            ])), neonctl=neonctl_list_then_create())
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate(runner, directory)
            self.assertEqual(code, oneoff.EXIT_OK, output)
            self.assertTrue((record / oneoff.RESTORE_POINT_287289_RECORD).exists())
        self.assertFalse(any(
            event['event'] == 'oneoff.287289.migrate_refused'
            for event in self.events(output)
        ))
        self.assertNotIn('postgresql://', output)

    def test_gate_refuses_when_the_object_owner_is_not_settable(self):
        report = oneoff.parse_readonly290_logs(
            pending_287_289_logs(object_owner_settable=False, object_owner_member=True))
        self.assertEqual(oneoff.migrate287289_refusals(report), ['owner-role-not-settable'])
        runner = Runner(FakeFly(sequence_logs(
            readonly=pending_287_289_logs(
                object_owner_settable=False, object_owner_member=True))))
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate(runner, directory)
            self.assertFalse((record / oneoff.RESTORE_POINT_287289_RECORD).exists())
        self.assertEqual(code, oneoff.EXIT_FAILED, output)
        refused = next(event for event in self.events(output)
                       if event['event'] == 'oneoff.287289.migrate_refused')
        self.assertIn('owner-role-not-settable', refused['reasons'])
        self.assertFalse(refused['restorePointCreated'])
        self.assertEqual(runner.neon_calls, [])

    def test_gate_refuses_when_the_object_owner_is_another_role(self):
        owners = two90.default_object_owners('cloud_admin')
        report = oneoff.parse_readonly290_logs(
            pending_287_289_logs(object_owners=owners))
        self.assertEqual(oneoff.migrate287289_refusals(report), ['object-owner-mismatch'])
        runner = Runner(FakeFly(sequence_logs(
            readonly=pending_287_289_logs(object_owners=owners))))
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate(runner, directory)
            self.assertFalse((record / oneoff.RESTORE_POINT_287289_RECORD).exists())
        self.assertEqual(code, oneoff.EXIT_FAILED, output)
        refused = next(event for event in self.events(output)
                       if event['event'] == 'oneoff.287289.migrate_refused')
        self.assertIn('object-owner-mismatch', refused['reasons'])

    def test_nuni_migrator_settable_owner_opens_the_287289_gate(self):
        report = oneoff.parse_readonly290_logs(pending_287_289_logs())
        self.assertEqual(report['objectOwnerRole'], 'nuni_migrator')
        self.assertTrue(report['objectOwnerSettable'])
        self.assertTrue(report['objectOwnerMember'])
        self.assertEqual(oneoff.object_owner_gate_reason(report), None)
        self.assertEqual(oneoff.migrate287289_refusals(report), [])

    def test_pinned_287_289_checksums_open_the_gate(self):
        report = oneoff.parse_readonly290_logs(pending_287_289_logs())
        self.assertEqual(report['migration287']['imageChecksum'], CHECKSUM_287)
        self.assertEqual(report['migration289']['imageChecksum'], CHECKSUM_289)
        self.assertFalse(report['migration287']['registered'])
        self.assertFalse(report['migration289']['registered'])
        self.assertEqual(oneoff.migrate287289_refusals(report), [])
        applied = oneoff.parse_readonly290_logs(applied_287_289_logs())
        self.assertEqual(applied['migration287']['checksum'], CHECKSUM_287)
        self.assertEqual(applied['migration289']['checksum'], CHECKSUM_289)
        self.assertTrue(oneoff.migrate287289_verified(applied))

    def test_gate_refuses_a_wrong_pending_287_or_289_image_hash(self):
        cases = {
            'image-287-checksum-mismatch': pending_287_289_logs(image287='0' * 64),
            'image-289-checksum-mismatch': pending_287_289_logs(image289='0' * 64),
        }
        for reason, logs in cases.items():
            with self.subTest(reason=reason):
                report = oneoff.parse_readonly290_logs(logs)
                self.assertEqual(oneoff.migrate287289_refusals(report), [reason])
                runner = Runner(FakeFly(sequence_logs(readonly=logs)))
                with tempfile.TemporaryDirectory() as directory:
                    code, output, record = self.live_migrate(runner, directory)
                    self.assertFalse((record / oneoff.RESTORE_POINT_287289_RECORD).exists())
                self.assertEqual(code, oneoff.EXIT_FAILED, output)
                refused = next(event for event in self.events(output)
                               if event['event'] == 'oneoff.287289.migrate_refused')
                self.assertIn(reason, refused['reasons'])
                self.assertFalse(refused['restorePointCreated'])
                self.assertEqual(runner.neon_calls, [])

    def test_matching_wrong_image_and_registered_hashes_are_unverified_after_apply(self):
        wrong = '0' * 64
        other = '1' * 64
        after = applied_287_289_logs(
            checksum287=wrong, image287=wrong,
            checksum289=other, image289=other,
        )
        report = oneoff.parse_readonly290_logs(after)
        self.assertEqual(report['checksumDrift'], [])
        self.assertFalse(oneoff.migrate287289_verified(report))
        runner = Runner(FakeFly(sequence_logs(
            readonly=[pending_287_289_logs(), after])), neonctl=neonctl_list_then_create())
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate(runner, directory)
            self.assertTrue((record / oneoff.RESTORE_POINT_287289_RECORD).exists())
        self.assertEqual(code, oneoff.EXIT_UNKNOWN, output)
        self.assertIn('287289-unverified-after-migrate', output)
        self.assertFalse(any(
            event['event'] == 'oneoff.287289.migrate_completed'
            for event in self.events(output)
        ))

    def test_gate_refuses_when_287_or_289_checksum_fields_are_missing(self):
        missing_image = pending_287_289_logs(image287=None)
        self.assertEqual(
            oneoff.migrate287289_refusals(oneoff.parse_readonly290_logs(missing_image)),
            ['287-checksum-unreported'],
        )
        event = json.loads(pending_287_289_logs())
        del event['migration287']
        del event['migration289']
        omitted = json.dumps(event) + '\n'
        self.assertEqual(
            oneoff.migrate287289_refusals(oneoff.parse_readonly290_logs(omitted)),
            ['287-checksum-unreported', '289-checksum-unreported'],
        )
        runner = Runner(FakeFly(sequence_logs(readonly=omitted)))
        with tempfile.TemporaryDirectory() as directory:
            code, output, record = self.live_migrate(runner, directory)
            self.assertFalse((record / oneoff.RESTORE_POINT_287289_RECORD).exists())
        self.assertEqual(code, oneoff.EXIT_FAILED, output)
        refused = next(event for event in self.events(output)
                       if event['event'] == 'oneoff.287289.migrate_refused')
        self.assertIn('287-checksum-unreported', refused['reasons'])
        self.assertIn('289-checksum-unreported', refused['reasons'])
        self.assertFalse(refused['restorePointCreated'])

    def test_restore_point_name_uses_taipei_time(self):
        moment = datetime(2026, 12, 14, 16, 5, tzinfo=timezone.utc)
        self.assertEqual(oneoff.restore_point_287289_name(moment), 'pre-287289-prod-20261215-0005')
        self.assertEqual(oneoff.RESTORE_POINT_287289_EXISTING, 'pre-287289-prod-20261215-0134')


if __name__ == '__main__':
    unittest.main()
