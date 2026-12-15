#!/usr/bin/env python3
"""把管理操作補丁疊到 nuni-api 來源上，只在本機產生已核驗的來源目錄。

不部署、不跑 migration、不推 registry、不建映像。

兩種用法：

  --verify-only
      只核對 source.json、每份補丁與 migration 副本的校驗碼。

  --source <nuni-prod checkout> --out <新目錄>
      從封存的 nuni-prod（baseCommit）重建補丁開發與測試時所用的來源
      （verifiedBase.tree），再依序套用補丁，逐步核對每一步的 tree。

在現行正式 API 上只上 0001 不走這支 CLI，而是由 build.py 呼叫
apply_on_live_stack()：

  python3 deploy/nuni-api/build.py --campus-login-candidate --admin-operations \
    --campus-login-source <ce60150a checkout> [--prepare-only --output-dir <新目錄>]

build.py 先疊出現行正式的 campus-login（或 campus-login-assignment）來源，
apply_on_live_stack() 再核對輸入、只套 0001、核對結果。舊的
--production-source 綁的是已經不在正式的 6d4a8981，現在會直接拒絕。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
API = HERE.parent
MANIFEST = HERE / 'source.json'
PATCHES = HERE / 'patches'
APP = 'apps/api/src/app.ts'
MIGRATIONS_DIR = 'apps/api/src/migrations'
CAPABILITIES_ROUTE = '"/v1/auth/platform/ops/capabilities"'
SUBMIT_FIRST_ROUTE = '/assignments/:assignmentId/submit-first"'
HEX40 = re.compile(r'[0-9a-f]{40}')
HEX64 = re.compile(r'[0-9a-f]{64}')
STOP = (
    'STOP: do not edit the patch, do not retry with --3way, -C or any other fuzz, '
    'and do not build or release anything from this checkout. Report this message.'
)


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def git(cwd: Path, *args: str) -> str:
    return subprocess.check_output(['git', *args], cwd=cwd, text=True).strip()


def load_manifest() -> dict:
    return json.loads(MANIFEST.read_text())


def base_patch(manifest: dict) -> Path:
    return API / manifest['verifiedBase']['patch']


def verify_patches(manifest: dict) -> None:
    if sha256_file(base_patch(manifest)) != manifest['verifiedBase']['patchSha256']:
        raise SystemExit(f'Base patch checksum mismatch: {manifest["verifiedBase"]["patch"]}')
    seen = set()
    for patch in manifest['patches']:
        path = PATCHES / patch['file']
        if patch['file'] in seen or not path.is_file():
            raise SystemExit(f'Patch missing or listed twice: {patch["file"]}')
        seen.add(patch['file'])
        if sha256_file(path) != patch['sha256']:
            raise SystemExit(f'Patch checksum mismatch: {patch["file"]}')
    listed = {path.name for path in PATCHES.glob('*.patch')}
    if listed != seen:
        raise SystemExit(f'Patches on disk differ from source.json: {sorted(listed ^ seen)}')
    if manifest['patches'][-1]['resultTree'] != manifest['candidateTree']:
        raise SystemExit('candidateTree is not the result of the last patch')
    for migration in manifest['migrations']:
        copy = HERE / migration['copy']
        if not copy.is_file() or sha256_file(copy) != migration['sha256']:
            raise SystemExit(f'Migration copy missing or checksum mismatch: {migration["id"]}')
        if not (HERE / migration['reviewOnlyGrants']).is_file():
            raise SystemExit(f'Review-only grants file missing for {migration["id"]}')
    for flag in ('deploys', 'runsMigrations', 'pushesRegistry', 'buildsImage'):
        if manifest[flag] is not False:
            raise SystemExit(f'{flag} must stay false')
    verify_live_stack_manifest(manifest)


def verify_live_stack_manifest(manifest: dict) -> None:
    """現行正式（campus-login）與「只上 0001」的設定要自洽，否則什麼都不做。"""
    current = manifest['currentProduction']
    if current['boundToThisTree'] is not False:
        raise SystemExit('This candidate is not bound to the current production tree')
    if not HEX40.fullmatch(current['inputTree']):
        raise SystemExit('currentProduction.inputTree must be a 40-hex tree')
    if not re.fullmatch(r'registry\.fly\.io/nuni-api@sha256:[0-9a-f]{64}', current['image']):
        raise SystemExit('currentProduction.image must be an immutable nuni-api digest')
    stacks = (current['migrations'], manifest['assignmentStack']['migrations'])
    for migrations in stacks:
        for path, checksum in migrations.items():
            if not path.startswith(MIGRATIONS_DIR + '/') or not HEX64.fullmatch(checksum):
                raise SystemExit(f'Live-stack migration pin is malformed: {path}')
    if set(stacks[0]) & set(stacks[1]):
        raise SystemExit('A live-stack migration is listed twice')
    release = manifest['liveStackRelease']
    listed = {patch['file']: patch for patch in manifest['patches']}
    if release['patch'] not in listed or release['patches'] != [release['patch'].split('-', 1)[0]]:
        raise SystemExit('liveStackRelease must name exactly one listed patch')
    if listed[release['patch']]['migrations']:
        raise SystemExit('The live-stack patch must not carry a migration')
    refused = tuple(release['refusesMigrationPrefixes'])
    if sorted(refused) != sorted(migration['id'].split('_', 1)[0] + '_' for migration in manifest['migrations']):
        raise SystemExit('liveStackRelease must refuse exactly the migrations the other patches add')
    for migrations in stacks:
        if any(Path(path).name.startswith(refused) for path in migrations):
            raise SystemExit('A refused migration cannot be part of production')
    if release['candidateTreePinned'] is not False:
        raise SystemExit('The live-stack candidate tree is not pinned in this repository')


def patch_sections(text: str) -> dict[str, str]:
    """把 git 補丁拆成每個檔案一段，key 是補丁標頭裡的路徑。"""
    sections: dict[str, str] = {}
    for part in re.split(r'(?m)^(?=diff --git )', text):
        if not part.startswith('diff --git '):
            continue
        header = part.split('\n', 1)[0]
        match = re.fullmatch(r'diff --git a/(\S+) b/(\S+)', header)
        if not match or match.group(1) != match.group(2):
            raise ValueError(f'Unsupported patch header (rename or quoted path): {header}')
        if match.group(2) in sections:
            raise ValueError(f'Path appears twice in the patch: {match.group(2)}')
        sections[match.group(2)] = part
    if not sections:
        raise ValueError('The patch names no file')
    return sections


def patch_paths(text: str) -> list[str]:
    return sorted(patch_sections(text))


def migration_files(checkout: Path) -> dict[str, str]:
    """migration 目錄下每個檔案的 sha256，key 是相對於該目錄的路徑。"""
    directory = checkout / MIGRATIONS_DIR
    if not directory.is_dir():
        raise ValueError(f'Missing API migrations directory: {MIGRATIONS_DIR}')
    return {
        path.relative_to(directory).as_posix(): sha256_file(path)
        for path in sorted(directory.rglob('*'))
        if path.is_file() or path.is_symlink()
    }


def assert_clean(checkout: Path) -> None:
    """index 可以有已暫存的 overlay，但工作目錄必須和 index 完全一樣，且沒有任何未追蹤檔。"""
    if git(checkout, 'ls-files', '--unmerged'):
        raise ValueError('The index has unmerged entries')
    if subprocess.run(['git', 'diff', '--quiet'], cwd=checkout).returncode != 0:
        raise ValueError('The worktree differs from the index')
    untracked = git(checkout, 'ls-files', '--others').splitlines()
    if untracked:
        raise ValueError(f'Untracked files are not permitted: {", ".join(untracked[:5])}')


def expected_live_migrations(manifest: dict, with_assignment: bool) -> dict[str, str]:
    expected = dict(manifest['currentProduction']['migrations'])
    if with_assignment:
        expected.update(manifest['assignmentStack']['migrations'])
    return {Path(path).relative_to(MIGRATIONS_DIR).as_posix(): checksum for path, checksum in expected.items()}


def verify_live_stack_source(checkout: Path, manifest: dict, with_assignment: bool, files: dict[str, str]) -> None:
    refused = tuple(manifest['liveStackRelease']['refusesMigrationPrefixes'])
    occupied = sorted(name for name in files if Path(name).name.startswith(refused))
    if occupied:
        raise ValueError(f'Migrations of the later patches must not be part of this release: {", ".join(occupied)}')
    for name, checksum in expected_live_migrations(manifest, with_assignment).items():
        if name not in files:
            raise ValueError(f'The live stack requires {name}')
        if files[name] != checksum:
            raise ValueError(f'{name} must stay byte-exact (sha256 {checksum})')
    assignment = expected_live_migrations(manifest, True).keys() - expected_live_migrations(manifest, False).keys()
    app = (checkout / APP).read_text()
    if not with_assignment and (assignment & files.keys() or SUBMIT_FIRST_ROUTE in app):
        raise ValueError(
            'This source already has 287/289 or submit-first: it is the campus-login-assignment stack. '
            'Use --campus-login-assignment-candidate.'
        )
    if with_assignment and SUBMIT_FIRST_ROUTE not in app:
        raise ValueError('The campus-login-assignment stack requires the submit-first routes in app.ts')
    if 'registerPlatformEntry' not in app or 'isPlatformEntryRoute' not in app:
        raise ValueError('The live stack requires the TronClass/Google-link host in app.ts')


def apply_on_live_stack(checkout, with_assignment: bool = False) -> dict:
    """在已疊好的現行正式來源（campus-login，或再加 287／289）上只套 0001。

    輸入：工作目錄乾淨、沒有未追蹤檔，288／290（與 287／289）位元組不變、沒有 286。
    套用：0001 的校驗碼必須等於 source.json，git apply --index，不用 --3way、不放寬 context。
    結果：migration 目錄一個位元組都沒變，改到的路徑剛好是 0001 補丁標頭列出的那些。
    不部署、不跑 migration、不推 registry、不建映像。
    """
    manifest = load_manifest()
    verify_patches(manifest)
    release = manifest['liveStackRelease']
    checkout = Path(checkout).resolve()
    assert_clean(checkout)
    input_tree = git(checkout, 'write-tree')
    before = migration_files(checkout)
    verify_live_stack_source(checkout, manifest, with_assignment, before)
    if CAPABILITIES_ROUTE in (checkout / APP).read_text():
        raise ValueError('This source already serves ops/capabilities: 0001 is applied already')

    expected = next(patch for patch in manifest['patches'] if patch['file'] == release['patch'])
    data = (PATCHES / release['patch']).read_bytes()
    if hashlib.sha256(data).hexdigest() != expected['sha256']:
        raise ValueError(f'{release["patch"]} checksum differs from source.json. {STOP}')
    paths = patch_paths(data.decode())
    if any(path.startswith(MIGRATIONS_DIR + '/') for path in paths):
        raise ValueError(f'{release["patch"]} must not add or change a migration')
    # 套的是剛核對過校驗碼的那份位元組（從 stdin 給 git），不再讀一次檔案。
    command = ['git', 'apply', '--index', '--whitespace=nowarn']
    checked = subprocess.run([*command, '--check', '-'], cwd=checkout, input=data, capture_output=True)
    if checked.returncode != 0:
        detail = checked.stderr.decode(errors='replace').strip()
        raise ValueError(f'{release["patch"]} does not apply to this live-stack source.\n{detail}\n{STOP}')
    subprocess.run([*command, '-'], cwd=checkout, input=data, check=True, capture_output=True)

    assert_clean(checkout)
    candidate_tree = git(checkout, 'write-tree')
    changed = set(git(checkout, 'diff-tree', '-r', '--no-commit-id', '--name-only', input_tree, candidate_tree).splitlines())
    if changed != set(paths):
        raise ValueError(f'0001 changed {sorted(changed ^ set(paths))} differently from its patch headers. {STOP}')
    after = migration_files(checkout)
    if after != before:
        raise ValueError(f'The migration directory changed while applying 0001. {STOP}')
    verify_live_stack_source(checkout, manifest, with_assignment, after)
    if CAPABILITIES_ROUTE not in (checkout / APP).read_text():
        raise ValueError(f'0001 applied but app.ts does not serve ops/capabilities. {STOP}')
    return {
        'inputTree': input_tree,
        'candidateTree': candidate_tree,
        'patches': list(release['patches']),
        'onAssignment': bool(with_assignment),
        'deploys': False,
        'runsMigrations': False,
    }


def export_tree(source: Path, treeish: str, out: Path) -> None:
    """用 tree 物件重建乾淨目錄，不帶來源的 .git 歷史。"""
    if out.exists():
        raise SystemExit(f'Output already exists: {out}')
    out.mkdir(parents=True)
    subprocess.run(['git', 'init', '-q'], cwd=out, check=True)
    archive = subprocess.run(
        ['git', 'archive', treeish], cwd=source, check=True, capture_output=True
    ).stdout
    subprocess.run(['tar', '-x'], cwd=out, input=archive, check=True)
    subprocess.run(['git', 'add', '-A'], cwd=out, check=True)


def apply_patches(manifest: dict, out: Path) -> list[dict]:
    steps = []
    for patch in manifest['patches']:
        path = PATCHES / patch['file']
        subprocess.run(['git', 'apply', '--index', str(path)], cwd=out, check=True)
        steps.append({'file': patch['file'], 'tree': git(out, 'write-tree')})
    # 補丁帶進來源的 migration 必須和本目錄那份審查用的副本一字不差。
    for migration in manifest['migrations']:
        applied = out / migration['path']
        if not applied.is_file() or sha256_file(applied) != migration['sha256']:
            raise SystemExit(f'Migration in the prepared source differs from the reviewed copy: {migration["id"]}')
    return steps


def plan(manifest: dict, out: Path, steps: list[dict], **extra) -> dict:
    return {
        'schema': manifest['schema'],
        'steps': steps,
        'context': str(out),
        'capabilities': manifest['capabilities'],
        'migrations': manifest['migrations'],
        'deploys': False,
        'runsMigrations': False,
        'pushesRegistry': False,
        'buildsImage': False,
        **extra,
    }


def materialize(manifest: dict, source: Path, out: Path) -> dict:
    export_tree(source, manifest['baseCommit'], out)
    subprocess.run(['git', 'apply', '--index', str(base_patch(manifest))], cwd=out, check=True)
    base = git(out, 'write-tree')
    if base != manifest['verifiedBase']['tree']:
        raise SystemExit(f'Base tree mismatch: got {base}, expected {manifest["verifiedBase"]["tree"]}')
    steps = apply_patches(manifest, out)
    for step, patch in zip(steps, manifest['patches']):
        if step['tree'] != patch['resultTree']:
            raise SystemExit(f'Tree mismatch after {patch["file"]}: {step["tree"]}')
    return plan(
        manifest,
        out,
        steps,
        baseTree=base,
        candidateTree=steps[-1]['tree'],
        pinned=True,
        boundToCurrentProduction=False,
    )


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--verify-only', action='store_true', help='只核對 manifest 與補丁校驗碼')
    mode.add_argument('--source', help='含 baseCommit 的 nuni-prod checkout')
    mode.add_argument('--production-source', help=argparse.SUPPRESS)
    parser.add_argument('--out', help='輸出來源目錄（必須是不存在的新目錄）')
    args = parser.parse_args(argv)
    if args.production_source:
        parser.error(
            '--production-source 綁的是已經不在正式的 6d4a8981。現行正式是 ce60150a 加 campus-login；'
            '請改用 build.py --campus-login-candidate --admin-operations --campus-login-source <ce60150a checkout>'
        )
    manifest = load_manifest()
    verify_patches(manifest)
    if args.verify_only:
        print(json.dumps({'verified': True, 'candidateTree': manifest['candidateTree']}))
        return 0
    if not args.source or not args.out:
        parser.error('需要 --verify-only，或 --source 加上 --out')
    result = materialize(manifest, Path(args.source).resolve(), Path(args.out).resolve())
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
