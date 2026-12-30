// Keeps the browser's speech recognition running for as long as the person wants. It only listens:
// Hearing works out what was said, and the page is told what to write a moment later.
import { Hearing, splitWords } from './hearing.js';
export { splitWords };

const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']);
const STUCK = 5000; // a guess left hanging this long means the browser has stalled
const LONG = 45, BREATH = 700; // after this many unsettled words, start fresh at the next short pause
const SILENT = 20000; // no news at all: probably silence, but a fresh start costs little and rescues a dead session
const TRACE = 4000;

export class Listener {
  /** on: { write(from, [{text, at}]), hearing(bool), state('listening'|'reconnecting'|'offline'), fatal(code) } */
  constructor({ lang, on, Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition, now = () => performance.now(), android = /Android/i.test(globalThis.navigator?.userAgent || '') }) {
    Object.assign(this, { lang, on, Recognition, now, android, wanted: false, fails: 0, trace: [] });
  }

  start() {
    this.wanted = true; this.hearing = new Hearing(this.now());
    this.clock = setInterval(() => this.tick(), 150);
    this.spawn();
  }
  note(kind, detail) { this.trace.push([Math.round(this.now()), kind, detail]); if (this.trace.length > TRACE) this.trace.shift(); }

  spawn() {
    const rec = (this.rec = new this.Recognition());
    rec.lang = this.lang;
    rec.interimResults = true;
    rec.continuous = !this.android; // Android repeats earlier results in continuous mode
    if ('unspokenPunctuation' in rec) rec.unspokenPunctuation = true;
    const live = () => this.rec === rec;
    let done = 0, heard = false, reason = '', shown = '';
    this.recycling = false; this.lastNews = this.now();

    rec.onstart = () => { this.note('start'); if (live()) this.on.state('listening'); };
    rec.onresult = (e) => {
      if (!live()) return;
      heard = true; this.fails = 0;
      const final = [], guess = [];
      while (done < e.results.length && e.results[done].isFinal) final.push(...splitWords(e.results[done++][0].transcript));
      for (let i = done; i < e.results.length; i++) guess.push(...splitWords(e.results[i][0].transcript));
      const text = guess.join(' ');
      this.note(final.length ? 'final' : 'guess', final.length ? [final.join(' '), text] : text);
      if (final.length || text !== shown) this.lastNews = this.now();
      shown = text;
      this.hearing.update(final, guess, this.now());
      this.tick();
    };
    rec.onerror = (e) => { this.note('error', e.error); if (live()) reason = e.error; };
    rec.onend = () => {
      this.note('end');
      if (!live()) return;
      this.rec = null; clearTimeout(this.force);
      this.flush(); // nothing more is coming for these words, so write them all
      if (FATAL.has(reason)) { this.wanted = false; clearInterval(this.clock); this.on.fatal(reason); }
      if (!this.wanted) { clearInterval(this.clock); this.ended?.(); return; }
      // Ending after silence is normal, so start again at once. Only wait if it keeps failing.
      this.fails = heard || reason === 'no-speech' || this.recycling ? 0 : this.fails + 1;
      if (this.fails > 1) this.on.state(reason === 'network' ? 'offline' : 'reconnecting');
      this.timer = setTimeout(() => this.wanted && this.spawn(), this.fails ? Math.min(250 * 2 ** (this.fails - 1), 5000) : 0);
    };
    try { rec.start(); } catch { reason = 'start'; rec.onend(); }
  }

  /** The writer: runs a few times a second, a step behind the listening. */
  tick(all = false) {
    const now = this.now(), out = this.hearing.write(now, all);
    if (out) this.on.write(out.from, out.words);
    this.on.hearing(this.hearing.waiting > 0);
    if (!this.rec || !this.wanted || this.recycling || this.android) return;
    const open = this.hearing.slots.length, quiet = now - this.lastNews;
    if (!open && quiet > SILENT) this.recycle('silent');
    else if (open && (quiet > STUCK || (open > LONG && quiet > BREATH))) this.recycle(quiet > STUCK ? 'stuck' : 'long');
  }
  flush() { this.tick(true); }

  /** Asks the browser to finish the phrase, then starts a fresh one. */
  recycle(why) {
    this.note('recycle', why); this.recycling = true;
    this.finishUp(this.rec, 1200);
  }
  finishUp(rec, wait) {
    try { rec.stop(); } catch { rec.onend(); }
    clearTimeout(this.force);
    this.force = setTimeout(() => { if (this.rec === rec) { this.note('forced'); rec.onend(); try { rec.abort(); } catch { /* already gone */ } } }, wait);
  }

  /** Resolves once the last words are in. */
  stop() {
    this.wanted = false; clearTimeout(this.timer);
    if (!this.rec) { clearInterval(this.clock); return Promise.resolve(); }
    return new Promise((resolve) => { this.ended = resolve; this.finishUp(this.rec, 3000); });
  }

  static supported() { return !!(globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition); }
}
