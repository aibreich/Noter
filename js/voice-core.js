// Turns speech into log-mel features, groups voices, and decides who was speaking when.
// Pure functions with no browser dependencies, so the same code runs in the worker and in tests.
export const RATE = 16000;
const WIN = 400, HOP = 160, NFFT = 512, MELS = 80;

const hamming = Float32Array.from({ length: WIN }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (WIN - 1)));
const mel = (f) => 1127 * Math.log(1 + f / 700);
const bank = (() => {
  const lo = mel(20), hi = mel(RATE / 2), step = (hi - lo) / (MELS + 1);
  return Array.from({ length: MELS }, (_, m) => {
    const l = lo + m * step, c = l + step, r = c + step, w = [];
    for (let k = 0; k < NFFT / 2; k++) {
      const x = mel((k * RATE) / NFFT);
      if (x > l && x < r) w.push([k, x <= c ? (x - l) / step : (r - x) / step]);
    }
    return w;
  });
})();
const cosT = new Float64Array(NFFT / 2), sinT = new Float64Array(NFFT / 2);
for (let i = 0; i < NFFT / 2; i++) {
  cosT[i] = Math.cos((2 * Math.PI * i) / NFFT);
  sinT[i] = Math.sin((2 * Math.PI * i) / NFFT);
}
function fft(re, im) {
  for (let i = 1, j = 0; i < NFFT; i++) {
    let bit = NFFT >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const a = re[i]; re[i] = re[j]; re[j] = a; }
  }
  for (let len = 2; len <= NFFT; len <<= 1) {
    const half = len >> 1, stride = NFFT / len;
    for (let i = 0; i < NFFT; i += len)
      for (let k = 0; k < half; k++) {
        const c = cosT[k * stride], s = sinT[k * stride], a = i + k, b = a + half;
        const xr = re[b] * c + im[b] * s, xi = im[b] * c - re[b] * s;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
  }
}

/** 80-band log-mel features with the mean removed, matching the voice model's training setup. */
export function features(pcm) {
  const T = Math.max(0, 1 + Math.floor((pcm.length - WIN) / HOP));
  const out = new Float32Array(T * MELS), mean = new Float64Array(MELS);
  const re = new Float64Array(NFFT), im = new Float64Array(NFFT);
  for (let t = 0; t < T; t++) {
    let dc = 0;
    for (let i = 0; i < WIN; i++) dc += pcm[t * HOP + i];
    dc /= WIN;
    re.fill(0); im.fill(0);
    for (let i = 0; i < WIN; i++) {
      const x = pcm[t * HOP + i] - dc, p = i ? pcm[t * HOP + i - 1] - dc : x;
      re[i] = (x - 0.97 * p) * 32768 * hamming[i];
    }
    fft(re, im);
    for (let m = 0; m < MELS; m++) {
      let e = 0;
      for (const [k, w] of bank[m]) e += w * (re[k] * re[k] + im[k] * im[k]);
      const v = Math.log(Math.max(e, 1.1920929e-7));
      out[t * MELS + m] = v; mean[m] += v;
    }
  }
  for (let t = 0; t < T; t++) for (let m = 0; m < MELS; m++) out[t * MELS + m] -= mean[m] / T;
  return { data: out, dims: [1, T, MELS] };
}

export const unit = (v) => {
  let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
  return Float32Array.from(v, (x) => x / n);
};
export const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
export const loudness = (pcm) => { let s = 0; for (const x of pcm) s += x * x; return Math.sqrt(s / (pcm.length || 1)); };

/**
 * Sorts voiceprints into people. Each item is {sum, n}: the total of n voiceprints.
 * Average linkage, except that groups too small to be a person never use up a place:
 * they are folded into whoever they sound most like at the end.
 * max = the most people there can be.
 */
export function group(items, { threshold = 0.3, small = 4, max = 8 } = {}) {
  const g = items.map((x, i) => ({ sum: Float32Array.from(x.sum), n: x.n, ids: [i] }));
  const like = (a, b) => dot(a.sum, b.sum) / (a.n * b.n);
  const sims = g.map((a, i) => g.map((b, j) => (i === j ? -2 : like(a, b))));
  const alive = new Set(g.keys());
  const merge = (i, j) => {
    const a = g[i], b = g[j];
    for (const k of alive) if (k !== i && k !== j) sims[i][k] = sims[k][i] = (sims[i][k] * a.n + sims[j][k] * b.n) / (a.n + b.n);
    for (let d = 0; d < a.sum.length; d++) a.sum[d] += b.sum[d];
    a.n += b.n; a.ids.push(...b.ids); alive.delete(j);
  };
  const big = () => [...alive].filter((i) => g[i].n >= small);
  while (alive.size > 1) {
    let best = -2, bi = -1, bj = -1;
    for (const i of alive) for (const j of alive) if (j > i && sims[i][j] > best) { best = sims[i][j]; bi = i; bj = j; }
    if (best < threshold && big().length <= max) break;
    merge(bi, bj);
  }
  const keep = big();
  if (keep.length) for (const i of [...alive]) if (!keep.includes(i)) merge(keep.reduce((a, b) => (sims[i][b] > sims[i][a] ? b : a)), i);
  const labels = new Array(items.length);
  [...alive].map((i) => g[i].ids).sort((a, b) => Math.min(...a) - Math.min(...b)).forEach((ids, l) => ids.forEach((i) => (labels[i] = l)));
  return labels;
}
