#!/usr/bin/env python3
"""Rebuild the deployed Nuni API from its pinned source and reviewed patches."""
import argparse
import contextlib
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

root = Path(__file__).resolve().parent


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    extensions = parser.add_mutually_exclusive_group()
    extensions.add_argument('--imports-compatible-rollback', action='store_true', help='Build the existing catalog code plus new SQL manifests, without data rollback')
    extensions.add_argument('--imports-candidate', action='store_true', help='Build the pinned cafeteria, reviewed course and personal import sync composition; never deploy or migrate')
    extensions.add_argument('--course-access-candidate', action='store_true', help='Build the disabled-by-default course review candidate; never deploy or migrate')
    extensions.add_argument('--public-cafeterias-candidate', action='store_true', help='Build the public read-only cafeteria catalog; never deploy or migrate')
    extensions.add_argument('--food-ordering-candidate', action='store_true', help='Build the six-patch ordering candidate; never deploy, migrate or combine other candidates')
    extensions.add_argument('--assistant-candidate', action='store_true', help='Build the pinned public assistant candidate; never deploy or migrate')
    extensions.add_argument('--teacher-review-queue-candidate', action='store_true', help='Build the grading queue on the pinned assistant-permissions candidate for integration testing')
    extensions.add_argument('--assistant-permissions-candidate', action='store_true', help='Add the account action-permission migration to the pinned lost-found API; never deploy or migrate')
    extensions.add_argument('--lost-found-candidate', action='store_true', help='Build the opt-in platform lost-found overlay on the exact composed API; never deploy or migrate')
    extensions.add_argument('--lost-found-compatible-rollback', action='store_true', help='Build the parent composed API with the same lost-found migration manifest; never roll back data')
    extensions.add_argument('--security-candidate', action='store_true', help='Build the production-bound runtime dependency security image (deploy/nuni-api/security); never deploy, migrate, or alter default overlays')
    extensions.add_argument('--tronclass-account-closure-candidate', action='store_true', help='Add the TronClass closure outbox migration to the current production API tree; never deploy or migrate')
    extensions.add_argument('--tronclass-account-closure-compatible-rollback', action='store_true', help='Build the current production nuni-api image plus the same 284 SQL; never roll back data')
    extensions.add_argument('--platform-awareness-candidate', action='store_true', help='Add migration 285 and the notification delivery guard to the current production API tree; never deploy or migrate')
    extensions.add_argument('--platform-awareness-compatible-rollback', action='store_true', help='Build the current production nuni-api image plus the same 285 SQL; never roll back data')
    extensions.add_argument('--campus-login-candidate', action='store_true', help='Add migrations 288 and 290 and the TronClass/Google-link host overlay; never deploy or migrate')
    extensions.add_argument('--campus-login-compatible-rollback', action='store_true', help='Build the current production nuni-api image plus the same 288 and 290 SQL; never roll back data')
    extensions.add_argument('--campus-login-assignment-candidate', action='store_true', help='Stack 287/289 and submit-first on the campus-login candidate; never deploy or migrate')
    extensions.add_argument('--campus-login-assignment-compatible-rollback', action='store_true', help='Build the live campus-login nuni-api image plus the same 287 and 289 SQL; never roll back data')
    parser.add_argument('--assistant-source', type=Path, help='Local archived source for the assistant candidate')
    parser.add_argument('--assistant-permissions-source', type=Path, help='Local authorized archived source for the assistant-permissions candidate')
    parser.add_argument('--lost-found-source', type=Path, help='Local authorized archived source for a lost-found candidate or compatible rollback')
    parser.add_argument('--tronclass-account-closure-source', type=Path, help='Local authorized production API checkout for the TronClass closure candidate')
    parser.add_argument('--platform-awareness-source', type=Path, help='Local authorized production API checkout that already contains 284 for the 285 candidate')
    parser.add_argument('--campus-login-source', type=Path, help='Local authorized production API checkout (tree ce60150a) for the campus-login candidate')
    parser.add_argument('--admin-operations', action='store_true', help='Also apply admin-operations 0001 (no migration) on top of the campus-login or campus-login-assignment candidate; never deploy or migrate')
    parser.add_argument('--prepare-only', action='store_true', help='Write verified build context without building, pushing, deploying or migrating')
    parser.add_argument('--output-dir', type=Path, help='New directory for --prepare-only build context')
    args = parser.parse_args(argv)
    if args.prepare_only != bool(args.output_dir):
        parser.error('--prepare-only and --output-dir must be used together')
    if args.assistant_source and not args.assistant_candidate:
        parser.error('--assistant-source requires --assistant-candidate')
    if args.assistant_permissions_source and not (args.assistant_permissions_candidate or args.teacher_review_queue_candidate):
        parser.error('--assistant-permissions-source requires an assistant-permissions or teacher-review-queue candidate')
    if args.lost_found_source and not (args.lost_found_candidate or args.lost_found_compatible_rollback):
        parser.error('--lost-found-source requires a lost-found candidate or compatible rollback')
    if args.tronclass_account_closure_source and not args.tronclass_account_closure_candidate:
        parser.error('--tronclass-account-closure-source requires --tronclass-account-closure-candidate')
    if args.tronclass_account_closure_candidate and not args.tronclass_account_closure_source:
        parser.error('--tronclass-account-closure-candidate requires --tronclass-account-closure-source')
    if args.platform_awareness_source and not args.platform_awareness_candidate:
        parser.error('--platform-awareness-source requires --platform-awareness-candidate')
    if args.platform_awareness_candidate and not args.platform_awareness_source:
        parser.error('--platform-awareness-candidate requires --platform-awareness-source')
    campus_login_source_modes = args.campus_login_candidate or args.campus_login_assignment_candidate
    if args.campus_login_source and not campus_login_source_modes:
        parser.error('--campus-login-source requires --campus-login-candidate or --campus-login-assignment-candidate')
    if args.campus_login_candidate and not args.campus_login_source:
        parser.error('--campus-login-candidate requires --campus-login-source')
    if args.campus_login_assignment_candidate and not args.campus_login_source:
        parser.error('--campus-login-assignment-candidate requires --campus-login-source')
    if args.admin_operations and not campus_login_source_modes:
        parser.error('--admin-operations requires --campus-login-candidate or --campus-login-assignment-candidate')
    if args.prepare_only and not (args.imports_candidate or args.imports_compatible_rollback or args.assistant_candidate or args.assistant_permissions_candidate or args.teacher_review_queue_candidate or args.lost_found_candidate or args.lost_found_compatible_rollback or args.tronclass_account_closure_candidate or args.tronclass_account_closure_compatible_rollback or args.platform_awareness_candidate or args.platform_awareness_compatible_rollback or args.campus_login_candidate or args.campus_login_compatible_rollback or args.campus_login_assignment_candidate or args.campus_login_assignment_compatible_rollback):
        parser.error('--prepare-only requires an imports, assistant, assistant-permissions, teacher-review-queue, lost-found, TronClass closure, platform-awareness, campus-login or campus-login-assignment candidate, or compatible rollback')
    return args


