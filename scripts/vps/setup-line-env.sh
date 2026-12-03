#!/usr/bin/env bash
# เปิดใช้แจ้งเตือนผ่าน LINE บน VPS (Wong Workpath) — 3 ธ.ค. 2569
#
# วิธีใช้ (บน VPS ด้วย root):   bash setup-line-env.sh
#   - สำรอง /opt/workpath-backend/.env ก่อนแก้ทุกครั้ง
#   - ถามค่าลับ 4 ตัวทีละตัว (พิมพ์แล้วไม่แสดงบนจอ) — ไม่มีรหัสลับอยู่ในไฟล์นี้
#   - ตั้งค่าอีก 3 ตัวให้เอง แล้ว build/restart container แล้วเช็ค health
#   - รันซ้ำได้: ค่าที่มีอยู่แล้วจะถูกแทนที่ ไม่ซ้ำบรรทัด
# แตะแค่ /opt/workpath-backend เท่านั้น (เครื่องนี้มี container ของโปรเจกต์อื่นด้วย)
set -euo pipefail

DIR=/opt/workpath-backend
ENV_FILE="$DIR/.env"
HEALTH=http://127.0.0.1:3003/api/health

[ -f "$ENV_FILE" ] || { echo "❌ ไม่พบ $ENV_FILE"; exit 1; }

BACKUP="$ENV_FILE.bak-$(date +%Y%m%d-%H%M%S)"
cp -a "$ENV_FILE" "$BACKUP"
echo "▶ สำรอง .env ไว้ที่ $BACKUP"

# Replace (or add) KEY=VALUE without sed, so secrets with / + = & | stay intact.
set_kv() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp)"
  grep -v "^${key}=" "$ENV_FILE" > "$tmp" || true
  printf '%s=%s\n' "$key" "$value" >> "$tmp"
  cat "$tmp" > "$ENV_FILE"   # keep the original file's owner/permissions
  rm -f "$tmp"
}

ask_secret() {
  local key="$1" value=""
  while [ -z "$value" ]; do
    read -r -s -p "  $key: " value; echo
    value="${value//$'\r'/}"
    [ -n "$value" ] || echo "    ว่างไม่ได้ ลองใหม่"
  done
  set_kv "$key" "$value"
}

echo "▶ ใส่ค่าจาก LINE Developers (คัดลอกจาก .env บนเครื่องพัฒนา บรรทัด LINE_*)"
ask_secret LINE_MESSAGING_ACCESS_TOKEN     # Messaging API → Channel access token (long-lived)
ask_secret LINE_MESSAGING_CHANNEL_SECRET   # Messaging API → Basic settings → Channel secret
ask_secret LINE_LOGIN_CHANNEL_ID           # LINE Login → Basic settings → Channel ID
ask_secret LINE_LOGIN_CHANNEL_SECRET       # LINE Login → Basic settings → Channel secret

set_kv LINE_LOGIN_CALLBACK_URL "https://workpath-api.wonghiran.com/api/line/callback"
set_kv WEB_BASE_URL "https://workpath.wonghiran.com"
set_kv DEADLINE_SCHEDULER "on"   # ตัวเตือนใกล้ครบกำหนดจากเซิร์ฟเวอร์ — เปิดเฉพาะบน VPS
chmod 600 "$ENV_FILE"
echo "▶ บันทึก .env แล้ว (7 ค่า)"

echo "▶ build + restart container (ประมาณ 1–2 นาที)"
cd "$DIR"
docker compose up -d --build --force-recreate 2>&1 | tail -4

ok=""
for _ in $(seq 1 20); do
  if curl -fsS "$HEALTH" >/dev/null 2>&1; then ok=1; break; fi
  sleep 3
done
if [ -z "$ok" ]; then
  echo "❌ health check ไม่ผ่าน — ย้อน .env กลับแล้ว restart"
  cp -a "$BACKUP" "$ENV_FILE"
  docker compose up -d --build --force-recreate >/dev/null 2>&1 || true
  exit 1
fi
echo "✅ health ปกติ: $(curl -fsS "$HEALTH")"

if docker compose logs --tail=80 2>/dev/null | grep -q "deadline scheduler: on"; then
  echo "✅ ตัวเตือนใกล้ครบกำหนดทำงานแล้ว (deadline scheduler: on)"
else
  echo "⚠️ ยังไม่เห็น 'deadline scheduler: on' ใน log — ดูด้วย: docker compose logs --tail=80"
fi
echo "เสร็จแล้ว · ทดสอบ: เข้าเว็บ → ตั้งค่า → แจ้งเตือนทาง LINE → เชื่อมต่อ LINE → ส่งข้อความทดสอบ"
