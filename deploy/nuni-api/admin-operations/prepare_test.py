"""Only 0001 on the live nuni-api stack: input checks, apply, result checks, build.py flag.

Runs without nuni-prod or the production checkout.

The fixture is the production-shaped host the campus-login and first-submission
tests already use (account-linking/testdata/app.b0a10ac.ts through
reconstruct_production_host_app, then the campus-login overlay, optionally then
287/289 and submit-first). That host is an excerpt and does not contain the
lines 0001 changes in app.ts, so two more excerpts of the archived b0a10ac
app.ts (blob 210cfa5) are stitched in at their original order:
testdata/app-head.b0a10ac.ts (lines 1-10) and
testdata/app-ops-routes.b0a10ac.ts (lines 2400-2578).

0001 also changes eight other files the fixture does not have. Rather than add
excerpts of all of them, the app.ts section of 0001 is split out of the real
patch (patch_sections) and applied on its own; the end-to-end calls of
apply_on_live_stack use that single-file patch through a substituted manifest.
The real 0001 against this fixture is used for the refusal path (it cannot
apply, because the other files are missing). Applying the full 0001 on a real
tree is the local full check in README.md and the owner's prepare-only step.
"""
import contextlib
import copy
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
API = HERE.parent
TESTDATA = HERE / 'testdata'
PATCH_0001 = HERE / 'patches/0001-admin-operations.patch'
APP = 'apps/api/src/app.ts'
SUBMIT_ANCHOR = (
    '  app.post("/v1/auth/platform/class-workspaces/:workspaceId/assignments/:assignmentId/submit",'
    ' async () => {});\n'
)
PATHS_0001 = [
    'apps/api/src/accounts/platform-ops-admin-operations.test.ts',
    'apps/api/src/accounts/platform-ops-service.ts',
    'apps/api/src/accounts/school-onboarding-service.ts',
    'apps/api/src/app.ts',
    'apps/api/src/food/food-merchant-onboarding-service.ts',
    'packages/contracts/src/platform-ops.test.ts',
    'packages/contracts/src/platform-ops.ts',
    'packages/contracts/src/user-facing-api-error.test.ts',
    'packages/contracts/src/user-facing-api-error.ts',
]
LIVE_DIGEST = 'd9e8a6be90064ee02e9d7c779dbf05be809a8469d121a51e8276bde927cc7f0b'


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, file)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


admin = module('admin_operations_prepare_test', HERE / 'prepare.py')
campus = module('campus_login_for_admin_ops_test', API / 'account-linking/prepare.py')
assignment = module('assignment_first_for_admin_ops_test', API / 'assignment-first-submission/prepare.py')
build = module('admin_operations_build_test', API / 'build.py')


def git(checkout, *arguments):
    return subprocess.check_output(['git', *arguments], cwd=checkout, text=True).strip()


def commit(checkout, message):
    subprocess.run(['git', 'add', '-A'], cwd=checkout, check=True)
    subprocess.run(
        ['git', '-c', 'user.email=admin-ops@test', '-c', 'user.name=admin-ops',
         'commit', '--quiet', '-m', message],
        cwd=checkout, check=True)


def host_app():
    """Production-shaped host app with the regions 0001 changes, in file order."""
    fixture = campus.B0A10AC_APP.read_text().rstrip('\n')
    body, closing = fixture.rsplit('\n', 1)
    if closing != '}':
        raise AssertionError('account-linking app fixture no longer ends with createApp')
    stitched = (
        (TESTDATA / 'app-head.b0a10ac.ts').read_text()
        + body + '\n\n'
        + SUBMIT_ANCHOR
        + (TESTDATA / 'app-ops-routes.b0a10ac.ts').read_text()
        + '}\n'
    )
    return campus.reconstruct_production_host_app(stitched)


