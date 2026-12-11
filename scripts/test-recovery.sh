#!/usr/bin/env bash
# Failure & Automatic Recovery Test Script (run on the EC2 host)
# Simulates an unexpected abrupt crash of equipment-api by sending SIGKILL (-9)
# directly to the container's host PID (simulating an OOM/kernel crash, unlike
# `docker stop`/`docker kill` which Docker treats as an intentional manual stop).
# Verifies Docker's `restart: always` policy automatically restarts it and restores service.
# Usage: bash scripts/test-recovery.sh [BASE_URL]

set -euo pipefail

BASE_URL="${1:-http://localhost}"
CONTAINER="equipment-api"

echo "============================================================"
echo " Failure & Recovery Test — Container: $CONTAINER"
echo "============================================================"

echo "[1/5] Verifying service is healthy before simulated crash..."
BEFORE_HEALTH=$(curl -sS -w "\n%{http_code}" "${BASE_URL}/health")
BEFORE_CODE=$(echo "$BEFORE_HEALTH" | tail -n1)
if [ "$BEFORE_CODE" -ne 200 ]; then
  echo "[FAIL] /health is not 200 before test (got HTTP ${BEFORE_CODE})"
  exit 1
fi
BEFORE_STARTED=$(docker inspect -f '{{.State.StartedAt}}' "$CONTAINER")
BEFORE_RESTARTS=$(docker inspect -f '{{.RestartCount}}' "$CONTAINER")
echo "[PASS] Pre-crash /health = 200 | StartedAt=${BEFORE_STARTED} | RestartCount=${BEFORE_RESTARTS}"

CONTAINER_PID=$(docker inspect -f '{{.State.Pid}}' "$CONTAINER")
echo "[2/5] Simulating abrupt process crash: sudo kill -9 ${CONTAINER_PID} (${CONTAINER})..."
sudo kill -9 "$CONTAINER_PID"
echo "       Process killed at $(date -u +"%Y-%m-%dT%H:%M:%SZ")"

echo "[3/5] Waiting for Docker restart policy (restart: always) to recover ${CONTAINER}..."
RECOVERED=0
for i in $(seq 1 20); do
  STATUS=$(docker inspect -f '{{.State.Status}}' "$CONTAINER" 2>/dev/null || echo "unknown")
  HEALTH_CODE=$(curl -sS -o /dev/null -w "%{http_code}" "${BASE_URL}/health" || echo "000")
  if [ "$STATUS" = "running" ] && [ "$HEALTH_CODE" -eq 200 ]; then
    echo "[PASS] Container recovered and /health returned HTTP 200 (attempt ${i})"
    RECOVERED=1
    break
  fi
  sleep 2
done

if [ "$RECOVERED" -ne 1 ]; then
  echo "[FAIL] Container did not recover within timeout."
  docker ps -a --filter "name=${CONTAINER}"
  exit 1
fi

AFTER_STARTED=$(docker inspect -f '{{.State.StartedAt}}' "$CONTAINER")
AFTER_RESTARTS=$(docker inspect -f '{{.RestartCount}}' "$CONTAINER")

echo "[4/5] Verifying /equipment endpoint responds after recovery..."
EQ_CODE=$(curl -sS -o /dev/null -w "%{http_code}" "${BASE_URL}/equipment")
if [ "$EQ_CODE" -ne 200 ]; then
  echo "[FAIL] /equipment returned HTTP ${EQ_CODE} after recovery"
  exit 1
fi
echo "[PASS] /equipment returned HTTP 200 after recovery"

echo "[5/5] Recovery Evidence Summary:"
echo "       Before crash: StartedAt=${BEFORE_STARTED} | RestartCount=${BEFORE_RESTARTS}"
echo "       After crash : StartedAt=${AFTER_STARTED} | RestartCount=${AFTER_RESTARTS}"
echo "============================================================"
