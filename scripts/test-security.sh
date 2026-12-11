#!/usr/bin/env bash
# Security & Network Isolation Test Script
# Run from your local machine against the EC2 Public IP (and optional RDS Endpoint).
# Usage: bash scripts/test-security.sh <EC2_PUBLIC_IP> [RDS_ENDPOINT]

set -u

if [ $# -lt 1 ]; then
  echo "Usage: bash scripts/test-security.sh <EC2_PUBLIC_IP> [RDS_ENDPOINT]"
  exit 1
fi

HOST="$1"
RDS_ENDPOINT="${2:-}"
PASS_COUNT=0
FAIL_COUNT=0

echo "============================================================"
echo " Security & Isolation Test Suite — Host: $HOST"
echo "============================================================"

# 1. Internal API Port 3000 must NOT be reachable publicly
echo "[1] Checking that internal API port 3000 is blocked externally..."
if curl -sS --max-time 4 "http://${HOST}:3000/health" >/dev/null 2>&1; then
  echo "[FAIL] Port 3000 IS reachable externally! Check EC2 Security Group & docker-compose.yml."
  FAIL_COUNT=$((FAIL_COUNT + 1))
else
  echo "[PASS] Port 3000 is unreachable externally (protected by EC2-SG & internal Docker network)."
  PASS_COUNT=$((PASS_COUNT + 1))
fi

# 2. Optional: Verify RDS Port 3306 is unreachable from public internet
if [ -n "$RDS_ENDPOINT" ]; then
  echo "[2] Checking that Amazon RDS (${RDS_ENDPOINT}:3306) is not publicly reachable..."
  if curl -sS --max-time 4 "telnet://${RDS_ENDPOINT}:3306" >/dev/null 2>&1; then
    echo "[FAIL] RDS port 3306 appears reachable externally!"
    FAIL_COUNT=$((FAIL_COUNT + 1))
  else
    echo "[PASS] RDS port 3306 is isolated in private subnet / restricted to EC2-SG."
    PASS_COUNT=$((PASS_COUNT + 1))
  fi
fi

# 3. Malformed JSON must return 400 Bad Request
echo "[3] Sending malformed JSON payload to POST /equipment..."
CODE=$(curl -sS -o /dev/null -w "%{http_code}" -X POST "http://${HOST}/equipment" \
  -H "Content-Type: application/json" \
  -d '{invalid-json')
if [ "$CODE" -eq 400 ]; then
  echo "[PASS] Malformed JSON cleanly rejected (HTTP 400)."
  PASS_COUNT=$((PASS_COUNT + 1))
else
  echo "[FAIL] Expected HTTP 400 for malformed JSON, got HTTP $CODE."
  FAIL_COUNT=$((FAIL_COUNT + 1))
fi

# 4. Invalid availability status enum must return 400 Bad Request
echo "[4] Sending invalid availability enum to POST /equipment..."
CODE=$(curl -sS -o /dev/null -w "%{http_code}" -X POST "http://${HOST}/equipment" \
  -H "Content-Type: application/json" \
  -d '{"equipmentId":"EQ-SEC-1","equipmentName":"Test","category":"Lab","brand":"Test","availability":"INVALID_STATUS"}')
if [ "$CODE" -eq 400 ]; then
  echo "[PASS] Invalid enum value cleanly rejected (HTTP 400)."
  PASS_COUNT=$((PASS_COUNT + 1))
else
  echo "[FAIL] Expected HTTP 400 for invalid enum, got HTTP $CODE."
  FAIL_COUNT=$((FAIL_COUNT + 1))
fi

# 5. Missing required fields must return 400 Bad Request
echo "[5] Sending incomplete payload to POST /equipment..."
CODE=$(curl -sS -o /dev/null -w "%{http_code}" -X POST "http://${HOST}/equipment" \
  -H "Content-Type: application/json" \
  -d '{"equipmentId":"EQ-SEC-2"}')
if [ "$CODE" -eq 400 ]; then
  echo "[PASS] Missing required fields rejected (HTTP 400)."
  PASS_COUNT=$((PASS_COUNT + 1))
else
  echo "[FAIL] Expected HTTP 400 for missing fields, got HTTP $CODE."
  FAIL_COUNT=$((FAIL_COUNT + 1))
fi

# 6. SQL Injection probe via parameterized endpoint
echo "[6] Testing parameterized query against SQL injection probe..."
CODE=$(curl -sS -G -o /dev/null -w "%{http_code}" "http://${HOST}/equipment/'%20OR%20'1'='1")
if [ "$CODE" -eq 404 ]; then
  echo "[PASS] SQL injection probe safely treated as literal ID (HTTP 404)."
  PASS_COUNT=$((PASS_COUNT + 1))
else
  echo "[FAIL] Unexpected status HTTP $CODE on SQL injection probe."
  FAIL_COUNT=$((FAIL_COUNT + 1))
fi

echo "------------------------------------------------------------"
echo "Summary: ${PASS_COUNT} passed, ${FAIL_COUNT} failed"
echo "============================================================"

[ "$FAIL_COUNT" -eq 0 ]