def app_section_patch(directory):
    """The app.ts part of the real 0001, as a patch file of its own."""
    path = Path(directory) / '0001-admin-operations.patch'
    path.write_text(admin.patch_sections(PATCH_0001.read_text())[APP])
    return path


class LiveStack:
    """A checkout in the state build.py hands to apply_on_live_stack."""

    def __init__(self, directory, with_assignment=False):
        self.checkout = Path(directory) / 'source'
        checkout = self.checkout
        checkout.mkdir()
        subprocess.run(['git', 'init', '--quiet', str(checkout)], check=True)
        (checkout / 'apps/api/src/migrations').mkdir(parents=True)
        (checkout / APP).write_text(host_app())
        service = checkout / assignment.SERVICE
        service.parent.mkdir(parents=True, exist_ok=True)
        service.write_text(
            'export class ClassWorkspaceService {\n'
            + (API / 'assignment-first-submission/testdata/submit-assignment.9de47b4.txt').read_text()
            + '\n  async closeAssignment() {}\n}\n'
        )
        (checkout / 'apps/api/src/migrations/285_platform_agent_awareness.sql').write_text('-- preserved 285\n')
        (checkout / '.gitignore').write_text('apps/api/src/ignored/\n')
        commit(checkout, 'production-shaped host (ce60150a stand-in)')
        # The same calls build.py makes, without committing in between.
        campus.apply_extension(checkout)
        if with_assignment:
            assignment.apply_extension(checkout, on_campus_login=True)

    def migrations(self):
        return admin.migration_files(self.checkout)


@contextlib.contextmanager
def single_file_0001(directory, text=None):
    """Swap 0001 for its app.ts section (or given text), with a manifest that pins it."""
    patches = Path(directory) / 'patches'
    patches.mkdir()
    for path in admin.PATCHES.glob('*.patch'):
        shutil.copyfile(path, patches / path.name)
    data = text if text is not None else admin.patch_sections(PATCH_0001.read_text())[APP]
    (patches / '0001-admin-operations.patch').write_text(data)
    manifest = copy.deepcopy(admin.load_manifest())
    manifest['patches'][0]['sha256'] = hashlib.sha256(data.encode()).hexdigest()
    with patch.object(admin, 'PATCHES', patches), patch.object(admin, 'load_manifest', return_value=manifest):
        yield


