#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${1:-https://roopantar-api.onrender.com}"
EMAIL="demo_$(date +%s)@roopantar.dev"
PASS="HackSangram2026!"

echo "1) Health check..."
curl -sS "$BASE_URL/api/health" | sed 's/^/   /'
echo ""

echo "2) Register user ($EMAIL)..."
REG=$(curl -sS -X POST "$BASE_URL/api/auth/register" \
  -H "Content-Type: application/json" \
  -d "{\"name\":\"Demo User\",\"email\":\"$EMAIL\",\"password\":\"$PASS\",\"language\":\"en\",\"scope\":\"web\"}")
echo "   $REG"
TOKEN=$(echo "$REG" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.data?.token || '')")
if [ -z "$TOKEN" ]; then echo "Register failed"; exit 1; fi

echo "3) GET /api/auth/me..."
curl -sS "$BASE_URL/api/auth/me" -H "Authorization: Bearer $TOKEN" | sed 's/^/   /'
echo ""

echo "4) Create application..."
APP=$(curl -sS -X POST "$BASE_URL/api/applications" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"type":"scholarship","title":"SVMCM 2026 Test","consentToStore":true}')
echo "   $APP"
APP_ID=$(echo "$APP" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.data?._id || '')")

echo "5) List applications..."
curl -sS "$BASE_URL/api/applications" -H "Authorization: Bearer $TOKEN" | sed 's/^/   /'
echo ""

echo "6) Attach document metadata..."
HASH=$(printf "demo-bill-pdf" | sha256sum | awk '{print $1}')
curl -sS -X POST "$BASE_URL/api/applications/$APP_ID/documents" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d "{\"revision\":0,\"document\":{\"name\":\"hospital_bill.pdf\",\"mime\":\"application/pdf\",\"size\":102400,\"sha256\":\"$HASH\"}}" | sed 's/^/   /'
echo ""

echo "7) Create preparation receipt..."
curl -sS -X POST "$BASE_URL/api/applications/$APP_ID/receipts" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d "{\"kind\":\"preparation\",\"documentHashes\":[\"$HASH\"],\"workflowHash\":\"$HASH\"}" | sed 's/^/   /'
echo ""

echo "8) Logout..."
curl -sS -X POST "$BASE_URL/api/auth/logout" -H "Authorization: Bearer $TOKEN" | sed 's/^/   /'
echo ""
echo "All live smoke checks finished!"
