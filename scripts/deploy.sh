#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

echo "=> Pulling latest main..."
git fetch origin main
git checkout main
git pull --ff-only origin main

echo "=> Building and starting gateway + dashboard..."
docker compose -f docker-compose.yml -f docker-compose.vps.yml up -d --build gateway dashboard

echo "=> Waiting for gateway readiness..."
for i in $(seq 1 24); do
  if curl -fsS http://127.0.0.1:8081/health/ready > /dev/null; then
    echo "✓ gateway ready"
    exit 0
  fi
  sleep 2
done

echo "✗ gateway failed readiness check" >&2
docker logs --tail 40 psync-gateway >&2 || true
exit 1
