"""Local speech for Tufy. JSON lines: {"id","op",...} -> {"id","ok"/"error"}. Audio is base64 of 16-bit mono PCM."""
import base64, json, queue, sys, threading
import numpy as np

root = sys.argv[1]
out = threading.Lock()
def reply(m):
    with out: sys.stdout.write(json.dumps(m) + "\n"); sys.stdout.flush()

class Listen:
    def __init__(self):
        import sherpa_onnx
        f = lambda n: f"{root}/stt/{n}"
        self.r = sherpa_onnx.OfflineRecognizer.from_transducer(encoder=f("encoder.int8.onnx"), decoder=f("decoder.int8.onnx"), joiner=f("joiner.int8.onnx"), tokens=f("tokens.txt"), num_threads=4, model_type="nemo_transducer")
        self.run({"pcm": base64.b64encode(bytes(16000)).decode()})
    def run(self, m):
        s = self.r.create_stream(); s.accept_waveform(16000, np.frombuffer(base64.b64decode(m["pcm"]), np.int16).astype(np.float32) / 32768)
        self.r.decode_stream(s); return {"text": s.result.text.strip()}

class Speak:
    def __init__(self):
        from kokoro_onnx import Kokoro
        self.k = Kokoro(f"{root}/tts/kokoro-v1.0.onnx", f"{root}/tts/voices-v1.0.bin"); self.run({"text": "Hi."})
    def run(self, m):
        a, rate = self.k.create(m["text"], voice=m.get("voice") or "af_heart", speed=m.get("speed") or 1.15)
        return {"pcm": base64.b64encode((np.clip(a, -1, 1) * 32767).astype(np.int16).tobytes()).decode(), "rate": rate}

# Separate threads, so listening stays quick while speech is being made.
queues = {"transcribe": queue.Queue(), "speak": queue.Queue()}
def worker(kind, make):
    try: engine = make(); reply({"ready": kind})
    except Exception as e: reply({"fatal": f"{type(e).__name__}: {e}"}); return
    while True:
        m = queues[kind].get()
        try: reply({"id": m["id"], "ok": engine.run(m)})
        except Exception as e: reply({"id": m["id"], "error": str(e) or type(e).__name__})
threading.Thread(target=worker, args=("transcribe", Listen), daemon=True).start()
threading.Thread(target=worker, args=("speak", Speak), daemon=True).start()

for line in sys.stdin:
    m = json.loads(line)
    if m["op"] == "hush":
        while True:
            try: reply({"id": queues["speak"].get_nowait()["id"], "error": "cancelled"})
            except queue.Empty: break
    else: queues[m["op"]].put(m)