class ManifestTests(unittest.TestCase):
    def test_current_production_is_the_campus_login_live_stack(self):
        manifest = admin.load_manifest()
        admin.verify_patches(manifest)
        current = manifest['currentProduction']
        linking = json.loads((API / 'account-linking/source.json').read_text())
        first = json.loads((API / 'assignment-first-submission/source.json').read_text())
        self.assertEqual(current['inputTree'], campus.PRODUCTION_INPUT_TREE)
        self.assertEqual(current['inputTree'], linking['expectedProductionInputTree'])
        self.assertEqual(current['image'], 'registry.fly.io/nuni-api@sha256:' + LIVE_DIGEST)
        self.assertEqual(LIVE_DIGEST, first['campusLoginStack']['liveProductionDigest'])
        self.assertEqual(current['overlay'], 'campus-login')
        self.assertEqual(current['migrations'], {
            campus.MIGRATION: linking['sourceFiles'][campus.MIGRATION]['sha256'],
            campus.SCHOOLS_MIGRATION: linking['sourceFiles'][campus.SCHOOLS_MIGRATION]['sha256'],
        })
        self.assertEqual(current['migrations'][campus.MIGRATION], campus.SQL_SHA256)
        self.assertEqual(current['migrations'][campus.SCHOOLS_MIGRATION], campus.SCHOOLS_SQL_SHA256)
        self.assertEqual(manifest['assignmentStack']['migrations'], {
            assignment.MIGRATION: first['sourceFiles'][assignment.MIGRATION]['sha256'],
            assignment.TRONCLASS_MIGRATION: first['sourceFiles'][assignment.TRONCLASS_MIGRATION]['sha256'],
        })
        self.assertFalse(current['boundToThisTree'])

    def test_release_is_0001_only_and_refuses_286_and_291(self):
        manifest = admin.load_manifest()
        release = manifest['liveStackRelease']
        self.assertEqual(release['patch'], '0001-admin-operations.patch')
        self.assertEqual(release['patches'], ['0001'])
        self.assertEqual(release['refusesMigrationPrefixes'], ['286_', '291_'])
        owner = next(p for p in manifest['patches'] if p['file'] == '0002-school-invites.patch')
        self.assertEqual(owner['migrations'], ['286_platform_school_invites'])
        owner = next(p for p in manifest['patches'] if p['file'] == '0003-platform-accounts.patch')
        self.assertEqual(owner['migrations'], ['291_platform_ops_audit_account_actions'])
        self.assertEqual(manifest['patches'][0]['migrations'], [])
        self.assertEqual(release['images'], {
            '--campus-login-candidate': 'nuni-api:campus-login-admin-ops-candidate',
            '--campus-login-assignment-candidate': 'nuni-api:campus-login-assignment-admin-ops-candidate',
        })
        broken = copy.deepcopy(manifest)
        broken['patches'][0]['migrations'] = ['286_platform_school_invites']
        with self.assertRaisesRegex(SystemExit, 'must not carry a migration'):
            admin.verify_live_stack_manifest(broken)
        broken = copy.deepcopy(manifest)
        broken['currentProduction']['migrations']['apps/api/src/migrations/286_x.sql'] = '0' * 64
        with self.assertRaisesRegex(SystemExit, 'refused migration'):
            admin.verify_live_stack_manifest(broken)
        broken = copy.deepcopy(manifest)
        broken['liveStackRelease']['refusesMigrationPrefixes'] = ['286_']
        with self.assertRaisesRegex(SystemExit, 'refuse exactly the migrations'):
            admin.verify_live_stack_manifest(broken)

    def test_patch_paths_come_from_the_patch_headers_and_split_without_loss(self):
        text = PATCH_0001.read_text()
        self.assertEqual(admin.patch_paths(text), PATHS_0001)
        self.assertFalse(any(path.startswith(admin.MIGRATIONS_DIR) for path in admin.patch_paths(text)))
        sections = admin.patch_sections(text)
        self.assertEqual(''.join(sections.values()), text)
        self.assertTrue(sections[APP].startswith('diff --git a/apps/api/src/app.ts b/apps/api/src/app.ts\n'))
        self.assertEqual(admin.patch_paths(sections[APP]), [APP])
        with self.assertRaisesRegex(ValueError, 'names no file'):
            admin.patch_sections('not a patch\n')
        with self.assertRaisesRegex(ValueError, 'Unsupported patch header'):
            admin.patch_sections('diff --git a/x b/y\n')

    def test_excerpts_hold_the_context_0001_needs_in_app_ts(self):
        # Every hunk's old side (context and removed lines) is a run of lines in the excerpts,
        # so the fixture is real b0a10ac code, not text copied out of the patch.
        excerpts = (TESTDATA / 'app-head.b0a10ac.ts').read_text() + (TESTDATA / 'app-ops-routes.b0a10ac.ts').read_text()
        hunks = admin.patch_sections(PATCH_0001.read_text())[APP].split('\n@@ ')[1:]
        self.assertEqual(len(hunks), 5)
        for hunk in hunks:
            old = [line[1:] for line in hunk.split('\n')[1:] if line[:1] in (' ', '-')]
            self.assertIn('\n'.join(old) + '\n', excerpts)


