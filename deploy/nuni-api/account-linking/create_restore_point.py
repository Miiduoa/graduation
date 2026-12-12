"""Create a named Neon restore point before production 288.

Name: pre-288-prod-<Taipei time>. Additive 288 has no down SQL; this point is
the database-side rollback, together with the compatible-rollback image.

Never prints secrets, API keys, or connection strings. --dry-run prints the
planned request and the OAuth `neonctl branches create` alternative. When
NEON_API_KEY is absent, live runs fail closed and print that neonctl argv.
"""
import argparse
import json
import os
import re
import sys
from datetime import datetime
from zoneinfo import ZoneInfo
from urllib.request import Request, urlopen

TAIPEI = ZoneInfo('Asia/Taipei')
NAME_PREFIX = 'pre-288-prod'
CONFIRM = 'create-288-restore-point'
API_HOST = 'console.neon.tech'
NEON_PROJECT_ID = 'orange-breeze-10512949'
NEON_PRODUCTION_BRANCH = 'br-broad-cell-b33p2qst'
URL_RE = re.compile(r'[A-Za-z][A-Za-z0-9+.-]*://[^\s\'"]+|postgres(?:ql)?://[^\s\'"]+', re.I)


def redact(value):
    return URL_RE.sub('[redacted]', str(value))


def log_event(event, fields=None):
    payload = {'event': event}
    if fields:
        payload.update(fields)
    print(json.dumps(payload, ensure_ascii=False))


def taipei_stamp(now=None):
    moment = now or datetime.now(TAIPEI)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=TAIPEI)
    else:
        moment = moment.astimezone(TAIPEI)
    return moment.strftime('%Y%m%d-%H%M')


def restore_point_name(now=None):
    return f'{NAME_PREFIX}-{taipei_stamp(now)}'


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--confirm', default=None)
    parser.add_argument('--project-id', default=os.environ.get('NEON_PROJECT_ID', NEON_PROJECT_ID))
    parser.add_argument('--branch-id', default=os.environ.get('NEON_BRANCH_ID', NEON_PRODUCTION_BRANCH))
    args = parser.parse_args(argv)
    if not args.dry_run and args.confirm != CONFIRM:
        parser.error('confirm-required')
    return args


def neonctl_restore_argv(name, project_id=NEON_PROJECT_ID, parent=NEON_PRODUCTION_BRANCH):
    return [
        'neonctl', 'branches', 'create',
        '--project-id', project_id,
        '--parent', parent,
        '--name', name,
    ]


def plan(project_id, branch_id, name):
    if not project_id or not branch_id:
        raise ValueError('neon-project-and-branch-required')
    if any(token in value for value in (project_id, branch_id) for token in (':', '/', ' ')):
        raise ValueError('neon-id-invalid')
    path = f'/api/v2/projects/{project_id}/branches/{branch_id}/restore_points'
    return {
        'method': 'POST',
        'host': API_HOST,
        'path': path,
        'name': name,
        'bodyKeys': ['name'],
    }


def post_restore_point(plan_row, token, opener=urlopen):
    body = json.dumps({'name': plan_row['name']}).encode()
    request = Request(
        f"https://{plan_row['host']}{plan_row['path']}",
        data=body,
        method='POST',
        headers={
            'Authorization': f'Bearer {token}',
            'Accept': 'application/json',
            'Content-Type': 'application/json',
        },
    )
    with opener(request, timeout=30) as response:
        raw = response.read().decode()
    return json.loads(raw) if raw else {}


def main(argv=None, env=None, opener=urlopen):
    env = os.environ if env is None else env
    args = parse_args(argv)
    try:
        name = restore_point_name()
        planned = plan(args.project_id, args.branch_id, name)
        neonctl = neonctl_restore_argv(planned['name'], args.project_id, args.branch_id)
        log_event('restore_point.288.plan', {
            'name': planned['name'],
            'method': planned['method'],
            'host': planned['host'],
            'path': planned['path'],
            'bodyKeys': planned['bodyKeys'],
            'neonctl': neonctl,
        })
        if args.dry_run:
            log_event('restore_point.288.dry_run', {
                'name': planned['name'],
                'neonctl': neonctl,
            })
            return 0
        token = env.get('NEON_API_KEY')
        if not token:
            log_event('restore_point.288.neonctl_alternative', {
                'name': planned['name'],
                'argv': neonctl,
                'reason': 'neon-api-key-absent',
            })
            raise ValueError('neon-api-key-required')
        result = post_restore_point(planned, token, opener=opener)
        log_event('restore_point.288.created', {
            'name': planned['name'],
            'id': result.get('id') or result.get('restore_point', {}).get('id'),
        })
        return 0
    except ValueError as error:
        log_event('restore_point.288.failed', {'code': redact(str(error))})
        return 1


if __name__ == '__main__':
    sys.exit(main())
