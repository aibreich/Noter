// Keeps the browser's speech recognition running for as long as the person wants. It only listens:
// Hearing works out what was said, and the page is told what to write a moment later.
import { Hearing, splitWords } from './hearing.js';
export { splitWords };

const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']);
const STUCK = 5000; // a guess left hanging this long means the browser has stalled
const DEAF = 3000; // or this much speech going in with nothing coming back
const LONG = 60, BREATH = 900; // after this many unsettled words, start fresh at the next short pause
const TRACE = 4000;

export class Listener {
  /** on: { write(from, [{text, at}]), hearing(bool), state('listening'|'reconnecting'|'offline'), fatal(code) } */
  constructor({ lang, on, tape = null, Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition, now = () => performance.now(), android = /Android/i.test(globalThis.navigator?.userAgent || '') }) {
    Object.assign(this, { lang, on, tape, everHeard: false, Recognition, now, android, wanted: false, fails: 0, trace: [] });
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
    this.recycling = false; this.lastNews = this.now(); this.spokenAt = this.tape?.spoken ?? 0;

    rec.onstart = () => { this.note('start', this.tape ? Math.round(this.tape.delay) : null); if (live()) { this.tape?.play(); this.on.state('listening'); } };
    rec.onaudioend = () => { if (live()) this.tape?.hold(); };
    rec.onresult = (e) => {
      if (!live()) return;
      heard = this.everHeard = true; this.fails = 0;
      const final = [], guess = [];
      while (done < e.results.length && e.results[done].isFinal) final.push(...splitWords(e.results[done++][0].transcript));
      for (let i = done; i < e.results.length; i++) guess.push(...splitWords(e.results[i][0].transcript));
      const text = guess.join(' ');
      this.note(final.length ? 'final' : 'guess', final.length ? [final.join(' '), text] : text);
      if (final.length || text !== shown) { this.lastNews = this.now(); this.spokenAt = this.tape?.spoken ?? 0; this.missed = null; }
      this.hearing.delay = this.tape?.delay ?? 0;
      shown = text;
      this.hearing.update(final, guess, this.now());
      this.tick();
    };
    rec.onerror = (e) => { this.note('error', e.error); if (live()) reason = e.error; };
    rec.onend = () => {
      this.note('end');
      if (!live()) return;
      this.rec = null; clearTimeout(this.force); this.tape?.hold();
      this.flush(); // nothing more is coming for these words, so write them all
      if (this.tape && !this.everHeard && (FATAL.has(reason) || reason === 'start')) { this.dropTape(reason); reason = ''; }
      if (this.missed) { this.note('rewind'); this.tape?.rewind(this.missed); this.hearing.rewound(); this.missed = null; }
      if (FATAL.has(reason)) { this.wanted = false; clearInterval(this.clock); this.on.fatal(reason); }
      if (!this.wanted) { clearInterval(this.clock); this.ended?.(); return; }
      // Ending after silence is normal, so start again at once. Only wait if it keeps failing.
      this.fails = heard || reason === 'no-speech' || this.recycling ? 0 : this.fails + 1;
      if (this.fails > 1) this.on.state(reason === 'network' ? 'offline' : 'reconnecting');
      this.timer = setTimeout(() => this.wanted && this.spawn(), this.fails ? Math.min(250 * 2 ** (this.fails - 1), 5000) : 0);
    };
    try { this.tape ? rec.start(this.tape.track) : rec.start(); } catch { reason = 'start'; rec.onend(); }
  }

  /** The writer: runs a few times a second, a step behind the listening. */
  tick(all = false) {
    const now = this.now(), out = this.hearing.write(now, all);
    if (out) { this.note('write', [out.from, out.words.map((w) => w.text).join(' ')]); this.on.write(out.from, out.words); }
    this.on.hearing(this.hearing.waiting > 0);
    if (!this.rec || !this.wanted || this.recycling || this.android) return;
    const open = this.hearing.slots.length, quiet = now - this.lastNews;
    if (this.tape) {
      const fed = this.tape.spoken - this.spokenAt; // speech played since the browser last said anything
      if (!this.everHeard && fed > 2 * DEAF) { this.dropTape('nothing heard'); this.recycle('no tape'); return; }
      if (this.everHeard && fed > DEAF && quiet > DEAF) { this.missed = this.lastNews - 1000; this.recycle('deaf'); return; }
      if (open > LONG && quiet > BREATH) { this.recycle('long'); return; } // safe here: the tape covers the gap
    }
    if (open && quiet > STUCK) this.recycle('stuck');
  }
  flush() { this.tick(true); }

  /** Asks the browser to finish the phrase, then starts a fresh one. */
  recycle(why) {
    this.note('recycle', why); this.recycling = true;
    this.finishUp(this.rec, 1200);
  }
  finishUp(rec, wait) {
    this.tape?.hold(); // what it hasn't heard yet will be played to the next one
    try { rec.stop(); } catch { rec.onend(); }
    clearTimeout(this.force);
    this.force = setTimeout(() => { if (this.rec === rec) { this.note('forced'); rec.onend(); try { rec.abort(); } catch { /* already gone */ } } }, wait);
  }

  /** This browser won't take the tape, so listen to the microphone directly. */
  dropTape(why) { this.note('no tape', why); this.tape.hold(); this.tape = null; }

  /** Resolves once the last words are in. */
  async stop() {
    if (this.tape) { // let it hear the end of the tape first
      this.tape.freeze();
      for (let k = 0; k < 80 && this.tape && (this.tape.delay > 150 || !this.rec || this.recycling); k++) await new Promise((r) => setTimeout(r, 100));
    }
    this.wanted = false; clearTimeout(this.timer);
    if (!this.rec) { clearInterval(this.clock); return; }
    await new Promise((resolve) => { this.ended = resolve; this.finishUp(this.rec, 3000); });
  }

  static supported() { return !!(globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition); }
}
