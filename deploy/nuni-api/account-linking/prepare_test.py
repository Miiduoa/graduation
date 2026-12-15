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
SQL_SHA256 = 'ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a'
SCHOOLS_SQL_SHA256 = '0f920ad87d234a0f41f7b553a4306168a06c21d806e9013519a849de1ff8eadd'
STALE_DIGEST = 'be815455fbb2ccce844b69f004e416e44465e3421f9da654d0cd5db8379c3dc2'
PRODUCTION_DIGEST = '8e615c8eb44e9d9d4ec0fe97bc707eddaff65aed7cd5fecbdc9bd0af22823ba7'
ASSIGNMENT_FIRST = Path(__file__).resolve().parent.parent / 'assignment-first-submission'


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


prepare = module('campus_login_prepare_test', HERE / 'prepare.py')
build = module('campus_login_build_test', HERE.parent / 'build.py')


class PackagingTests(unittest.TestCase):
    def production_host(self, directory):
        checkout = Path(directory) / 'source'
        checkout.mkdir()
        subprocess.run(['git', 'init', '--quiet', str(checkout)], check=True)
        (checkout / 'apps/api/src/migrations').mkdir(parents=True)
        (checkout / prepare.APP).parent.mkdir(parents=True, exist_ok=True)
        (checkout / prepare.APP).write_text(prepare.reconstruct_production_host_app())
        (checkout / 'apps/api/src/migrations/285_platform_agent_awareness.sql').write_text('-- preserved 285\n')
        (checkout / '.gitignore').write_text('apps/api/src/ignored/\n')
        subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
        return checkout

    def committed_source(self, directory, with_287=False):
        checkout = self.production_host(directory)
        if with_287:
            (checkout / 'apps/api/src/migrations' / prepare.ASSISTANT_PERMISSIONS_MIGRATION).write_text(
                '-- open PR 1137 occupies 287\n')
            subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
        subprocess.run(
            ['git', '-c', 'user.email=campus-login@test', '-c', 'user.name=campus-login',
             'commit', '--quiet', '-m', 'production-shaped host'],
            cwd=checkout, check=True)
        return checkout

    def test_manifest_verifies_without_claiming_a_complete_runtime_checkout(self):
        pinned = prepare.verify_sources()
        self.assertEqual(pinned['migration'], '288_platform_tronclass_entry_and_google_link')
        self.assertEqual(pinned['migrationSha256'], SQL_SHA256)
        self.assertEqual(pinned['schoolsMigration'], '290_platform_tronclass_login_schools')
        self.assertEqual(pinned['schoolsMigrationSha256'], SCHOOLS_SQL_SHA256)
        self.assertEqual(pinned['allowsPriorMigrationPrefix'], '287_')
        self.assertEqual(pinned['refusesOwnMigrationPrefix'], '288_')
        self.assertEqual(pinned['refusesSchoolsMigrationPrefix'], '290_')
        self.assertEqual(pinned['preservesOpenTronClassPermissionMigration'],
                         '289_platform_assistant_tronclass_permission.sql')
        self.assertEqual(pinned['expectedProductionInputTree'], prepare.PRODUCTION_INPUT_TREE)
        self.assertEqual(
            pinned['assertionEnv']['apiPublicKey'],
            'NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY')
        with contextlib.redirect_stdout(io.StringIO()) as output:
            prepare.main(['--verify-only'])
        result = json.loads(output.getvalue())
        self.assertTrue(result['sourceChecksumsVerified'])
        self.assertFalse(result['runtimeCheckoutVerified'])
        self.assertFalse(result['runsMigrations'])
        self.assertFalse(result['deploys'])
        self.assertEqual(result['migrationSha256'], SQL_SHA256)

    def test_sql_bytes_remain_the_reviewed_candidate(self):
        self.assertEqual(prepare.sha((HERE / prepare.SQL_FILE).read_bytes()), SQL_SHA256)
        self.assertEqual((HERE / prepare.SQL_FILE).read_bytes(), prepare.assembled_sql())
        sql = (HERE / prepare.SQL_FILE).read_text()
        self.assertIsNone(re.search(r'(?m)^(BEGIN|COMMIT)\s*;', sql))
        self.assertNotIn('CREATE ROLE', sql)
        self.assertNotIn('GRANT ', sql)
        self.assertNotIn('CONCURRENTLY', sql)
        self.assertNotRegex(sql, r'(?i)DELETE\s+FROM\s+platform_account_credentials')
        self.assertNotIn('DISTINCT ON', sql)
        self.assertIn('CREATE UNIQUE INDEX platform_account_credentials_one_tronclass_owner_idx', sql)
        self.assertIn('REVOKE ALL ON TABLE platform_campus_login_transactions FROM PUBLIC', sql)

    def test_review_only_grant_file_is_not_a_migration(self):
        grants = (HERE / prepare.REVIEW_ONLY_GRANT).read_text()
        self.assertIn('Review only', grants)
        self.assertIn('neondb_owner', grants)
        self.assertIn('nuni_migrator is not that owner', grants)
        self.assertIsNone(re.search(r'(?im)^CREATE ROLE\b', grants))
        self.assertNotEqual(prepare.SQL_FILE, prepare.REVIEW_ONLY_GRANT)
        self.assertTrue((HERE / prepare.GRANTS_SCRIPT).exists())
        self.assertTrue((HERE / prepare.PRECHECK_SQL).exists())
        self.assertNotIn(f'deploy/nuni-api/account-linking/{prepare.GRANTS_SCRIPT}', prepare.OVERLAY_PATHS)
        self.assertNotIn(f'deploy/nuni-api/account-linking/{prepare.REVIEW_ONLY_GRANT}', prepare.OVERLAY_PATHS)
        precheck = (HERE / prepare.PRECHECK_SQL).read_text()
        self.assertIn("method = 'tronclass'", precheck)
        self.assertIn('HAVING count(*) > 1', precheck)
        self.assertIn('Read-only precheck', precheck)

    def test_assertion_env_names_match_web_and_api_code(self):
        host = (HERE / 'platform-entry-host.mjs').read_text()
        example = (HERE.parents[2] / 'apps/web/nuni.env.example').read_text()
        self.assertIn('NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY', host)
        self.assertIn('NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID', host)
        self.assertNotIn('NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY', host)
        self.assertIn('NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY', example)
        self.assertIn('NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY', example)
        self.assertIn('NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID', example)
        web = HERE.parents[2] / 'apps/web/src/lib/server/tronClassCampusSignIn.ts'
        self.assertTrue(web.exists())
        signer_blob = subprocess.check_output(['git', 'hash-object', str(web)], text=True).strip()
        self.assertEqual(signer_blob, 'dae036adfc8d49bfdf9b6ee3bc6af624da85185e')
        web_src = web.read_text()
        self.assertIn('NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY', web_src)
        self.assertIn('NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID', web_src)
        readme = (HERE / 'README.md').read_text()
        self.assertIn('apps/web/src/lib/server/tronClassCampusSignIn.ts', readme)
        self.assertIn('NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY', readme)
        self.assertIn('44963b6d1b9e85219f7b18612c7b75ee7d64c008', readme)
        self.assertIn('f1106d8b63a4a583d1a6ba1a621d550858f0d282', readme)
        self.assertIn('bd1f3a2d03f3550f5fcc32242c05b97ee6bbff90', readme)
        self.assertIn('dae036adfc8d49bfdf9b6ee3bc6af624da85185e', readme)
        self.assertIn('live deploy evidence', readme)
        self.assertNotIn('still has no Web signer file', readme)
        self.assertEqual(prepare.ASSERTION_ENV['webPrivateKey'], 'NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY')
        self.assertEqual(prepare.ASSERTION_ENV['apiPublicKey'], 'NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY')

    def test_ce60150a_host_reconstruction_rejects_the_b0a10ac_patch(self):
        reconstructed = prepare.reconstruct_production_host_app()
        self.assertIn('if (isPlatformLostFoundRoute(normalizedMethod, pathname)) return true;', reconstructed)
        self.assertIn(
            'if (process.env.CAMPUS_ASSISTANT_ENABLED === "true" && isAssistantRoute(normalizedMethod, pathname)) return true;',
            reconstructed)
        public_block = reconstructed.split('export function isPublicApiRoute', 1)[1]
        self.assertLess(
            public_block.index('isPlatformLostFoundRoute'),
            public_block.index('isAssistantRoute'))
        register_block = reconstructed.split('registerAssistantRoutes', 1)[1]
        self.assertLess(
            register_block.index('registerPlatformLostFoundRoutes'),
            register_block.index('app.get("/v1/auth/platform/providers"'))
        with tempfile.TemporaryDirectory() as directory:
            checkout = Path(directory)
            subprocess.run(['git', 'init', '--quiet', str(checkout)], check=True)
            app = checkout / prepare.APP
            app.parent.mkdir(parents=True)
            app.write_text(reconstructed)
            subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
            stale = subprocess.run(
                ['git', 'apply', '--check', str(prepare.STALE_HOST_PATCH)],
                cwd=checkout, capture_output=True, text=True)
            self.assertNotEqual(stale.returncode, 0, stale.stdout + stale.stderr)
            subprocess.run(['git', 'apply', '--check', str(prepare.HOST_PATCH)], cwd=checkout, check=True)

    def test_stale_patch_still_applies_to_the_archived_b0a10ac_fixture(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout = Path(directory)
            subprocess.run(['git', 'init', '--quiet', str(checkout)], check=True)
            app = checkout / prepare.APP
            app.parent.mkdir(parents=True)
            app.write_bytes(prepare.B0A10AC_APP.read_bytes())
            subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
            subprocess.run(['git', 'apply', '--check', str(prepare.STALE_HOST_PATCH)], cwd=checkout, check=True)
            current = subprocess.run(
                ['git', 'apply', '--check', str(prepare.HOST_PATCH)],
                cwd=checkout, capture_output=True, text=True)
            self.assertNotEqual(current.returncode, 0, current.stdout + current.stderr)

    def test_grants_script_unit_suite(self):
        result = subprocess.run(
            ['node', '--test', str(HERE / 'apply-288-grants.test.mjs'),
             str(HERE / 'readonly-288.test.mjs'),
             str(HERE / 'inject-owner-url.test.mjs'),
             str(HERE / 'fly-migrate-288.test.mjs'),
             str(HERE / 'launch-288-migrate.test.mjs'),
             str(HERE / 'verify-migration-session.test.mjs'),
             str(HERE / 'timeout-preflight-288.test.mjs'),
             str(HERE / 'object-owner-287289.test.mjs'),
             str(HERE / 'readonly-290.test.mjs')],
            cwd=HERE, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_oneoff_runner_unit_suite(self):
        result = subprocess.run(
            ['python3', '-m', 'unittest',
             str(HERE / 'run_oneoff_288_test.py'),
             str(HERE / 'create_restore_point_test.py')],
            cwd=HERE.parents[2], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_source_drift_stops_before_clone_or_build(self):
        changed = {**prepare.metadata(), 'adapterSha256': '0' * 64}
        with patch.object(prepare, 'metadata', return_value=changed), patch.object(prepare.subprocess, 'run') as run:
            with self.assertRaisesRegex(ValueError, 'source drift'):
                prepare.prepare('/unused-output', '/unused-source')
            run.assert_not_called()

    def test_prepare_clone_overlays_from_a_committed_production_shaped_host(self):
        with tempfile.TemporaryDirectory() as directory:
            source = self.committed_source(directory, with_287=True)
            output = Path(directory) / 'out'
            tree = prepare.prepare(output, source)
            self.assertEqual(prepare.sha((output / prepare.MIGRATION).read_bytes()), SQL_SHA256)
            self.assertEqual(prepare.sha((output / prepare.SCHOOLS_MIGRATION).read_bytes()), SCHOOLS_SQL_SHA256)
            self.assertTrue((output / 'apps/api/src/migrations' / prepare.ASSISTANT_PERMISSIONS_MIGRATION).exists())
            self.assertTrue((output / 'apps/api/src/account-linking/campus-login-schools.mjs').exists())
            app = (output / prepare.APP).read_text()
            self.assertIn('registerPlatformEntry', app)
            self.assertIn('isPlatformEntryRoute', app)
            self.assertIn('isPlatformLostFoundRoute', app)
            self.assertTrue((output / 'apps/api/src/account-linking/platform-entry-host.mjs').exists())
            self.assertFalse((output / f'deploy/nuni-api/account-linking/{prepare.GRANTS_SCRIPT}').exists())
            self.assertFalse((output / f'deploy/nuni-api/account-linking/{prepare.REVIEW_ONLY_GRANT}').exists())
            self.assertEqual(len(tree), 40)

    def test_prepare_allows_287_289_and_refuses_an_occupied_288_or_290(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout = self.production_host(directory)
            (checkout / 'apps/api/src/migrations' / prepare.ASSISTANT_PERMISSIONS_MIGRATION).write_text('-- 287 ok\n')
            (checkout / 'apps/api/src/migrations' / prepare.TRONCLASS_PERMISSION_MIGRATION).write_text('-- 289 ok\n')
            subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
            tree = prepare.apply_extension(checkout)
            self.assertEqual(prepare.sha((checkout / prepare.MIGRATION).read_bytes()), SQL_SHA256)
            self.assertEqual(prepare.sha((checkout / prepare.SCHOOLS_MIGRATION).read_bytes()), SCHOOLS_SQL_SHA256)
            self.assertTrue((checkout / 'apps/api/src/migrations' / prepare.TRONCLASS_PERMISSION_MIGRATION).exists())
            self.assertEqual(len(tree), 40)
        with tempfile.TemporaryDirectory() as directory:
            checkout = self.production_host(directory)
            (checkout / 'apps/api/src/migrations/288_already_taken.sql').write_text('-- occupied\n')
            subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
            with self.assertRaisesRegex(ValueError, '288 already exists'):
                prepare.apply_extension(checkout)
        with tempfile.TemporaryDirectory() as directory:
            checkout = self.production_host(directory)
            (checkout / 'apps/api/src/migrations/290_already_taken.sql').write_text('-- occupied\n')
            subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
            with self.assertRaisesRegex(ValueError, '290 already exists'):
                prepare.apply_extension(checkout)

    def test_require_production_tree_refuses_a_fixture_host(self):
        with tempfile.TemporaryDirectory() as directory:
            checkout = self.production_host(directory)
            with self.assertRaisesRegex(ValueError, 'ce60150a'):
                prepare.apply_extension(checkout, require_production_tree=True)

    def test_rollback_dockerfile_copies_288_and_290_from_a_live_digest_arg(self):
        dockerfile = (HERE / 'Dockerfile.rollback').read_text()
        rollback = json.loads((HERE / 'rollback-source.json').read_text())
        self.assertNotIn(STALE_DIGEST, dockerfile)
        self.assertNotIn('be815455', dockerfile)
        self.assertEqual(dockerfile.count('COPY '), 2)
        self.assertIn(
            'COPY deploy/nuni-api/account-linking/288_platform_tronclass_entry_and_google_link.sql '
            '/app/apps/api/dist/migrations/288_platform_tronclass_entry_and_google_link.sql',
            dockerfile)
        self.assertIn(
            'COPY deploy/nuni-api/account-linking/290_platform_tronclass_login_schools.sql '
            '/app/apps/api/dist/migrations/290_platform_tronclass_login_schools.sql',
            dockerfile)
        self.assertIn('ARG NUNI_API_PRODUCTION_DIGEST', dockerfile)
        self.assertEqual(
            rollback['migrations']['deploy/nuni-api/account-linking/288_platform_tronclass_entry_and_google_link.sql'],
            SQL_SHA256)
        self.assertEqual(
            rollback['migrations']['deploy/nuni-api/account-linking/290_platform_tronclass_login_schools.sql'],
            SCHOOLS_SQL_SHA256)
        self.assertEqual(rollback['productionDigest'], PRODUCTION_DIGEST)
        self.assertEqual(rollback['productionTree'], prepare.PRODUCTION_INPUT_TREE)
        self.assertIn(f'sha256:{STALE_DIGEST}', rollback['forbiddenBaseDigests'])
        prepare.assert_rollback_dockerfile(dockerfile, rollback)

    def test_readme_does_not_assign_the_production_digest_as_an_env_literal(self):
        readme = (HERE / 'README.md').read_text()
        self.assertIsNone(re.search(r'NUNI_API_PRODUCTION_DIGEST=[0-9a-fA-F]{64}', readme))
        self.assertNotIn(PRODUCTION_DIGEST, readme)

    def test_builder_requires_explicit_candidate_and_matching_source_option(self):
        args = build.parse_args([
            '--campus-login-candidate', '--prepare-only',
            '--output-dir', '/unused', '--campus-login-source', '/archive',
        ])
        self.assertTrue(args.campus_login_candidate)
        self.assertEqual(args.campus_login_source, Path('/archive'))
        self.assertFalse(build.parse_args([]).campus_login_candidate)
        for flags in [
            ['--campus-login-source', '/archive'],
            ['--campus-login-candidate'],
            ['--campus-login-candidate', '--prepare-only', '--output-dir', '/unused'],
            ['--campus-login-candidate', '--imports-candidate',
             '--campus-login-source', '/archive'],
            ['--campus-login-candidate', '--platform-awareness-candidate',
             '--campus-login-source', '/archive'],
            ['--campus-login-candidate', '--campus-login-compatible-rollback',
             '--campus-login-source', '/archive'],
            ['--campus-login-candidate', '--campus-login-assignment-candidate',
             '--campus-login-source', '/archive'],
            ['--campus-login-compatible-rollback', '--platform-awareness-compatible-rollback'],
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
                '--campus-login-candidate', '--prepare-only',
                '--output-dir', str(Path(directory) / 'new'),
                '--campus-login-source', '/archive',
            ]))
            extension.prepare.assert_called_once()
            run.assert_not_called()

    def test_prepare_only_rollback_writes_sql_and_dockerfile_without_docker(self):
        with tempfile.TemporaryDirectory() as scratch, patch.object(build.subprocess, 'run') as run:
            output = Path(scratch) / 'rollback'
            build.build(build.parse_args([
                '--campus-login-compatible-rollback',
                '--prepare-only', '--output-dir', str(output),
            ]))
            manifest = json.loads((output / 'release-source.json').read_text())
            self.assertEqual(
                prepare.sha((output / 'deploy/nuni-api/account-linking/288_platform_tronclass_entry_and_google_link.sql').read_bytes()),
                SQL_SHA256)
            self.assertEqual(
                prepare.sha((output / 'deploy/nuni-api/account-linking/290_platform_tronclass_login_schools.sql').read_bytes()),
                SCHOOLS_SQL_SHA256)
            self.assertEqual((output / 'Dockerfile').read_bytes(), (HERE / 'Dockerfile.rollback').read_bytes())
            self.assertEqual(
                manifest['migrations']['deploy/nuni-api/account-linking/288_platform_tronclass_entry_and_google_link.sql'],
                SQL_SHA256)
            self.assertEqual(
                manifest['migrations']['deploy/nuni-api/account-linking/290_platform_tronclass_login_schools.sql'],
                SCHOOLS_SQL_SHA256)
            self.assertNotIn(STALE_DIGEST, (output / 'Dockerfile').read_text())
            self.assertFalse((output / f'deploy/nuni-api/account-linking/{prepare.REVIEW_ONLY_GRANT}').exists())
            run.assert_not_called()

    def test_rollback_build_refuses_stale_digest_and_missing_env(self):
        with patch.object(build.subprocess, 'run') as run, patch.dict(os.environ, {}, clear=False):
            os.environ.pop('NUNI_API_PRODUCTION_DIGEST', None)
            with self.assertRaisesRegex(SystemExit, 'NUNI_API_PRODUCTION_DIGEST'):
                build.build(build.parse_args(['--campus-login-compatible-rollback']))
            run.assert_not_called()
        with patch.object(build.subprocess, 'run') as run, patch.dict(
                os.environ, {'NUNI_API_PRODUCTION_DIGEST': STALE_DIGEST}):
            with self.assertRaisesRegex(SystemExit, 'stale'):
                build.build(build.parse_args(['--campus-login-compatible-rollback']))
            run.assert_not_called()

    def test_288_only_rollback_is_refused_once_290_is_registered(self):
        candidate = json.loads((HERE / 'source.json').read_text())
        only_288 = {
            'migrations': {
                'deploy/nuni-api/account-linking/288_platform_tronclass_entry_and_google_link.sql': SQL_SHA256,
            }
        }
        with self.assertRaisesRegex(ValueError, '288-only compatible rollback cannot boot once 290 is registered'):
            prepare.refuse_288_only_rollback_once_290_registered(only_288, candidate)
        dockerfile = (
            'ARG NUNI_API_PRODUCTION_DIGEST\n'
            'FROM registry.fly.io/nuni-api@sha256:${NUNI_API_PRODUCTION_DIGEST}\n'
            'COPY deploy/nuni-api/account-linking/288_platform_tronclass_entry_and_google_link.sql '
            '/app/apps/api/dist/migrations/288_platform_tronclass_entry_and_google_link.sql\n'
        )
        with self.assertRaisesRegex(ValueError, '288-only compatible rollback cannot boot once 290 is registered'):
            prepare.assert_rollback_dockerfile(dockerfile, only_288)
        prepare.refuse_288_only_rollback_once_290_registered(
            json.loads((HERE / 'rollback-source.json').read_text()), candidate)

    def test_boot_verify_old_db_288_290_and_checksum_mismatch(self):
        image_288 = {'288_platform_tronclass_entry_and_google_link': SQL_SHA256}
        image_both = {
            **image_288,
            '290_platform_tronclass_login_schools': SCHOOLS_SQL_SHA256,
        }
        prepare.boot_verify(image_288, image_288)
        prepare.boot_verify(image_both, image_288)
        with self.assertRaisesRegex(ValueError, 'unexpected migration records'):
            prepare.boot_verify(image_288, image_both)
        prepare.boot_verify(image_both, image_both)
        with self.assertRaisesRegex(ValueError, 'checksum drift'):
            prepare.boot_verify(image_both, {
                **image_both,
                '290_platform_tronclass_login_schools': '0' * 64,
            })

    def test_boot_verify_composed_287_to_290_matches_both_runtimes(self):
        assignment = json.loads((ASSIGNMENT_FIRST / 'source.json').read_text())
        files = {}
        for path, meta in assignment['sourceFiles'].items():
            if path.endswith('.sql'):
                files[Path(path).stem] = meta['sha256']
        files['288_platform_tronclass_entry_and_google_link'] = SQL_SHA256
        files['290_platform_tronclass_login_schools'] = SCHOOLS_SQL_SHA256
        self.assertEqual(sorted(files), [
            '287_platform_assistant_assignment_permission',
            '288_platform_tronclass_entry_and_google_link',
            '289_platform_assistant_tronclass_permission',
            '290_platform_tronclass_login_schools',
        ])
        prepare.boot_verify(files, files)
        campus_only = {
            '288_platform_tronclass_entry_and_google_link': SQL_SHA256,
            '290_platform_tronclass_login_schools': SCHOOLS_SQL_SHA256,
        }
        assignment_only = {
            '287_platform_assistant_assignment_permission':
                files['287_platform_assistant_assignment_permission'],
            '289_platform_assistant_tronclass_permission':
                files['289_platform_assistant_tronclass_permission'],
        }
        with self.assertRaisesRegex(ValueError, 'unexpected migration records'):
            prepare.boot_verify(campus_only, files)
        with self.assertRaisesRegex(ValueError, 'unexpected migration records'):
            prepare.boot_verify(assignment_only, files)

    def test_overlay_on_287_289_host_keeps_both_runtimes_and_boot_verify(self):
        assignment = json.loads((ASSIGNMENT_FIRST / 'source.json').read_text())
        with tempfile.TemporaryDirectory() as directory:
            checkout = self.production_host(directory)
            for dest, meta in assignment['sourceFiles'].items():
                path = checkout / dest
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes((HERE.parents[2] / meta['source']).read_bytes())
            subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
            subprocess.run(
                ['git', '-c', 'user.email=campus-login@test', '-c', 'user.name=campus-login',
                 'commit', '--quiet', '-m', '287-289 runtime'],
                cwd=checkout, check=True)
            prepare.apply_extension(checkout)
            self.assertEqual(prepare.sha((checkout / prepare.MIGRATION).read_bytes()), SQL_SHA256)
            self.assertEqual(prepare.sha((checkout / prepare.SCHOOLS_MIGRATION).read_bytes()), SCHOOLS_SQL_SHA256)
            self.assertTrue((checkout / 'apps/api/src/accounts/assignment-first-submission.ts').exists())
            self.assertTrue((checkout / 'apps/api/src/account-linking/campus-login-schools.mjs').exists())
            self.assertTrue((checkout / 'apps/api/src/account-linking/platform-entry-host.mjs').exists())
            image = {
                path.stem: prepare.sha(path.read_bytes())
                for path in (checkout / 'apps/api/src/migrations').glob('*.sql')
            }
            registered = {
                '287_platform_assistant_assignment_permission':
                    assignment['sourceFiles']['apps/api/src/migrations/287_platform_assistant_assignment_permission.sql']['sha256'],
                '288_platform_tronclass_entry_and_google_link': SQL_SHA256,
                '289_platform_assistant_tronclass_permission':
                    assignment['sourceFiles']['apps/api/src/migrations/289_platform_assistant_tronclass_permission.sql']['sha256'],
                '290_platform_tronclass_login_schools': SCHOOLS_SQL_SHA256,
            }
            prepare.boot_verify(image, registered)
            with self.assertRaisesRegex(ValueError, 'unexpected migration records'):
                prepare.boot_verify({
                    '288_platform_tronclass_entry_and_google_link': SQL_SHA256,
                }, registered)


if __name__ == '__main__':
    unittest.main()
