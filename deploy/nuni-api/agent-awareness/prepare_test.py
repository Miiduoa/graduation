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
SQL_SHA256 = '988fcbf63528f8c8f9edf00ab00fbf0c35d2055e74b8e80d7af070efe3e64566'
PREVIOUS_SQL_SHA256 = '915ada63acd28f1ddd78d81395d27dffed3ce193064a12b4718afc1a7af102d7'
STALE_DIGEST = 'be815455fbb2ccce844b69f004e416e44465e3421f9da654d0cd5db8379c3dc2'
WORKER_FIXTURE = HERE / 'testdata/notification-delivery-worker.9de47b4.ts'
WORKER_SHA256 = '469e6c9ba9130c240680255382505a8efcdda3f251b2b67e76307e01f2a10388'
ENTRY_FIXTURE = HERE / 'testdata/notification-delivery-worker-entry.9de47b4.ts'
PREVIOUS_SQL = HERE.parent / 'tronclass-account-closure/284_tronclass_account_closure_outbox.sql'


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


prepare = module('awareness_prepare_test', HERE / 'prepare.py')
build = module('awareness_build_test', HERE.parent / 'build.py')


class PackagingTests(unittest.TestCase):
    def fixture(self, directory):
        checkout = Path(directory) / 'source'
        checkout.mkdir()
        subprocess.run(['git', 'init', '--quiet', str(checkout)], check=True)
        (checkout / 'apps/api/src/migrations').mkdir(parents=True)
        (checkout / 'apps/api/src/notifications').mkdir(parents=True)
        (checkout / 'apps/api/src/app.ts').write_text('preserved API\n')
        (checkout / prepare.PREVIOUS_MIGRATION).write_bytes(PREVIOUS_SQL.read_bytes())
        (checkout / prepare.WORKER_TARGET).write_bytes(WORKER_FIXTURE.read_bytes())
        (checkout / prepare.ENTRY_TARGET).write_bytes(ENTRY_FIXTURE.read_bytes())
        (checkout / '.gitignore').write_text('apps/api/src/ignored/\n')
        subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
        input_tree = prepare.git(checkout, 'write-tree')
        return checkout, {**prepare.metadata(), 'inputTree': input_tree}

    def committed_source(self, directory):
        checkout, _manifest = self.fixture(directory)
        subprocess.run(
            ['git', '-c', 'user.email=awareness@test', '-c', 'user.name=awareness',
             'commit', '--quiet', '-m', 'production-like source'],
            cwd=checkout, check=True)
        return checkout

    def test_manifest_verifies_without_claiming_a_complete_runtime_checkout(self):
        pinned = prepare.verify_sources()
        self.assertEqual(pinned['preservesTronclassAccountClosureMigration'], '284_tronclass_account_closure_outbox')
        self.assertEqual(pinned['rejectedInputTree'], '2d7a325c5d4cd185d0ba32c6603a1e703684199b')
        self.assertEqual(pinned['sourceFiles'][prepare.MIGRATION]['sha256'], SQL_SHA256)
        with contextlib.redirect_stdout(io.StringIO()) as output:
            prepare.main(['--verify-only'])
        result = json.loads(output.getvalue())
        self.assertTrue(result['sourceChecksumsVerified'])
        self.assertFalse(result['runtimeCheckoutVerified'])
        self.assertFalse(result['runsMigrations'])
        self.assertFalse(result['deploys'])

    def test_sql_bytes_remain_the_reviewed_candidate(self):
        self.assertEqual(prepare.sha((HERE / prepare.SQL_FILE).read_bytes()), SQL_SHA256)
        sql = (HERE / prepare.SQL_FILE).read_text()
        self.assertIsNone(re.search(r'(?m)^(BEGIN|COMMIT)\s*;', sql))
        self.assertNotIn('CREATE ROLE', sql)
        self.assertNotIn('GRANT ', sql)
        self.assertIn('REVOKE ALL ON TABLE platform_agent_awareness_scopes', sql)

    def test_review_only_grant_file_is_not_a_migration(self):
        grants = (HERE / prepare.REVIEW_ONLY_GRANT).read_text()
        self.assertIn('Review only', grants)
        self.assertIn('nuni_web_files', grants)
        self.assertIn('neondb_owner', grants)
        self.assertIsNone(re.search(r'(?im)^CREATE ROLE\b', grants))
        self.assertNotEqual(prepare.SQL_FILE, prepare.REVIEW_ONLY_GRANT)
        self.assertTrue((HERE / prepare.GRANTS_SCRIPT).exists())
        self.assertNotIn(f'deploy/nuni-api/agent-awareness/{prepare.GRANTS_SCRIPT}', prepare.OVERLAY_PATHS)
        self.assertNotIn(f'deploy/nuni-api/agent-awareness/{prepare.REVIEW_ONLY_GRANT}', prepare.OVERLAY_PATHS)

    def test_worker_patch_applies_to_the_pinned_9de47b4_source(self):
        self.assertEqual(prepare.sha(WORKER_FIXTURE.read_bytes()), WORKER_SHA256)
        with tempfile.TemporaryDirectory() as directory:
            checkout = Path(directory)
            subprocess.run(['git', 'init', '--quiet', str(checkout)], check=True)
            worker = checkout / prepare.WORKER_TARGET
            worker.parent.mkdir(parents=True)
            worker.write_bytes(WORKER_FIXTURE.read_bytes())
            entry = checkout / prepare.ENTRY_TARGET
            entry.parent.mkdir(parents=True, exist_ok=True)
            entry.write_bytes(ENTRY_FIXTURE.read_bytes())
            subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
            subprocess.run(['git', 'apply', '--check', str(HERE / 'notification-delivery-worker.patch')],
                           cwd=checkout, check=True)
            subprocess.run(['git', 'apply', '--check', str(HERE / 'notification-delivery-worker-entry.patch')],
                           cwd=checkout, check=True)

    def test_grants_script_unit_suite(self):
        result = subprocess.run(
            ['node', '--test', str(HERE / 'apply-285-grants.test.mjs')],
            cwd=HERE, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_calendar_class_expansion_matches_web_observation_ids(self):
        result = subprocess.run(
            ['node', '--experimental-strip-types', '--test', str(HERE / 'nuni-api-calendar.test.ts')],
            cwd=HERE, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        sources = (HERE / 'nuni-api-sources.ts').read_text()
        self.assertIn("identifier('calendar', 'class'", sources)
        self.assertIn('currentTermClassCalendarMeetings', sources)

    def test_source_drift_stops_before_clone_or_build(self):
        changed = {**prepare.metadata(), 'baseManifestSha256': '0' * 64}
        with patch.object(prepare, 'metadata', return_value=changed), patch.object(prepare.subprocess, 'run') as run:
            with self.assertRaisesRegex(ValueError, 'source drift'):
                prepare.prepare('/unused-output', '/unused-source')
            run.assert_not_called()

    def test_prepare_without_source_does_not_rebuild_stale_283(self):
        with patch.object(prepare.subprocess, 'run') as run:
            with self.assertRaisesRegex(ValueError, '284_tronclass_account_closure_outbox'):
                prepare.prepare('/unused-output')
            run.assert_not_called()

    def test_prepare_rejects_stale_283_tree(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout, _manifest = self.fixture(directory)
            with self.assertRaisesRegex(ValueError, '2d7a325c'):
                prepare.assert_production_input(checkout, '2d7a325c5d4cd185d0ba32c6603a1e703684199b')

    def test_prepare_clone_overlays_from_a_committed_source_with_284(self):
        with tempfile.TemporaryDirectory() as directory:
            source = self.committed_source(directory)
            output = Path(directory) / 'out'
            tree = prepare.prepare(output, source)
            self.assertEqual(prepare.sha((output / prepare.MIGRATION).read_bytes()), SQL_SHA256)
            self.assertIn('agentAwarenessDeferredUntil', (output / prepare.WORKER_TARGET).read_text())
            self.assertTrue((output / prepare.GUARD_TARGET).exists())
            entry = (output / prepare.ENTRY_TARGET).read_text()
            self.assertIn('createAgentAwarenessGuardedProviders', entry)
            self.assertIn('createNuniApiAgentAwarenessGuardHost', entry)
            self.assertIn('guardedProviders', entry)
            self.assertNotRegex(entry, r'new NotificationDeliveryWorker\(\s*database,\s*providers\s*,')
            self.assertFalse((output / f'deploy/nuni-api/agent-awareness/{prepare.GRANTS_SCRIPT}').exists())
            self.assertEqual(len(tree), 40)

    def test_prepare_rejects_a_checkout_missing_284(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout, manifest = self.fixture(directory)
            (checkout / prepare.PREVIOUS_MIGRATION).unlink()
            subprocess.run(['git', 'add', '-u'], cwd=checkout, check=True)
            manifest['inputTree'] = prepare.git(checkout, 'write-tree')
            with self.assertRaisesRegex(ValueError, '284_tronclass_account_closure_outbox'):
                prepare.apply_extension(checkout, manifest)

    def test_complete_overlay_keeps_the_api_and_284_byte_exact(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout, manifest = self.fixture(directory)
            tree = prepare.apply_extension(checkout, manifest)
            self.assertEqual((checkout / 'apps/api/src/app.ts').read_text(), 'preserved API\n')
            self.assertEqual(prepare.sha((checkout / prepare.PREVIOUS_MIGRATION).read_bytes()), PREVIOUS_SQL_SHA256)
            self.assertEqual(prepare.sha((checkout / prepare.MIGRATION).read_bytes()), SQL_SHA256)
            self.assertEqual(prepare.sha((checkout / prepare.GUARD_TARGET).read_bytes()),
                             prepare.sha((HERE / 'notification-provider-guard.ts').read_bytes()))
            self.assertEqual(prepare.sha((checkout / prepare.HOST_TARGET).read_bytes()),
                             prepare.sha((HERE / 'production-host.ts').read_bytes()))
            patched = (checkout / prepare.WORKER_TARGET).read_text()
            self.assertIn('agentAwarenessDeferredUntil', patched)
            self.assertIn('AGENT_AWARENESS_RECHECK', patched)
            entry = (checkout / prepare.ENTRY_TARGET).read_text()
            self.assertIn('createAgentAwarenessGuardedProviders', entry)
            self.assertIn('createNuniApiAgentAwarenessGuardHost', entry)
            self.assertIn('import("./agent-awareness/production-host")', entry)
            self.assertIn('import("./agent-awareness/nuni-api-host")', entry)
            self.assertIn('new NotificationDeliveryWorker(\n    database,\n    guardedProviders,', entry)
            self.assertFalse((checkout / f'deploy/nuni-api/agent-awareness/{prepare.REVIEW_ONLY_GRANT}').exists())
            self.assertFalse((checkout / f'deploy/nuni-api/agent-awareness/{prepare.GRANTS_SCRIPT}').exists())
            for path, source in prepare.COPIED_SOURCES.items():
                self.assertEqual(prepare.sha((checkout / path).read_bytes()), prepare.sha(source.read_bytes()))
            self.assertEqual(prepare.verify_checkout(checkout, {**manifest, 'candidateTree': tree}), tree)

    def test_verify_fails_when_the_worker_entry_does_not_reference_the_guard(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout, manifest = self.fixture(directory)
            with self.assertRaisesRegex(ValueError, 'createAgentAwarenessGuardedProviders'):
                prepare.assert_guard_wired(checkout)
            with patch.object(prepare, 'WORKER_PATCHES', (prepare.WORKER_PATCHES[0],)):
                with self.assertRaisesRegex(ValueError, 'createAgentAwarenessGuardedProviders'):
                    prepare.apply_extension(checkout, manifest)

    def test_wrong_input_and_untracked_runtime_files_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout, manifest = self.fixture(directory)
            with self.assertRaisesRegex(ValueError, 'exact production'):
                prepare.apply_extension(checkout, {**manifest, 'inputTree': '0' * 40})
            (checkout / 'apps/api/src/unexpected.ts').write_text('unexpected')
            with self.assertRaisesRegex(ValueError, 'Untracked'):
                prepare.apply_extension(checkout, manifest)

    def test_ignored_sources_are_not_hidden_from_verification(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout, manifest = self.fixture(directory)
            (checkout / 'apps/api/src/ignored').mkdir()
            (checkout / 'apps/api/src/ignored/extra.ts').write_text('unexpected')
            with self.assertRaisesRegex(ValueError, 'Ignored runtime'):
                prepare.apply_extension(checkout, manifest)

    def test_staged_extra_file_cannot_be_laundered_by_replacing_expected_tree(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout, manifest = self.fixture(directory)
            prepare.apply_extension(checkout, manifest)
            (checkout / 'apps/api/src/unexpected.ts').write_text('unexpected')
            subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
            manifest['candidateTree'] = prepare.git(checkout, 'write-tree')
            with self.assertRaisesRegex(ValueError, 'unexpected paths'):
                prepare.verify_checkout(checkout, manifest)

    def test_changed_migration_and_executable_mode_are_rejected(self):
        for executable in [False, True]:
            with self.subTest(executable=executable), tempfile.TemporaryDirectory() as directory:
                checkout, manifest = self.fixture(directory)
                prepare.apply_extension(checkout, manifest)
                if executable:
                    (checkout / prepare.MIGRATION).chmod(0o755)
                else:
                    (checkout / prepare.MIGRATION).write_text('unreviewed migration')
                subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
                manifest['candidateTree'] = prepare.git(checkout, 'write-tree')
                with self.assertRaises(ValueError):
                    prepare.verify_checkout(checkout, manifest)

    def test_builder_requires_explicit_candidate_and_matching_source_option(self):
        args = build.parse_args([
            '--platform-awareness-candidate', '--prepare-only',
            '--output-dir', '/unused', '--platform-awareness-source', '/archive',
        ])
        self.assertTrue(args.platform_awareness_candidate)
        self.assertEqual(args.platform_awareness_source, Path('/archive'))
        self.assertFalse(build.parse_args([]).platform_awareness_candidate)
        for flags in [
            ['--platform-awareness-source', '/archive'],
            ['--platform-awareness-candidate'],
            ['--platform-awareness-candidate', '--prepare-only', '--output-dir', '/unused'],
            ['--platform-awareness-candidate', '--imports-candidate',
             '--platform-awareness-source', '/archive'],
            ['--platform-awareness-candidate', '--tronclass-account-closure-candidate',
             '--platform-awareness-source', '/archive'],
            ['--platform-awareness-candidate', '--platform-awareness-compatible-rollback',
             '--platform-awareness-source', '/archive'],
            ['--platform-awareness-compatible-rollback', '--tronclass-account-closure-compatible-rollback'],
        ]:
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                build.parse_args(flags)

    def test_prepare_only_never_builds_pushes_or_migrates(self):
        extension = SimpleNamespace(prepare=Mock(return_value='a' * 40))
        spec = SimpleNamespace(loader=SimpleNamespace(exec_module=Mock()))
        with tempfile.TemporaryDirectory() as directory, contextlib.redirect_stdout(io.StringIO()), \
                patch.object(build.importlib.util, 'spec_from_file_location', return_value=spec), \
                patch.object(build.importlib.util, 'module_from_spec', return_value=extension), \
                patch.object(build.subprocess, 'run') as run:
            build.build(build.parse_args([
                '--platform-awareness-candidate', '--prepare-only',
                '--output-dir', str(Path(directory) / 'new'),
                '--platform-awareness-source', '/archive',
            ]))
            extension.prepare.assert_called_once()
            run.assert_not_called()

    def test_rollback_dockerfile_copies_only_285_from_a_live_digest_arg(self):
        dockerfile = (HERE / 'Dockerfile.rollback').read_text()
        rollback = json.loads((HERE / 'rollback-source.json').read_text())
        self.assertNotIn(STALE_DIGEST, dockerfile)
        self.assertNotIn('be815455', dockerfile)
        self.assertNotIn('284_tronclass_account_closure_outbox.sql', dockerfile)
        self.assertEqual(dockerfile.count('COPY '), 1)
        self.assertIn(
            'COPY deploy/nuni-api/agent-awareness/285_platform_agent_awareness.sql '
            '/app/apps/api/dist/migrations/285_platform_agent_awareness.sql',
            dockerfile)
        self.assertIn('ARG NUNI_API_PRODUCTION_DIGEST', dockerfile)
        self.assertEqual(
            rollback['migrations']['deploy/nuni-api/agent-awareness/285_platform_agent_awareness.sql'],
            SQL_SHA256)
        self.assertIn(f'sha256:{STALE_DIGEST}', rollback['forbiddenBaseDigests'])

    def test_prepare_only_rollback_writes_sql_and_dockerfile_without_docker(self):
        with tempfile.TemporaryDirectory() as scratch, patch.object(build.subprocess, 'run') as run:
            output = Path(scratch) / 'rollback'
            build.build(build.parse_args([
                '--platform-awareness-compatible-rollback',
                '--prepare-only', '--output-dir', str(output),
            ]))
            manifest = json.loads((output / 'release-source.json').read_text())
            self.assertEqual(
                prepare.sha((output / 'deploy/nuni-api/agent-awareness/285_platform_agent_awareness.sql').read_bytes()),
                SQL_SHA256)
            self.assertEqual((output / 'Dockerfile').read_bytes(), (HERE / 'Dockerfile.rollback').read_bytes())
            self.assertEqual(
                manifest['migrations']['deploy/nuni-api/agent-awareness/285_platform_agent_awareness.sql'],
                SQL_SHA256)
            self.assertNotIn(STALE_DIGEST, (output / 'Dockerfile').read_text())
            self.assertFalse((output / f'deploy/nuni-api/agent-awareness/{prepare.REVIEW_ONLY_GRANT}').exists())
            run.assert_not_called()

    def test_rollback_build_refuses_stale_digest_and_missing_env(self):
        with patch.object(build.subprocess, 'run') as run, patch.dict(os.environ, {}, clear=False):
            os.environ.pop('NUNI_API_PRODUCTION_DIGEST', None)
            with self.assertRaisesRegex(SystemExit, 'NUNI_API_PRODUCTION_DIGEST'):
                build.build(build.parse_args(['--platform-awareness-compatible-rollback']))
            run.assert_not_called()
        with patch.object(build.subprocess, 'run') as run, patch.dict(
                os.environ, {'NUNI_API_PRODUCTION_DIGEST': STALE_DIGEST}):
            with self.assertRaisesRegex(SystemExit, 'stale'):
                build.build(build.parse_args(['--platform-awareness-compatible-rollback']))
            run.assert_not_called()


if __name__ == '__main__':
    unittest.main()
