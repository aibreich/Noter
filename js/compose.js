// Turns a stream of timed words into the lines on the page.
const GAP = 2.5, ENOUGH = 25, BREATH = 0.7, LONG = 80, MOST = 140;

/** Who was speaking at time t, from the nearest listening window. */
function whoAt(timeline, t) {
  let lo = 0, hi = timeline.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; timeline[mid].t < t ? (lo = mid + 1) : (hi = mid); }
  const a = timeline[lo - 1], b = timeline[lo];
  const near = !a ? b : !b ? a : t - a.t <= b.t - t ? a : b;
  return near ? near.who : null;
}

/**
 * Labels each word, then smooths out flickers too short to be a real change of speaker.
 * fixed: labels already decided, by word number, so lines written a while ago stop moving.
 */
export function label(words, timeline, fixed = []) {
  const who = words.map((w, i) => fixed[i] ?? whoAt(timeline, w.t));
  const runs = [];
  who.forEach((x, i) => { const r = runs.at(-1); r && r.who === x ? r.to++ : runs.push({ who: x, from: i, to: i + 1 }); });
  for (let i = 1; i < runs.length - 1; i++) {
    const r = runs[i], p = runs[i - 1], n = runs[i + 1];
    if (r.to - r.from < 3 && p.who === n.who && fixed[r.from] === undefined && words[r.to - 1].t - words[r.from].t < 1) for (let k = r.from; k < r.to; k++) who[k] = p.who;
  }
  return who;
}

export const tidy = (s) => s.replace(/\bi\b(?=$|[\s',.?!])/g, 'I').replace(/^\p{Ll}/u, (c) => c.toUpperCase());

/**
 * words: [{text, t}]. A word's place in this list never changes, so lines can refer to it.
 * locked: lines the person has edited or reassigned, which are kept exactly as they are.
 */
export function compose(words, timeline, locked = [], fixed = []) {
  const who = timeline ? label(words, timeline, fixed) : words.map(() => null);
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
