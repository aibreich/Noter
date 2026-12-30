// The page's side of the tape. See tape-worklet.js.
export class Tape {
  constructor() { this.delay = 0; this.spoken = 0; this.marks = []; }

  async open(stream) {
    this.audio = new AudioContext({ sampleRate: 16000 });
    await this.audio.audioWorklet.addModule(new URL('./tape-worklet.js', import.meta.url));
    this.node = new AudioWorkletNode(this.audio, 'tape', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
    this.node.port.onmessage = ({ data: m }) => {
      this.delay = ((m.write - m.read) / m.rate) * 1000;
      this.spoken += (m.loud / m.rate) * 1000;
      this.marks.push([performance.now(), m.read]); if (this.marks.length > 400) this.marks.shift();
    };
    const out = this.audio.createMediaStreamDestination();
    this.audio.createMediaStreamSource(stream).connect(this.node).connect(out);
    this.track = out.stream.getAudioTracks()[0];
    return this;
  }
  play() { this.node.port.postMessage({ playing: true }); }
  hold() { this.node.port.postMessage({ playing: false }); }
  /** Goes back to what was playing at a moment in time. */
  rewind(when) { const m = this.marks.find(([t]) => t >= when); if (m) this.node.port.postMessage({ seek: m[1] }); }
  /** Stops recording but keeps playing what's left. */
  freeze() { this.node.port.postMessage({ frozen: true }); }
  close() { this.track?.stop(); this.audio?.close().catch(() => {}); }

  /** Desktop Chrome and Edge 135 or later can listen to a track instead of the microphone. */
  static supported() {
    const ua = navigator.userAgent, v = Number(/Chrom(?:e|ium)\/(\d+)/.exec(ua)?.[1]);
    return v >= 135 && !/Android|iPhone|iPad/i.test(ua) && 'AudioWorkletNode' in window && !!navigator.mediaDevices?.getUserMedia;
  }
}
