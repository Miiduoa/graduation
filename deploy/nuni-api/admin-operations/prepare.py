#!/usr/bin/env python3
"""把管理操作補丁疊到 nuni-api 來源上，只在本機產生已核驗的來源目錄。

不部署、不跑 migration、不推 registry、不建映像。

三種用法：

  --verify-only
      只核對 source.json、每份補丁與 migration 副本的校驗碼。

  --source <nuni-prod checkout> --out <新目錄>
      從封存的 nuni-prod（baseCommit）重建補丁開發與測試時所用的來源
      （verifiedBase.tree），再依序套用補丁，逐步核對每一步的 tree。

  --production-source <現行正式來源 checkout> --out <新目錄>
      來源的內容 tree 必須等於 currentProduction.tree。先用 git apply --check
      確認每份補丁套得上，再套用並印出結果 tree。這個結果 tree 沒有釘選、
      也沒有在那個來源上跑過測試，輸出會標示 pinned=false；建映像之前必須
      先在那個來源上重跑測試並把 tree 釘進 source.json。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
API = HERE.parent
MANIFEST = HERE / 'source.json'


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
        path = HERE / 'patches' / patch['file']
        if patch['file'] in seen or not path.is_file():
            raise SystemExit(f'Patch missing or listed twice: {patch["file"]}')
        seen.add(patch['file'])
        if sha256_file(path) != patch['sha256']:
            raise SystemExit(f'Patch checksum mismatch: {patch["file"]}')
    listed = {path.name for path in (HERE / 'patches').glob('*.patch')}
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
    if manifest['currentProduction']['boundToThisTree'] is not False:
        raise SystemExit('This candidate is not bound to the current production tree')


def content_tree(source: Path) -> str:
    """來源 checkout 目前內容的 tree（含未提交的改動），不改動來源。"""
    with tempfile.TemporaryDirectory(prefix='nuni-api-admin-ops-index-') as tmp:
        index = Path(tmp) / 'index'
        git_dir = Path(git(source, 'rev-parse', '--absolute-git-dir'))
        shutil.copyfile(git_dir / 'index', index)
        env = {**os.environ, 'GIT_INDEX_FILE': str(index)}
        subprocess.run(['git', 'add', '-A'], cwd=source, check=True, env=env)
        return subprocess.check_output(['git', 'write-tree'], cwd=source, text=True, env=env).strip()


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


def apply_patches(manifest: dict, out: Path, check_first: bool) -> list[dict]:
    steps = []
    for patch in manifest['patches']:
        path = HERE / 'patches' / patch['file']
        if check_first:
            checked = subprocess.run(
                ['git', 'apply', '--check', '--index', str(path)],
                cwd=out,
                capture_output=True,
                text=True,
            )
            if checked.returncode != 0:
                raise SystemExit(
                    f'{patch["file"]} does not apply to this source:\n{checked.stderr.strip()}'
                )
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
    steps = apply_patches(manifest, out, check_first=False)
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


def forward_port(manifest: dict, source: Path, out: Path) -> dict:
    expected = manifest['currentProduction']['tree']
    tree = content_tree(source)
    if tree != expected:
        raise SystemExit(f'Production source tree mismatch: got {tree}, expected {expected}')
    export_tree(source, tree, out)
    if git(out, 'write-tree') != expected:
        raise SystemExit('Exported production tree mismatch')
    steps = apply_patches(manifest, out, check_first=True)
    return plan(
        manifest,
        out,
        steps,
        baseTree=expected,
        resultTree=steps[-1]['tree'],
        pinned=False,
        reviewRequired=(
            'Patches apply to the current production tree, but this result tree is not pinned '
            'and no test has run on it. Re-run the API tests on this source and pin the tree '
            'in source.json before building an image.'
        ),
    )


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--verify-only', action='store_true', help='只核對 manifest 與補丁校驗碼')
    mode.add_argument('--source', help='含 baseCommit 的 nuni-prod checkout')
    mode.add_argument('--production-source', help='內容 tree 等於 currentProduction.tree 的正式來源 checkout')
    parser.add_argument('--out', help='輸出來源目錄（必須是不存在的新目錄）')
    args = parser.parse_args(argv)
    manifest = load_manifest()
    verify_patches(manifest)
    if args.verify_only:
        print(json.dumps({'verified': True, 'candidateTree': manifest['candidateTree']}))
        return 0
    if not (args.source or args.production_source) or not args.out:
        parser.error('需要 --verify-only，或 --source／--production-source 加上 --out')
    out = Path(args.out).resolve()
    if args.source:
        result = materialize(manifest, Path(args.source).resolve(), out)
    else:
        result = forward_port(manifest, Path(args.production_source).resolve(), out)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
