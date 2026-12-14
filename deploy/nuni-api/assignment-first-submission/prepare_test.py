import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
ACCOUNT_LINKING = HERE.parent / 'account-linking'
SQL_287 = 'b3b2b66d013df5a5a988032fafd45b1823bc41c75e03a6b05abc83c2cec85aaf'
SQL_288 = 'ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a'
SQL_289 = 'dfdbf4c62063e5ab77f3f7c112b83593f3a5a120b13278df54c2ededd7e96a75'
SQL_290 = '0f920ad87d234a0f41f7b553a4306168a06c21d806e9013519a849de1ff8eadd'
LIVE_DIGEST = 'd9e8a6be90064ee02e9d7c779dbf05be809a8469d121a51e8276bde927cc7f0b'
STALE_SECURITY = '8e615c8eb44e9d9d4ec0fe97bc707eddaff65aed7cd5fecbdc9bd0af22823ba7'
STALE_IMPORTS = 'be815455fbb2ccce844b69f004e416e44465e3421f9da654d0cd5db8379c3dc2'


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


prepare = module('assignment_first_prepare_test', HERE / 'prepare.py')
campus = module('campus_login_for_assignment_test', ACCOUNT_LINKING / 'prepare.py')
build = module('assignment_first_build_test', HERE.parent / 'build.py')


