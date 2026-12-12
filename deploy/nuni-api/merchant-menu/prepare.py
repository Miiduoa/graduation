#!/usr/bin/env python3
"""Prepare an isolated candidate on the exact pinned upstream. Never build, migrate or deploy."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

HERE = Path(__file__).resolve().parent


def manifest():
    return json.loads((HERE / "source.json").read_text())


def git(checkout, *args):
    return subprocess.check_output(["git", *args], cwd=checkout, text=True).strip()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def safe_path(checkout, relative):
    path = checkout / relative
    if path.is_symlink() or any(parent.is_symlink() for parent in path.parents if parent != checkout.parent):
        raise ValueError("Symlinked candidate paths are not supported")
    if checkout not in path.resolve().parents:
        raise ValueError("Candidate path escapes checkout")
    return path


def patch_app(source):
    marker = '  app.get("/v1/auth/platform/merchant-workspaces/:tenantId/:locationId", async (request) => {'
    import_line = 'import { FoodMerchantWorkspaceService } from "./food/food-merchant-workspace-service";'
    if source.count(marker) != 1 or source.count(import_line) != 1 or "registerMerchantMenuRoutes" in source:
        raise ValueError("Pinned integration anchors changed; re-review the candidate")
    source = source.replace(import_line, import_line + '\nimport { registerMerchantMenuRoutes } from "./merchant-menu/routes";')
    return source.replace(marker, "  registerMerchantMenuRoutes(app, db, platformAccounts, foodMerchantWorkspace, publicAuthRateLimit);\n\n" + marker)


def prepare(checkout, apply=False):
    checkout = Path(checkout).resolve()
    source = manifest()
    if Path(git(checkout, "rev-parse", "--show-toplevel")).resolve() != checkout:
        raise ValueError("Pass the isolated repository root as --checkout")
    if git(checkout, "rev-parse", "HEAD") != source["upstreamCommit"]:
        raise ValueError("Checkout HEAD is not the reviewed upstream commit")
    if git(checkout, "status", "--porcelain", "--untracked-files=all"):
        raise ValueError("Use a clean isolated checkout without staged, unstaged or untracked files")
    for relative, expected in source["inputAnchors"].items():
        path = safe_path(checkout, relative)
        if not path.is_file() or digest(path.read_bytes()) != expected["sha256"]:
            raise ValueError(f"Pinned source hash mismatch: {relative}")
        if git(checkout, "rev-parse", f"HEAD:{relative}") != expected["gitBlobSha"]:
            raise ValueError(f"Pinned git blob mismatch: {relative}")
    targets = {}
    for name, expected in source["overlaySha256"].items():
        data = (HERE / name).read_bytes()
        if digest(data) != expected:
            raise ValueError(f"Candidate checksum changed: {name}; re-review and repin source.json")
        relative = "apps/api/src/merchant-menu/" + name
        destination = safe_path(checkout, relative)
        if destination.exists():
            raise ValueError(f"Candidate destination exists: {relative}")
        targets[relative] = data
    app = safe_path(checkout, "apps/api/src/app.ts")
    patched = patch_app(app.read_text()).encode()
    if digest(patched) != source["patchedAppSha256"]:
        raise ValueError("Patched app hash differs from reviewed registration")
    plan = {
        "mode": "candidate-only", "upstreamCommit": source["upstreamCommit"],
        "files": {name: digest(data) for name, data in targets.items()},
        "appSha256": digest(patched), "applied": apply,
        "deploys": False, "runsMigrations": False, "changesPublicationFlags": False,
        "changesGlobalAuthGates": False, "changesRuntimeGrantInventory": False,
        "fullUpstreamBuildVerified": False,
        "remainingGates": source["remainingGates"],
    }
    if apply:
        for relative, data in targets.items():
            path = safe_path(checkout, relative)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        app.write_bytes(patched)
    return plan


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkout", required=True)
    parser.add_argument("--apply", action="store_true", help="write this reviewed overlay to the isolated checkout")
    args = parser.parse_args()
    print(json.dumps(prepare(args.checkout, args.apply), ensure_ascii=False, indent=2))