class AppHunkTests(unittest.TestCase):
    def check_app_section_applies(self, with_assignment):
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory, with_assignment)
            section = app_section_patch(directory)
            # Plain git apply: no --3way, no -C, so every context line must match exactly.
            subprocess.run(['git', 'apply', '--check', '--index', str(section)], cwd=stack.checkout, check=True)
            subprocess.run(['git', 'apply', '--index', str(section)], cwd=stack.checkout, check=True)
            app = (stack.checkout / APP).read_text()
            self.assertIn('app.get("/v1/auth/platform/ops/capabilities"', app)
            self.assertIn('  platformOpsCapabilities,\n', app)
            self.assertIn('app.post("/v1/auth/platform/ops/schools/:tenantId/reopen"', app)
            self.assertIn('app.post("/v1/auth/platform/ops/merchants/applications/on-behalf"', app)
            for kept in ('registerPlatformEntry(app, db, platformAccounts, platformIdTokenVerifier);',
                         'if (isPlatformEntryRoute(normalizedMethod, pathname)) return true;',
                         'registerPlatformLostFoundRoutes(app, db, platformAccounts);',
                         'registerAssistantRoutes(app, platformAccounts, options.attendanceCodeSecret);'):
                self.assertIn(kept, app)
            self.assertEqual(with_assignment, '/assignments/:assignmentId/submit-first"' in app)

    def test_app_hunks_apply_on_the_campus_login_host(self):
        self.check_app_section_applies(with_assignment=False)

    def test_app_hunks_apply_on_the_campus_login_assignment_host(self):
        self.check_app_section_applies(with_assignment=True)

    def test_app_hunks_do_not_apply_without_their_context(self):
        # Without the b0a10ac ops excerpt the same section is refused: nothing is fuzzed in.
        with tempfile.TemporaryDirectory() as directory:
            checkout = Path(directory) / 'bare'
            checkout.mkdir()
            subprocess.run(['git', 'init', '--quiet', str(checkout)], check=True)
            (checkout / APP).parent.mkdir(parents=True)
            (checkout / APP).write_text(campus.reconstruct_production_host_app())
            subprocess.run(['git', 'add', '.'], cwd=checkout, check=True)
            result = subprocess.run(
                ['git', 'apply', '--check', '--index', str(app_section_patch(directory))],
                cwd=checkout, capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)


