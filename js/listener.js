// Keeps the browser's speech recognition running for as long as the person wants, and never drops words:
// whatever was still being guessed at when recognition stops or restarts is kept.
const LAG = 500; // speech shows up on screen roughly this long after it is said
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']);
export const splitWords = (s) => s.trim().split(/\s+/).filter(Boolean);

export class Listener {
  /** on: { partial(text), words([{text, at}]), state('listening'|'reconnecting'|'offline'), fatal(code) } */
  constructor({ lang, on, Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition, now = () => performance.now(), android = /Android/i.test(globalThis.navigator?.userAgent || '') }) {
    Object.assign(this, { lang, on, Recognition, now, android, wanted: false, fails: 0 });
  }

  start() { this.wanted = true; this.lastWordAt = this.now(); this.spawn(); }

  spawn() {
    const rec = (this.rec = new this.Recognition());
    rec.lang = this.lang;
    rec.interimResults = true;
    rec.continuous = !this.android; // Android repeats earlier results in continuous mode
    if ('unspokenPunctuation' in rec) rec.unspokenPunctuation = true;
    const live = () => this.rec === rec;
    let done = 0, seen = new Map(), partial = '', heard = false, reason = '';

    rec.onstart = () => live() && this.on.state('listening');
    rec.onresult = (e) => {
      if (!live()) return;
      heard = true; this.fails = 0;
      partial = '';
      for (let i = done; i < e.results.length; i++) {
        const text = e.results[i][0].transcript, words = splitWords(text), at = this.now() - LAG;
        const times = seen.get(i) || [];
        while (times.length < words.length) times.push(at);
        seen.set(i, times);
        if (e.results[i].isFinal && i === done) { this.commit(words, times); seen.delete(i); done++; }
        else partial += (partial ? ' ' : '') + text.trim();
      }
      this.pendingTimes = [...seen.values()].flat();
      this.on.partial(partial);
    };
    rec.onerror = (e) => { if (live()) reason = e.error; };
    rec.onend = () => {
      if (!live()) return;
      if (partial) { const w = splitWords(partial); this.commit(w, this.pendingTimes || []); partial = ''; this.on.partial(''); }
      this.rec = null;
      if (FATAL.has(reason)) { this.wanted = false; this.on.fatal(reason); }
      if (!this.wanted) { this.ended?.(); return; }
      // Ending after silence is normal, so start again at once. Only wait if it keeps failing.
      this.fails = heard || reason === 'no-speech' ? 0 : this.fails + 1;
      if (this.fails > 1) this.on.state(reason === 'network' ? 'offline' : 'reconnecting');
      this.timer = setTimeout(() => this.wanted && this.spawn(), this.fails ? Math.min(250 * 2 ** (this.fails - 1), 5000) : 0);
    };
    try { rec.start(); } catch { reason = 'start'; rec.onend(); }
  }

  commit(words, times) {
    if (!words.length) return;
    // The final wording can have more or fewer words than the guesses did, so stretch the times to fit.
    const n = times.length, end = this.now() - LAG;
    const out = words.map((text, i) => ({ text, at: n ? times[Math.min(n - 1, Math.round((i * (n - 1)) / Math.max(1, words.length - 1)))] : end }));
    // Words that all arrived together are spread back over the time they took to say.
    for (let i = 0; i < out.length; ) {
      let j = i; while (j < out.length && out[j].at === out[i].at) j++;
      const from = i ? out[i - 1].at : Math.max(this.lastWordAt, out[i].at - (j - i) * 330), to = out[i].at;
      for (let k = i; k < j; k++) out[k].at = from + ((to - from) * (k - i + 1)) / (j - i);
      i = j;
    }
    this.lastWordAt = out.at(-1).at;
    this.on.words(out);
  }

  /** Resolves once the last words are in. */
  stop() {
    this.wanted = false;
    clearTimeout(this.timer);
    if (!this.rec) return Promise.resolve();
    const rec = this.rec;
    return new Promise((resolve) => {
      this.ended = resolve;
      try { rec.stop(); } catch { rec.onend(); }
      setTimeout(() => { if (this.rec === rec) { rec.onend(); try { rec.abort(); } catch { /* already gone */ } } }, 3000);
    });
  }

  static supported() { return !!(globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition); }
}
