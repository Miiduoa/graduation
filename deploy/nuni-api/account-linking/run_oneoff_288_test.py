import contextlib
import importlib.util
import io
import json
from pathlib import Path
import re
from types import SimpleNamespace
import unittest

HERE = Path(__file__).resolve().parent
SQL_SHA256 = 'ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a'


def load():
    spec = importlib.util.spec_from_file_location('run_oneoff_288', HERE / 'run_oneoff_288.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


oneoff = load()


class FakeFly:
    def __init__(self, logs_by_mode):
        self.logs_by_mode = logs_by_mode
        self.calls = []
        self._next_id = 0

    def __call__(self, argv):
        self.calls.append(list(argv))
        joined = ' '.join(argv)
        if argv[:3] == ['fly', 'machine', 'run']:
            self._next_id += 1
            machine = f'{self._next_id:014x}'
            return SimpleNamespace(returncode=0, stdout=f'Machine {machine} started\n', stderr='')
        if argv[:3] == ['fly', 'machine', 'wait']:
            return SimpleNamespace(returncode=0, stdout='', stderr='')
        if argv[:2] == ['fly', 'logs']:
            mode = 'precheck'
            if any('readonly' in part for call in self.calls for part in call if False):
                pass
            name = ''
            for call in self.calls:
                if call[:3] == ['fly', 'machine', 'run']:
                    name = call[call.index('--name') + 1]
            if 'readonly' in name:
                mode = 'readonly'
            elif 'grants' in name:
                mode = 'grantsB'
            elif 'migrate' in name and 'precheck' not in name:
                mode = 'migrate'
            elif 'precheck' in name:
                mode = 'precheck'
            if '--name' in joined:
                pass
            # Infer from the most recent run's --name
            for call in reversed(self.calls):
                if call[:3] == ['fly', 'machine', 'run']:
                    name = call[call.index('--name') + 1]
                    if 'precheck' in name:
                        mode = 'precheck'
                    elif 'readonly' in name:
                        mode = 'readonly'
                    elif 'grants' in name:
                        mode = 'grantsB'
                    else:
                        mode = 'migrate'
                    break
            return SimpleNamespace(returncode=0, stdout=self.logs_by_mode[mode], stderr='')
        if argv[:3] == ['fly', 'machine', 'destroy']:
            return SimpleNamespace(returncode=0, stdout='', stderr='')
        return SimpleNamespace(returncode=1, stdout='', stderr='unexpected')


class Oneoff288Tests(unittest.TestCase):
    def capture(self, argv, runner=None):
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            code = oneoff.main(argv, runner=runner or (lambda argv: SimpleNamespace(
                returncode=1, stdout='', stderr='no-runner')))
        return code, buffer.getvalue()

    def events(self, output):
        rows = []
        for line in output.splitlines():
            if line.startswith('{'):
                rows.append(json.loads(line))
        return rows

    def test_dry_run_precheck_prints_fly_commands_only(self):
        code, output = self.capture(['--mode=precheck', '--dry-run'])
        self.assertEqual(code, 0)
        self.assertIn('fly', output)
        self.assertIn('machine', output)
        self.assertIn('run', output)
        self.assertIn('--file-local', output)
        self.assertIn('apply-288-grants.mjs', output)
        self.assertIn('--precheck', output)
        self.assertIn(f'--confirm={oneoff.GRANTS_CONFIRM}', output)
        self.assertNotIn('placeholder', output)
        events = self.events(output)
        self.assertTrue(any(row.get('event') == 'oneoff.288.dry_run' for row in events))
        self.assertFalse(any('fly-failed' in json.dumps(row) and row.get('event') != 'oneoff.288.dry_run'
                             for row in events))

    def test_dry_run_readonly_reports_expected_checksum(self):
        code, output = self.capture(['--mode=readonly', '--dry-run'])
        self.assertEqual(code, 0)
        self.assertIn('readonly-288.mjs', output)
        self.assertIn(SQL_SHA256, output)
        self.assertIn('ee03d488', output)
        self.assertIn(oneoff.PRODUCTION_IMAGE, output)

    def test_dry_run_migrate_prints_gated_sequence_and_requires_candidate_image(self):
        code, output = self.capture(['--mode=migrate', '--dry-run'])
        self.assertEqual(code, 1)
        self.assertIn('migrate-image-required', output)

        image = 'registry.fly.io/nuni-api@sha256:' + 'ab' * 32
        code, output = self.capture(['--mode=migrate', '--dry-run', f'--image={image}'])
        self.assertEqual(code, 0)
        self.assertIn('precheck', output)
        self.assertIn('readonly', output)
        self.assertIn('fly-migrate-288.mjs', output)
        self.assertIn('verify-288-owner.mjs', output)
        self.assertIn('verify-migration-session.mjs', output)
        self.assertIn('/app/apps/api/dist/migrate.js', Path(HERE / 'fly-migrate-288.mjs').read_text())
        self.assertIn(oneoff.REQUIRED_ROLE, output)
        self.assertIn(oneoff.FORBIDDEN_ROLE, output)
        self.assertIn(image, output)
        plan_modes = [row['mode'] for row in self.events(output) if row.get('event') == 'oneoff.288.plan']
        self.assertEqual(plan_modes, ['precheck', 'readonly', 'migrate'])

    def test_dry_run_grants_b_uses_section_b_confirm_token(self):
        code, output = self.capture(['--mode=grantsB', '--dry-run'])
        self.assertEqual(code, 0)
        self.assertIn('--section=B', output)
        self.assertIn(f'--confirm={oneoff.GRANTS_CONFIRM}', output)
        self.assertIn('288_runtime_grants.review-only.sql', output)

    def test_dry_run_never_prints_secrets_or_connection_strings(self):
        code, output = self.capture(
            ['--mode=precheck', '--dry-run'],
        )
        self.assertEqual(code, 0)
        self.assertNotIn('postgresql://', output)
        self.assertNotIn('postgres://', output)
        self.assertNotIn('DATABASE_URL', ''.join(
            json.dumps(row.get('config', {})) for row in self.events(output)))
        env_keys = [row.get('envKeys') for row in self.events(output) if row.get('event') == 'oneoff.288.plan'][0]
        self.assertNotIn('DATABASE_URL', env_keys)
        self.assertNotIn('MIGRATION_DATABASE_URL', env_keys)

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
        code, output = self.capture(
            ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}'],
            runner=fly,
        )
        self.assertEqual(code, 1)
        self.assertIn('precheck-failed', output)
        self.assertFalse(any('fly-migrate-288.mjs' in ' '.join(call) and call[:3] == ['fly', 'machine', 'run']
                             and 'migrate' in ' '.join(call) and 'precheck' not in ' '.join(call)
                             and 'readonly' not in ' '.join(call)
                             for call in fly.calls if call[:3] == ['fly', 'machine', 'run']
                             and any(part.endswith('fly-migrate-288.mjs') or 'fly-migrate-288.mjs' in part
                                     for part in call)))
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
        code, output = self.capture(
            ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}'],
            runner=fly,
        )
        self.assertEqual(code, 1)
        self.assertIn('migrate_refused', output)
        migrate_runs = [call for call in fly.calls
                        if call[:3] == ['fly', 'machine', 'run']
                        and any('fly-migrate-288.mjs' in part for part in call)]
        self.assertEqual(migrate_runs, [])

    def test_live_migrate_runs_after_clean_precheck_and_unregistered_readonly(self):
        logs = {
            'precheck': json.dumps({'event': 'grants.precheck_completed', 'duplicateAccounts': 0}) + '\n',
            'readonly': json.dumps({
                'event': 'migration.288.readonly_completed',
                'registered': False,
                'checksum': None,
                'matchesExpected': False,
            }) + '\n',
            'migrate': json.dumps({'event': 'migration.job.exit', 'code': 0}) + '\n',
        }
        fly = FakeFly(logs)
        image = 'registry.fly.io/nuni-api@sha256:' + 'aa' * 32
        code, output = self.capture(
            ['--mode=migrate', f'--confirm={oneoff.LIVE_CONFIRM}', f'--image={image}'],
            runner=fly,
        )
        self.assertEqual(code, 0, output)
        self.assertIn('migrate_completed', output)
        migrate_runs = [call for call in fly.calls
                        if call[:3] == ['fly', 'machine', 'run']
                        and any('fly-migrate-288.mjs' in part for part in call)]
        self.assertEqual(len(migrate_runs), 1)
        self.assertTrue(any(oneoff.REQUIRED_ROLE in json.dumps(job) for job in [oneoff.machine_env('migrate')]))
        self.assertEqual(oneoff.machine_env('migrate')['NUNI_288_FORBIDDEN_ROLE'], 'nuni_migrator')

    def test_oneoff_files_are_not_in_the_packaged_overlay(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location('prepare', HERE / 'prepare.py')
        prepare = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(prepare)
        for name in (
            'run_oneoff_288.py', 'readonly-288.mjs', 'fly-migrate-288.mjs',
            'verify-288-owner.mjs', 'create_restore_point.py',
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
        self.assertIsNone(re.search(r'NUNI_API_PRODUCTION_DIGEST=[0-9a-fA-F]{64}', readme))
        host = (HERE / 'platform-entry-host.mjs').read_text()
        self.assertIn('env.NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY', host)
        self.assertIn('env.NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID', host)
        self.assertIn('env = process.env', host)
        wrapper = (HERE / 'fly-migrate-288.mjs').read_text()
        self.assertIn('/app/apps/api/dist/migrate.js', wrapper)
        self.assertIn('verify-288-owner.mjs', wrapper)
        owner = (HERE / 'verify-288-owner.mjs').read_text()
        self.assertIn("REQUIRED_ROLE = 'neondb_owner'", owner)
        self.assertIn("FORBIDDEN_ROLE = 'nuni_migrator'", owner)


if __name__ == '__main__':
    unittest.main()