def apply_admin_operations(checkout, with_assignment):
    """Stack 0001 only on the checkout the campus-login modes just materialized."""
    spec = importlib.util.spec_from_file_location(
        'admin_operations_prepare', root / 'admin-operations/prepare.py')
    admin = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(admin)
    try:
        return admin.apply_on_live_stack(checkout, with_assignment=with_assignment)
    except ValueError as error:
        raise SystemExit('admin-operations refused: ' + str(error)) from error


def build(args):
    if args.prepare_only:
        args.output_dir = args.output_dir.resolve()
        if args.output_dir.exists():
            raise SystemExit('Output directory must not exist')
    if args.campus_login_assignment_candidate:
        campus_spec = importlib.util.spec_from_file_location(
            'campus_login_prepare', root / 'account-linking/prepare.py')
        campus = importlib.util.module_from_spec(campus_spec)
        campus_spec.loader.exec_module(campus)
        assignment_spec = importlib.util.spec_from_file_location(
            'assignment_first_prepare', root / 'assignment-first-submission/prepare.py')
        assignment = importlib.util.module_from_spec(assignment_spec)
        assignment_spec.loader.exec_module(assignment)
        context = contextlib.nullcontext(None) if args.prepare_only else tempfile.TemporaryDirectory(prefix='campus-login-assignment-build-')
        with context as scratch:
            checkout = args.output_dir if args.prepare_only else Path(scratch) / 'source'
            campus.prepare(checkout, args.campus_login_source, require_production_tree=True)
            plan = assignment.apply_extension(checkout, on_campus_login=True)
            image = 'nuni-api:campus-login-assignment-candidate'
            if args.admin_operations:
                plan = apply_admin_operations(checkout, with_assignment=True)
                image = 'nuni-api:campus-login-assignment-admin-ops-candidate'
            print(json.dumps({**plan, 'buildsImage': not args.prepare_only,
                              'deploys': False, 'runsMigrations': False}))
            if not args.prepare_only:
                subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '-f', 'apps/api/Dockerfile',
                                '--label', 'org.opencontainers.image.revision=' + plan['candidateTree'],
                                '-t', image, '.'], cwd=checkout, check=True)
        return
    if args.campus_login_assignment_compatible_rollback:
        spec = importlib.util.spec_from_file_location(
            'assignment_first_prepare_rollback', root / 'assignment-first-submission/prepare.py')
        extension = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(extension)
        rollback = json.loads((root / 'assignment-first-submission/rollback-source.json').read_text())
        project = root.parents[1]
        dockerfile = root / 'assignment-first-submission/Dockerfile.rollback'
        text = dockerfile.read_text()
        if rollback['staleRollbackDockerfile'] in text:
            raise SystemExit('Rollback Dockerfile must not reuse the stale be815455 image')
        try:
            extension.assert_rollback_dockerfile(text, rollback)
        except ValueError as error:
            raise SystemExit(str(error)) from error
        for name, checksum in rollback['migrations'].items():
            if hashlib.sha256((project / name).read_bytes()).hexdigest() != checksum:
                raise SystemExit('Rollback migration checksum mismatch')
        if args.prepare_only:
            args.output_dir.mkdir(parents=True)
            for name in rollback['migrations']:
                destination = args.output_dir / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(project / name, destination)
            shutil.copyfile(dockerfile, args.output_dir / 'Dockerfile')
            (args.output_dir / 'release-source.json').write_text(json.dumps(rollback, indent=2) + '\n')
            return
        digest = os.environ.get('NUNI_API_PRODUCTION_DIGEST', '')
        if not re.fullmatch('[a-f0-9]{64}', digest):
            raise SystemExit('NUNI_API_PRODUCTION_DIGEST must be the current production nuni-api image digest (64 hex, no sha256: prefix)')
        if digest == 'be815455fbb2ccce844b69f004e416e44465e3421f9da654d0cd5db8379c3dc2':
            raise SystemExit('Refusing stale imports rollback digest be815455')
        if digest == 'a0b2bd6c5e28919438c4e8d954b671ecbe5585228333351d33314299af172b9a':
            raise SystemExit('Refusing stale awareness-only digest a0b2bd6c')
        if digest == '8e615c8eb44e9d9d4ec0fe97bc707eddaff65aed7cd5fecbdc9bd0af22823ba7':
            raise SystemExit('Refusing stale security-only digest 8e615c8e; rollback after 287/289 needs the campus-login production image that already has 288 and 290')
        subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '-f', str(dockerfile),
                        '--build-arg', 'NUNI_API_PRODUCTION_DIGEST=' + digest,
                        '--label', 'org.opencontainers.image.base.digest=sha256:' + digest,
                        '-t', 'nuni-api:campus-login-assignment-compatible-rollback', str(project)], check=True)
        return
    if args.campus_login_candidate:
        spec = importlib.util.spec_from_file_location(
            'campus_login_prepare', root / 'account-linking/prepare.py')
        extension = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(extension)
        context = contextlib.nullcontext(None) if args.prepare_only else tempfile.TemporaryDirectory(prefix='campus-login-build-')
        with context as scratch:
            checkout = args.output_dir if args.prepare_only else Path(scratch) / 'source'
            tree = extension.prepare(checkout, args.campus_login_source, require_production_tree=True)
            plan = {'candidateTree': tree}
            image = 'nuni-api:campus-login-candidate'
            if args.admin_operations:
                plan = apply_admin_operations(checkout, with_assignment=False)
                image = 'nuni-api:campus-login-admin-ops-candidate'
            print(json.dumps({**plan, 'buildsImage': not args.prepare_only,
                              'deploys': False, 'runsMigrations': False}))
            if not args.prepare_only:
                subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '-f', 'apps/api/Dockerfile',
                                '--label', 'org.opencontainers.image.revision=' + plan['candidateTree'],
                                '-t', image, '.'], cwd=checkout, check=True)
        return
    if args.campus_login_compatible_rollback:
        spec = importlib.util.spec_from_file_location(
            'campus_login_prepare_rollback', root / 'account-linking/prepare.py')
        extension = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(extension)
        rollback = json.loads((root / 'account-linking/rollback-source.json').read_text())
        project = root.parents[1]
        dockerfile = root / 'account-linking/Dockerfile.rollback'
        text = dockerfile.read_text()
        if rollback['staleRollbackDockerfile'] in text:
            raise SystemExit('Rollback Dockerfile must not reuse the stale be815455 image')
        try:
            extension.assert_rollback_dockerfile(text, rollback)
        except ValueError as error:
            raise SystemExit(str(error)) from error
        for name, checksum in rollback['migrations'].items():
            if hashlib.sha256((project / name).read_bytes()).hexdigest() != checksum:
                raise SystemExit('Rollback migration checksum mismatch')
        if args.prepare_only:
            args.output_dir.mkdir(parents=True)
            for name in rollback['migrations']:
                destination = args.output_dir / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(project / name, destination)
            shutil.copyfile(dockerfile, args.output_dir / 'Dockerfile')
            (args.output_dir / 'release-source.json').write_text(json.dumps(rollback, indent=2) + '\n')
            return
        digest = os.environ.get('NUNI_API_PRODUCTION_DIGEST', '')
        if not re.fullmatch('[a-f0-9]{64}', digest):
            raise SystemExit('NUNI_API_PRODUCTION_DIGEST must be the current production nuni-api image digest (64 hex, no sha256: prefix)')
        if digest == 'be815455fbb2ccce844b69f004e416e44465e3421f9da654d0cd5db8379c3dc2':
            raise SystemExit('Refusing stale imports rollback digest be815455')
        if digest == 'a0b2bd6c5e28919438c4e8d954b671ecbe5585228333351d33314299af172b9a':
            raise SystemExit('Refusing stale awareness-only digest a0b2bd6c')
        subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '-f', str(dockerfile),
                        '--build-arg', 'NUNI_API_PRODUCTION_DIGEST=' + digest,
                        '--label', 'org.opencontainers.image.base.digest=sha256:' + digest,
                        '-t', 'nuni-api:campus-login-compatible-rollback', str(project)], check=True)
        return
    if args.platform_awareness_candidate:
        spec = importlib.util.spec_from_file_location(
            'platform_awareness_prepare', root / 'agent-awareness/prepare.py')
        extension = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(extension)
        context = contextlib.nullcontext(None) if args.prepare_only else tempfile.TemporaryDirectory(prefix='campus-platform-awareness-build-')
        with context as scratch:
            checkout = args.output_dir if args.prepare_only else Path(scratch) / 'source'
            tree = extension.prepare(checkout, args.platform_awareness_source)
            print(json.dumps({'candidateTree': tree, 'buildsImage': not args.prepare_only,
                              'deploys': False, 'runsMigrations': False}))
            if not args.prepare_only:
                subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '-f', 'apps/api/Dockerfile',
                                '--label', 'org.opencontainers.image.revision=' + tree,
                                '-t', 'nuni-api:platform-awareness-candidate', '.'], cwd=checkout, check=True)
        return
    if args.platform_awareness_compatible_rollback:
        rollback = json.loads((root / 'agent-awareness/rollback-source.json').read_text())
        project = root.parents[1]
        dockerfile = root / 'agent-awareness/Dockerfile.rollback'
        text = dockerfile.read_text()
        if 'be815455' in text or rollback['staleRollbackDockerfile'] in text:
            raise SystemExit('Rollback Dockerfile must not reuse the stale be815455 image')
        if text.count('COPY ') != 1:
            raise SystemExit('Rollback image must COPY only the 285 SQL')
        sql_copy = (
            'COPY deploy/nuni-api/agent-awareness/285_platform_agent_awareness.sql '
            '/app/apps/api/dist/migrations/285_platform_agent_awareness.sql'
        )
        if sql_copy not in text or 'ARG NUNI_API_PRODUCTION_DIGEST' not in text:
            raise SystemExit('Rollback Dockerfile must FROM the live digest ARG and COPY only 285')
        for name, checksum in rollback['migrations'].items():
            if hashlib.sha256((project / name).read_bytes()).hexdigest() != checksum:
                raise SystemExit('Rollback migration checksum mismatch')
        if args.prepare_only:
            args.output_dir.mkdir(parents=True)
            for name in rollback['migrations']:
                destination = args.output_dir / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(project / name, destination)
            shutil.copyfile(dockerfile, args.output_dir / 'Dockerfile')
            (args.output_dir / 'release-source.json').write_text(json.dumps(rollback, indent=2) + '\n')
            return
        digest = os.environ.get('NUNI_API_PRODUCTION_DIGEST', '')
        if not re.fullmatch('[a-f0-9]{64}', digest):
            raise SystemExit('NUNI_API_PRODUCTION_DIGEST must be the current production nuni-api image digest (64 hex, no sha256: prefix)')
        if digest == 'be815455fbb2ccce844b69f004e416e44465e3421f9da654d0cd5db8379c3dc2':
            raise SystemExit('Refusing stale imports rollback digest be815455')
        subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '-f', str(dockerfile),
                        '--build-arg', 'NUNI_API_PRODUCTION_DIGEST=' + digest,
                        '--label', 'org.opencontainers.image.base.digest=sha256:' + digest,
                        '-t', 'nuni-api:platform-awareness-compatible-rollback', str(project)], check=True)
        return
    if args.tronclass_account_closure_candidate:
        spec = importlib.util.spec_from_file_location(
            'tronclass_account_closure_prepare', root / 'tronclass-account-closure/prepare.py')
        extension = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(extension)
        context = contextlib.nullcontext(None) if args.prepare_only else tempfile.TemporaryDirectory(prefix='campus-tronclass-closure-build-')
        with context as scratch:
            checkout = args.output_dir if args.prepare_only else Path(scratch) / 'source'
            tree = extension.prepare(checkout, args.tronclass_account_closure_source)
            print(json.dumps({'candidateTree': tree, 'buildsImage': not args.prepare_only,
                              'deploys': False, 'runsMigrations': False}))
            if not args.prepare_only:
                subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '-f', 'apps/api/Dockerfile',
                                '--label', 'org.opencontainers.image.revision=' + tree,
                                '-t', 'nuni-api:tronclass-account-closure-candidate', '.'], cwd=checkout, check=True)
        return
    if args.tronclass_account_closure_compatible_rollback:
        rollback = json.loads((root / 'tronclass-account-closure/rollback-source.json').read_text())
        project = root.parents[1]
        dockerfile = root / 'tronclass-account-closure/Dockerfile.rollback'
        text = dockerfile.read_text()
        if 'be815455' in text or rollback['staleRollbackDockerfile'] in text:
            raise SystemExit('Rollback Dockerfile must not reuse the stale be815455 image')
        if text.count('COPY ') != 1:
            raise SystemExit('Rollback image must COPY only the 284 SQL')
        sql_copy = (
            'COPY deploy/nuni-api/tronclass-account-closure/284_tronclass_account_closure_outbox.sql '
            '/app/apps/api/dist/migrations/284_tronclass_account_closure_outbox.sql'
        )
        if sql_copy not in text or 'ARG NUNI_API_PRODUCTION_DIGEST' not in text:
            raise SystemExit('Rollback Dockerfile must FROM the live digest ARG and COPY only 284')
        for name, checksum in rollback['migrations'].items():
            if hashlib.sha256((project / name).read_bytes()).hexdigest() != checksum:
                raise SystemExit('Rollback migration checksum mismatch')
        if args.prepare_only:
            args.output_dir.mkdir(parents=True)
            for name in rollback['migrations']:
                destination = args.output_dir / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(project / name, destination)
            shutil.copyfile(dockerfile, args.output_dir / 'Dockerfile')
            (args.output_dir / 'release-source.json').write_text(json.dumps(rollback, indent=2) + '\n')
            return
        digest = os.environ.get('NUNI_API_PRODUCTION_DIGEST', '')
        if not re.fullmatch('[a-f0-9]{64}', digest):
            raise SystemExit('NUNI_API_PRODUCTION_DIGEST must be the current production nuni-api image digest (64 hex, no sha256: prefix)')
        if digest == 'be815455fbb2ccce844b69f004e416e44465e3421f9da654d0cd5db8379c3dc2':
            raise SystemExit('Refusing stale imports rollback digest be815455')
        subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '-f', str(dockerfile),
                        '--build-arg', 'NUNI_API_PRODUCTION_DIGEST=' + digest,
                        '--label', 'org.opencontainers.image.base.digest=sha256:' + digest,
                        '-t', 'nuni-api:tronclass-account-closure-compatible-rollback', str(project)], check=True)
        return
    if args.assistant_permissions_candidate or args.teacher_review_queue_candidate:
        spec = importlib.util.spec_from_file_location('assistant_permissions_prepare', root / 'assistant-permissions/prepare.py')
        extension = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(extension)
        context = contextlib.nullcontext(None) if args.prepare_only else tempfile.TemporaryDirectory(prefix='campus-assistant-permissions-build-')
        with context as scratch:
            checkout = args.output_dir if args.prepare_only else Path(scratch) / 'source'
            tree = extension.prepare(checkout, args.assistant_permissions_source)
            image = 'nuni-api:assistant-permissions-candidate'
            if args.teacher_review_queue_candidate:
                directory = root / 'teacher-review-queue'
                manifest = json.loads((directory / 'source.json').read_text())
                patch = directory / manifest['patch']
                if tree != manifest['inputTree'] or hashlib.sha256(patch.read_bytes()).hexdigest() != manifest['sha256']:
                    raise ValueError('Teacher review queue input or patch mismatch')
                subprocess.run(['git', 'apply', '--index', str(patch)], cwd=checkout, check=True)
                tree = subprocess.check_output(['git', 'write-tree'], cwd=checkout, text=True).strip()
                if tree != manifest['candidateTree']:
                    raise ValueError('Teacher review queue candidate tree mismatch')
                image = 'nuni-api:teacher-review-queue-candidate'
            print(json.dumps({'candidateTree': tree, 'buildsImage': not args.prepare_only,
                              'deploys': False, 'runsMigrations': False}))
            if not args.prepare_only:
                subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '-f', 'apps/api/Dockerfile',
                                '--label', 'org.opencontainers.image.revision=' + tree,
                                '-t', image, '.'], cwd=checkout, check=True)
        return
    if args.lost_found_candidate or args.lost_found_compatible_rollback:
        spec = importlib.util.spec_from_file_location('lost_found_prepare', root / 'lost-found/prepare.py')
        extension = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(extension)
        context = contextlib.nullcontext(None) if args.prepare_only else tempfile.TemporaryDirectory(prefix='campus-lost-found-build-')
        with context as scratch:
            checkout = args.output_dir if args.prepare_only else Path(scratch) / 'source'
            tree = extension.prepare(checkout, args.lost_found_source, args.lost_found_compatible_rollback)
            print(json.dumps({'candidateTree': tree, 'buildsImage': not args.prepare_only,
                              'compatibleRollback': args.lost_found_compatible_rollback}))
            if not args.prepare_only:
                tag = 'nuni-api:lost-found-compatible-rollback' if args.lost_found_compatible_rollback else 'nuni-api:lost-found-candidate'
                subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '-f', 'apps/api/Dockerfile',
                                '--label', 'org.opencontainers.image.revision=' + tree, '-t', tag, '.'], cwd=checkout, check=True)
        return
    if args.assistant_candidate:
        spec = importlib.util.spec_from_file_location('assistant_prepare', root / 'assistant/prepare.py')
        extension = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(extension)
        context = contextlib.nullcontext(None) if args.prepare_only else tempfile.TemporaryDirectory(prefix='campus-assistant-build-')
        with context as scratch:
            checkout = args.output_dir if args.prepare_only else Path(scratch) / 'source'
            tree = extension.prepare(checkout, args.assistant_source)
            print(json.dumps({'candidateTree': tree, 'buildsImage': not args.prepare_only}))
            if not args.prepare_only:
                subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '-f', 'apps/api/Dockerfile',
                                '--label', 'org.opencontainers.image.revision=' + tree,
                                '-t', 'nuni-api:assistant-candidate', '.'], cwd=checkout, check=True)
        return
    if args.security_candidate:
        spec = importlib.util.spec_from_file_location('nuni_api_security_prepare', root / 'security' / 'prepare.py')
        extension = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(extension)
        raise SystemExit(extension.main([]))
    if args.imports_compatible_rollback:
        rollback = json.loads((root / 'composed/rollback-source.json').read_text())
        project = root.parents[1]
        for name, checksum in rollback['migrations'].items():
            if hashlib.sha256((project / name).read_bytes()).hexdigest() != checksum:
                raise SystemExit('Rollback migration checksum mismatch')
        dockerfile = root / 'composed/Dockerfile.rollback'
        if ('FROM ' + rollback['baseImage'] + '\n') not in dockerfile.read_text():
            raise SystemExit('Rollback image base mismatch')
        if args.prepare_only:
            args.output_dir.mkdir(parents=True)
            for name in rollback['migrations']:
                destination = args.output_dir / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(project / name, destination)
            shutil.copyfile(dockerfile, args.output_dir / 'Dockerfile')
            (args.output_dir / 'release-source.json').write_text(json.dumps(rollback, indent=2) + '\n')
            return
        subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '-f', str(dockerfile),
                        '--label', 'org.opencontainers.image.base.digest=' + rollback['baseImage'].split('@')[1],
                        '-t', 'nuni-api:imports-compatible-rollback', str(project)], check=True)
        return
    manifest_path = root / ('food-ordering/source.json' if args.food_ordering_candidate else 'source.json')
    manifest = json.loads(manifest_path.read_text())
    context = contextlib.nullcontext(None) if args.prepare_only else tempfile.TemporaryDirectory(prefix='campus-nuni-api-')
    with context as scratch:
        checkout = args.output_dir if args.prepare_only else Path(scratch) / 'source'
        subprocess.run(['git', 'clone', '--quiet', manifest['repository'], str(checkout)], check=True)
        subprocess.run(['git', 'checkout', '--quiet', '--detach', manifest['baseCommit']], cwd=checkout, check=True)
        for patch in manifest['patches']:
            path = root / 'patches' / patch['file']
            if hashlib.sha256(path.read_bytes()).hexdigest() != patch['sha256']:
                raise SystemExit('Patch checksum mismatch')
            subprocess.run(['git', 'apply', '--index', str(path)], cwd=checkout, check=True)
        tree = subprocess.check_output(['git', 'write-tree'], cwd=checkout, text=True).strip()
        if tree != manifest['candidateTree']:
            raise SystemExit('Candidate source tree mismatch')
        image = 'nuni-api:food-ordering-candidate' if args.food_ordering_candidate else 'nuni-api:campus-platform'
        revision = manifest['candidateCommit']
        if args.imports_candidate:
            spec = importlib.util.spec_from_file_location('composed_prepare', root / 'composed' / 'prepare.py')
            extension = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(extension)
            plan = extension.apply_extension(checkout)
            print(json.dumps(plan, ensure_ascii=False, indent=2))
            image = 'nuni-api:imports-candidate'
            revision = plan['candidateTree']
        elif args.course_access_candidate:
            spec = importlib.util.spec_from_file_location('course_access_prepare', root / 'course-access' / 'prepare.py')
            extension = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(extension)
            plan = extension.apply_extension(checkout, apply=True)
            print(json.dumps(plan, ensure_ascii=False, indent=2))
            image = 'nuni-api:course-access-candidate'
            revision = plan['candidateTree']
        elif args.public_cafeterias_candidate:
            spec = importlib.util.spec_from_file_location('public_cafeterias_prepare', root / 'public-cafeterias' / 'prepare.py')
            extension = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(extension)
            plan = extension.apply_extension(checkout, apply=True)
            print(json.dumps(plan, ensure_ascii=False, indent=2))
            image = 'nuni-api:public-cafeterias-candidate'
            revision = plan['candidateTree']
        if args.prepare_only:
            # Keep the verified Git tree unchanged; remote builder receives the
            # revision label through its image label, recorded in the runbook.
            print(json.dumps({'context': str(checkout), 'revision': revision, 'buildsImage': False}))
            return
        subprocess.run(['docker', 'build', '--platform', 'linux/amd64', '-f', 'apps/api/Dockerfile',
                        '--label', 'org.opencontainers.image.revision=' + revision,
                        '-t', image, '.'], cwd=checkout, check=True)


if __name__ == '__main__':
    build(parse_args())
