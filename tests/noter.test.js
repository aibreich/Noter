import test from 'node:test';
import assert from 'node:assert/strict';
import { Listener } from '../js/listener.js';
import { compose, label, tidy } from '../js/compose.js';
import { group, unit } from '../js/voice-core.js';
import { VoiceTracker } from '../js/voice-tracker.js';
import { Store, clock, newPage } from '../js/store.js';
import { asCsv, asText } from '../js/export.js';

const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));
class Fake {
  static all = [];
  constructor() { this.results = []; Fake.all.push(this); }
  start() { queueMicrotask(() => this.onstart?.()); }
  stop() { this.stopped = true; if (this.hang) return; queueMicrotask(() => { if (this.last) this.say([this.last, true]); this.onend(); }); }
  abort() {}
  /** Each argument is one result: [text, isFinal]. They replace everything not yet final. */
  say(...rs) { this.results = [...this.results.filter((r) => r.isFinal), ...rs.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal: !!isFinal }))]; this.onresult({ resultIndex: 0, results: this.results }); }
}
/** A listener on a hand-wound clock, writing to a page that records every version of itself. */
function rig(extra = {}) {
  Fake.all = []; let t = 0; const page = [], versions = [], states = [], fatals = [];
  const l = new Listener({ lang: 'en-US', Recognition: Fake, android: false, ...extra, now: () => t, on: { hearing() {}, state: (s) => states.push(s), fatal: (c) => fatals.push(c),
    write: (from, words) => { assert.ok(from <= page.length, 'no holes'); assert.ok(from + words.length >= page.length, 'the page never shrinks'); page.splice(from, page.length, ...words); versions.push(page.map((w) => w.text).join(' ')); } } });
  l.start(); clearInterval(l.clock);
  return { l, page, versions, states, fatals, rec: () => Fake.all.at(-1), text: () => page.map((w) => w.text).filter(Boolean).join(' '),
    pass: (ms) => { for (let k = 0; k < ms; k += 100) { t += 100; l.tick(); } } };
}

