import { RATE, features, unit, group, loudness } from './voice-core.js';

// Listens in overlapping 1.5 second windows and keeps a running answer to "who spoke when".
const WINDOW = 1.5 * RATE, STEP = 0.5 * RATE, SLICE = 0.1 * RATE;
const FULL = 160, SQUEEZED = 80; // tidy up similar voiceprints so long sessions stay quick

export class VoiceTracker {
  /** embed(features) must resolve to a voiceprint for one window. */
  constructor(embed, { max = 8 } = {}) {
    this.embed = embed;
    this.max = max;
    this.buffer = new Float32Array(0);
    this.position = 0; // samples already dropped from the front of the buffer
    this.levels = [];
    this.prints = []; // {sum, n, who}
    this.spans = []; // {t, print}
    this.nextWho = 0;
  }

  /** Feed microphone samples. Resolves to true when there is something new to report. */
  async push(pcm) {
    const joined = new Float32Array(this.buffer.length + pcm.length);
    joined.set(this.buffer); joined.set(pcm, this.buffer.length);
    this.buffer = joined;
    let fresh = false;
    while (this.buffer.length >= WINDOW) {
      const win = this.buffer.slice(0, WINDOW), t = (this.position + WINDOW / 2) / RATE;
      this.buffer = this.buffer.slice(STEP); this.position += STEP;
      if (!this.hasSpeech(win)) continue;
      const v = unit(await this.embed(features(win)));
      this.prints.push({ sum: v, n: 1, who: null });
      this.spans.push({ t, print: this.prints.at(-1) });
      fresh = true;
    }
    if (fresh) this.regroup();
    return fresh;
  }

  hasSpeech(win) {
    const now = [];
    for (let i = 0; i + SLICE <= win.length; i += SLICE) now.push(loudness(win.subarray(i, i + SLICE)));
    this.levels.push(...now.slice(0, STEP / SLICE));
    if (this.levels.length > 600) this.levels.splice(0, this.levels.length - 600); // last minute
    const quiet = [...this.levels].sort((a, b) => a - b)[Math.floor(this.levels.length / 10)];
    const bar = Math.max(Math.min(quiet * 2, 0.02), 0.002);
    return now.filter((x) => x > bar).length >= now.length / 2;
  }

  regroup() {
    if (this.prints.length > FULL) this.squeeze();
    const labels = group(this.prints, { max: this.max });
    // Keep everyone's label the same from one pass to the next, by matching on shared speech.
    const votes = new Map();
    this.prints.forEach((p, i) => {
      if (p.who === null) return;
      const key = labels[i] + ':' + p.who;
      votes.set(key, (votes.get(key) || 0) + p.n);
    });
    const name = new Map(), taken = new Set();
    for (const [key] of [...votes].sort((a, b) => b[1] - a[1])) {
      const [label, who] = key.split(':').map(Number);
      if (!name.has(label) && !taken.has(who)) { name.set(label, who); taken.add(who); }
    }
    this.prints.forEach((p, i) => {
      if (!name.has(labels[i])) name.set(labels[i], this.nextWho++);
      p.who = name.get(labels[i]);
    });
  }

  squeeze() {
    while (this.prints.length > SQUEEZED) {
      // Join each voiceprint to its closest neighbour within the same person.
      const joined = new Map(), left = [];
      let need = this.prints.length - SQUEEZED;
      const pairs = [];
      for (let i = 0; i < this.prints.length; i++) for (let j = i + 1; j < this.prints.length; j++) {
        const a = this.prints[i], b = this.prints[j];
        if (a.who !== b.who) continue;
        let s = 0; for (let d = 0; d < a.sum.length; d++) s += a.sum[d] * b.sum[d];
        pairs.push([s / (a.n * b.n), a, b]);
      }
      if (!pairs.length) return;
      for (const [, a, b] of pairs.sort((x, y) => y[0] - x[0])) {
        if (!need) break;
        if (joined.has(a) || joined.has(b)) continue;
        const both = { sum: a.sum.map((x, d) => x + b.sum[d]), n: a.n + b.n, who: a.who };
        joined.set(a, both); joined.set(b, both); left.push(both); need--;
      }
      this.prints = [...this.prints.filter((p) => !joined.has(p)), ...left];
      for (const s of this.spans) if (joined.has(s.print)) s.print = joined.get(s.print);
    }
  }

  timeline() { return this.spans.map((s) => ({ t: s.t, who: s.print.who })); }
}
