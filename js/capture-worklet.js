// Passes microphone samples straight to the voice worker, a tenth of a second at a time.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunk = new Float32Array(1600); this.at = 0;
    this.port.onmessage = (e) => { this.out = e.data; };
  }
  process([input]) {
    const x = input[0];
    if (x && this.out) for (let i = 0; i < x.length; i++) {
      this.chunk[this.at++] = x[i];
      if (this.at === this.chunk.length) { this.out.postMessage(this.chunk.slice()); this.at = 0; }
    }
    return true;
  }
}
registerProcessor('capture', Capture);
