// Browsers revise, shorten and sometimes silently drop their guesses. This keeps the best understanding of
// what was said, and decides which words are steady enough to write down.
//
// A "slot" is one written position on the page. Once a slot is written it is never taken away:
// a later correction can change the word in it, but the line can't shrink back or jump.
const LAG = 500; // speech shows up as a guess roughly this long after it is said
const STEADY = 1700, AFTER = 3, SURE = 2800; // hold still this long with words after it, or this long at the end, to be written

export const splitWords = (s) => s.trim().split(/\s+/).filter(Boolean);
const bare = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || s;

function closeness(a, b) { // 1 = the same letters, 0 = nothing in common
  if (a === b) return 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return 1 - row[b.length] / Math.max(a.length, b.length, 1);
}

/** Pairs up words that are the same, or nearly, in both lists, keeping their order. */
function pairUp(old, now) {
  const n = old.length, m = now.length, score = Array.from({ length: n + 1 }, () => new Float32Array(m + 1));
  const like = (i, j) => { const a = bare(old[i].text), b = bare(now[j].text); if (a === b) return 1; const c = Math.min(a.length, b.length) > 3 ? closeness(a, b) : 0; return c >= 0.6 ? c * 0.8 : 0; };
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    const s = like(i, j);
    score[i][j] = Math.max(score[i + 1][j], score[i][j + 1], s ? s + score[i + 1][j + 1] : 0);
  }
  const pairs = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    const s = like(i, j);
    if (s && score[i][j] <= s + score[i + 1][j + 1] + 1e-4) pairs.push([i++, j++]);
    else if (score[i + 1][j] >= score[i][j + 1]) i++; else j++;
  }
  return pairs;
}

export class Hearing {
  constructor(start = 0) { this.delay = 0; this.tail = []; this.repeat = null; this.slots = []; this.written = 0; this.lastAt = start; this.changed = false; }

  /** The browser's latest view of everything not yet settled: words it calls final, then words it is still guessing. */
  update(final, guess, now) {
    let said = [...final.map((text) => ({ text, final: true })), ...guess.map((text) => ({ text }))];
    if (this.repeat) { // after a rewind, the first few words may be ones we already have
      const old = this.repeat, first = said.map((w) => bare(w.text));
      let k = Math.min(old.length, first.length);
      while (k && !(old.slice(-k).every((w, n) => w === first[n]) && (k > 1 || first[0].length > 3))) k--;
      said = said.slice(k);
      if (final.length) this.repeat = null;
    }
    const old = this.slots, out = [];
    let i = 0, j = 0;
    for (const [a, b] of [...pairUp(old, said), [old.length, said.length]]) {
      this.gap(old.slice(i, a), said.slice(j, b), a === old.length, now, final.length > 0 && !guess.length, out, said[b]?.final, old[a]?.at);
      if (a < old.length) { this.set(old[a], said[b].text, now); old[a].final = said[b].final; out.push(old[a]); }
      i = a + 1; j = b + 1;
    }
    this.slots = out;
    // Everything up to the last final word is settled, including words the final version left out but we heard.
    const last = out.findLastIndex((s) => s.final);
    for (let k = 0; k <= last; k++) out[k].final = true;
  }

  /** Words between two matches: heard before (o) and heard now (x). */
  gap(o, x, atEnd, now, closing, out, settled, next = 0) {
    const wrote = o.some((s) => s.written);
    if (!o.length) return this.add(x, now, out);
    if (!x.length) {
      // A phrase that ends a word or two shorter is a correction. Anything longer was dropped, so keep it.
      // So was anything followed by a real pause, because a correction doesn't wait.
      if (o.length >= (closing || !atEnd ? 3 : 1) || (wrote && next - o.at(-1).at > 1000)) out.push(...o);
      else for (const s of o) if (s.written) { if (settled) this.set(s, '', now); out.push(s); } // the final version left it out
      return;
    }
    // The final version knows best, unless it is so short that words must have been dropped.
    const sure = x.every((w) => w.final) && x.length >= o.length * 0.6;
    const same = sure || closeness(o.map((s) => bare(s.text)).join(''), x.map((w) => bare(w.text)).join('')) >= 0.4;
    if (!same && (wrote || o.length >= 4)) { out.push(...o); this.add(x, now, out); return; }
    if (!wrote) { this.add(x, now, out, o[0].at); return; }
    // Correct words that are already written without changing how many places they take up.
    const kept = o.filter((s) => s.written);
    kept.forEach((s, k) => {
      const part = x.slice(Math.round((k * x.length) / kept.length), Math.round(((k + 1) * x.length) / kept.length));
      this.set(s, part.map((w) => w.text).join(' '), now); s.final = part.some((w) => w.final); out.push(s);
    });
  }

  add(words, now, out, from) {
    const end = Math.max(now - LAG - this.delay, this.lastAt), n = words.length;
    const start = from ?? Math.max(out.at(-1)?.at ?? this.lastAt, end - n * 330);
    words.forEach((w, k) => out.push({ text: w.text, final: w.final, at: start + ((end - start) * (k + 1)) / n, since: now }));
  }
  set(slot, text, now) {
    if (slot.text === text) return;
    if (bare(slot.text) !== bare(text)) slot.since = now;
    slot.text = text; if (slot.written) this.changed = true;
  }

  /** Returns the words to write from slot number `from` on, or null if there's nothing new. */
  write(now, all = false) {
    let n = 0;
    while (n < this.slots.length) {
      const s = this.slots[n], held = now - s.since;
      if (!(all || s.final || s.written || held >= SURE || (held >= STEADY && n < this.slots.length - AFTER))) break;
      n++;
    }
    const fresh = this.slots.slice(0, n).some((s) => !s.written);
    const news = fresh || this.changed;
    this.changed = false;
    const ready = this.slots.slice(0, n).map((s) => { s.written = true; return { text: s.text, at: s.at }; }), from = this.written;
    // Settled words can't change any more, so let go of them.
    let done = 0; while (done < n && (all || this.slots[done].final)) done++;
    if (done) { this.lastAt = this.slots[done - 1].at; this.tail = [...this.tail, ...this.slots.slice(0, done).flatMap((s) => splitWords(s.text).map(bare))].slice(-8); }
    this.slots.splice(0, done); this.written += done;
    return news ? { from, words: ready } : null;
  }
  /** The sound is about to be replayed from a little earlier. */
  rewound() { this.repeat = this.tail; }
  get waiting() { return this.slots.filter((s) => !s.written).length; }
}
