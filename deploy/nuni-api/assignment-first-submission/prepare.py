"""Build the atomic first-submission extension.

Default path: overlay on the current security candidate (tree ce60150a).

Campus-login stack: overlay on the campus-login candidate (ce60150a + 288/290 +
TronClass/Google-link host). That is the current production nuni-api shape.
The stacked tree must keep 288 and 290 byte-exact, add only 287 and 289, and
refuse 286. This writes a local build context only: no migration, deployment,
flag change, or registry push.
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess

HERE = Path(__file__).resolve().parent
API = HERE.parent
ROOT = API.parents[1]
SECURITY = API / 'security/current-base'
ACCOUNT_LINKING = API / 'account-linking'
HELPER = 'apps/api/src/accounts/assignment-first-submission.ts'
SERVICE = 'apps/api/src/accounts/class-workspace-service.ts'
APP = 'apps/api/src/app.ts'
MIGRATIONS_DIR = 'apps/api/src/migrations'
MIGRATION = 'apps/api/src/migrations/287_platform_assistant_assignment_permission.sql'
MIGRATION_SOURCE = API / 'assistant-permissions/287_platform_assistant_assignment_permission.sql'
# 289 adds the separate TronClass homework grant (default off) to the same table.
TRONCLASS_MIGRATION = 'apps/api/src/migrations/289_platform_assistant_tronclass_permission.sql'
TRONCLASS_MIGRATION_SOURCE = API / 'assistant-permissions/289_platform_assistant_tronclass_permission.sql'
COPIED = [(HELPER, HERE / 'assignment-first-submission.ts'), (MIGRATION, MIGRATION_SOURCE),
          (TRONCLASS_MIGRATION, TRONCLASS_MIGRATION_SOURCE)]
CAMPUS_288 = 'apps/api/src/migrations/288_platform_tronclass_entry_and_google_link.sql'
CAMPUS_290 = 'apps/api/src/migrations/290_platform_tronclass_login_schools.sql'
SQL_288_SHA256 = 'ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a'
SQL_290_SHA256 = '0f920ad87d234a0f41f7b553a4306168a06c21d806e9013519a849de1ff8eadd'
REFUSES_MIGRATION_PREFIX = '286_'
ROLLBACK_SOURCE = HERE / 'rollback-source.json'
ROLLBACK_DOCKERFILE = HERE / 'Dockerfile.rollback'
LIVE_PRODUCTION_DIGEST = 'd9e8a6be90064ee02e9d7c779dbf05be809a8469d121a51e8276bde927cc7f0b'
STALE_SECURITY_DIGEST = '8e615c8eb44e9d9d4ec0fe97bc707eddaff65aed7cd5fecbdc9bd0af22823ba7'
STALE_IMPORTS_DIGEST = 'be815455fbb2ccce844b69f004e416e44465e3421f9da654d0cd5db8379c3dc2'
STALE_AWARENESS_DIGEST = 'a0b2bd6c5e28919438c4e8d954b671ecbe5585228333351d33314299af172b9a'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def git(checkout, *arguments):
    return subprocess.check_output(['git', *arguments], cwd=checkout, text=True).strip()


def migration_names(checkout):
    directory = Path(checkout) / MIGRATIONS_DIR
    if not directory.is_dir():
        return set()
    return {path.name for path in directory.glob('*.sql')}


def metadata():
    security = json.loads((SECURITY / 'source.json').read_text())
    return {
        'schema': 'campus.assignment-first-submission-source/v1',
        'securityInputTree': security['candidateTree'],
        'securityManifestSha256': digest((SECURITY / 'source.json').read_bytes()),
        'adapterSha256': digest(Path(__file__).read_bytes()),
        'sourceFiles': {HELPER: {'source': str((HERE / 'assignment-first-submission.ts').relative_to(ROOT)),
                              'sha256': digest((HERE / 'assignment-first-submission.ts').read_bytes())},
                        MIGRATION: {'source': str(MIGRATION_SOURCE.relative_to(ROOT)),
                                    'sha256': digest(MIGRATION_SOURCE.read_bytes())},
                        TRONCLASS_MIGRATION: {'source': str(TRONCLASS_MIGRATION_SOURCE.relative_to(ROOT)),
                                              'sha256': digest(TRONCLASS_MIGRATION_SOURCE.read_bytes())}},
        'routesSha256': digest((HERE / 'routes.fragment.ts').read_bytes()),
        'capability': 'GET /v1/auth/platform/class-workspaces/:workspaceId/assignments/:assignmentId/submit-first',
        'mutation': 'POST /v1/auth/platform/class-workspaces/:workspaceId/assignments/:assignmentId/submit-first',
        'deploymentState': 'candidate-only; authenticated runtime capability required',
        'campusLoginStack': {
            'migration288': CAMPUS_288,
            'migration288Sha256': SQL_288_SHA256,
            'migration290': CAMPUS_290,
            'migration290Sha256': SQL_290_SHA256,
            'addedMigrations': [MIGRATION, TRONCLASS_MIGRATION],
            'refusesMigrationPrefix': REFUSES_MIGRATION_PREFIX,
            'liveProductionDigest': LIVE_PRODUCTION_DIGEST,
            'liveProductionRevision': '6e60dd4c',
        },
    }


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError('First-submission source anchor drift: ' + old[:90])
    return text.replace(old, new, 1)


def patch_service(text):
    if 'insertFirstAssignmentSubmission' in text:
        raise ValueError('First-submission source is already extended')
    start = text.index('  async submitAssignment(')
    end = text.index('\n  async closeAssignment(', start)
    original = text[start:end]
    body = replace_once(original, '    input: SubmitClassWorkspaceAssignmentInput,\n',
                        '    input: SubmitClassWorkspaceAssignmentInput,\n    firstOnly = false,\n')
    body = replace_once(body, '      const assignment = await tx.query<{ state: string }>(\n        `SELECT state FROM class_workspace_assignments',
                        '      if (firstOnly && membership.state !== "active")\n'
                        '        throw new DomainError("CLASS_WORKSPACE_CLOSED", "課程已封存。", 409);\n'
                        '      const assignment = await tx.query<{ state: string; due_at: Date | string | null }>(\n'
                        '        `SELECT state, due_at FROM class_workspace_assignments')
    body = replace_once(body, '      const existingIdem = await tx.query(\n',
                        '      if (firstOnly && assignment.rows[0].due_at &&\n'
                        '          new Date(assignment.rows[0].due_at).getTime() <= Date.now())\n'
                        '        throw new DomainError("ASSIGNMENT_SUBMISSION_DEADLINE_PASSED", "這份作業已過繳交期限。", 409);\n\n'
                        '      const existingIdem = await tx.query(\n')
    old_insert = '''        await tx.query(
          `INSERT INTO class_workspace_assignment_submissions
             (assignment_id, platform_account_id, body)
           VALUES ($1,$2,$3)
           ON CONFLICT (assignment_id, platform_account_id) DO UPDATE
             SET body = EXCLUDED.body,
                 updated_at = now(),
                 submitted_at = now()`,
          [assignmentId, actor.platformAccountId, body],
        );'''
    new_insert = '''        if (firstOnly) {
          if (!await insertFirstAssignmentSubmission(tx, actor.platformAccountId, assignmentId, body))
            throw new DomainError("ASSIGNMENT_ALREADY_SUBMITTED", "這份作業已有繳交內容，未覆寫原內容。", 409);
        } else {
''' + old_insert + '''
        }'''
    body = replace_once(body, old_insert, new_insert)
    body = replace_once(body, '      return this.loadAssignment(tx, assignmentId, actor.platformAccountId);',
                        '      const result = await this.loadAssignment(tx, assignmentId, actor.platformAccountId);\n'
                        '      if (firstOnly && (!result.mySubmission || result.mySubmission.body !== body))\n'
                        '        throw new DomainError("ASSIGNMENT_SUBMISSION_SUPERSEDED", "目前繳交內容已變更，請讀回核對。", 409);\n'
                        '      return result;')
    return 'import { insertFirstAssignmentSubmission } from "./assignment-first-submission";\n' + text[:start] + body + text[end:]


def patch_app(text):
    anchor = '  app.post("/v1/auth/platform/class-workspaces/:workspaceId/assignments/:assignmentId/submit",'
    if '/assignments/:assignmentId/submit-first"' in text:
        raise ValueError('First-submission routes already exist')
    return replace_once(text, anchor, (HERE / 'routes.fragment.ts').read_text() + anchor)


def verify_sources():
    pinned = json.loads((HERE / 'source.json').read_text())
    if pinned != metadata():
        raise ValueError('First-submission source manifest drift')
    assert_rollback_package()
    return pinned


def load_campus_login():
    spec = importlib.util.spec_from_file_location('campus_login_stack', ACCOUNT_LINKING / 'prepare.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def refuse_286(checkout):
    occupied = sorted(path.name for path in (Path(checkout) / MIGRATIONS_DIR).glob('286_*.sql'))
    if occupied:
        raise ValueError('Campus-login assignment candidate must not include 286: ' + ', '.join(occupied))


def verify_campus_login_base(checkout):
    checkout = Path(checkout).resolve()
    refuse_286(checkout)
    for path, checksum, label in (
            (CAMPUS_288, SQL_288_SHA256, '288'),
            (CAMPUS_290, SQL_290_SHA256, '290')):
        file = checkout / path
        if not file.is_file():
            raise ValueError('Campus-login assignment stack requires ' + label)
        if digest(file.read_bytes()) != checksum:
            raise ValueError(label + ' checksum must remain ' + checksum[:8])
    app = (checkout / APP).read_text()
    if 'registerPlatformEntry' not in app or 'isPlatformEntryRoute' not in app:
        raise ValueError('Campus-login assignment stack requires the TronClass/Google-link host')


def verify_stacked_migrations(checkout, before):
    checkout = Path(checkout).resolve()
    refuse_286(checkout)
    after = migration_names(checkout)
    added = after - before
    expected = {Path(MIGRATION).name, Path(TRONCLASS_MIGRATION).name}
    if added != expected:
        raise ValueError('Stacked candidate must add only 287 and 289, got ' + ', '.join(sorted(added)))
    if digest((checkout / CAMPUS_288).read_bytes()) != SQL_288_SHA256:
        raise ValueError('288 checksum must remain ' + SQL_288_SHA256)
    if digest((checkout / CAMPUS_290).read_bytes()) != SQL_290_SHA256:
        raise ValueError('290 checksum must remain ' + SQL_290_SHA256)
    if digest((checkout / MIGRATION).read_bytes()) != digest(MIGRATION_SOURCE.read_bytes()):
        raise ValueError('287 checksum mismatch')
    if digest((checkout / TRONCLASS_MIGRATION).read_bytes()) != digest(TRONCLASS_MIGRATION_SOURCE.read_bytes()):
        raise ValueError('289 checksum mismatch')


def rollback_copy_lines(rollback):
    return [
        f'COPY {name} /app/apps/api/dist/migrations/{Path(name).name}'
        for name in rollback['migrations']
    ]


def assert_rollback_dockerfile(text, rollback):
    if STALE_IMPORTS_DIGEST in text or 'be815455' in text:
        raise ValueError('Rollback Dockerfile must not reuse the stale be815455 image')
    if STALE_SECURITY_DIGEST in text:
        raise ValueError('Rollback Dockerfile must FROM the live campus-login digest, not 8e615c8e')
    copies = [line.strip() for line in text.splitlines() if line.strip().startswith('COPY ')]
    expected = rollback_copy_lines(rollback)
    if copies != expected:
        raise ValueError('Rollback Dockerfile COPY set must match rollback-source.json')
    if 'ARG NUNI_API_PRODUCTION_DIGEST' not in text:
        raise ValueError('Rollback Dockerfile must FROM the live digest ARG')
    if any('286_' in line for line in copies):
        raise ValueError('Rollback image must not COPY 286')


def assert_rollback_package():
    rollback = json.loads(ROLLBACK_SOURCE.read_text())
    expected = {
        str(MIGRATION_SOURCE.relative_to(ROOT)): digest(MIGRATION_SOURCE.read_bytes()),
        str(TRONCLASS_MIGRATION_SOURCE.relative_to(ROOT)): digest(TRONCLASS_MIGRATION_SOURCE.read_bytes()),
    }
    if rollback.get('migrations') != expected:
        raise ValueError('Compatible rollback must checksum-lock 287 and 289')
    if rollback.get('productionDigest') != LIVE_PRODUCTION_DIGEST:
        raise ValueError('Compatible rollback must pin the live campus-login digest')
    if any('286_' in name for name in rollback['migrations']):
        raise ValueError('Compatible rollback must not include 286')
    for name, checksum in rollback['migrations'].items():
        if digest((ROOT / name).read_bytes()) != checksum:
            raise ValueError('Rollback migration checksum mismatch: ' + name)
    assert_rollback_dockerfile(ROLLBACK_DOCKERFILE.read_text(), rollback)
    return rollback


def apply_extension(checkout, on_campus_login=False):
    pinned = verify_sources()
    checkout = Path(checkout).resolve()
    actual = git(checkout, 'write-tree')
    if on_campus_login:
        verify_campus_login_base(checkout)
    elif actual != pinned['securityInputTree']:
        raise ValueError('First-submission requires the exact current security candidate tree')
    subprocess.run(['git', 'diff', '--quiet'], cwd=checkout, check=True)
    if git(checkout, 'ls-files', '--others', '--exclude-standard'):
        raise ValueError('Untracked source is not permitted in the build context')
    before = migration_names(checkout)
    # Validate every insertion before changing the checked source.
    service = patch_service((checkout / SERVICE).read_text())
    app = patch_app((checkout / APP).read_text())
    for destination, _ in COPIED:
        if (checkout / destination).exists():
            raise ValueError('First-submission target collision: ' + destination)
    (checkout / SERVICE).write_text(service)
    (checkout / APP).write_text(app)
    for destination, source in COPIED:
        (checkout / destination).parent.mkdir(parents=True, exist_ok=True)
        (checkout / destination).write_bytes(source.read_bytes())
    subprocess.run(['git', 'add', SERVICE, APP, *[destination for destination, _ in COPIED]], cwd=checkout, check=True)
    if on_campus_login:
        verify_stacked_migrations(checkout, before)
    candidate = git(checkout, 'write-tree')
    return {'inputTree': actual, 'candidateTree': candidate, 'migration': MIGRATION,
            'migrations': [MIGRATION, TRONCLASS_MIGRATION],
            'onCampusLogin': on_campus_login,
            'capabilityRequired': True, 'deploys': False, 'runsMigrations': False, 'enablesService': False}


def prepare(source, output):
    verify_sources()
    spec = importlib.util.spec_from_file_location('assignment_current_security', SECURITY / 'prepare.py')
    previous = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(previous)
    security = previous.load_manifest()
    previous.verify_patches(security)
    previous.materialize(security, Path(source).resolve(), Path(output).resolve())
    return apply_extension(output)


def prepare_on_campus_login(source, output):
    verify_sources()
    campus = load_campus_login()
    campus.prepare(output, source, require_production_tree=True)
    return apply_extension(output, on_campus_login=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source')
    parser.add_argument('--out')
    parser.add_argument('--verify-only', action='store_true')
    parser.add_argument('--refresh-manifest', action='store_true')
    parser.add_argument('--on-campus-login', action='store_true',
                        help='Stack 287/289 and submit-first on the campus-login candidate')
    args = parser.parse_args()
    if args.refresh_manifest:
        (HERE / 'source.json').write_text(json.dumps(metadata(), ensure_ascii=False, indent=2) + '\n')
    if args.verify_only or args.refresh_manifest:
        print(json.dumps(verify_sources(), ensure_ascii=False, indent=2))
    else:
        if not args.source or not args.out:
            parser.error('--source and --out are required')
        if args.on_campus_login:
            print(json.dumps(prepare_on_campus_login(args.source, args.out), ensure_ascii=False, indent=2))
        else:
            print(json.dumps(prepare(args.source, args.out), ensure_ascii=False, indent=2))
