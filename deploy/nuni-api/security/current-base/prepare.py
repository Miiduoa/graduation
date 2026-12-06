"""把 0001／0003 依賴修補疊到現行正式 nuni-api 來源（tree 6d4a8981，映像 a0b2bd6c）。

只在本機產生已核驗的建置 context；不部署、不跑 migration、不推 registry。
"""
import argparse
import hashlib
import json
from pathlib import Path
import os
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
SECURITY = HERE.parent
MANIFEST = HERE / 'source.json'


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def git(cwd: Path, *args: str) -> str:
    return subprocess.check_output(['git', *args], cwd=cwd, text=True).strip()


def load_manifest() -> dict:
    return json.loads(MANIFEST.read_text())


def verify_patches(manifest: dict) -> None:
    for patch in manifest['patches']:
        path = SECURITY / 'patches' / patch['file']
        if sha256_file(path) != patch['sha256']:
            raise SystemExit(f'Patch checksum mismatch: {patch["file"]}')


def source_tree(source: Path) -> str:
    """回傳來源 checkout 的完整內容 tree（含已暫存與未暫存改動，不改動來源）。"""
    with tempfile.TemporaryDirectory(prefix='nuni-api-base-index-') as tmp:
        index = Path(tmp) / 'index'
        git_dir = Path(git(source, 'rev-parse', '--absolute-git-dir'))
        shutil.copyfile(git_dir / 'index', index)
        env = {'GIT_INDEX_FILE': str(index)}
        subprocess.run(['git', 'add', '-A'], cwd=source, check=True, env={**os.environ, **env})
        return subprocess.check_output(
            ['git', 'write-tree'], cwd=source, text=True, env={**os.environ, **env}
        ).strip()


def materialize(manifest: dict, source: Path, out: Path) -> dict:
    tree = source_tree(source)
    if tree != manifest['baseTree']:
        raise SystemExit(f'Base tree mismatch: got {tree}, expected {manifest["baseTree"]}')
    if out.exists():
        raise SystemExit(f'Output already exists: {out}')
    out.mkdir(parents=True)
    subprocess.run(['git', 'init', '-q'], cwd=out, check=True)
    # 以 base tree 物件重建乾淨工作目錄，不帶來源的 .git 歷史
    archive = subprocess.run(['git', 'archive', tree], cwd=source, check=True, capture_output=True).stdout
    subprocess.run(['tar', '-x'], cwd=out, input=archive, check=True)
    subprocess.run(['git', 'add', '-A'], cwd=out, check=True)
    if git(out, 'write-tree') != manifest['baseTree']:
        raise SystemExit('Exported base tree mismatch')
    steps = []
    for patch in manifest['patches']:
        subprocess.run(['git', 'apply', '--index', str(SECURITY / 'patches' / patch['file'])], cwd=out, check=True)
        steps.append({'file': patch['file'], 'tree': git(out, 'write-tree')})
    for step, patch in zip(steps, manifest['patches']):
        if step['tree'] != patch['resultTree']:
            raise SystemExit(f'Intermediate tree mismatch after {patch["file"]}: {step["tree"]}')
    candidate = git(out, 'write-tree')
    if candidate != manifest['candidateTree']:
        raise SystemExit(f'Candidate tree mismatch: got {candidate}, expected {manifest["candidateTree"]}')
    dockerfile = (out / 'apps/api/Dockerfile').read_text()
    if manifest['runtimeNodeImage'] not in dockerfile:
        raise SystemExit('Dockerfile runtime base pin missing')
    return {
        'baseTree': manifest['baseTree'],
        'candidateTree': candidate,
        'steps': steps,
        'imageTag': manifest['imageTag'],
        'context': str(out),
        'deploys': False,
        'runsMigrations': False,
        'pushesRegistry': False,
    }


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', help='現行正式來源 checkout（內容 tree 必須等於 baseTree）')
    parser.add_argument('--out', help='輸出建置 context 的新目錄')
    parser.add_argument('--verify-only', action='store_true', help='只核對 manifest 與 patch 校驗碼')
    args = parser.parse_args(argv)
    manifest = load_manifest()
    verify_patches(manifest)
    if args.verify_only:
        print(json.dumps({'verified': True, 'candidateTree': manifest['candidateTree']}))
        return 0
    if not args.source or not args.out:
        parser.error('--source 與 --out 必填（或用 --verify-only）')
    plan = materialize(manifest, Path(args.source).resolve(), Path(args.out).resolve())
    print(json.dumps(plan, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
