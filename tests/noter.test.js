import test from 'node:test';
import assert from 'node:assert/strict';
import { Listener } from '../js/listener.js';
import { compose, label, tidy } from '../js/compose.js';
import { group, unit } from '../js/voice-core.js';
import { VoiceTracker } from '../js/voice-tracker.js';
import { Store, clock, newPage } from '../js/store.js';
import { asCsv, asText } from '../js/export.js';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
class Fake {
  static all = [];
  constructor() { this.results = []; Fake.all.push(this); }
  start() { queueMicrotask(() => this.onstart?.()); }
  stop() { queueMicrotask(() => { if (this.last) this.say(this.last, true); this.onend(); }); }
  abort() {}
  say(text, isFinal) { const r = Object.assign([{ transcript: text }], { isFinal }); const i = this.results.findIndex((x) => !x.isFinal); i < 0 ? this.results.push(r) : (this.results[i] = r); this.onresult({ resultIndex: 0, results: this.results }); }
}
function rig(extra = {}) {
  Fake.all = []; const got = [], states = [], fatals = [];
  const l = new Listener({ lang: 'en-US', Recognition: Fake, android: false, ...extra, on: { partial() {}, words: (w) => got.push(...w), state: (s) => states.push(s), fatal: (c) => fatals.push(c) } });
  l.start(); return { l, got, states, fatals, rec: () => Fake.all.at(-1), text: () => got.map((w) => w.text).join(' ') };
}

test('words that arrive after pressing stop are kept', async () => {
  const r = rig(); r.rec().say('one two', true); r.rec().last = 'three four';
  await r.l.stop(); assert.equal(r.text(), 'one two three four');
});
test('a guess in progress is kept when the browser cuts out, and listening resumes', async () => {
  const r = rig(); r.rec().say('half a thought', false); r.rec().onend(); await tick();
  assert.equal(r.text(), 'half a thought'); assert.equal(Fake.all.length, 2);
  r.rec().say('continues', true); assert.equal(r.text(), 'half a thought continues'); r.l.stop();
});
test('finished phrases are never written twice', () => {
  const r = rig(); r.rec().say('hello', true); r.rec().say('hel', false); r.rec().say('hello again', true);
  assert.equal(r.text(), 'hello hello again'); r.l.stop();
});
test('silence is not treated as a failure', async () => {
  const r = rig(); for (let i = 0; i < 4; i++) { r.rec().onerror({ error: 'no-speech' }); r.rec().onend(); await tick(); }
  assert.equal(r.l.fails, 0); assert.ok(!r.states.includes('reconnecting')); r.l.stop();
});
test('a blocked microphone stops and says so', async () => {
  const r = rig(); r.rec().onerror({ error: 'not-allowed' }); r.rec().onend(); await tick();
  assert.deepEqual(r.fatals, ['not-allowed']); assert.equal(Fake.all.length, 1);
});
test('word times only move forward', () => {
  let t = 1000; const r = rig({ now: () => t });
  t = 3000; r.rec().say('a b', false); t = 4000; r.rec().say('a b c d e', false); t = 5000; r.rec().say('a b c d', true);
  const at = r.got.map((w) => w.at); assert.deepEqual(at, [...at].sort((a, b) => a - b)); assert.ok(at[0] >= 1000 && at.at(-1) <= 5000); r.l.stop();
});

const W = (s, from = 0, gap = 0.3) => s.split(' ').map((text, i, a) => ({ text, t: from + i * gap, end: i === a.length - 1 }));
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
test('every word lands on the page exactly once', () => {
  const words = Array.from({ length: 500 }, (_, i) => ({ text: 'w' + i, t: i * 0.3, end: i % 12 === 11 }));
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
