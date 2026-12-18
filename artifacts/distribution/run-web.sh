#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

npm exec --yes --package=node@22.24.0 --package=pnpm@10.28.2 -- \
  pnpm install --frozen-lockfile
npm exec --yes --package=node@22.24.0 --package=pnpm@10.28.2 -- \
  pnpm dev:web