class PackagingTests(unittest.TestCase):
    def production_host(self, directory):
        checkout = Path(directory) / 'source'
        checkout.mkdir()
        subprocess.run(['git', 'init', '--quiet', str(checkout)], check=True)
        (checkout / 'apps/api/src/migrations').mkdir(parents=True)
        (checkout / prepare.APP).parent.mkdir(parents=True, exist_ok=True)
        (checkout / prepare.SERVICE).parent.mkdir(parents=True, exist_ok=True)
        (checkout / prepare.APP).write_text(
            campus.reconstruct_production_host_app()
            + '\n  app.post("/v1/auth/platform/class-workspaces/:workspaceId/assignments/:assignmentId/submit",'
            + ' async () => {});\n'
        )
        (checkout / prepare.SERVICE).write_text(
            'export class ClassWorkspaceService {\n'
            + (HERE / 'testdata/submit-assignment.9de47b4.txt').read_text()
            + '\n  async closeAssignment() {}\n}\n'
        )
        (checkout / 'apps/api/src/migrations/285_platform_agent_awareness.sql').write_text('-- preserved 285\n')
        (checkout / '.gitignore').write_text('apps/api/src/ignored/\n')
        subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
        subprocess.run(
            ['git', '-c', 'user.email=assignment@test', '-c', 'user.name=assignment',
             'commit', '--quiet', '-m', 'production-shaped host'],
            cwd=checkout, check=True)
        return checkout

    def campus_login_checkout(self, directory):
        checkout = self.production_host(directory)
        campus.apply_extension(checkout)
        subprocess.run(
            ['git', '-c', 'user.email=assignment@test', '-c', 'user.name=assignment',
             'commit', '--quiet', '-m', 'campus-login overlay'],
            cwd=checkout, check=True)
        return checkout

    def test_manifest_pins_287_289_and_campus_login_stack(self):
        pinned = prepare.verify_sources()
        self.assertEqual(pinned['sourceFiles'][prepare.MIGRATION]['sha256'], SQL_287)
        self.assertEqual(pinned['sourceFiles'][prepare.TRONCLASS_MIGRATION]['sha256'], SQL_289)
        stack = pinned['campusLoginStack']
        self.assertEqual(stack['migration288Sha256'], SQL_288)
        self.assertEqual(stack['migration290Sha256'], SQL_290)
        self.assertEqual(stack['refusesMigrationPrefix'], '286_')
        self.assertEqual(stack['liveProductionDigest'], LIVE_DIGEST)
        self.assertEqual(stack['addedMigrations'], [prepare.MIGRATION, prepare.TRONCLASS_MIGRATION])
        rollback = json.loads((HERE / 'rollback-source.json').read_text())
        self.assertEqual(rollback['productionDigest'], LIVE_DIGEST)
        self.assertNotIn('286_', ''.join(rollback['migrations']))

    def test_exact_security_tree_is_still_required_without_the_stack_flag(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout = self.campus_login_checkout(directory)
            with self.assertRaisesRegex(ValueError, 'exact current security candidate tree'):
                prepare.apply_extension(checkout)

    def test_stack_on_campus_login_keeps_288_290_and_adds_only_287_289(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout = self.campus_login_checkout(directory)
            before = prepare.migration_names(checkout)
            self.assertIn('288_platform_tronclass_entry_and_google_link.sql', before)
            self.assertIn('290_platform_tronclass_login_schools.sql', before)
            self.assertNotIn('286_anything.sql', before)
            plan = prepare.apply_extension(checkout, on_campus_login=True)
            self.assertTrue(plan['onCampusLogin'])
            self.assertFalse(plan['deploys'])
            self.assertFalse(plan['runsMigrations'])
            self.assertEqual(prepare.digest((checkout / prepare.CAMPUS_288).read_bytes()), SQL_288)
            self.assertEqual(prepare.digest((checkout / prepare.CAMPUS_290).read_bytes()), SQL_290)
            self.assertEqual(prepare.digest((checkout / prepare.MIGRATION).read_bytes()), SQL_287)
            self.assertEqual(prepare.digest((checkout / prepare.TRONCLASS_MIGRATION).read_bytes()), SQL_289)
            after = prepare.migration_names(checkout)
            self.assertEqual(after - before, {
                '287_platform_assistant_assignment_permission.sql',
                '289_platform_assistant_tronclass_permission.sql',
            })
            self.assertFalse(any(name.startswith('286_') for name in after))
            app = (checkout / prepare.APP).read_text()
            self.assertIn('/assignments/:assignmentId/submit-first"', app)
            self.assertIn('registerPlatformEntry', app)
            self.assertTrue((checkout / prepare.HELPER).is_file())
            self.assertIn('insertFirstAssignmentSubmission', (checkout / prepare.SERVICE).read_text())

    def test_stack_refuses_286_and_drifted_288(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout = self.campus_login_checkout(directory)
            (checkout / 'apps/api/src/migrations/286_forbidden.sql').write_text('-- no\n')
            subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
            subprocess.run(
                ['git', '-c', 'user.email=assignment@test', '-c', 'user.name=assignment',
                 'commit', '--quiet', '-m', '286'],
                cwd=checkout, check=True)
            with self.assertRaisesRegex(ValueError, 'must not include 286'):
                prepare.apply_extension(checkout, on_campus_login=True)
        with tempfile.TemporaryDirectory() as directory:
            checkout = self.campus_login_checkout(directory)
            (checkout / prepare.CAMPUS_288).write_text('-- drifted 288\n')
            subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
            subprocess.run(
                ['git', '-c', 'user.email=assignment@test', '-c', 'user.name=assignment',
                 'commit', '--quiet', '-m', 'drift 288'],
                cwd=checkout, check=True)
            with self.assertRaisesRegex(ValueError, '288 checksum'):
                prepare.apply_extension(checkout, on_campus_login=True)

    def test_stack_refuses_missing_campus_login_host(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout = self.production_host(directory)
            (checkout / prepare.CAMPUS_288).write_bytes((ACCOUNT_LINKING / '288_platform_tronclass_entry_and_google_link.sql').read_bytes())
            (checkout / prepare.CAMPUS_290).write_bytes((ACCOUNT_LINKING / '290_platform_tronclass_login_schools.sql').read_bytes())
            subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
            subprocess.run(
                ['git', '-c', 'user.email=assignment@test', '-c', 'user.name=assignment',
                 'commit', '--quiet', '-m', 'sql without host'],
                cwd=checkout, check=True)
            with self.assertRaisesRegex(ValueError, 'TronClass/Google-link host'):
                prepare.apply_extension(checkout, on_campus_login=True)

    def test_builder_requires_explicit_assignment_candidate_and_source(self):
        args = build.parse_args([
            '--campus-login-assignment-candidate', '--prepare-only',
            '--output-dir', '/unused', '--campus-login-source', '/archive',
        ])
        self.assertTrue(args.campus_login_assignment_candidate)
        self.assertEqual(args.campus_login_source, Path('/archive'))
        self.assertFalse(build.parse_args([]).campus_login_assignment_candidate)
        for flags in [
            ['--campus-login-assignment-candidate'],
            ['--campus-login-assignment-candidate', '--prepare-only', '--output-dir', '/unused'],
            ['--campus-login-candidate', '--campus-login-assignment-candidate',
             '--campus-login-source', '/archive'],
            ['--campus-login-assignment-candidate', '--campus-login-assignment-compatible-rollback',
             '--campus-login-source', '/archive'],
            ['--campus-login-source', '/archive'],
        ]:
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                build.parse_args(flags)

    def test_prepare_only_never_builds_pushes_or_migrates(self):
        campus_ext = SimpleNamespace(prepare=Mock(return_value='a' * 40))
        assignment_ext = SimpleNamespace(apply_extension=Mock(return_value={
            'candidateTree': 'b' * 40, 'onCampusLogin': True,
        }))
        spec = SimpleNamespace(loader=SimpleNamespace(exec_module=Mock()))
        modules = iter((campus_ext, assignment_ext))

        def next_module(_spec):
            return next(modules)

        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()), \
                patch.object(build.importlib.util, 'spec_from_file_location', return_value=spec), \
                patch.object(build.importlib.util, 'module_from_spec', side_effect=next_module), \
                patch.object(build.subprocess, 'run') as run:
            build.build(build.parse_args([
                '--campus-login-assignment-candidate', '--prepare-only',
                '--output-dir', str(Path(directory) / 'new'),
                '--campus-login-source', '/archive',
            ]))
            campus_ext.prepare.assert_called_once()
            assignment_ext.apply_extension.assert_called_once()
            self.assertTrue(assignment_ext.apply_extension.call_args.kwargs.get('on_campus_login')
                            or assignment_ext.apply_extension.call_args[1].get('on_campus_login')
                            or assignment_ext.apply_extension.call_args.args[1] is True)
            run.assert_not_called()

    def test_prepare_only_rollback_writes_287_289_without_docker_or_286(self):
        with tempfile.TemporaryDirectory() as scratch, patch.object(build.subprocess, 'run') as run:
            output = Path(scratch) / 'rollback'
            build.build(build.parse_args([
                '--campus-login-assignment-compatible-rollback',
                '--prepare-only', '--output-dir', str(output),
            ]))
            self.assertEqual(
                prepare.digest((output / 'deploy/nuni-api/assistant-permissions/287_platform_assistant_assignment_permission.sql').read_bytes()),
                SQL_287)
            self.assertEqual(
                prepare.digest((output / 'deploy/nuni-api/assistant-permissions/289_platform_assistant_tronclass_permission.sql').read_bytes()),
                SQL_289)
            self.assertEqual((output / 'Dockerfile').read_bytes(), (HERE / 'Dockerfile.rollback').read_bytes())
            self.assertFalse(any(path.name.startswith('286_') for path in output.rglob('*.sql')))
            run.assert_not_called()

    def test_rollback_build_refuses_stale_digests_and_missing_env(self):
        with patch.object(build.subprocess, 'run') as run, patch.dict(os.environ, {}, clear=False):
            os.environ.pop('NUNI_API_PRODUCTION_DIGEST', None)
            with self.assertRaisesRegex(SystemExit, 'NUNI_API_PRODUCTION_DIGEST'):
                build.build(build.parse_args(['--campus-login-assignment-compatible-rollback']))
            run.assert_not_called()
        with patch.object(build.subprocess, 'run') as run, patch.dict(
                os.environ, {'NUNI_API_PRODUCTION_DIGEST': STALE_IMPORTS}):
            with self.assertRaisesRegex(SystemExit, 'stale'):
                build.build(build.parse_args(['--campus-login-assignment-compatible-rollback']))
            run.assert_not_called()
        with patch.object(build.subprocess, 'run') as run, patch.dict(
                os.environ, {'NUNI_API_PRODUCTION_DIGEST': STALE_SECURITY}):
            with self.assertRaisesRegex(SystemExit, '8e615c8e'):
                build.build(build.parse_args(['--campus-login-assignment-compatible-rollback']))
            run.assert_not_called()

    def test_readme_does_not_assign_the_production_digest_as_an_env_literal(self):
        readme = (HERE / 'README.md').read_text()
        self.assertIsNone(re.search(r'NUNI_API_PRODUCTION_DIGEST=[0-9a-fA-F]{64}', readme))


if __name__ == '__main__':
    unittest.main()
