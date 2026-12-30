import { RATE, features, unit, dot, group, loudness } from './voice-core.js';

// Works out who spoke when. Once a second, a "turns" model marks where the voice changes in the last ten seconds.
// Speech is cut into short pieces at those changes and at pauses, so a piece holds one voice. Each piece gets a
// voiceprint, the voiceprints are sorted into people, and then every piece goes to the person it sounds most like.
const WINDOW = 10 * RATE, HOP = RATE, FRAME = 270, FIRST = 495; // the turns model gives an answer every 270 samples
const TICK = 1600; // everything else is counted in tenths of a second
const PIECE = 15, SHORTEST = 3, ENOUGH = 5; // the usual piece, the least that has a voiceprint, and the least to judge people by
const SETTLE = 40, KEEP = 100; // pieces older than 4 seconds stop changing; sound is kept for 10
const SMALL = 2; // seconds of speech it takes to be a person
const FULL = 160, SQUEEZED = 80; // tidy up similar voiceprints so long sessions stay quick
const ALONE = [null, 0, 1, 2, null, null, null]; // which voice is speaking by itself, for each of the model's seven answers

export class VoiceTracker {
  /** segment(samples) resolves to seven scores per frame; embed(features) to a voiceprint. */
  constructor({ segment, embed }, { max = 8 } = {}) {
    Object.assign(this, { segment, embed, max });
    this.sound = new Float32Array(WINDOW); // the last ten seconds
    this.heard = 0; // samples so far
    this.next = HOP;
    this.waiting = []; this.queued = 0;
    this.levels = []; this.floor = []; // loudness of each tick, and of the last minute
    this.looks = []; this.speech = []; this.changes = []; // for each tick: times looked at, and how many of those heard speech or a new voice
    this.pieces = []; // settled: {a, b, print, who}, from tick a up to tick b
    this.recent = []; // still changing
    this.settled = 0;
    this.known = new Map(); // voiceprints of recent pieces
    this.prints = []; // {sum, n, who}
    this.nextWho = 0;
  }

  /** Feed microphone samples. Resolves to true when there is something new to report. */
  async push(pcm) {
    this.waiting.push(pcm); this.queued += pcm.length;
    let fresh = false;
    while (this.heard + this.queued >= this.next) {
      await this.look(this.next - this.heard); fresh = true;
      // When running late, look less often. Each look covers ten seconds, so nothing is skipped.
      this.next = this.heard + HOP * Math.max(1, Math.min(4, Math.floor(this.queued / HOP)));
    }
    return fresh;
  }
  /** Catches what's left at the end, and goes over everything once more. */
  async finish() {
    const left = Math.floor(this.queued / TICK) * TICK;
    if (left) await this.look(left);
    await this.sort(true);
  }

  take(n) {
    this.sound.copyWithin(0, n);
    let at = WINDOW - n; this.heard += n; this.queued -= n;
    while (n) {
      const p = this.waiting[0], k = Math.min(n, p.length);
      this.sound.set(p.subarray(0, k), at); at += k; n -= k;
      if (k === p.length) this.waiting.shift(); else this.waiting[0] = p.subarray(k);
    }
  }
  slice(a, b) { const from = this.heard - WINDOW; return this.sound.subarray(a * TICK - from, b * TICK - from); }

  async look(n) {
    const before = this.heard / TICK;
    this.take(n);
    const now = this.heard / TICK;
    for (let t = before; t < now; t++) { this.levels[t] = loudness(this.slice(t, t + 1)); this.floor.push(this.levels[t]); }
    if (this.floor.length > 600) this.floor.splice(0, this.floor.length - 600);
    const scores = await this.segment(this.sound.slice()), frames = scores.length / 7, start = now - KEEP;
    let last = null;
    for (let t = Math.max(0, start); t < now; t++) {
      const count = new Array(7).fill(0), from = Math.max(0, Math.round(((t - start) * TICK - FIRST) / FRAME));
      for (let f = from; f < Math.min(frames, from + 6); f++) { let b = 0; for (let c = 1; c < 7; c++) if (scores[f * 7 + c] > scores[f * 7 + b]) b = c; count[b]++; }
      const best = count.indexOf(Math.max(...count)), voice = ALONE[best];
      this.looks[t] = (this.looks[t] || 0) + 1;
      if (best) this.speech[t] = (this.speech[t] || 0) + 1;
      if (voice === null) continue;
      if (last && last.voice !== voice) { const m = Math.round((last.t + 1 + t) / 2); this.changes[m] = (this.changes[m] || 0) + 1; }
      last = { voice, t };
    }
    await this.sort();
  }

  /** Cuts everything that hasn't settled into pieces that each hold one voice. */
  cut(now) {
    const quiet = [...this.floor].sort((a, b) => a - b)[Math.floor(this.floor.length / 10)] ?? 0, bar = Math.max(Math.min(quiet * 2, 0.02), 0.002);
    const runs = []; let run = null;
    for (let t = this.settled; t < now; t++) {
      const c = (d) => this.changes[t + d] || 0;
      const turn = c(0) && c(0) >= Math.max(c(-1), c(1)) && c(-1) + c(0) + c(1) >= this.looks[t] / 2;
      if ((this.speech[t] || 0) < this.looks[t] / 2 && this.levels[t] <= bar) { run = null; continue; }
      if (!run || turn) runs.push((run = { a: t, b: t }));
      run.b = t + 1;
    }
    return runs.flatMap(({ a, b }) => {
      const n = Math.max(1, Math.round((b - a) / PIECE)), at = (k) => Math.round(a + ((b - a) * k) / n);
      return Array.from({ length: n }, (_, k) => ({ a: at(k), b: at(k + 1), print: null, who: null }));
    });
  }

