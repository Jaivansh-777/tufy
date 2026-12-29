#!/usr/bin/env bash
# Installs local speech for Tufy: Parakeet (listening) and Kokoro (speaking). About 1.2 GB on disk. Nothing you say leaves this computer.
# Already have the models? Pass their folders: scripts/voice-setup.sh [parakeet-folder] [kokoro-folder]
set -euo pipefail
dir="${TUFY_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/tufy}/voice"; mkdir -p "$dir/stt" "$dir/tts"; cd "$dir"
if command -v uv >/dev/null; then uv venv -q --allow-existing --python 3.12 venv; uv pip install -q --python venv/bin/python sherpa-onnx==2.0.1 kokoro-onnx==0.6.1
else python3 -m venv venv; venv/bin/pip install -q sherpa-onnx==2.0.1 kokoro-onnx==0.6.1; fi
stt=(encoder.int8.onnx decoder.int8.onnx joiner.int8.onnx tokens.txt); tts=(kokoro-v1.0.onnx voices-v1.0.bin)
if [ -n "${1:-}" ]; then for f in "${stt[@]}"; do cp --reflink=auto "$1/$f" stt/; done
elif [ ! -s stt/tokens.txt ]; then curl -L --fail --progress-bar https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2 | tar xj -C stt --strip-components=1; fi
for f in "${tts[@]}"; do
  if [ -n "${2:-}" ]; then cp --reflink=auto "$2/$f" tts/
  elif [ ! -s "tts/$f" ]; then curl -L --fail --progress-bar -o "tts/$f.part" "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/$f"; mv "tts/$f.part" "tts/$f"; fi
done
echo "Voice is ready. Click the orb and talk."
