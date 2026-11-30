#!/usr/bin/env bash
# Record a 5s 16 kHz mono WAV fixture from the built-in mic, then check it has speech.
#   pnpm record ko     → fixtures/ko.wav
#   pnpm record uz     → fixtures/uz.wav
#   MIC="External Mic" pnpm record ru   → pick another device by name
set -euo pipefail

lang="${1:?usage: pnpm record <ko|uz|ru> [seconds]}"
secs="${2:-5}"
mic="${MIC:-MacBook Pro Microphone}"
out="fixtures/${lang}.wav"
mkdir -p fixtures

for n in 3 2 1; do printf '\r  recording %s in %s… ' "$lang" "$n"; sleep 1; done
printf '\r  🎙  SPEAK NOW (%ss, mic: %s)          \n' "$secs" "$mic"

ffmpeg -hide_banner -loglevel error -y -f avfoundation -i ":${mic}" \
  -t "$secs" -ac 1 -ar 16000 -c:a pcm_s16le "$out"

stats=$(ffmpeg -hide_banner -i "$out" -af volumedetect -f null - 2>&1)
mean=$(awk '/mean_volume/{print $5}' <<<"$stats")
peak=$(awk '/max_volume/{print $5}' <<<"$stats")
dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$out")
echo "  saved $out · ${dur}s · mean ${mean} dB · peak ${peak} dB"
# Mean, not peak: a silent clip can still have a loud click (AirPods take: peak -18, mean -44).
if awk -v m="$mean" 'BEGIN{exit !(m < -40)}'; then
  echo "  ⚠ very quiet — probably no speech captured. Move closer and re-run."
  exit 1
fi