  async sort(end = false) {
    const now = this.heard / TICK, known = new Map(), before = this.recent;
    this.recent = this.cut(now);
    for (const p of this.recent) {
      const key = p.a + ':' + p.b, was = this.known.get(key);
      if (was) Object.assign(p, was);
      else if (p.b - p.a >= SHORTEST && p.a >= now - KEEP) p.print = unit(await this.embed(features(this.slice(p.a, p.b))));
      if (p.who === null) { // cut differently from last time, so carry the name over from whatever it covers
        let most = 0;
        for (const o of before) { const both = Math.min(o.b, p.b) - Math.max(o.a, p.a); if (both > most) { most = both; p.who = o.who; } }
      }
      known.set(key, p);
    }
    this.known = known;
    const items = [...this.prints], from = items.length, judged = this.recent.filter((p) => p.print && p.b - p.a >= ENOUGH);
    for (const p of judged) { const n = (p.b - p.a) / 10; items.push({ sum: p.print.map((x) => x * n), n, who: p.who }); }
    if (items.length) this.name(items);
    const done = end ? Infinity : now - SETTLE;
    while (this.recent.length > (end ? 0 : 1) && this.recent[0].b <= done) {
      const p = this.recent.shift(); this.pieces.push(p); this.settled = p.b;
      const i = judged.indexOf(p); if (i >= 0) this.prints.push(items[from + i]);
    }
    if (this.prints.length > FULL) this.squeeze();
  }

  /** Sorts voiceprints into people, then gives each piece to whoever it sounds most like. */
  name(items) {
    const labels = group(items, { max: this.max, small: SMALL });
    // Keep everyone's label the same from one pass to the next, by matching on shared speech.
    // When someone new is told apart from a person, the name stays with whoever had it first.
    const votes = new Map(), had = new Set();
    items.forEach((p, i) => {
      if (p.who === null) return;
      const key = labels[i] + ':' + p.who; votes.set(key, (votes.get(key) || 0) + p.n + (had.has(p.who) ? 0 : 5)); had.add(p.who);
    });
    const name = new Map(), taken = new Set();
    for (const [key] of [...votes].sort((a, b) => b[1] - a[1])) {
      const [label, who] = key.split(':').map(Number);
      if (!name.has(label) && !taken.has(who)) { name.set(label, who); taken.add(who); }
    }
    const people = new Map();
    items.forEach((p, i) => {
      if (!name.has(labels[i])) name.set(labels[i], this.nextWho++);
      p.who = name.get(labels[i]);
      const sum = people.get(p.who) || new Float32Array(p.sum.length);
      p.sum.forEach((x, d) => (sum[d] += x)); people.set(p.who, sum);
    });
    const voices = [...people].map(([who, sum]) => [who, unit(sum)]), all = [...this.pieces, ...this.recent];
    for (const p of all) if (p.print) { let best = -2; for (const [who, v] of voices) { const s = dot(v, p.print); if (s > best) { best = s; p.who = who; } } }
    // Too short to have a voiceprint: go with the closest piece on either side.
    all.forEach((p, i) => {
      if (p.print) return;
      const l = all[i - 1], r = all[i + 1];
      p.who = (l && (!r || p.a - l.b <= r.a - p.b) ? l : r)?.who ?? null;
    });
  }

  squeeze() {
    while (this.prints.length > SQUEEZED) {
      // Join each voiceprint to its closest neighbour within the same person.
      const joined = new Set(), left = [], pairs = [];
      let need = this.prints.length - SQUEEZED;
      for (let i = 0; i < this.prints.length; i++) for (let j = i + 1; j < this.prints.length; j++) {
        const a = this.prints[i], b = this.prints[j];
        if (a.who === b.who) pairs.push([dot(a.sum, b.sum) / (a.n * b.n), a, b]);
      }
      if (!pairs.length) return;
      for (const [, a, b] of pairs.sort((x, y) => y[0] - x[0])) {
        if (!need) break;
        if (joined.has(a) || joined.has(b)) continue;
        joined.add(a).add(b); left.push({ sum: a.sum.map((x, d) => x + b.sum[d]), n: a.n + b.n, who: a.who }); need--;
      }
      this.prints = [...this.prints.filter((p) => !joined.has(p)), ...left];
    }
  }

  /** Stretches of speech, in order: {from, to, who}, in seconds. */
  timeline() {
    const out = [];
    for (const p of [...this.pieces, ...this.recent]) {
      if (p.who === null) continue;
      const last = out.at(-1), from = p.a / 10, to = p.b / 10;
      if (last && last.who === p.who && from - last.to < 0.05) last.to = to; else out.push({ from, to, who: p.who });
    }
    return out;
  }
}
