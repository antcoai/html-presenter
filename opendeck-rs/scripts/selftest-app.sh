#!/usr/bin/env bash
# Chạy app ở chế độ tự kiểm tra với một bộ slide, chụp màn hình ở mỗi mốc. Dùng: selftest-app.sh <bin> <gói slide> <thư mục ảnh>
set -uo pipefail
BIN=$1 DECK=$2 OUT=$3; mkdir -p "$OUT"
OPENDECK_SELFTEST="$DECK" XDG_CONFIG_HOME="$OUT/cfg" XDG_CACHE_HOME="$OUT/cache" "$BIN" 2>"$OUT/stderr.txt" | while read -r a b rest; do
  echo "$a $b $rest"
  if [[ $a == MARK && $b =~ ^(home|deck|deck2|show|black)$ ]]; then
    ffmpeg -loglevel error -y -f x11grab -i "$DISPLAY" -frames:v 1 "$OUT/$b.png"
  fi
done
