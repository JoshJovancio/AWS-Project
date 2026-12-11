#!/usr/bin/env bash
# Data Persistence Test Script (run on the EC2 host with Docker Compose)
# Usage: bash scripts/test-persistence.sh [BASE_URL]

set -euo pipefail

BASE_URL="${1:-http://localhost}"
TEST_ID="EQ-TEST-PERSIST"

echo "============================================================"
echo " Data Persistence Test — Target: $BASE_URL"
echo "============================================================"

# Pre-cleanup
curl -sS -X DELETE "${BASE_URL}/equipment/${TEST_ID}" >/dev/null 2>&1 || true

echo "[1/5] Creating persistent test record (${TEST_ID})..."
CREATE_CODE=$(curl -sS -o /dev/null -w "%{http_code}" -X POST "${BASE_URL}/equipment" \
  -H "Content-Type: application/json" \
  -d "{\"equipmentId\":\"${TEST_ID}\",\"equipmentName\":\"Persistence Test Multimeter\",\"category\":\"Lab\",\"brand\":\"Fluke\"}")

if [ "$CREATE_CODE" -ne 201 ]; then
  echo "[FAIL] Expected HTTP 201 when creating test record, got HTTP ${CREATE_CODE}"
  exit 1
fi
echo "[PASS] Record ${TEST_ID} created (HTTP 201)"

echo "[2/5] Restarting containers (docker compose restart)..."
docker compose restart

echo "[3/5] Waiting for /health endpoint to recover..."
RECOVERED=0
for i in $(seq 1 20); do
  HEALTH_CODE=$(curl -sS -o /dev/null -w "%{http_code}" "${BASE_URL}/health" || echo "000")
  if [ "$HEALTH_CODE" -eq 200 ]; then
    echo "[PASS] API & RDS healthy after container restart (attempt ${i})"
    RECOVERED=1
    break
  fi
  sleep 2
done

if [ "$RECOVERED" -ne 1 ]; then
  echo "[FAIL] API did not return HTTP 200 on /health after restart"
  exit 1
fi

echo "[4/5] Verifying ${TEST_ID} still exists in Amazon RDS MySQL..."
RESP=$(curl -sS -w "\n%{http_code}" "${BASE_URL}/equipment/${TEST_ID}")
GET_CODE=$(echo "$RESP" | tail -n1)
GET_BODY=$(echo "$RESP" | sed '$d')

if [ "$GET_CODE" -eq 200 ] && echo "$GET_BODY" | grep -q "Persistence Test Multimeter"; then
  echo "[PASS] Data survived container restart! Record retrieved from RDS:"
  echo "       ${GET_BODY}"
else
  echo "[FAIL] Record missing after container restart (HTTP ${GET_CODE})"
  exit 1
fi

echo "[5/5] Cleaning up test record (${TEST_ID})..."
curl -sS -X DELETE "${BASE_URL}/equipment/${TEST_ID}" >/dev/null
echo "[PASS] Cleanup complete."
echo "============================================================"