const fakeTape = () => { const calls = []; return { calls, delay: 0, spoken: 0, track: {}, play: () => calls.push('play'), hold: () => calls.push('hold'), rewind: () => calls.push('rewind'), freeze() {}, close() {} }; };
test('the writer waits until words hold still', () => {
  const r = rig(); r.rec().say(['I went']); assert.equal(r.text(), '');
  r.pass(300); r.rec().say(['I want to the store']); r.pass(400); assert.equal(r.text(), '');
  r.rec().say(['I went to the store before work today']); r.pass(1900); assert.match(r.text(), /^I went to the store/);
});
test('a guess the browser silently drops is still written', () => {
  const r = rig(); r.rec().say(['we should move the launch to next spring']); r.pass(500);
  r.rec().say(['and tell']); r.pass(500); r.rec().say(['and tell the team today', true]); r.pass(300);
  assert.equal(r.text(), 'we should move the launch to next spring and tell the team today');
});
test('a guess that vanishes with nothing after it is still written', () => {
  const r = rig(); r.rec().say(['half of this line would have gone missing']); r.pass(200); r.rec().say(); r.pass(3000);
  assert.equal(r.text(), 'half of this line would have gone missing');
});
test('a final version that leaves out the second half keeps what was heard', () => {
  const r = rig(); r.rec().say(['the first part of it and then the second part of it']); r.pass(200);
  r.rec().say(['the first part of it', true]); r.pass(3000); assert.equal(r.text(), 'the first part of it and then the second part of it');
});
test('a phrase split into two results is not written twice', () => {
  const r = rig(); r.rec().say(['the first part of it and then the second part']); r.pass(1500);
  r.rec().say(['the first part of it', true], ['and then the second part of it']); r.pass(1500); r.rec().say(['and then the second part of it', true]); r.pass(200);
  assert.equal(r.text(), 'the first part of it and then the second part of it');
});
test('corrections change words in place', () => {
  const r = rig(); r.rec().say(['put it in the card and check out now please']); r.pass(2500);
  r.rec().say(['put it in the cart and check out now please', true]); r.pass(200); assert.equal(r.text(), 'put it in the cart and check out now please');
});
test('a misheard phrase is replaced, not doubled', () => {
  const r = rig(); r.rec().say(['it can wreck a nice beach']); r.pass(400); r.rec().say(['it can recognize speech', true]); r.pass(200);
  assert.equal(r.text(), 'it can recognize speech');
});
test('a stalled browser is restarted and nothing is lost', async () => {
  const r = rig(); r.rec().say(['this guess never gets finished']); r.rec().hang = true; r.pass(5300);
  assert.ok(r.rec().stopped); await wait(1300); assert.equal(Fake.all.length, 2);
  r.rec().say(['but we carry on', true]); r.pass(200); assert.equal(r.text(), 'this guess never gets finished but we carry on');
});
test('a very long phrase is settled at the next pause', async () => {
  const r = rig({ tape: fakeTape() }), long = Array.from({ length: 70 }, (_, i) => 'word' + String.fromCharCode(97 + (i % 26)) + i).join(' ');
  r.rec().say([long]); r.rec().last = long; r.pass(1100); await wait(20); assert.equal(Fake.all.length, 2); assert.equal(r.text(), long);
});
test('messy live guessing: every word arrives and the page never jumps back', () => {
  const words = 'so the main thing we learned is that people do not trust the timer because it changes while they are still shopping and nobody tells them why'.split(' ');
  for (let seed = 1; seed <= 200; seed++) {
    let x = seed; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
    const r = rig(); let from = 0;
    for (let n = 1; n <= words.length; n++) {
      const g = words.slice(from, n), odd = rnd();
      if (odd < 0.2) g.pop(); else if (odd < 0.35 && g.length) g[g.length - 1] = 'uh'; else if (odd < 0.42) g.length = 0;
      r.rec().say([g.join(' ')]); r.pass(300);
      if (n - from > 7 && rnd() < 0.3) { r.rec().say([words.slice(from, n).join(' '), true]); from = n; }
    }
    r.rec().say([words.slice(from).join(' '), true]); r.pass(3000);
    assert.equal(r.text(), words.join(' '), 'seed ' + seed);
  }
});
test('a final version can overrule words already written', () => {
  const r = rig(); r.rec().say(['she said the bored was a gain two late for it']); r.pass(3500);
  r.rec().say(['she said the board was again too late for it', true]); r.pass(200); assert.equal(r.text(), 'she said the board was again too late for it');
});
test('with a tape, a browser that goes deaf is restarted, rewound, and does not repeat itself', async () => {
  const tape = fakeTape(), r = rig({ tape }); r.rec().say(['we begin with the budget', true]);
  for (let k = 0; k < 40; k++) { tape.spoken += 100; r.pass(100); }
  assert.ok(Fake.all[0].stopped); await wait(20); assert.equal(Fake.all.length, 2); assert.ok(tape.calls.includes('rewind')); assert.equal(tape.calls.at(-1), 'play');
  r.rec().say(['the budget and']); r.pass(200); r.rec().say(['the budget and then the hiring plan', true]); r.pass(200);
  assert.equal(r.text(), 'we begin with the budget and then the hiring plan');
});
test('a browser that refuses the tape falls back to the microphone', async () => {
  const r = rig({ tape: fakeTape() }); r.rec().onerror({ error: 'audio-capture' }); r.rec().onend(); await wait(300);
  assert.equal(r.l.tape, null); assert.equal(Fake.all.length, 2); assert.deepEqual(r.fatals, []);
});
test('words that arrive after pressing stop are kept', async () => {
  const r = rig(); r.rec().say(['one two', true]); r.rec().last = 'three four'; await r.l.stop(); assert.equal(r.text(), 'one two three four');
});
test('a cut-off guess is kept and listening resumes', async () => {
  const r = rig(); r.rec().say(['half a thought']); r.rec().onend(); await wait(); assert.equal(r.text(), 'half a thought'); assert.equal(Fake.all.length, 2);
  r.rec().say(['continues', true]); assert.equal(r.text(), 'half a thought continues');
});
test('silence is not treated as a failure', async () => {
  const r = rig(); for (let i = 0; i < 4; i++) { r.rec().onerror({ error: 'no-speech' }); r.rec().onend(); await wait(); }
  assert.equal(r.l.fails, 0); assert.ok(!r.states.includes('reconnecting'));
});
test('a blocked microphone stops and says so', async () => {
  const r = rig(); r.rec().onerror({ error: 'not-allowed' }); r.rec().onend(); await wait(); assert.deepEqual(r.fatals, ['not-allowed']); assert.equal(Fake.all.length, 1);
});
test('word times only move forward', () => {
  const r = rig(); r.pass(2000); r.rec().say(['a b']); r.pass(1000); r.rec().say(['a b c d e']); r.pass(1000); r.rec().say(['a b c d', true]); r.pass(3000);
  const at = r.page.map((w) => w.at); assert.deepEqual(at, [...at].sort((a, b) => a - b)); assert.ok(at[0] >= 0 && at.at(-1) <= 7000);
});

