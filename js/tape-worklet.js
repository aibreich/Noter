// A short loop of tape between the microphone and the speech recognizer. While the recognizer is
// restarting the tape keeps recording, and afterwards it plays from where it left off, so nothing said
// in between goes unheard. It catches up by skipping silence. Held in memory only, never saved.
class Tape extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = sampleRate * 40; this.ring = new Float32Array(this.size);
    this.write = 0; this.read = 0; this.playing = false; this.frozen = false;
    this.floor = 0.002; this.hush = 0; this.loud = 0; this.since = 0;
    this.port.onmessage = ({ data: m }) => {
      if (m.playing !== undefined) this.playing = m.playing;
      if (m.frozen) this.frozen = true;
      if (m.seek !== undefined) this.read = Math.max(this.write - this.size + sampleRate, Math.min(this.read, m.seek), 0);
    };
  }
  level(from, n) { let s = 0; for (let i = 0; i < n; i++) { const x = this.ring[(from + i) % this.size]; s += x * x; } return Math.sqrt(s / n); }
  process([input], [output]) {
    const mic = input[0], out = output[0], n = out.length;
    if (mic && !this.frozen) for (let i = 0; i < mic.length; i++) this.ring[this.write++ % this.size] = mic[i];
    if (this.write - this.read > this.size - sampleRate) this.read = this.write - this.size + sampleRate;
    if (this.playing) {
      for (let skips = 0; this.write - this.read >= n; skips++) {
        const l = this.level(this.read, n);
        this.floor = l < this.floor ? l * 0.1 + this.floor * 0.9 : Math.min(this.floor * 1.0005, 0.01);
        const quiet = l < Math.max(this.floor * 2.5, 0.0015);
        this.hush = quiet ? this.hush + n : 0;
        if (!quiet) this.loud += n;
        // More than a quarter second of quiet, and running late: skip ahead through it.
        if (quiet && this.hush > sampleRate * 0.25 && this.write - this.read > sampleRate * 0.2 && skips < 40) { this.read += n; continue; }
        for (let i = 0; i < n; i++) out[i] = this.ring[(this.read + i) % this.size];
        this.read += n;
        break;
      }
    }
    if ((this.since += n) >= sampleRate / 10) { this.port.postMessage({ read: this.read, write: this.write, loud: this.loud, rate: sampleRate }); this.since = 0; this.loud = 0; }
    return true;
  }
}
registerProcessor('tape', Tape);
