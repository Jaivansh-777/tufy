#!/usr/bin/env bash
# Tests the X11 backend in a throwaway container. Needs Docker. The repository is mounted read-only.
set -euo pipefail; cd "$(dirname "$0")/../.."
docker build -q -t tufy-x11-test - >/dev/null <<'D'
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends xvfb openbox xdotool zenity xterm ffmpeg python3 dbus-x11 && rm -rf /var/lib/apt/lists/*
D
exec docker run --rm --network none -v "$PWD:$PWD:ro" -w "$PWD" tufy-x11-test bash -c 'Xvfb :5 -screen 0 1024x768x24 >/dev/null 2>&1 & export DISPLAY=:5; sleep 1; openbox >/dev/null 2>&1 & sleep 1; timeout 50 node_modules/.bin/tsx tests/live/x11-check.ts'