const W = (s, from = 0, gap = 0.3) => s.split(' ').map((text, i) => ({ text, t: from + i * gap }));
const T = (...spans) => spans.flatMap(([a, b, who]) => { const o = []; for (let t = a; t < b; t += 0.5) o.push({ t, who }); return o; });
test('a change of voice starts a new line, even inside one phrase', () => {
  const lines = compose(W('how are you today i am fine thanks'), T([0, 1.2, 0], [1.2, 3, 1]));
  assert.deepEqual(lines.map((l) => [l.who, l.text]), [[0, 'How are you today'], [1, 'I am fine thanks']]);
});
test('a one-word flicker is ignored', () => {
  const words = W('a b c d e f g h', 0, 0.3); assert.deepEqual([...new Set(label(words, [...T([0, 1, 0]), { t: 1.05, who: 1 }, ...T([1.2, 3, 0])]))], [0]);
});
test('edited lines survive when labels change', () => {
  const words = W('one two three four five six'), locked = { id: 'x', from: 2, to: 4, who: 'me', text: 'EDITED', t: 0.6, locked: true };
  const out = compose(words, T([0, 3, 1]), [locked]); assert.deepEqual(out.map((l) => l.text), ['One two', 'EDITED', 'Five six']); assert.equal(out[1], locked);
});
test('names decided earlier hold still', () => { const words = W('a b c d e f'); assert.deepEqual(label(words, T([0, 3, 1]), [0, 0, 0, 0]), [0, 0, 0, 0, 1, 1]); });
test('every word lands on the page exactly once', () => {
  const words = Array.from({ length: 500 }, (_, i) => ({ text: 'w' + i, t: i * 0.3 }));
  const out = compose(words, T([0, 40, 0], [40, 90, 1], [90, 150, 0])); assert.equal(out.map((l) => l.text.toLowerCase()).join(' '), words.map((w) => w.text).join(' '));
});
test('tidy fixes a lone i and the first letter', () => assert.equal(tidy("so i think i'm in"), "So I think I'm in"));

const voice = (axis, n) => { const v = new Float32Array(16).map(() => Math.random() * 0.15); v[axis] = 1; return { sum: unit(v), n: n || 1 }; };
test('voices are grouped, and a stray sound does not become a person', () => {
  const items = [0, 0, 0, 0, 5, 5, 5, 5, 5, 9].map((a) => voice(a)); const l = group(items);
  assert.equal(new Set(l).size, 2); assert.equal(new Set(l.slice(0, 4)).size, 1); assert.equal(new Set(l.slice(4, 9)).size, 1);
});
test('labels stay the same through a long session', async () => {
  let who = 0; const tr = new VoiceTracker(async () => voice(who * 5).sum);
  const noise = (s) => Float32Array.from({ length: s * 16000 }, () => (Math.random() - 0.5) * 0.4);
  for (let k = 0; k < 12; k++) { who = k % 2; await tr.push(noise(18)); }
  const tl = tr.timeline(); assert.ok(tr.prints.length <= 200); assert.equal(new Set(tl.map((x) => x.who)).size, 2); assert.equal(tl[0].who, 0);
});

const mem = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
test('notecards from the old version are carried over', () => {
  const s = new Store(mem({ noterAppData: JSON.stringify({ notecards: [{ id: 1756000000000, content: 'old note', sessionDuration: 61 }] }) }));
  assert.equal(s.pages[0].lines[0].text, 'old note'); assert.equal(clock(s.pages[0].seconds), '1:01');
});
test('a full or blocked storage is reported', () => { const s = new Store({ getItem: () => null, setItem() { throw new Error('full'); } }); assert.equal(s.save(), false); });
test('search finds words, titles and people', () => {
  const s = new Store(mem()); s.pages = [newPage({ title: 'Bio', people: [{ id: 'a', name: 'Maya' }], lines: [{ id: '1', t: 0, who: 'a', text: 'Mitosis has stages' }] })];
  for (const q of ['mitosis', 'BIO', 'maya']) assert.equal(s.search(q).length, 1); assert.equal(s.search('zebra').length, 0);
});
test('exports carry names and times, and spreadsheets cannot run text', () => {
  const p = newPage({ title: 'T', people: [{ id: 'a', name: 'Maya' }], lines: [{ id: '1', t: 65, who: 'a', text: '=SUM("x")' }] });
  assert.match(asText(p), /\[1:05\] Maya: =SUM/); assert.ok(asCsv(p).includes(`"'=SUM(""x"")"`));
});
