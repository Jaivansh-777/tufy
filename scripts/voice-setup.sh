#!/usr/bin/env bash
# Installs local speech for Tufy: Parakeet (listening) and Kokoro (speaking). About 1.2 GB on disk. Nothing you say leaves this computer.
# Already have the models? Pass their folders: scripts/voice-setup.sh [parakeet-folder] [kokoro-folder]
set -euo pipefail
dir="${TUFY_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/tufy}/voice"; mkdir -p "$dir/stt" "$dir/tts"; cd "$dir"
uv="$(command -v uv || true)"
if [ -z "$uv" ]; then # uv brings its own Python, so the system's version does not matter
  case "$(uname -m)" in
    x86_64) sum=faea6f7a44be208b108a0356a889cad02491e558920276c8622cf8c9d2caca08 ;;
    aarch64) sum=b2e6fd5c9810c7a510850c23d53b673c46c38cbdf88c20c20a4e2f2fcc6c699c ;;
    *) echo "There is no voice setup for this processor" >&2; exit 1 ;;
  esac
  uv="$dir/uv/uv"
  if [ ! -x "$uv" ]; then
    rm -rf uv.part; mkdir uv.part; curl -fsSL -o uv.part/uv.tar.gz "https://github.com/astral-sh/uv/releases/download/0.14.0/uv-$(uname -m)-unknown-linux-musl.tar.gz"
    echo "$sum  uv.part/uv.tar.gz" | sha256sum -c --quiet; tar xzf uv.part/uv.tar.gz -C uv.part --strip-components=1; rm uv.part/uv.tar.gz; rm -rf uv; mv uv.part uv
  fi
  export UV_PYTHON_INSTALL_DIR="$dir/python" UV_CACHE_DIR="$dir/uv/cache" UV_PYTHON_PREFERENCE=only-managed
fi
"$uv" venv -q --allow-existing --python 3.12 venv; "$uv" pip install -q --python venv/bin/python sherpa-onnx==2.0.1 kokoro-onnx==0.6.1
rm -rf uv/cache
stt=(encoder.int8.onnx decoder.int8.onnx joiner.int8.onnx tokens.txt); tts=(kokoro-v1.0.onnx voices-v1.0.bin)
if [ -n "${1:-}" ]; then for f in "${stt[@]}"; do cp --reflink=auto "$1/$f" stt/; done
elif [ ! -s stt/tokens.txt ] || [ ! -s stt/encoder.int8.onnx ]; then rm -rf stt.part; mkdir stt.part; curl -L --fail --progress-bar https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2 | tar xj -C stt.part --strip-components=1; rm -rf stt; mv stt.part stt; fi
for f in "${tts[@]}"; do
  if [ -n "${2:-}" ]; then cp --reflink=auto "$2/$f" tts/
  elif [ ! -s "tts/$f" ]; then curl -L --fail --progress-bar -o "tts/$f.part" "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/$f"; mv "tts/$f.part" "tts/$f"; fi
done
echo "Voice is ready. Click the orb and talk."
