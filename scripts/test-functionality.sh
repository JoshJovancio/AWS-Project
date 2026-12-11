#!/usr/bin/env bash
# Functionality & Business Rules Test Script
# Usage: bash scripts/test-functionality.sh [BASE_URL]
# Example: bash scripts/test-functionality.sh http://<EC2_PUBLIC_IP>

set -u

BASE_URL="${1:-http://localhost}"
TEST_ID="EQ-TEST-FUNC"
PASS_COUNT=0
FAIL_COUNT=0

assert_status() {
  local label="$1"
  local expected="$2"
  local actual="$3"
  local body="$4"
  if [ "$actual" -eq "$expected" ]; then
    echo "[PASS] $label (HTTP $actual)"
    PASS_COUNT=$((PASS_COUNT + 1))
  else
    echo "[FAIL] $label (Expected HTTP $expected, got HTTP $actual)"
    echo "       Response: $body"
    FAIL_COUNT=$((FAIL_COUNT + 1))
  fi
}

call_api() {
  local method="$1"
  local path="$2"
  local data="${3:-}"
  if [ -n "$data" ]; then
    curl -sS -w "\n%{http_code}" -X "$method" "${BASE_URL}${path}" \
      -H "Content-Type: application/json" \
      -d "$data"
  else
    curl -sS -w "\n%{http_code}" -X "$method" "${BASE_URL}${path}"
  fi
}

echo "============================================================"
echo " Functionality Test Suite — Target: $BASE_URL"
echo "============================================================"

# 1. Health Check
resp=$(call_api GET "/health")
code=$(echo "$resp" | tail -n1)
body=$(echo "$resp" | sed '$d')
assert_status "GET /health (API + RDS connectivity)" 200 "$code" "$body"

# 2. Frontend UI via Nginx
resp=$(call_api GET "/")
code=$(echo "$resp" | tail -n1)
assert_status "GET / (React Admin UI via Nginx)" 200 "$code" ""

# Pre-cleanup in case a previous run left the test ID behind
curl -sS -X DELETE "${BASE_URL}/equipment/${TEST_ID}" >/dev/null 2>&1 || true

# 3. CREATE Equipment
resp=$(call_api POST "/equipment" "{\"equipmentId\":\"${TEST_ID}\",\"equipmentName\":\"Digital Oscilloscope\",\"category\":\"Lab\",\"brand\":\"Tektronix\"}")
code=$(echo "$resp" | tail -n1)
body=$(echo "$resp" | sed '$d')
assert_status "POST /equipment (Create new item)" 201 "$code" "$body"

# 4. READ Single Equipment
resp=$(call_api GET "/equipment/${TEST_ID}")
code=$(echo "$resp" | tail -n1)
body=$(echo "$resp" | sed '$d')
assert_status "GET /equipment/${TEST_ID} (Read single record)" 200 "$code" "$body"

# 5. Borrowing Rule Validation (Missing required borrower fields must fail with 400)
resp=$(call_api PUT "/equipment/${TEST_ID}" '{"availability":"BORROWED","borrowerName":"Budi"}')
code=$(echo "$resp" | tail -n1)
body=$(echo "$resp" | sed '$d')
assert_status "PUT /equipment/${TEST_ID} (Reject BORROWED missing fields)" 400 "$code" "$body"

# 6. UPDATE Equipment — Valid Borrow
resp=$(call_api PUT "/equipment/${TEST_ID}" '{"availability":"BORROWED","borrowerName":"Budi Santoso","borrowerId":"24/536680/TK/59554","borrowDate":"2026-12-01 10:00:00","dueDate":"2026-12-08 10:00:00"}')
code=$(echo "$resp" | tail -n1)
body=$(echo "$resp" | sed '$d')
assert_status "PUT /equipment/${TEST_ID} (Record valid borrowing)" 200 "$code" "$body"

# 7. READ Filtered List
resp=$(call_api GET "/equipment?availability=BORROWED&category=Lab")
code=$(echo "$resp" | tail -n1)
body=$(echo "$resp" | sed '$d')
if [ "$code" -eq 200 ] && echo "$body" | grep -q "$TEST_ID"; then
  echo "[PASS] GET /equipment?availability=BORROWED&category=Lab (Filter match)"
  PASS_COUNT=$((PASS_COUNT + 1))
else
  echo "[FAIL] GET /equipment?availability=BORROWED&category=Lab (HTTP $code)"
  FAIL_COUNT=$((FAIL_COUNT + 1))
fi

# 8. UPDATE Equipment — Return (must clear borrower fields to null)
resp=$(call_api PUT "/equipment/${TEST_ID}" '{"availability":"AVAILABLE"}')
code=$(echo "$resp" | tail -n1)
body=$(echo "$resp" | sed '$d')
if [ "$code" -eq 200 ] && echo "$body" | grep -q '"borrowerName":null'; then
  echo "[PASS] PUT /equipment/${TEST_ID} (Return clears borrower fields)"
  PASS_COUNT=$((PASS_COUNT + 1))
else
  echo "[FAIL] PUT /equipment/${TEST_ID} (Return did not clear borrower fields — HTTP $code)"
  echo "       Response: $body"
  FAIL_COUNT=$((FAIL_COUNT + 1))
fi

# 9. DELETE Equipment
resp=$(call_api DELETE "/equipment/${TEST_ID}")
code=$(echo "$resp" | tail -n1)
body=$(echo "$resp" | sed '$d')
assert_status "DELETE /equipment/${TEST_ID} (Delete record)" 200 "$code" "$body"

# 10. Confirm Deleted (404)
resp=$(call_api GET "/equipment/${TEST_ID}")
code=$(echo "$resp" | tail -n1)
body=$(echo "$resp" | sed '$d')
assert_status "GET /equipment/${TEST_ID} after delete (Expect 404)" 404 "$code" "$body"

echo "------------------------------------------------------------"
echo "Summary: ${PASS_COUNT} passed, ${FAIL_COUNT} failed"
echo "============================================================"

[ "$FAIL_COUNT" -eq 0 ]
