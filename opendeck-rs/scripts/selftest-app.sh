#!/usr/bin/env bash
# Chạy app ở chế độ tự kiểm tra với một bộ slide, chụp màn hình ở mỗi mốc.
# Dùng (chỉ trên màn ảo riêng, vd. DISPLAY=:78): selftest-app.sh <bin> <gói slide> <thư mục ảnh>
# Dữ liệu app nằm trong <thư mục ảnh>/home (OPENDECK_HOME), không đụng dữ liệu thật.
set -uo pipefail
BIN=$1 DECK=$2 OUT=$3; mkdir -p "$OUT/home/decks"
cp -r "$DECK" "$OUT/home/decks/" 2>/dev/null
OPENDECK_HOME="$OUT/home" OPENDECK_SELFTEST="$DECK" "$BIN" 2>"$OUT/stderr.txt" | while read -r a b rest; do
  echo "$a $b $rest"
  # máy chủ QR: trang khán giả phải trả 200
  if [[ $a == MARK && $b == url && -n $rest ]]; then echo "HTTP $(curl -s -o /dev/null -w '%{http_code}' "$rest")"; fi
  if [[ $a == MARK && $b =~ ^(home|videos|deck|menu|exportpanel|show|remotepop|engage|overlay|timerpop|grid|black|end|edit|editsel|editai|aimenu|connect|guide|guide2)$ ]]; then
    ffmpeg -nostdin -loglevel error -y -f x11grab -video_size 2600x900 -i "$DISPLAY" -frames:v 1 "$OUT/$b.png"
  fi
done
