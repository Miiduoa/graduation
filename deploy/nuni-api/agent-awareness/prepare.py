"""Overlay migration 285 and the notification delivery guard on the live production API tree; never deploy or migrate."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

HERE = Path(__file__).resolve().parent
API = HERE.parent
ROOT = API.parents[1]
SQL_FILE = '285_platform_agent_awareness.sql'
MIGRATION = f'apps/api/src/migrations/{SQL_FILE}'
PREVIOUS_MIGRATION = 'apps/api/src/migrations/284_tronclass_account_closure_outbox.sql'
GUARD_SOURCE = HERE / 'notification-provider-guard.ts'
HOST_SOURCE = HERE / 'production-host.ts'
NUNI_API_HOST_SOURCE = HERE / 'nuni-api-host.ts'
DELIVERY_STORE_SOURCE = HERE / 'delivery-store.ts'
DELIVERY_POLICY_SOURCE = HERE / 'delivery-policy.ts'
SOURCES_SOURCE = HERE / 'nuni-api-sources.ts'
CALENDAR_SOURCE = HERE / 'nuni-api-calendar.ts'
PATCH_SOURCE = HERE / 'notification-delivery-worker.patch'
ENTRY_PATCH_SOURCE = HERE / 'notification-delivery-worker-entry.patch'
GUARD_TARGET = 'apps/api/src/agent-awareness/notification-provider-guard.ts'
HOST_TARGET = 'apps/api/src/agent-awareness/production-host.ts'
NUNI_API_HOST_TARGET = 'apps/api/src/agent-awareness/nuni-api-host.ts'
DELIVERY_STORE_TARGET = 'apps/api/src/agent-awareness/delivery-store.ts'
DELIVERY_POLICY_TARGET = 'apps/api/src/agent-awareness/delivery-policy.ts'
SOURCES_TARGET = 'apps/api/src/agent-awareness/nuni-api-sources.ts'
CALENDAR_TARGET = 'apps/api/src/agent-awareness/nuni-api-calendar.ts'
WORKER_TARGET = 'apps/api/src/notifications/notification-delivery-worker.ts'
ENTRY_TARGET = 'apps/api/src/notification-delivery-worker.ts'
REVIEW_ONLY_GRANT = '285_runtime_grants.review-only.sql'
GRANTS_SCRIPT = 'apply-285-grants.mjs'
MANIFEST = HERE / 'source.json'
STALE_283_CANDIDATE_TREE = '2d7a325c5d4cd185d0ba32c6603a1e703684199b'
SQL_SHA256 = '988fcbf63528f8c8f9edf00ab00fbf0c35d2055e74b8e80d7af070efe3e64566'
PREVIOUS_SQL_SHA256 = '915ada63acd28f1ddd78d81395d27dffed3ce193064a12b4718afc1a7af102d7'
COPIED_SOURCES = {
    GUARD_TARGET: GUARD_SOURCE,
    HOST_TARGET: HOST_SOURCE,
    NUNI_API_HOST_TARGET: NUNI_API_HOST_SOURCE,
    DELIVERY_STORE_TARGET: DELIVERY_STORE_SOURCE,
    DELIVERY_POLICY_TARGET: DELIVERY_POLICY_SOURCE,
    SOURCES_TARGET: SOURCES_SOURCE,
    CALENDAR_TARGET: CALENDAR_SOURCE,
}
WORKER_PATCHES = (
    (PATCH_SOURCE, WORKER_TARGET),
    (ENTRY_PATCH_SOURCE, ENTRY_TARGET),
)
OVERLAY_PATHS = {MIGRATION, *COPIED_SOURCES, WORKER_TARGET, ENTRY_TARGET}
COPIED_OVERLAY_PATHS = {MIGRATION, *COPIED_SOURCES}


def sha(value):
    return hashlib.sha256(value).hexdigest()


def git(checkout, *arguments):
    return subprocess.check_output(['git', *arguments], cwd=checkout, text=True).strip()


def metadata():
    return {
        'schema': 'campus.platform-awareness-source/v1',
        'baseManifestSha256': sha((API / 'source.json').read_bytes()),
        'composedManifestSha256': sha((API / 'composed/source.json').read_bytes()),
        'lostFoundManifestSha256': sha((API / 'lost-found/source.json').read_bytes()),
        'assistantPermissionsManifestSha256': sha((API / 'assistant-permissions/source.json').read_bytes()),
        'tronclassAccountClosureManifestSha256': sha((API / 'tronclass-account-closure/source.json').read_bytes()),
        'adapterSha256': sha(Path(__file__).read_bytes()),
        'sourceFiles': {
            MIGRATION: {
                'source': str((HERE / SQL_FILE).relative_to(ROOT)),
                'sha256': sha((HERE / SQL_FILE).read_bytes()),
            },
            **{
                path: {
                    'source': str(source.relative_to(ROOT)),
                    'sha256': sha(source.read_bytes()),
                }
                for path, source in COPIED_SOURCES.items()
            },
            WORKER_TARGET: {
                'source': str(PATCH_SOURCE.relative_to(ROOT)),
                'sha256': sha(PATCH_SOURCE.read_bytes()),
                'patch': 'notification-delivery-worker.patch',
            },
            ENTRY_TARGET: {
                'source': str(ENTRY_PATCH_SOURCE.relative_to(ROOT)),
                'sha256': sha(ENTRY_PATCH_SOURCE.read_bytes()),
                'patch': 'notification-delivery-worker-entry.patch',
            },
        },
        'migration': '285_platform_agent_awareness',
        'preservesTronclassAccountClosureMigration': '284_tronclass_account_closure_outbox',
        'reviewOnlyGrantFile': f'deploy/nuni-api/agent-awareness/{REVIEW_ONLY_GRANT}',
        'grantsScript': f'deploy/nuni-api/agent-awareness/{GRANTS_SCRIPT}',
        'rejectedInputTree': STALE_283_CANDIDATE_TREE,
        'candidateTreePolicy': (
            'Derived only after the authorized production API checkout already contains '
            'byte-exact 284_tronclass_account_closure_outbox, source checksums, a 285 SQL overlay, '
            'the notification delivery class patch, and the worker-entry wrap that calls '
            'createAgentAwarenessGuardedProviders; the stale 283 candidate tree 2d7a325c is '
            'rejected. No runtime build receipt is implied.'
        ),
    }


def assert_canonical_sql():
    if sha((HERE / SQL_FILE).read_bytes()) != SQL_SHA256:
        raise ValueError('285 SQL is not the reviewed candidate bytes')
    sql = (HERE / SQL_FILE).read_text()
    if re.search(r'(?m)^(BEGIN|COMMIT)\s*;', sql):
        raise ValueError('285 SQL must not own the migration transaction')
    if 'CREATE ROLE' in sql or 'GRANT ' in sql:
        raise ValueError('285 SQL must not create roles or grant privileges')


def verify_sources():
    assert_canonical_sql()
    previous = API / 'tronclass-account-closure/284_tronclass_account_closure_outbox.sql'
    if sha(previous.read_bytes()) != PREVIOUS_SQL_SHA256:
        raise ValueError('284 SQL checksum changed; 285 packaging refuses to proceed')
    if (HERE / REVIEW_ONLY_GRANT).exists() is False:
        raise ValueError('Review-only GRANT list is missing')
    if (HERE / GRANTS_SCRIPT).exists() is False:
        raise ValueError('One-off GRANT script is missing')
    pinned = json.loads(MANIFEST.read_text())
    expected = metadata()
    if pinned != expected:
        raise ValueError('Awareness source drift')
    if pinned['sourceFiles'][MIGRATION]['sha256'] != SQL_SHA256:
        raise ValueError('285 SQL checksum mismatch')
    return pinned


def clean_checkout(checkout):
    subprocess.run(['git', 'diff', '--quiet'], cwd=checkout, check=True)
    if git(checkout, 'ls-files', '--others', '--exclude-standard'):
        raise ValueError('Untracked source is not permitted in the packaging checkout')
    if git(checkout, 'ls-files', '--others', '--ignored', '--exclude-standard', '--', 'apps/api/src', 'packages/contracts/src'):
        raise ValueError('Ignored runtime source is not permitted in the packaging checkout')


def assert_production_input(checkout, tree):
    if not re.fullmatch('[a-f0-9]{40}', tree):
        raise ValueError('API input tree is not a complete Git tree')
    if tree == STALE_283_CANDIDATE_TREE or tree.startswith('2d7a325c'):
        raise ValueError('Awareness overlay must not use the stale 283 candidate tree 2d7a325c')
    previous = Path(checkout) / PREVIOUS_MIGRATION
    if not previous.exists():
        raise ValueError('285 requires 284_tronclass_account_closure_outbox to remain in the production checkout')
    if sha(previous.read_bytes()) != PREVIOUS_SQL_SHA256:
        raise ValueError('Packaged 284 SQL checksum mismatch')


def verify_checkout(checkout, manifest):
    checkout = Path(checkout).resolve()
    clean_checkout(checkout)
    tree = git(checkout, 'write-tree')
    if tree != manifest['candidateTree']:
        raise ValueError('Awareness candidate tree mismatch')
    changed = set(git(checkout, 'diff-tree', '--no-commit-id', '--name-only', '-r', manifest['inputTree'], tree).splitlines())
    if changed != OVERLAY_PATHS:
        raise ValueError('Awareness candidate changed unexpected paths')
    for path in OVERLAY_PATHS:
        entry = git(checkout, 'ls-tree', tree, '--', path)
        if not entry.startswith('100644 blob ') or (checkout / path).is_symlink():
            raise ValueError('Packaged awareness source must remain a regular non-executable file')
    for path in COPIED_OVERLAY_PATHS:
        if sha((checkout / path).read_bytes()) != manifest['sourceFiles'][path]['sha256']:
            raise ValueError('Packaged awareness overlay mismatch: ' + path)
    if not (checkout / PREVIOUS_MIGRATION).exists():
        raise ValueError('Awareness overlay requires 284_tronclass_account_closure_outbox to remain')
    if (checkout / f'deploy/nuni-api/agent-awareness/{REVIEW_ONLY_GRANT}').exists():
        raise ValueError('Review-only GRANT list must not be packaged into the API checkout')
    if (checkout / f'deploy/nuni-api/agent-awareness/{GRANTS_SCRIPT}').exists():
        raise ValueError('One-off GRANT script must not be packaged into the API checkout')
    assert_guard_wired(checkout)
    return tree


def assert_guard_wired(checkout):
    entry = (Path(checkout) / ENTRY_TARGET).read_text()
    if 'createAgentAwarenessGuardedProviders' not in entry:
        raise ValueError(
            'Delivery worker entry must call createAgentAwarenessGuardedProviders; '
            'the class patch alone does not install the guard'
        )
    if 'createNuniApiAgentAwarenessGuardHost' not in entry:
        raise ValueError('Delivery worker entry must construct the nuni-api awareness host')
    if 'guardedProviders' not in entry:
        raise ValueError('Delivery worker entry must pass guardedProviders to NotificationDeliveryWorker')
    if re.search(r'new NotificationDeliveryWorker\(\s*database,\s*providers\s*,', entry):
        raise ValueError(
            'Delivery worker entry still constructs NotificationDeliveryWorker with unwrapped providers'
        )
    worker = (Path(checkout) / WORKER_TARGET).read_text()
    if 'AGENT_AWARENESS_RECHECK' not in worker:
        raise ValueError('Delivery worker class is missing the awareness recheck deferral')


def apply_worker_patch(checkout):
    for patch, target in WORKER_PATCHES:
        path = checkout / target
        if not path.exists() or path.is_symlink():
            raise ValueError('Notification delivery overlay target is missing: ' + target)
        check = subprocess.run(['git', 'apply', '--check', str(patch)], cwd=checkout, capture_output=True, text=True)
        if check.returncode != 0:
            raise ValueError(patch.name + ' does not apply: ' + (check.stderr or check.stdout))
        subprocess.run(['git', 'apply', '--index', str(patch)], cwd=checkout, check=True)
    assert_guard_wired(checkout)


def apply_extension(checkout, manifest):
    checkout = Path(checkout).resolve()
    clean_checkout(checkout)
    if git(checkout, 'write-tree') != manifest['inputTree']:
        raise ValueError('Awareness overlay requires the exact production API input tree')
    assert_production_input(checkout, manifest['inputTree'])
    destination = checkout / MIGRATION
    if destination.exists() or destination.is_symlink():
        raise ValueError('Awareness migration target already exists')
    for path in COPIED_SOURCES:
        existing = checkout / path
        if existing.exists() or existing.is_symlink():
            raise ValueError('Awareness overlay target already exists: ' + path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes((HERE / SQL_FILE).read_bytes())
    for path, source in COPIED_SOURCES.items():
        target = checkout / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(source.read_bytes())
    apply_worker_patch(checkout)
    subprocess.run(['git', 'add', '--', *COPIED_OVERLAY_PATHS], cwd=checkout, check=True)
    expected = dict(manifest)
    expected['candidateTree'] = manifest.get('candidateTree') or git(checkout, 'write-tree')
    return verify_checkout(checkout, expected)


def prepare(output, source=None):
    manifest = verify_sources()
    if source is None:
        raise ValueError(
            '285 requires the authorized production API checkout that already contains '
            '284_tronclass_account_closure_outbox; it must not rebuild the stale 283 candidate'
        )
    output = Path(output).resolve()
    if output.exists():
        raise ValueError('Output directory must not exist')
    subprocess.run(['git', 'clone', '--quiet', str(Path(source).resolve()), str(output)], check=True)
    input_tree = git(output, 'write-tree')
    assert_production_input(output, input_tree)
    return apply_extension(output, {**manifest, 'inputTree': input_tree})


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--verify-only', action='store_true')
    mode.add_argument('--output-dir', type=Path)
    parser.add_argument('--source', type=Path, help='Authorized production API checkout used read-only as the clone source')
    parser.add_argument('--checkout', type=Path, help='Complete assembled candidate to verify without modifying it')
    args = parser.parse_args(argv)
    if args.source and not args.output_dir:
        parser.error('--source requires --output-dir')
    if args.checkout and not args.verify_only:
        parser.error('--checkout requires --verify-only')
    manifest = verify_sources()
    if args.checkout:
        tree = verify_checkout(args.checkout, _checkout_manifest(args.checkout, manifest))
        print(json.dumps({'candidateTree': tree, 'sourceChecksumsVerified': True,
                          'runtimeCheckoutVerified': True, 'buildsImage': False,
                          'deploys': False, 'runsMigrations': False}, indent=2))
        return
    if args.output_dir:
        tree = prepare(args.output_dir, args.source)
        print(json.dumps({'candidateTree': tree,
                          'sourceChecksumsVerified': True, 'runtimeCheckoutVerified': True,
                          'buildsImage': False, 'deploys': False, 'runsMigrations': False}, indent=2))
        return
    print(json.dumps({'rejectedInputTree': manifest['rejectedInputTree'],
                      'candidateTreePolicy': manifest['candidateTreePolicy'],
                      'sourceChecksumsVerified': True, 'runtimeCheckoutVerified': False,
                      'buildsImage': False, 'deploys': False, 'runsMigrations': False}, indent=2))


def _checkout_manifest(checkout, manifest):
    checkout = Path(checkout).resolve()
    missing = [path for path in OVERLAY_PATHS if not (checkout / path).exists()]
    if missing:
        raise ValueError('Packaged awareness overlay is missing: ' + ', '.join(missing))
    for patch, _target in reversed(WORKER_PATCHES):
        subprocess.run(['git', 'apply', '--reverse', '--index', str(patch)], cwd=checkout, check=True)
    subprocess.run(['git', 'rm', '--cached', '--quiet', '--', *COPIED_OVERLAY_PATHS], cwd=checkout, check=True)
    try:
        input_tree = git(checkout, 'write-tree')
    finally:
        for patch, _target in WORKER_PATCHES:
            subprocess.run(['git', 'apply', '--index', str(patch)], cwd=checkout, check=True)
        subprocess.run(['git', 'add', '--', *COPIED_OVERLAY_PATHS], cwd=checkout, check=True)
    return {**manifest, 'inputTree': input_tree, 'candidateTree': git(checkout, 'write-tree')}


if __name__ == '__main__':
    main()