class ApplyOnLiveStackTests(unittest.TestCase):
    def apply_end_to_end(self, with_assignment):
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory, with_assignment)
            before = stack.migrations()
            input_tree = git(stack.checkout, 'write-tree')
            with single_file_0001(directory):
                plan = admin.apply_on_live_stack(stack.checkout, with_assignment=with_assignment)
            self.assertEqual(set(plan), {'inputTree', 'candidateTree', 'patches', 'onAssignment',
                                         'deploys', 'runsMigrations'})
            self.assertEqual(plan['inputTree'], input_tree)
            self.assertEqual(plan['candidateTree'], git(stack.checkout, 'write-tree'))
            self.assertNotEqual(plan['candidateTree'], plan['inputTree'])
            self.assertEqual(plan['patches'], ['0001'])
            self.assertIs(plan['onAssignment'], with_assignment)
            self.assertIs(plan['deploys'], False)
            self.assertIs(plan['runsMigrations'], False)
            self.assertEqual(stack.migrations(), before)
            self.assertEqual(
                git(stack.checkout, 'diff-tree', '-r', '--name-only', plan['inputTree'], plan['candidateTree']),
                APP)
            names = set(before)
            self.assertIn('288_platform_tronclass_entry_and_google_link.sql', names)
            self.assertIn('290_platform_tronclass_login_schools.sql', names)
            self.assertEqual(with_assignment, '287_platform_assistant_assignment_permission.sql' in names)
            self.assertEqual(with_assignment, '289_platform_assistant_tronclass_permission.sql' in names)
            self.assertFalse(any(name.startswith(('286_', '291_')) for name in names))
            # The result is staged and clean, ready for docker build.
            admin.assert_clean(stack.checkout)

    def test_campus_login_stack(self):
        self.apply_end_to_end(with_assignment=False)

    def test_campus_login_assignment_stack(self):
        self.apply_end_to_end(with_assignment=True)

    def refused(self, stack, pattern, with_assignment=False, directory=None, text=None):
        tree = git(stack.checkout, 'write-tree')
        context = single_file_0001(directory, text) if directory else contextlib.nullcontext()
        with context, self.assertRaisesRegex(ValueError, pattern):
            admin.apply_on_live_stack(stack.checkout, with_assignment=with_assignment)
        return tree

    def test_refuses_a_dirty_worktree_and_untracked_or_ignored_files(self):
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory)
            app = stack.checkout / APP
            original = app.read_text()
            app.write_text(original + '// local edit\n')
            self.refused(stack, 'worktree differs from the index')
            app.write_text(original)
            (stack.checkout / 'stray.txt').write_text('x\n')
            self.refused(stack, 'Untracked files are not permitted: stray.txt')
            (stack.checkout / 'stray.txt').unlink()
            ignored = stack.checkout / 'apps/api/src/ignored/cache.json'
            ignored.parent.mkdir(parents=True)
            ignored.write_text('{}\n')
            self.refused(stack, 'Untracked files are not permitted')

    def test_refuses_286(self):
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory)
            (stack.checkout / 'apps/api/src/migrations/286_platform_school_invites.sql').write_text('-- no\n')
            subprocess.run(['git', 'add', '.'], cwd=stack.checkout, check=True)
            self.refused(stack, 'must not be part of this release: 286_platform_school_invites.sql')

    def test_refuses_291(self):
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory)
            (stack.checkout / 'apps/api/src/migrations/291_platform_ops_audit_account_actions.sql').write_text('-- no\n')
            subprocess.run(['git', 'add', '.'], cwd=stack.checkout, check=True)
            self.refused(stack, 'must not be part of this release: 291_platform_ops_audit_account_actions.sql')

    def test_refuses_drifted_or_missing_288_290(self):
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory)
            (stack.checkout / campus.MIGRATION).write_text('-- drifted 288\n')
            subprocess.run(['git', 'add', '.'], cwd=stack.checkout, check=True)
            self.refused(stack, '288_platform_tronclass_entry_and_google_link.sql must stay byte-exact')
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory)
            subprocess.run(['git', 'rm', '--quiet', '-f', campus.SCHOOLS_MIGRATION], cwd=stack.checkout, check=True)
            self.refused(stack, 'requires 290_platform_tronclass_login_schools.sql')

    def test_refuses_the_wrong_stack_variant(self):
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory)
            self.refused(stack, 'requires 287_platform_assistant_assignment_permission.sql', with_assignment=True)
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory, with_assignment=True)
            self.refused(stack, 'Use --campus-login-assignment-candidate', with_assignment=False)
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory, with_assignment=True)
            (stack.checkout / assignment.TRONCLASS_MIGRATION).write_text('-- drifted 289\n')
            subprocess.run(['git', 'add', '.'], cwd=stack.checkout, check=True)
            self.refused(stack, '289_platform_assistant_tronclass_permission.sql must stay byte-exact',
                         with_assignment=True)

    def test_refuses_patch_checksum_drift(self):
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory)
            tree = git(stack.checkout, 'write-tree')
            patches = Path(directory) / 'patches'
            shutil.copytree(admin.PATCHES, patches)
            with (patches / '0001-admin-operations.patch').open('a') as tampered:
                tampered.write('\n')
            with patch.object(admin, 'PATCHES', patches), \
                    self.assertRaisesRegex(SystemExit, 'Patch checksum mismatch: 0001-admin-operations.patch'):
                admin.apply_on_live_stack(stack.checkout)
            self.assertEqual(git(stack.checkout, 'write-tree'), tree)

    def test_refuses_when_0001_does_not_apply_and_leaves_the_checkout_untouched(self):
        # The real 0001 also changes files this fixture does not have.
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory)
            tree = git(stack.checkout, 'write-tree')
            app = (stack.checkout / APP).read_bytes()
            with self.assertRaises(ValueError) as refused:
                admin.apply_on_live_stack(stack.checkout)
            message = str(refused.exception)
            self.assertIn('0001-admin-operations.patch does not apply to this live-stack source', message)
            self.assertIn('STOP', message)
            self.assertIn('--3way', message)
            self.assertEqual(git(stack.checkout, 'write-tree'), tree)
            self.assertEqual((stack.checkout / APP).read_bytes(), app)
            admin.assert_clean(stack.checkout)

    def test_refuses_a_second_application(self):
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory)
            with single_file_0001(directory):
                admin.apply_on_live_stack(stack.checkout)
                with self.assertRaisesRegex(ValueError, '0001 is applied already'):
                    admin.apply_on_live_stack(stack.checkout)

    def test_refuses_a_patch_that_would_touch_migrations(self):
        sneaky = admin.patch_sections(PATCH_0001.read_text())[APP] + (
            'diff --git a/apps/api/src/migrations/291_extra.sql b/apps/api/src/migrations/291_extra.sql\n'
            'new file mode 100644\n'
            '--- /dev/null\n'
            '+++ b/apps/api/src/migrations/291_extra.sql\n'
            '@@ -0,0 +1 @@\n'
            '+SELECT 1;\n'
        )
        with tempfile.TemporaryDirectory() as directory:
            stack = LiveStack(directory)
            before = stack.migrations()
            self.refused(stack, 'must not add or change a migration', directory=directory, text=sneaky)
            self.assertEqual(stack.migrations(), before)


