#!/bin/bash
# 查播放助手：play-check.sh <yoyo-play> [<128 kbps 的 mp3>]。
# 不是 mp3 的要退出 3；给了 mp3 就真的放两遍：一口气给完的，和中间断 2 秒的，放的时间都要对得上，没有丢掉的声音。
set -euo pipefail
play="$1"
mp3="${2:-}"

code=0
head -c 4096 /dev/zero | "$play" 2>/dev/null || code=$?
[ "$code" = 3 ] || { echo "不是 mp3 的退出 $code，应该是 3" >&2; exit 1; }

[ -n "$mp3" ] || exit 0
# 先给的这些够放 0.75 秒
head=12000
size="$(wc -c <"$mp3")"

now() { perl -MTime::HiRes=time -e 'print time'; }
feed() {
  head -c "$head" "$mp3"
  sleep "$1"
  tail -c +"$((head + 1))" "$mp3"
}
for stall in 0 2; do
  began="$(now)"
  feed "$stall" | "$play" || { echo "播放助手退出 $?" >&2; exit 1; }
  awk -v began="$began" -v ended="$(now)" -v size="$size" -v head="$head" -v stall="$stall" 'BEGIN {
    want = stall ? stall + (size - head) / 16000 : size / 16000
    took = ended - began
    printf "断 %d 秒：放了 %.2f 秒，应该 %.2f 秒\n", stall, took, want
    exit !(took >= want - 0.2 && took <= want + 2)
  }' || {
    echo "放的时间不对" >&2
    exit 1
  }
done
