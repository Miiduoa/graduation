#!/usr/bin/env python3
"""Prepare an API source directory with TronClass entry and Google account linking."""
import argparse
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODULES = (
    'campus-login-assertion.mjs', 'campus-login-host.mjs', 'campus-login-retention.mjs',
    'campus-login-routes.mjs', 'campus-login-service.mjs', 'google-link-routes.mjs',
    'google-link-service.mjs', 'platform-entry-credential.mjs',
    'platform-entry-host.mjs', 'platform-entry-host.d.mts', 'platform-entry-host.test.ts',
)
MIGRATION = '287_platform_tronclass_entry_and_google_link.sql'


def prepare(source: Path, revision: str, output: Path) -> str:
    if output.exists():
        raise SystemExit(f'Output already exists: {output}')
    tree = subprocess.check_output(
        ['git', '-C', source, 'rev-parse', '--verify', '--end-of-options', revision + '^{tree}'],
        text=True,
    ).strip()
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        stage = Path(tmp) / 'source'
        stage.mkdir()
        archive = Path(tmp) / 'source.tar'
        subprocess.run(['git', '-C', source, 'archive', '-o', archive, tree], check=True)
        with tarfile.open(archive) as files:
            files.extractall(stage, filter='data')

        api = stage / 'apps/api/src'
        migrations = api / 'migrations'
        if not migrations.is_dir() or any(migrations.glob('287_*.sql')):
            raise SystemExit('Missing API migrations directory or migration number 287 already exists.')
        subprocess.run(['git', 'init', '-q'], cwd=stage, check=True)
        subprocess.run(['git', 'apply', HERE / 'register-host.patch'], cwd=stage, check=True)
        runtime = api / 'account-linking'
        runtime.mkdir()
        for name in MODULES:
            module = runtime / name
            shutil.copyfile(HERE / name, module)
            module.chmod(0o644)
        ddl = [HERE / 'campus-login-schema.candidate.sql', HERE / 'schema.candidate.sql']
        migration = migrations / MIGRATION
        migration.write_bytes(b'\n'.join(path.read_bytes() for path in ddl))
        # The API build copies SQL into dist preserving its permissions. The image
        # runs as node, even when a root builder assembles it under a private umask.
        migration.chmod(0o644)
        # The export only contains tracked base files and the overlay. Include tracked
        # files even if newer ignore rules would hide them in a freshly initialized index.
        subprocess.run(['git', 'add', '--force', '.'], cwd=stage, check=True)
        candidate = subprocess.check_output(['git', 'write-tree'], cwd=stage, text=True).strip()
        stage.rename(output)
    print(f'{output} (input tree {tree}, candidate tree {candidate}, migration {MIGRATION})')
    return candidate


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True, type=Path, help='Local nuni-api Git checkout')
    parser.add_argument('--revision', default='HEAD', help='Commit or tree to export')
    parser.add_argument('--out', required=True, type=Path, help='New local output directory')
    args = parser.parse_args()
    prepare(args.source.resolve(), args.revision, args.out.resolve())