class BuildFlagTests(unittest.TestCase):
    def test_flag_requires_one_of_the_two_campus_login_candidates(self):
        args = build.parse_args(['--campus-login-candidate', '--campus-login-source', '/src', '--admin-operations'])
        self.assertTrue(args.admin_operations)
        args = build.parse_args(['--campus-login-assignment-candidate', '--campus-login-source', '/src',
                                 '--admin-operations', '--prepare-only', '--output-dir', '/unused'])
        self.assertTrue(args.admin_operations and args.prepare_only)
        self.assertFalse(build.parse_args([]).admin_operations)
        for flags in [
            ['--admin-operations'],
            ['--admin-operations', '--prepare-only', '--output-dir', '/unused'],
            ['--admin-operations', '--campus-login-source', '/src'],
            ['--admin-operations', '--campus-login-compatible-rollback'],
            ['--admin-operations', '--campus-login-assignment-compatible-rollback'],
            ['--admin-operations', '--imports-candidate'],
            ['--admin-operations', '--platform-awareness-candidate', '--platform-awareness-source', '/src'],
            ['--admin-operations', '--security-candidate'],
            ['--admin-operations', '--campus-login-candidate'],
        ]:
            with self.subTest(flags=flags), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                build.parse_args(flags)

    def run_build(self, argv, admin_plan, *, prepare=None, assignment_plan=None, error=None):
        campus_ext = SimpleNamespace(prepare=Mock(return_value=prepare or 'c' * 40))
        assignment_ext = SimpleNamespace(apply_extension=Mock(return_value=assignment_plan or {
            'inputTree': 'c' * 40, 'candidateTree': 'a' * 40, 'onCampusLogin': True}))
        admin_ext = SimpleNamespace(apply_on_live_stack=Mock(return_value=admin_plan, side_effect=error))
        loaded = {'campus_login_prepare': campus_ext, 'assignment_first_prepare': assignment_ext,
                  'admin_operations_prepare': admin_ext}

        def spec_for(name, _path):
            return SimpleNamespace(name=name, loader=SimpleNamespace(exec_module=Mock()))

        out = io.StringIO()
        with contextlib.redirect_stdout(out), \
                patch.object(build.importlib.util, 'spec_from_file_location', side_effect=spec_for), \
                patch.object(build.importlib.util, 'module_from_spec', side_effect=lambda spec: loaded[spec.name]), \
                patch.object(build.subprocess, 'run') as run:
            build.build(build.parse_args(argv))
        lines = [json.loads(line) for line in out.getvalue().splitlines() if line.strip()]
        return lines, run, admin_ext, assignment_ext

    def test_prepare_only_applies_0001_after_campus_login_and_never_builds(self):
        plan = {'inputTree': 'c' * 40, 'candidateTree': 'd' * 40, 'patches': ['0001'],
                'onAssignment': False, 'deploys': False, 'runsMigrations': False}
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'new'
            lines, run, admin_ext, _ = self.run_build(
                ['--campus-login-candidate', '--campus-login-source', '/src', '--admin-operations',
                 '--prepare-only', '--output-dir', str(output)], plan)
        admin_ext.apply_on_live_stack.assert_called_once_with(output, with_assignment=False)
        run.assert_not_called()
        self.assertEqual(lines, [{**plan, 'buildsImage': False}])

    def test_build_tags_the_admin_ops_images_with_the_admin_ops_tree(self):
        for argv, with_assignment, tag in [
            (['--campus-login-candidate'], False, 'nuni-api:campus-login-admin-ops-candidate'),
            (['--campus-login-assignment-candidate'], True, 'nuni-api:campus-login-assignment-admin-ops-candidate'),
        ]:
            with self.subTest(tag=tag):
                plan = {'inputTree': 'a' * 40, 'candidateTree': 'e' * 40, 'patches': ['0001'],
                        'onAssignment': with_assignment, 'deploys': False, 'runsMigrations': False}
                lines, run, admin_ext, assignment_ext = self.run_build(
                    [*argv, '--campus-login-source', '/src', '--admin-operations'], plan)
                self.assertEqual(admin_ext.apply_on_live_stack.call_args.kwargs, {'with_assignment': with_assignment})
                self.assertEqual(assignment_ext.apply_extension.called, with_assignment)
                self.assertEqual(lines, [{**plan, 'buildsImage': True}])
                run.assert_called_once()
                command = run.call_args.args[0]
                self.assertEqual(command[:2], ['docker', 'build'])
                self.assertIn('org.opencontainers.image.revision=' + 'e' * 40, command)
                self.assertEqual(command[command.index('-t') + 1], tag)
                self.assertNotIn('push', command)

    def test_without_the_flag_the_existing_modes_are_unchanged(self):
        lines, run, admin_ext, _ = self.run_build(['--campus-login-candidate', '--campus-login-source', '/src'], None)
        admin_ext.apply_on_live_stack.assert_not_called()
        self.assertEqual(lines, [{'candidateTree': 'c' * 40, 'buildsImage': True, 'deploys': False,
                                  'runsMigrations': False}])
        command = run.call_args.args[0]
        self.assertEqual(command[command.index('-t') + 1], 'nuni-api:campus-login-candidate')
        self.assertIn('org.opencontainers.image.revision=' + 'c' * 40, command)

        lines, run, admin_ext, _ = self.run_build(
            ['--campus-login-assignment-candidate', '--campus-login-source', '/src'], None)
        admin_ext.apply_on_live_stack.assert_not_called()
        self.assertEqual(lines, [{'inputTree': 'c' * 40, 'candidateTree': 'a' * 40, 'onCampusLogin': True,
                                  'buildsImage': True, 'deploys': False, 'runsMigrations': False}])
        command = run.call_args.args[0]
        self.assertEqual(command[command.index('-t') + 1], 'nuni-api:campus-login-assignment-candidate')

    def test_a_refusal_stops_before_docker_with_its_message(self):
        with self.assertRaisesRegex(SystemExit, 'admin-operations refused: .*does not apply'):
            self.run_build(['--campus-login-candidate', '--campus-login-source', '/src', '--admin-operations'],
                           None, error=ValueError('0001-admin-operations.patch does not apply'))


if __name__ == '__main__':
    unittest.main()
