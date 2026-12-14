"""Overlay TronClass entry and Google linking on a nuni-api tree; never deploy or migrate."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import shutil
import subprocess

HERE = Path(__file__).resolve().parent
API = HERE.parent
ROOT = API.parents[1]
APP = 'apps/api/src/app.ts'
SQL_FILE = '288_platform_tronclass_entry_and_google_link.sql'
MIGRATION = f'apps/api/src/migrations/{SQL_FILE}'
# Listed TronClass schools beyond PU. Shipped beside 288; applying it is a separate owner step.
SCHOOLS_SQL_FILE = '290_platform_tronclass_login_schools.sql'
SCHOOLS_MIGRATION = f'apps/api/src/migrations/{SCHOOLS_SQL_FILE}'
RUNTIME = 'apps/api/src/account-linking'
HOST_PATCH = HERE / 'register-host.patch'
STALE_HOST_PATCH = HERE / 'testdata/register-host.b0a10ac.patch'
B0A10AC_APP = HERE / 'testdata/app.b0a10ac.ts'
REVIEW_ONLY_GRANT = '288_runtime_grants.review-only.sql'
PRECHECK_SQL = '288_duplicate_precheck.sql'
GRANTS_SCRIPT = 'apply-288-grants.mjs'
MANIFEST = HERE / 'source.json'
SQL_SHA256 = 'ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a'
SCHOOLS_SQL_SHA256 = '0f920ad87d234a0f41f7b553a4306168a06c21d806e9013519a849de1ff8eadd'
PRODUCTION_INPUT_TREE = 'ce60150ace32def36e1565952e4b63313fb05794'
PRODUCTION_IMAGE_DIGEST = '8e615c8eb44e9d9d4ec0fe97bc707eddaff65aed7cd5fecbdc9bd0af22823ba7'
ASSISTANT_PERMISSIONS_MIGRATION = '287_platform_assistant_assignment_permission.sql'
TRONCLASS_PERMISSION_MIGRATION = '289_platform_assistant_tronclass_permission.sql'
ROLLBACK_SOURCE = HERE / 'rollback-source.json'
ROLLBACK_DOCKERFILE = HERE / 'Dockerfile.rollback'
MODULES = (
    'campus-login-assertion.mjs', 'campus-login-host.mjs', 'campus-login-retention.mjs',
    'campus-login-routes.mjs', 'campus-login-schools.mjs', 'campus-login-service.mjs', 'google-link-routes.mjs',
    'google-link-service.mjs', 'platform-entry-credential.mjs',
    'platform-entry-host.mjs', 'platform-entry-host.d.mts', 'platform-entry-host.test.ts',
)
COPIED_RUNTIME = tuple(f'{RUNTIME}/{name}' for name in MODULES)
OVERLAY_PATHS = {APP, MIGRATION, SCHOOLS_MIGRATION, *COPIED_RUNTIME}
FORBIDDEN_PACKAGED = (
    f'deploy/nuni-api/account-linking/{REVIEW_ONLY_GRANT}',
    f'deploy/nuni-api/account-linking/{PRECHECK_SQL}',
    f'deploy/nuni-api/account-linking/{GRANTS_SCRIPT}',
)
ASSERTION_ENV = {
    'webPrivateKey': 'NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY',
    'webKeyId': 'NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID',
    'apiPublicKey': 'NUNI_CAMPUS_LOGIN_ASSERTION_PUBLIC_KEY',
    'apiKeyId': 'NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID',
}


def sha(value):
    return hashlib.sha256(value).hexdigest()


def git(checkout, *arguments):
    return subprocess.check_output(['git', *arguments], cwd=checkout, text=True).strip()


def load_overlay(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def assembled_sql():
    campus = (HERE / 'campus-login-schema.candidate.sql').read_bytes()
    google = (HERE / 'schema.candidate.sql').read_bytes()
    return b'\n'.join((campus, google))


def source_files():
    files = {
        MIGRATION: {
            'source': str((HERE / SQL_FILE).relative_to(ROOT)),
            'sha256': sha((HERE / SQL_FILE).read_bytes()),
        },
        SCHOOLS_MIGRATION: {
            'source': str((HERE / SCHOOLS_SQL_FILE).relative_to(ROOT)),
            'sha256': sha((HERE / SCHOOLS_SQL_FILE).read_bytes()),
        },
        APP: {
            'source': str(HOST_PATCH.relative_to(ROOT)),
            'sha256': sha(HOST_PATCH.read_bytes()),
            'patch': 'register-host.patch',
        },
    }
    for name in MODULES:
        target = f'{RUNTIME}/{name}'
        files[target] = {
            'source': str((HERE / name).relative_to(ROOT)),
            'sha256': sha((HERE / name).read_bytes()),
        }
    return files


def metadata():
    return {
        'schema': 'campus.platform-campus-login-source/v1',
        'adapterSha256': sha(Path(__file__).read_bytes()),
        'sourceFiles': source_files(),
        'migration': '288_platform_tronclass_entry_and_google_link',
        'migrationSha256': SQL_SHA256,
        'expectedProductionInputTree': PRODUCTION_INPUT_TREE,
        'expectedProductionImageDigest': PRODUCTION_IMAGE_DIGEST,
        'allowsPriorMigrationPrefix': '287_',
        'refusesOwnMigrationPrefix': '288_',
        'schoolsMigration': '290_platform_tronclass_login_schools',
        'schoolsMigrationSha256': SCHOOLS_SQL_SHA256,
        'refusesSchoolsMigrationPrefix': '290_',
        'schoolsPolicy': (
            '290 only widens the TronClass source issuer check to the schools listed in '
            'campus-login-schools.mjs; it changes no rows. Run it as the owner of '
            'platform_account_credentials, like 288. New sign-ins from a school other than '
            'PU stay closed until NUNI_CAMPUS_LOGIN_SCHOOLS (API) and TRONCLASS_LOGIN_SCHOOLS '
            '(Web) both list it. 290 is not 289 (assistant permissions).'
        ),
        'preservesOpenAssistantPermissionMigration': ASSISTANT_PERMISSIONS_MIGRATION,
        'preservesOpenTronClassPermissionMigration': TRONCLASS_PERMISSION_MIGRATION,
        'numberingPolicy': (
            'PR #1137 keeps 287_platform_assistant_assignment_permission. '
            'PR #1238 ships 287 with 289_platform_assistant_tronclass_permission. '
            'Campus login is 288; listed-school issuers are 290. The two overlays compose '
            'from the same production tree: boot verify must match every registered '
            'migration (287-290) and both runtimes. A gap is allowed, so 288 may ship '
            'before 286 or 287. Extra DB records without a matching file fail boot '
            '("unexpected migration records"). The 288-only rollback cannot boot once 290 '
            'is registered.'
        ),
        'reviewOnlyGrantFile': f'deploy/nuni-api/account-linking/{REVIEW_ONLY_GRANT}',
        'duplicatePrecheckFile': f'deploy/nuni-api/account-linking/{PRECHECK_SQL}',
        'grantsScript': f'deploy/nuni-api/account-linking/{GRANTS_SCRIPT}',
        'hostPatch': 'deploy/nuni-api/account-linking/register-host.patch',
        'staleHostPatch': 'deploy/nuni-api/account-linking/testdata/register-host.b0a10ac.patch',
        'assertionEnv': ASSERTION_ENV,
        'migrationRole': (
            'Run 288 as the owner of platform_account_credentials (recommended: '
            'neondb_owner). nuni_migrator is not that owner (285 run logs).'
        ),
        'candidateTreePolicy': (
            'Derived only after the production-shaped host (lost-found then assistant '
            'public routes, matching image 8e615c8e / tree ce60150a) accepts '
            'register-host.patch, 288 SQL checksum ee03d488 is copied, and 287_* is '
            'allowed. Full a5f9512c is not in this repository. No runtime build receipt '
            'is implied.'
        ),
    }


def assert_canonical_sql():
    numbered = (HERE / SQL_FILE).read_bytes()
    if sha(numbered) != SQL_SHA256:
        raise ValueError('288 SQL is not the reviewed candidate bytes')
    if numbered != assembled_sql():
        raise ValueError('288 SQL must equal campus-login-schema.candidate.sql plus schema.candidate.sql')
    sql = numbered.decode()
    if re.search(r'(?m)^(BEGIN|COMMIT)\s*;', sql):
        raise ValueError('288 SQL must not own the migration transaction')
    if 'CREATE ROLE' in sql or 'GRANT ' in sql:
        raise ValueError('288 SQL must not create roles or grant privileges')
    if 'CONCURRENTLY' in sql:
        raise ValueError('288 unique index must not use CONCURRENTLY')
    if re.search(r'(?i)DELETE\s+FROM\s+platform_account_credentials', sql):
        raise ValueError('288 must not silently delete credential rows')
    if 'DISTINCT ON' in sql:
        raise ValueError('288 must not silently pick a winner among duplicate credentials')
    if 'CREATE UNIQUE INDEX platform_account_credentials_one_tronclass_owner_idx' not in sql:
        raise ValueError('288 must create the one-tronclass-per-account unique index')


def verify_sources():
    assert_canonical_sql()
    for name in (REVIEW_ONLY_GRANT, PRECHECK_SQL, GRANTS_SCRIPT, HOST_PATCH.name, STALE_HOST_PATCH.name):
        path = HERE / name if not name.startswith('testdata/') else HERE / name
        if name == HOST_PATCH.name:
            path = HOST_PATCH
        elif name == STALE_HOST_PATCH.name:
            path = STALE_HOST_PATCH
        if not path.is_file():
            raise ValueError('Required packaging file is missing: ' + name)
    grants = (HERE / REVIEW_ONLY_GRANT).read_text()
    if re.search(r'(?im)^CREATE ROLE\b', grants):
        raise ValueError('Review-only GRANT list must not create roles')
    if 'nuni_migrator is not that owner' not in grants:
        raise ValueError('Review-only GRANT list must record the 288 operator role')
    pinned = json.loads(MANIFEST.read_text())
    expected = metadata()
    if pinned != expected:
        raise ValueError('Campus-login source drift')
    if pinned['sourceFiles'][MIGRATION]['sha256'] != SQL_SHA256:
        raise ValueError('288 SQL checksum mismatch')
    if pinned['sourceFiles'][SCHOOLS_MIGRATION]['sha256'] != SCHOOLS_SQL_SHA256:
        raise ValueError('290 SQL checksum mismatch')
    if sha((HERE / SCHOOLS_SQL_FILE).read_bytes()) != SCHOOLS_SQL_SHA256:
        raise ValueError('290 SQL is not the reviewed candidate bytes')
    assert_rollback_package()
    return pinned


def migration_record_id(path):
    name = Path(path).name
    if not name.endswith('.sql'):
        raise ValueError('Migration file must end with .sql: ' + name)
    return name[:-4]


def boot_verify(image_files, registered):
    """Compare on-disk migration files with schema_migrations records.

    Extra database records without a matching file fail boot. Checksum mismatch
    fails. Extra image files without a database record are allowed (unapplied).
    """
    unexpected = sorted(record_id for record_id in registered if record_id not in image_files)
    if unexpected:
        raise ValueError('unexpected migration records: ' + ', '.join(unexpected))
    drifted = sorted(
        record_id for record_id, checksum in registered.items()
        if image_files[record_id] != checksum)
    if drifted:
        raise ValueError('checksum drift: ' + ', '.join(drifted))
    return True


def rollback_copy_lines(rollback):
    return [
        f'COPY {name} /app/apps/api/dist/migrations/{Path(name).name}'
        for name in rollback['migrations']
    ]


def refuse_288_only_rollback_once_290_registered(rollback, candidate=None):
    candidate = candidate if candidate is not None else json.loads(MANIFEST.read_text())
    names = [Path(name).name for name in rollback.get('migrations') or {}]
    has_290_candidate = SCHOOLS_MIGRATION in candidate.get('sourceFiles', {})
    has_290_rollback = SCHOOLS_SQL_FILE in names
    has_288_rollback = SQL_FILE in names
    if has_290_candidate and not has_290_rollback:
        raise ValueError('288-only compatible rollback cannot boot once 290 is registered')
    if has_290_rollback and not has_288_rollback:
        raise ValueError('Compatible rollback must keep 288 with 290')


def assert_rollback_dockerfile(text, rollback):
    if 'be815455' in text:
        raise ValueError('Rollback Dockerfile must not reuse the stale be815455 image')
    copies = [line.strip() for line in text.splitlines() if line.strip().startswith('COPY ')]
    expected = rollback_copy_lines(rollback)
    if copies != expected:
        raise ValueError('Rollback Dockerfile COPY set must match rollback-source.json')
    if 'ARG NUNI_API_PRODUCTION_DIGEST' not in text:
        raise ValueError('Rollback Dockerfile must FROM the live digest ARG')
    refuse_288_only_rollback_once_290_registered(rollback)


def assert_rollback_package():
    rollback = json.loads(ROLLBACK_SOURCE.read_text())
    expected = {
        f'deploy/nuni-api/account-linking/{SQL_FILE}': SQL_SHA256,
        f'deploy/nuni-api/account-linking/{SCHOOLS_SQL_FILE}': SCHOOLS_SQL_SHA256,
    }
    if rollback.get('migrations') != expected:
        raise ValueError('Compatible rollback must checksum-lock 288 and 290')
    for name, checksum in rollback['migrations'].items():
        if sha((ROOT / name).read_bytes()) != checksum:
            raise ValueError('Rollback migration checksum mismatch: ' + name)
    assert_rollback_dockerfile(ROLLBACK_DOCKERFILE.read_text(), rollback)
    return rollback


def reconstruct_production_host_app(source=None):
    """Rebuild the production public-route shape of app.ts (lost-found then assistant).

    Production image sha256:8e615c8e (tree ce60150a) already contains those lines.
    This repository cannot export a5f9512c, so tests reconstruct the host hunks by
    applying assistant.patch_app then lost-found.patch_app onto the archived
    b0a10ac-shaped fixture. Security 0001/0003/0004 and agent-awareness do not
    touch app.ts.
    """
    text = (source if source is not None else B0A10AC_APP.read_text())
    assistant = load_overlay('campus_login_assistant_host', API / 'assistant/prepare.py')
    lost_found = load_overlay('campus_login_lost_found_host', API / 'lost-found/prepare.py')
    return lost_found.patch_app(assistant.patch_app(text))


def apply_host_patch(checkout, patch):
    check = subprocess.run(
        ['git', 'apply', '--check', str(patch)],
        cwd=checkout, capture_output=True, text=True,
    )
    if check.returncode != 0:
        raise ValueError(patch.name + ' does not apply: ' + (check.stderr or check.stdout))
    subprocess.run(['git', 'apply', '--index', str(patch)], cwd=checkout, check=True)


def refuse_occupied_288(migrations):
    occupied = sorted(path.name for path in migrations.glob('288_*.sql'))
    if occupied:
        raise ValueError('Migration number 288 already exists: ' + ', '.join(occupied))
    occupied = sorted(path.name for path in migrations.glob('290_*.sql'))
    if occupied:
        raise ValueError('Migration number 290 already exists: ' + ', '.join(occupied))


def copy_runtime_modules(checkout):
    runtime = checkout / RUNTIME
    if runtime.exists() and not runtime.is_dir():
        raise ValueError('Account-linking runtime target is not a directory')
    runtime.mkdir(parents=True, exist_ok=True)
    for name in MODULES:
        destination = runtime / name
        if destination.exists() or destination.is_symlink():
            raise ValueError('Account-linking overlay target already exists: ' + name)
        shutil.copyfile(HERE / name, destination)


def apply_overlay(checkout):
    checkout = Path(checkout).resolve()
    migrations = checkout / 'apps/api/src/migrations'
    if not migrations.is_dir():
        raise ValueError('Missing API migrations directory')
    refuse_occupied_288(migrations)
    destination = checkout / MIGRATION
    schools = checkout / SCHOOLS_MIGRATION
    if destination.exists() or destination.is_symlink() or schools.exists() or schools.is_symlink():
        raise ValueError('Campus-login migration target already exists')
    apply_host_patch(checkout, HOST_PATCH)
    copy_runtime_modules(checkout)
    destination.write_bytes((HERE / SQL_FILE).read_bytes())
    schools.write_bytes((HERE / SCHOOLS_SQL_FILE).read_bytes())
    subprocess.run(['git', 'add', '--', APP, MIGRATION, SCHOOLS_MIGRATION, RUNTIME], cwd=checkout, check=True)
    if sha((checkout / MIGRATION).read_bytes()) != SQL_SHA256:
        raise ValueError('Packaged 288 SQL checksum mismatch')
    if sha(schools.read_bytes()) != SCHOOLS_SQL_SHA256:
        raise ValueError('Packaged 290 SQL checksum mismatch')
    for path in FORBIDDEN_PACKAGED:
        if (checkout / path).exists():
            raise ValueError('Review-only grants must not be packaged into the API checkout: ' + path)
    return git(checkout, 'write-tree')


def clean_checkout(checkout):
    subprocess.run(['git', 'diff', '--quiet'], cwd=checkout, check=True)
    if git(checkout, 'ls-files', '--others', '--exclude-standard'):
        raise ValueError('Untracked source is not permitted in the packaging checkout')


def verify_checkout(checkout, input_tree):
    checkout = Path(checkout).resolve()
    clean_checkout(checkout)
    tree = git(checkout, 'write-tree')
    changed = set(git(checkout, 'diff-tree', '--no-commit-id', '--name-only', '-r', input_tree, tree).splitlines())
    if not changed >= {APP, MIGRATION, SCHOOLS_MIGRATION} or any(
            path not in OVERLAY_PATHS for path in changed):
        raise ValueError('Campus-login candidate changed unexpected paths')
    if sha((checkout / MIGRATION).read_bytes()) != SQL_SHA256:
        raise ValueError('Packaged 288 SQL checksum mismatch')
    if sha((checkout / SCHOOLS_MIGRATION).read_bytes()) != SCHOOLS_SQL_SHA256:
        raise ValueError('Packaged 290 SQL checksum mismatch')
    app = (checkout / APP).read_text()
    if 'registerPlatformEntry' not in app or 'isPlatformEntryRoute' not in app:
        raise ValueError('Host patch did not register platform entry')
    if 'isPlatformLostFoundRoute' not in app or 'isAssistantRoute' not in app:
        raise ValueError('Production host must keep lost-found and assistant public routes')
    for path in FORBIDDEN_PACKAGED:
        if (checkout / path).exists():
            raise ValueError('Review-only grants must not be packaged into the API checkout')
    return tree


def apply_extension(checkout, require_production_tree=False):
    checkout = Path(checkout).resolve()
    clean_checkout(checkout)
    input_tree = git(checkout, 'write-tree')
    if require_production_tree and input_tree != PRODUCTION_INPUT_TREE:
        raise ValueError('Campus-login overlay requires production tree ' + PRODUCTION_INPUT_TREE)
    apply_overlay(checkout)
    return verify_checkout(checkout, input_tree)


def prepare(output, source, revision='HEAD', require_production_tree=False):
    verify_sources()
    output = Path(output).resolve()
    if output.exists():
        raise ValueError('Output directory must not exist')
    output.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(['git', 'clone', '--quiet', str(Path(source).resolve()), str(output)], check=True)
    if revision != 'HEAD':
        subprocess.run(
            ['git', 'checkout', '--quiet', '--detach', revision],
            cwd=output, check=True)
    return apply_extension(output, require_production_tree=require_production_tree)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--verify-only', action='store_true')
    mode.add_argument('--out', type=Path, help='New local output directory')
    mode.add_argument('--output-dir', type=Path, help=argparse.SUPPRESS)
    parser.add_argument('--source', type=Path, help='Local nuni-api Git checkout')
    parser.add_argument('--revision', default='HEAD', help='Commit or tree to export')
    parser.add_argument('--require-production-tree', action='store_true',
                        help='Refuse unless the input tree is ce60150a')
    args = parser.parse_args(argv)
    output = args.out or args.output_dir
    if output and not args.source:
        parser.error('--out requires --source')
    if args.source and not output:
        parser.error('--source requires --out')
    manifest = verify_sources()
    if output:
        tree = prepare(output, args.source, args.revision, args.require_production_tree)
        print(json.dumps({
            'candidateTree': tree,
            'sourceChecksumsVerified': True,
            'runtimeCheckoutVerified': True,
            'buildsImage': False,
            'deploys': False,
            'runsMigrations': False,
            'migration': manifest['migration'],
            'migrationSha256': SQL_SHA256,
        }, indent=2))
        return
    print(json.dumps({
        'expectedProductionInputTree': manifest['expectedProductionInputTree'],
        'numberingPolicy': manifest['numberingPolicy'],
        'sourceChecksumsVerified': True,
        'runtimeCheckoutVerified': False,
        'buildsImage': False,
        'deploys': False,
        'runsMigrations': False,
        'migration': manifest['migration'],
        'migrationSha256': SQL_SHA256,
    }, indent=2))


if __name__ == '__main__':
    main()
