#!/bin/bash
# 查播放助手：play-check.sh <yoyo-play> [<mp3>]。不是 mp3 的要退出 3；给了 mp3 就分几段慢慢喂，要放完、退出 0。
set -euo pipefail
play="$1"
mp3="${2:-}"

code=0
head -c 4096 /dev/zero | "$play" 2>/dev/null || code=$?
[ "$code" = 3 ] || { echo "不是 mp3 的退出 $code，应该是 3" >&2; exit 1; }

[ -n "$mp3" ] || exit 0
size="$(wc -c <"$mp3")"
seconds="$(afinfo "$mp3" | awk '/estimated duration/ { print $3 }')"
echo "$size 字节，$seconds 秒"
began="$(date +%s)"
{
  head -c 12000 "$mp3"
  sleep 2
  tail -c +12001 "$mp3"
} | "$play" || { echo "播放助手退出 $?" >&2; exit 1; }
took=$(($(date +%s) - began))
echo "放了 $took 秒"
awk -v took="$took" -v want="$seconds" 'BEGIN { exit !(took >= want - 1 && took <= want + 5) }' || {
  echo "放的时间不对" >&2
  exit 1
}
