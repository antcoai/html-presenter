#!/usr/bin/env bash
# Chạy một bản thử ở chế độ tự kiểm tra, chụp cửa sổ khi app in "MARK shotN". Dùng: shoot.sh <bin> <tên cửa sổ> <thư mục ảnh>
set -uo pipefail
BIN=$1 NAME=$2 OUT=$3; mkdir -p "$OUT"
SPIKE_SELFTEST=1 "$BIN" 2>"$OUT/stderr.txt" | while read -r a b rest; do
  echo "$a $b $rest"
  if [[ $a == MARK && $b == shot* ]]; then
    if [[ $b == shot3 ]]; then ffmpeg -loglevel error -y -f x11grab -i "$DISPLAY" -frames:v 1 "$OUT/$b.png"
    else xwd -name "$NAME" -silent > "$OUT/$b.xwd" && ffmpeg -loglevel error -y -i "$OUT/$b.xwd" "$OUT/$b.png" && rm "$OUT/$b.xwd"; fi
    [[ $b == shot2 ]] && ps -o rss= -C "$(basename "$BIN")" | awk '{s+=$1} END {print "RSS_MB", int(s/1024)}' 
  fi
done
