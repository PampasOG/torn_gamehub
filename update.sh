#!/usr/bin/env bash
# Pull the latest code from GitHub and restart. Run from the repo folder on the server.
set -euo pipefail
cd "$(dirname "$0")"
git pull --ff-only
docker compose up -d --build
docker image prune -f >/dev/null
docker compose ps
