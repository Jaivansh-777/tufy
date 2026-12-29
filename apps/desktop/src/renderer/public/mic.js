// Turns microphone audio into 16 kHz, 16-bit frames of 32 ms with their loudness.
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Int16Array(512); this.n = 0; this.sum = 0; this.pos = 0; this.step = sampleRate / 16000; this.acc = 0; this.cnt = 0; }
  process([input]) {
    const ch = input[0]; if (!ch) return true;
    for (const v of ch) {
      this.acc += v; this.cnt++; this.pos++; if (this.pos < this.step) continue; this.pos -= this.step; const s = this.acc / this.cnt; this.acc = 0; this.cnt = 0;
      this.sum += s * s; this.buf[this.n++] = Math.max(-1, Math.min(1, s)) * 32767;
      if (this.n === 512) { const f = this.buf; this.port.postMessage({ pcm: f.buffer, rms: Math.sqrt(this.sum / 512) }, [f.buffer]); this.buf = new Int16Array(512); this.n = 0; this.sum = 0; }
    }
    return true;
  }
}
registerProcessor('mic', Mic);
