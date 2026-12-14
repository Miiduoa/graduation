"""Build the atomic first-submission extension on the current security candidate.

This writes a new local build context only: no migration, deployment, flag change,
or registry push. Migration 283 and all existing runtime files are preserved; the
candidate adds migrations 287 and 289 for the API migrator to apply.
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
HELPER = 'apps/api/src/accounts/assignment-first-submission.ts'
SERVICE = 'apps/api/src/accounts/class-workspace-service.ts'
APP = 'apps/api/src/app.ts'
MIGRATION = 'apps/api/src/migrations/287_platform_assistant_assignment_permission.sql'
MIGRATION_SOURCE = API / 'assistant-permissions/287_platform_assistant_assignment_permission.sql'
# 289 adds the separate TronClass homework grant (default off) to the same table.
TRONCLASS_MIGRATION = 'apps/api/src/migrations/289_platform_assistant_tronclass_permission.sql'
TRONCLASS_MIGRATION_SOURCE = API / 'assistant-permissions/289_platform_assistant_tronclass_permission.sql'
COPIED = [(HELPER, HERE / 'assignment-first-submission.ts'), (MIGRATION, MIGRATION_SOURCE),
          (TRONCLASS_MIGRATION, TRONCLASS_MIGRATION_SOURCE)]


def digest(data):
    return hashlib.sha256(data).hexdigest()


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
    return pinned


def apply_extension(checkout):
    pinned = verify_sources()
    checkout = Path(checkout).resolve()
    actual = subprocess.check_output(['git', 'write-tree'], cwd=checkout, text=True).strip()
    if actual != pinned['securityInputTree']:
        raise ValueError('First-submission requires the exact current security candidate tree')
    subprocess.run(['git', 'diff', '--quiet'], cwd=checkout, check=True)
    if subprocess.check_output(['git', 'ls-files', '--others', '--exclude-standard'], cwd=checkout, text=True).strip():
        raise ValueError('Untracked source is not permitted in the build context')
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
    candidate = subprocess.check_output(['git', 'write-tree'], cwd=checkout, text=True).strip()
    return {'inputTree': actual, 'candidateTree': candidate, 'migration': MIGRATION,
            'migrations': [MIGRATION, TRONCLASS_MIGRATION],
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


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source')
    parser.add_argument('--out')
    parser.add_argument('--verify-only', action='store_true')
    parser.add_argument('--refresh-manifest', action='store_true')
    args = parser.parse_args()
    if args.refresh_manifest:
        (HERE / 'source.json').write_text(json.dumps(metadata(), ensure_ascii=False, indent=2) + '\n')
    if args.verify_only or args.refresh_manifest:
        print(json.dumps(verify_sources(), ensure_ascii=False, indent=2))
    else:
        if not args.source or not args.out:
            parser.error('--source and --out are required')
        print(json.dumps(prepare(args.source, args.out), ensure_ascii=False, indent=2))
