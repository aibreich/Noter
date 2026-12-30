import test from 'node:test';
import assert from 'node:assert/strict';
import { Listener } from '../js/listener.js';
import { compose, delayOf, label, tidy } from '../js/compose.js';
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
const T = (...spans) => spans.map(([from, to, who]) => ({ from, to, who }));
test('a change of voice starts a new line, even inside one phrase', () => {
  const lines = compose(W('how are you today i am fine thanks'), T([0, 1.2, 0], [1.2, 3, 1]));
  assert.deepEqual(lines.map((l) => [l.who, l.text]), [[0, 'How are you today'], [1, 'I am fine thanks']]);
});
test('words that turn up late still go to the right person', () => {
  const turns = [], words = []; let t = 0;
  for (let k = 0; k < 12; k++) { const n = 3 + (k % 4); turns.push({ from: t, to: t + n * 0.3, who: k % 2 }); for (let i = 0; i < n; i++) words.push({ text: 'word', t: t + 0.15 + i * 0.3 + 0.9, who: k % 2 }); t += n * 0.3 + 0.3; }
  const delay = delayOf(words, turns); assert.ok(Math.abs(delay - 0.9) < 0.2, 'delay ' + delay);
  const got = label(words, turns, [], delay); assert.ok(got.filter((w, i) => w === words[i].who).length >= words.length - 2);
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
  // Two voices take turns of 3 seconds. The stand-in turns model hears the voice in the sound itself.
  const say = (who, s) => Float32Array.from({ length: s * 16000 }, () => (who ? 0.2 : 0.1) * (Math.random() < 0.5 ? 1 : -1));
  const at = (x, i) => (Math.abs(x[i] ?? 0) > 0.15 ? 2 : Math.abs(x[i] ?? 0) > 0.05 ? 1 : 0);
  let last = 0;
  const segment = async (x) => { const o = new Float32Array(589 * 7); for (let f = 0; f < 589; f++) o[f * 7 + at(x, 495 + f * 270)] = 1; return o; };
  const embed = async () => voice(last).sum;
  const tr = new VoiceTracker({ segment, embed }); const slice = tr.slice.bind(tr);
  tr.slice = (a, b) => { const x = slice(a, b); if (b - a > 1) last = at(x, x.length >> 1) === 2 ? 5 : 0; return x; };
  for (let k = 0; k < 120; k++) await tr.push(say(k % 2, 3)); await tr.finish();
  const tl = tr.timeline(); assert.ok(tr.prints.length <= 160); assert.equal(new Set(tl.map((x) => x.who)).size, 2);
  const right = tl.filter((x) => Math.floor((x.from + x.to) / 2 / 3) % 2 === x.who).length; assert.ok(right / tl.length > 0.98, right + ' of ' + tl.length); assert.ok(tl.length >= 118);
});
test('something said before a pause is not taken back', () => {
  const r = rig(); r.rec().say(['reasonable here']); r.pass(3000); r.rec().say(['reasonable here well']); r.pass(300); r.rec().say(["well at least it's okay"]); r.pass(300); r.rec().say(["well at least it's okay", true]); r.pass(300);
  assert.equal(r.text(), "reasonable here well at least it's okay");
});
