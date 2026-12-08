#!/usr/bin/env bash
# 由 tests/fixtures/pose.jpg（MediaPipe 官方範例的真人照片）產生測試用假攝影機影片
set -euo pipefail
cd "$(dirname "$0")/../tests/fixtures"
ffmpeg -loglevel error -y -loop 1 -t 4 -i pose.jpg -f lavfi -t 2 -i color=c=0x87bde8:s=1280x720:r=15 \
  -filter_complex "[0:v]scale=1080:720,setsar=1,pad=1280:720:100:0:color=0x87bde8,fps=15,format=yuv420p[a];[1:v]setsar=1,format=yuv420p[b];[a][b]concat=n=2:v=1[v]" \
  -map "[v]" person_then_empty.y4m
