// The page's side of telling voices apart. The sound never leaves the device and is never saved.
export class Voices {
  constructor() { this.timeline = []; this.startedAt = 0; this.onchange = () => {}; this.onerror = () => {}; }

  load() {
    return (this.loading ??= new Promise((resolve, reject) => {
      this.worker = new Worker(new URL('./voice-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data: m }) => {
        if (m.type === 'ready') resolve();
        else if (m.type === 'timeline') { this.timeline = m.timeline; this.onchange(); }
        else if (m.type === 'finished') { this.timeline = m.timeline; this.finished?.(); }
        else if (m.type === 'error') fail(m.message);
      };
      const fail = (message) => { reject(new Error(message)); this.onerror(); this.finished?.(); };
      this.worker.onerror = (e) => fail(e.message || 'worker failed');
      this.worker.postMessage({ type: 'load' });
    }).catch((e) => { this.loading = null; this.worker?.terminate(); throw e; }));
  }

  async start(max) {
    this.timeline = [];
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
    try {
      this.audio = new AudioContext({ sampleRate: 16000 });
      await this.audio.audioWorklet.addModule(new URL('./capture-worklet.js', import.meta.url));
      const node = new AudioWorkletNode(this.audio, 'capture', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
      const { port1, port2 } = new MessageChannel();
      this.worker.postMessage({ type: 'begin', max, port: port2 }, [port2]);
      node.port.postMessage(port1, [port1]);
      this.audio.createMediaStreamSource(this.stream).connect(node);
      this.startedAt = performance.now();
    } catch (e) { this.release(); throw e; }
  }

  release() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.audio?.close().catch(() => {});
    this.stream = this.audio = null;
  }

  /** Stops the microphone, then waits for the last few seconds to be worked through. */
  async stop() {
    this.release();
    await new Promise((resolve) => {
      this.finished = resolve;
      this.worker.postMessage({ type: 'finish' });
      setTimeout(resolve, 20000);
    });
  }

  static supported() {
    return !/Android|iPhone|iPad/i.test(navigator.userAgent) && navigator.maxTouchPoints < 5 && !!navigator.mediaDevices?.getUserMedia && 'AudioWorkletNode' in window;
  }
}
