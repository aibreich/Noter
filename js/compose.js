// Turns a stream of timed words into the lines on the page.
const GAP = 2.5, ENOUGH = 25, BREATH = 0.7, LONG = 80, MOST = 140;

const EARLY = 1, LATE = 2.5; // how many seconds a word's time can be out by, either way
const USUAL = 0.55; // seconds between a word being said and turning up, before there is anything to measure

/** How far a time is from the closest stretch of speech. */
function gapTo(t, turns) {
  let best = Infinity;
  for (const x of turns) {
    best = Math.min(best, t < x.from ? x.from - t : t > x.to ? t - x.to : 0);
    if (!best || x.from - t > best) break;
  }
  return best;
}

/**
 * Words turn up a little after they were said, and how long after depends on the browser and the connection.
 * This finds the delay that makes words land on speech rather than on the pauses between.
 */
export function delayOf(words, timeline, usual = USUAL) {
  const some = words.slice(-300), since = some[0]?.t - 4, turns = timeline.filter((x) => x.to > since);
  let best = usual, least = Infinity;
  if (turns.length) for (let d = 0; d <= 2; d += 0.05) {
    let miss = 2.5 * Math.abs(d - usual); // it takes several words to argue for a new answer
    for (const w of some) miss += Math.min(0.5, gapTo(w.t - d, turns));
    if (miss < least) { least = miss; best = d; }
  }
  return best;
}

/**
 * Decides who said each word. Word times are only rough, so near a change of voice they aren't enough. This lays
 * the words over the stretches of speech, in order, so that each word lands close to when it was heard and each
 * stretch gets about as many letters as there was time to say.
 * timeline: [{from, to, who}] in order. delay: from delayOf.
 * fixed: labels already decided, by word number, so lines written a while ago stop moving.
 */
export function label(words, timeline, fixed = [], delay = 0) {
  const who = words.map((_, i) => fixed[i] ?? null), first = fixed.length, n = words.length;
  if (!timeline.length || first >= n) return who;
  const at = words.map((w) => w.t - delay), size = words.map((w) => w.text.replace(/\s/g, '').length + 1);
  const turns = timeline.filter((x) => x.to >= at[first] - LATE);
  if (!turns.length) return who.fill(timeline.at(-1).who, first);
  const pace = Math.min(22, Math.max(9, size.slice(first).reduce((a, b) => a + b, 0) / turns.reduce((s, x) => s + x.to - x.from, 0)));
  // cost[i] = the best way to place words first to i-1 in the stretches so far. began[j][i] = where stretch j started.
  let cost = new Float64Array(n + 1).fill(Infinity), low = first; cost[first] = 0;
  const began = [];
  for (const x of turns) {
    const next = new Float64Array(n + 1).fill(Infinity), start = new Int32Array(n + 1), room = (x.to - x.from) * pace;
    const uneven = (letters) => (0.4 * Math.abs(letters - room)) / pace;
    while (low < n && at[low] < x.from - 8 && cost[low + 1] < Infinity) low++;
    for (let k = low; k <= n; k++) {
      if (cost[k] === Infinity) continue;
      let c = cost[k], letters = 0;
      if (c + uneven(0) < next[k]) { next[k] = c + uneven(0); start[k] = k; }
      for (let i = k; i < n && at[i] >= x.from - EARLY - 50 && at[i] <= x.to + 50; i++) {
        if (at[i] < x.from - EARLY && turns[0] !== x) break;
        if (at[i] > x.to + LATE && letters > room * 3 + 40) break;
        c += at[i] < x.from ? (x.from - at[i]) * 3 : at[i] <= x.to ? 0 : at[i] > x.to + LATE ? 50 : (at[i] - x.to) * 0.5;
        letters += size[i];
        if (c + uneven(letters) < next[i + 1]) { next[i + 1] = c + uneven(letters); start[i + 1] = k; }
      }
    }
    began.push(start); cost = next;
  }
  let end = n; while (end > first && cost[end] === Infinity) end--;
  who.fill(turns.at(-1).who, end);
  for (let j = turns.length - 1; j >= 0; j--) { const k = began[j][end]; who.fill(turns[j].who, k, end); end = k; }
  return who;
}

export const tidy = (s) => s.replace(/\bi\b(?=$|[\s',.?!])/g, 'I').replace(/^\p{Ll}/u, (c) => c.toUpperCase());

/**
 * words: [{text, t}]. A word's place in this list never changes, so lines can refer to it.
 * locked: lines the person has edited or reassigned, which are kept exactly as they are.
 */
export function compose(words, timeline, locked = [], fixed = [], delay = 0) {
  const who = timeline ? label(words, timeline, fixed, delay) : words.map(() => null);
  const held = [...locked].sort((a, b) => a.from - b.from);
  const lines = [];
  let open = null, h = 0;
  for (let i = 0; i < words.length; i++) {
    while (h < held.length && held[h].to <= i) h++;
    if (h < held.length && i >= held[h].from) { lines.push(held[h]); i = held[h].to - 1; open = null; continue; }
    const w = words[i], prev = words[i - 1];
    const n = open ? open.to - open.from : 0, gap = prev ? w.t - prev.t : 0;
    const fresh = !open || who[i] !== open.who || (n >= ENOUGH && gap > GAP) || (n >= LONG && gap > BREATH) || n >= MOST;
    if (fresh) lines.push((open = { from: i, to: i, t: w.t, who: who[i], parts: [] }));
    open.parts.push(w.text); open.to = i + 1;
  }
  return lines.map((l) => (l.parts ? { from: l.from, to: l.to, t: l.t, who: l.who, text: tidy(l.parts.filter(Boolean).join(' ')) } : l));
}
