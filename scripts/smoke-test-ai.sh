#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${1:-https://roopantar-api.onrender.com}"
EMAIL="ai_demo_$(date +%s)@roopantar.dev"
PASS="HackSangram2026!"

echo "1) Health check (expect database: connected, auth: connected, ai: connected)..."
curl -sS "$BASE_URL/api/health" | sed 's/^/   /'
echo ""

echo "2) Register temporary user..."
REG=$(curl -sS -X POST "$BASE_URL/api/auth/register" \
  -H "Content-Type: application/json" \
  -d "{\"name\":\"AI Tester\",\"email\":\"$EMAIL\",\"password\":\"$PASS\",\"language\":\"en\",\"scope\":\"web\"}")
TOKEN=$(echo "$REG" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.data?.token || '')")
if [ -z "$TOKEN" ]; then echo "Register failed: $REG"; exit 1; fi

echo "3) POST /api/ai/extract (multimodal text/doc intake)..."
curl -sS -X POST "$BASE_URL/api/ai/extract" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"language":"en","textInput":"File my hospitalization claim for Rs. 42,500 using my HDFC account. Discharge summary shows ICU and General Ward."}' | sed 's/^/   /'
echo ""

echo "4) POST /api/ai/voice (vernacular code-mixed command)..."
curl -sS -X POST "$BASE_URL/api/ai/voice" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"language":"hi","transcript":"Mera Rs. 42,500 ka hospital claim HDFC account se file karo"}' | sed 's/^/   /'
echo ""

echo "5) POST /api/ai/audit (Pre-Submit Rejection Shield: math + date inversion + IFSC)..."
curl -sS -X POST "$BASE_URL/api/ai/audit" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"language":"en","fields":{"bankIfsc":"HDFCO001234"},"lineItems":[{"label":"Room","amount":25000},{"label":"Labs","amount":16900}],"claimedTotal":42500,"admissionDate":"2026-12-15","dischargeDate":"2026-12-10"}' | sed 's/^/   /'
echo ""

echo "6) POST /api/ai/translate-error (ERR_IFSC_09 -> 1-tap fix)..."
curl -sS -X POST "$BASE_URL/api/ai/translate-error" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"language":"en","rawError":"ERR_IFSC_09: Invalid IFSC format","currentValue":"hdfco001234"}' | sed 's/^/   /'
echo ""
echo "All Gemini AI live checks completed!"
