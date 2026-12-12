import contextlib
from datetime import datetime
import importlib.util
import io
import json
from pathlib import Path
from unittest.mock import patch
import unittest
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent


def load():
    spec = importlib.util.spec_from_file_location('create_restore_point', HERE / 'create_restore_point.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


restore = load()


class RestorePointTests(unittest.TestCase):
    def test_name_uses_taipei_time_prefix(self):
        moment = datetime(2026, 12, 12, 17, 52, tzinfo=ZoneInfo('Asia/Taipei'))
        self.assertEqual(restore.restore_point_name(moment), 'pre-288-prod-20261212-1752')
        utc = datetime(2026, 12, 12, 9, 52, tzinfo=ZoneInfo('UTC'))
        self.assertEqual(restore.restore_point_name(utc), 'pre-288-prod-20261212-1752')

    def test_dry_run_prints_plan_without_calling_neon(self):
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer), patch.object(restore, 'urlopen') as opener:
            code = restore.main(
                ['--dry-run', '--project-id=proj-fixture', '--branch-id=br-fixture'],
                env={'NEON_API_KEY': 'secret-token'},
            )
        self.assertEqual(code, 0)
        opener.assert_not_called()
        output = buffer.getvalue()
        self.assertIn('pre-288-prod-', output)
        self.assertIn('restore_point.288.dry_run', output)
        self.assertIn('neonctl', output)
        self.assertIn('branches', output)
        self.assertIn('create', output)
        self.assertIn('--parent', output)
        self.assertNotIn('secret-token', output)
        self.assertNotIn('postgresql://', output)
        events = [json.loads(line) for line in output.splitlines() if line.startswith('{')]
        dry = [row for row in events if row.get('event') == 'restore_point.288.dry_run'][0]
        self.assertEqual(dry['neonctl'][:3], ['neonctl', 'branches', 'create'])
        self.assertEqual(dry['neonctl'][dry['neonctl'].index('--parent') + 1], 'br-fixture')

    def test_live_requires_confirm_and_does_not_print_token(self):
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            restore.parse_args(['--project-id=proj-fixture', '--branch-id=br-fixture'])

        captured = {}

        class FakeResponse:
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False
            def read(self):
                return b'{"id":"rp-fixture"}'

        def opener(request, timeout=30):
            captured['auth'] = request.get_header('Authorization')
            captured['url'] = request.full_url
            return FakeResponse()

        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            code = restore.main(
                ['--confirm=create-288-restore-point', '--project-id=proj-fixture',
                 '--branch-id=br-fixture'],
                env={'NEON_API_KEY': 'secret-token'},
                opener=opener,
            )
        self.assertEqual(code, 0)
        output = buffer.getvalue()
        self.assertNotIn('secret-token', output)
        self.assertIn('restore_point.288.created', output)
        self.assertEqual(captured['auth'], 'Bearer secret-token')
        self.assertIn('/projects/proj-fixture/branches/br-fixture/restore_points', captured['url'])

    def test_missing_api_key_prints_neonctl_alternative_and_fails_closed(self):
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            code = restore.main(
                ['--confirm=create-288-restore-point', '--project-id=orange-breeze-10512949',
                 '--branch-id=br-broad-cell-b33p2qst'],
                env={},
            )
        self.assertEqual(code, 1)
        output = buffer.getvalue()
        self.assertIn('restore_point.288.neonctl_alternative', output)
        self.assertIn('neon-api-key-required', output)
        self.assertIn('orange-breeze-10512949', output)
        self.assertIn('br-broad-cell-b33p2qst', output)
        self.assertIn('pre-288-prod-', output)
        events = [json.loads(line) for line in output.splitlines() if line.startswith('{')]
        alt = [row for row in events if row.get('event') == 'restore_point.288.neonctl_alternative'][0]
        self.assertEqual(alt['argv'][:3], ['neonctl', 'branches', 'create'])
        self.assertEqual(alt['argv'][alt['argv'].index('--parent') + 1], 'br-broad-cell-b33p2qst')
        self.assertEqual(alt['reason'], 'neon-api-key-absent')

    def test_neonctl_restore_argv_matches_operator_oauth_path(self):
        argv = restore.neonctl_restore_argv('pre-288-prod-20261212-1752')
        self.assertEqual(argv, [
            'neonctl', 'branches', 'create',
            '--project-id', 'orange-breeze-10512949',
            '--parent', 'br-broad-cell-b33p2qst',
            '--name', 'pre-288-prod-20261212-1752',
        ])

    def test_redact_strips_urls(self):
        text = restore.redact('err postgresql://neondb_owner:placeholder@db.example.internal/nuni_database')
        self.assertNotIn('placeholder', text)
        row = json.loads(json.dumps({'code': restore.redact('postgresql://x:y@h/db')}))
        self.assertEqual(row['code'], '[redacted]')


if __name__ == '__main__':
    unittest.main()
