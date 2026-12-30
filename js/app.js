import { Store, newPage, uid, clock, wordCount } from './store.js';
import { Listener, splitWords } from './listener.js';
import { Voices } from './voices.js';
import { compose, label, delayOf, tidy } from './compose.js';
import { asText, asCsv, download, fileName, heading, nameOf } from './export.js';
import { Tape } from './tape.js';
import { VERSION } from './version.js';
import { SAMPLE } from './sample.js';

const $ = (id) => document.getElementById(id);
const INKS = ['#24317a', '#b3261e', '#0b6b50', '#7a2a94', '#8a4b00', '#00607a', '#a3195b', '#3f4a1f'];
const LANGS = [['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['en-AU', 'English (Australia)'], ['en-IN', 'English (India)'], ['es-ES', 'Español (España)'], ['es-MX', 'Español (México)'], ['fr-FR', 'Français'], ['de-DE', 'Deutsch'], ['it-IT', 'Italiano'], ['pt-BR', 'Português (Brasil)'], ['nl-NL', 'Nederlands'], ['pl-PL', 'Polski'], ['hi-IN', 'हिन्दी'], ['ja-JP', '日本語'], ['ko-KR', '한국어'], ['cmn-Hans-CN', '中文（普通话）']];
const PROBLEMS = {
  'not-allowed': 'Noter can’t use the microphone. Allow it from the icon beside the web address, then try again.',
  'service-not-allowed': 'This browser is blocking speech recognition. Try Chrome or Edge on a computer.',
  'audio-capture': 'No microphone found. Plug one in or check your sound settings, then try again.',
  'language-not-supported': 'This browser can’t write in that language. Pick another one and try again.',
};

let storage;
try { storage = window.localStorage; storage.getItem('x'); } catch { const m = new Map(); storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; }
const store = new Store(storage);
const voices = new Voices();
let page = newPage(); // not added to the store until there is something on it
let session = null; // the recording in progress
let editing = null; // id of the line being typed in
let following = true;

/* ---------- Saving ---------- */
let saveTimer;
function save(now) {
  clearTimeout(saveTimer);
  const go = () => { if (!store.save()) say('This browser is out of space. Download this page now so you don’t lose it.'); };
  now ? go() : (saveTimer = setTimeout(go, 400));
}
const keep = () => { if (!store.get(page.id)) store.pages.push(page); };

/* ---------- Messages ---------- */
const say = (text) => { if ($('status').textContent !== text) $('status').textContent = text; };
let toastTimer;
function toast(text, label = '', action) {
  $('toastText').textContent = text; $('toastDo').textContent = label; $('toast').hidden = false;
  $('toastDo').onclick = () => { $('toast').hidden = true; action?.(); };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => ($('toast').hidden = true), label ? 9000 : 3500);
}

/* ---------- List of pages ---------- */
function renderPages() {
  const q = $('search').value.trim(), found = store.search(q);
  $('pages').replaceChildren(...found.map(({ page: p, line }) => {
    const li = document.createElement('li'), b = document.createElement('button'), t = document.createElement('b'), s = document.createElement('span');
    b.type = 'button'; t.textContent = heading(p);
    s.textContent = new Date(p.created).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) + ', ' + clock(p.seconds);
    b.append(t, s);
    if (p.id === page.id) b.setAttribute('aria-current', 'page');
    if (line) {
      const at = line.text.toLowerCase().indexOf(q.toLowerCase()), from = Math.max(0, at - 24), hit = document.createElement('span'), m = document.createElement('mark');
      m.textContent = line.text.slice(at, at + q.length); hit.className = 'hit';
      hit.append((from ? '…' : '') + line.text.slice(from, at), m, line.text.slice(at + q.length, at + q.length + 60)); b.append(hit);
    }
    b.onclick = () => { if (open(p.id)) { closeIndex(); if (line) $('line-' + line.id)?.scrollIntoView({ block: 'center' }); } };
    li.append(b); return li;
  }));
  if (!found.length) { const li = document.createElement('li'); li.className = 'none'; li.textContent = q ? 'Nothing matches that.' : 'Your pages will be listed here.'; $('pages').append(li); }
}
const closeIndex = () => { document.body.classList.remove('index-open'); $('openIndex').setAttribute('aria-expanded', 'false'); };

/* ---------- The page ---------- */
function open(id) {
  if (session) { toast('Stop writing before you turn the page.'); return false; }
  page = store.get(id) || newPage();
  $('lines').replaceChildren(); say('');
  render(); renderPages(); window.scrollTo(0, 0);
  return true;
}

function render() {
  const has = page.lines.length > 0, idle = !session;
  $('setup').hidden = has || !idle;
  $('actions').hidden = !has || !idle;

  if (document.activeElement !== $('title')) $('title').value = page.title;
  renderMeta();
  $('recordText').textContent = session ? (session.stopping ? 'Finishing' : session.sample ? 'Stop sample' : 'Stop') : has ? 'Continue this page' : 'Start writing';
  document.body.classList.toggle('recording', !!session);
  $('record').disabled = !!session?.stopping || (!session && !Listener.supported());
  $('time').hidden = !session;
  renderLines();
}
function renderMeta() {
  const n = wordCount(page), secs = session ? session.base + elapsed() : page.seconds;
  $('meta').textContent = [new Date(page.created).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }), secs && clock(secs), n && `${n.toLocaleString()} ${n === 1 ? 'word' : 'words'}`].filter(Boolean).join('  ·  ');
}

const still = matchMedia('(prefers-reduced-motion: reduce)');
/* The pen writes one word at a time, a little faster when it falls behind. It never rubs a word out. */
const pen = { times: [], free: 0 };
function schedule(count) {
  const now = performance.now();
  while (pen.times.length < count) {
    pen.free = Math.max(pen.free, now);
    pen.times.push(pen.free);
    pen.free += pen.free - now > 1500 ? 45 : 120;
  }
}
function write(el, l) {
  const now = performance.now(), wet = session && l.from !== undefined && !l.locked && !still.matches && (pen.times[l.to - 1] ?? 0) + 200 > now;
  if (!wet) { if (el.dataset.text !== l.text || el.wet) plain(el, l.text); el.wet = false; return; }
  if (el.dataset.text === l.text && el.wet) return;
  // Words already on the page stay put; the rest wait for the pen to reach them.
  const words = l.text.match(/\S+\s*/g) || [], extra = words.length - (l.to - l.from), dry = [];
  const at = (i) => pen.times[Math.min(l.to - 1, l.from + Math.max(0, i - Math.max(0, extra)))] ?? 0;
  let i = 0; while (i < words.length && at(i) + 120 < now) dry.push(words[i++]);
  const parts = dry.length ? [Object.assign(document.createElement('span'), { className: 'hl', textContent: dry.join('') })] : [];
  for (; i < words.length; i++) { const s = document.createElement('span'); s.className = 'w'; s.style.animationDelay = Math.round(at(i) - now) + 'ms'; s.textContent = words[i]; parts.push(s); }
  el.replaceChildren(...parts); el.dataset.text = l.text; el.wet = true;
  clearTimeout(el.settle);
  el.settle = setTimeout(() => { if (el !== document.activeElement && el.wet) { el.wet = false; plain(el, el.dataset.text); } }, at(words.length - 1) - now + 250);
}
function plain(el, text) {
  const s = document.createElement('span'); s.className = 'hl'; s.textContent = text; el.replaceChildren(s); el.dataset.text = text;
}

function renderLines() {
  const box = $('lines'), wanted = new Set(page.lines.map((l) => 'line-' + l.id));
  for (const el of [...box.children]) if (!wanted.has(el.id)) el.remove();
  let last = null;
  page.lines.forEach((l, i) => {
    let el = $('line-' + l.id);
    if (!el) {
      el = document.createElement('article'); el.className = 'line'; el.id = 'line-' + l.id;
      el.innerHTML = '<div class="by"><button type="button" class="who"></button><time></time></div><p class="said" role="textbox" aria-multiline="true" contenteditable="plaintext-only" spellcheck="true"></p><button type="button" class="mark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 11l6-7 5 4-6 7-4 1z"/><path d="M9 11l1 5-3 3H4l3-4zM4 22h16"/></svg></button>';
      if (el.querySelector('.said').contentEditable !== 'plaintext-only') el.querySelector('.said').contentEditable = 'true';
    }
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    const name = nameOf(page, l.who), who = el.querySelector('.who');
    if (name) { if (who) who.textContent = name; else { const b = document.createElement('button'); b.type = 'button'; b.className = 'who'; b.textContent = name; el.querySelector('.by').prepend(b); } } else who?.remove();
    el.querySelector('.who')?.setAttribute('aria-label', `${name}, change who said this`);
    el.querySelector('time').textContent = clock(l.t);
    el.style.setProperty('--voice', ink(l.who));
    el.classList.toggle('star', !!l.star);
    const mark = el.querySelector('.mark'); mark.setAttribute('aria-pressed', !!l.star); mark.setAttribute('aria-label', 'Highlight this line'); mark.title = 'Highlight';
    const said = el.querySelector('.said'); said.setAttribute('aria-label', name ? `${name} said` : 'Line');
    if (editing !== l.id) write(said, l);
    last = el;
  });
  for (const el of box.children) el.classList.toggle('writing', !!session?.hearing && el === last);
  if (session) follow();
}
const ink = (id) => INKS[Math.max(0, page.people.findIndex((p) => p.id === id)) % INKS.length];
const lineOf = (node) => page.lines.find((l) => 'line-' + l.id === node.closest('.line')?.id);

/* ---------- Editing ---------- */
$('lines').addEventListener('focusin', (e) => {
  if (!e.target.matches('.said')) return;
  const l = lineOf(e.target); if (!l) return;
  editing = l.id; l.held = true; plain(e.target, l.text);
});
$('lines').addEventListener('input', (e) => { const l = lineOf(e.target); if (l) { l.text = e.target.innerText.replace(/\n$/, ''); l.locked = true; save(); } });
$('lines').addEventListener('focusout', (e) => {
  if (!e.target.matches('.said')) return;
  const l = lineOf(e.target); editing = null; if (!l) return;
  l.held = false; plain(e.target, l.text);
  if (!session && !l.text.trim()) removeLine(l); else renderMeta();
});
$('lines').addEventListener('keydown', (e) => {
  if (!e.target.matches('.said') || e.isComposing) return;
  if (e.key === 'Escape') e.target.blur();
  else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); splitLine(lineOf(e.target), caret(e.target)); }
  else if (e.key === 'Backspace' && getSelection().isCollapsed && caret(e.target) === 0 && joinLine(lineOf(e.target))) e.preventDefault();
});
/** How many characters come before the cursor. */
function caret(el) {
  const s = getSelection(); if (!s.rangeCount || !el.contains(s.anchorNode)) return 0;
  const r = document.createRange(); r.selectNodeContents(el); r.setEnd(s.getRangeAt(0).startContainer, s.getRangeAt(0).startOffset);
  return r.toString().length;
}
function putCaret(l, at) {
  const el = $('line-' + l.id)?.querySelector('.said'); if (!el) return;
  el.focus(); const node = el.firstChild?.firstChild; if (node) getSelection().collapse(node, Math.min(at, node.length));
}
/** Enter: what comes after the cursor becomes a new line, by the other person if there's an obvious one. */
function splitLine(l, at) {
  const a = l?.text.slice(0, at).trim(), b = l?.text.slice(at).trim(); if (!a || !b) return;
  const live = l.from !== undefined, share = splitWords(a).length / splitWords(l.text).length, i = page.lines.indexOf(l);
  if (live && l.to - l.from < 2) return;
  const cut = live && l.from + Math.min(l.to - l.from - 1, Math.max(1, Math.round((l.to - l.from) * share)));
  const near = [page.lines[i + 1]?.who, page.lines[i - 1]?.who, ...page.people.map((p) => p.id)].find((w) => w && w !== l.who);
  const t = live ? session.base + session.words[cut].t : l.t + Math.min(splitWords(a).length * 0.35, ((page.lines[i + 1]?.t ?? Infinity) - l.t) * share);
  const next = { id: uid(), t, who: (l.who && near) || l.who, text: tidy(b), locked: true };
  if (live) { next.from = cut; next.to = l.to; l.to = cut; }
  l.text = a; l.locked = true; page.lines.splice(i + 1, 0, next);
  $('line-' + l.id).querySelector('.said').blur(); save(); renderLines(); putCaret(next, 0);
}
/** Backspace at the start of a line: joins it to the one above. */
function joinLine(l) {
  const i = page.lines.indexOf(l), up = page.lines[i - 1]; if (!up || (l.from === undefined) !== (up.from === undefined)) return false;
  const at = up.text.length + 1;
  up.text = `${up.text} ${l.text}`.trim(); up.locked = true; up.star ||= l.star; if (l.to !== undefined) up.to = l.to;
  page.lines.splice(i, 1); editing = null; prune(); save(); renderLines(); putCaret(up, at);
  return true;
}
$('lines').addEventListener('click', (e) => {
  const l = lineOf(e.target); if (!l) return;
  if (e.target.closest('.mark')) { l.star = !l.star; save(); renderLines(); }
  else if (e.target.closest('.who')) openWho(l, e.target.closest('.who'));
});
function removeLine(l) {
  const at = page.lines.indexOf(l), p = page; p.lines.splice(at, 1); save(); render();
  toast('Line removed.', 'Undo', () => { l.text = l.before || l.text; p.lines.splice(at, 0, l); save(); if (p === page) render(); });
}
$('lines').addEventListener('beforeinput', (e) => { const l = lineOf(e.target); if (l && l.text.trim()) l.before = l.text; });

/* ---------- Who said it ---------- */
function place(menu, anchor) {
  menu.showPopover();
  const a = anchor.getBoundingClientRect(), m = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(a.left, innerWidth - m.width - 8)) + 'px';
  menu.style.top = (a.bottom + m.height + 8 > innerHeight ? Math.max(8, a.top - m.height - 4) : a.bottom + 4) + 'px';
}
let whoLine;
function openWho(l, anchor) {
  whoLine = l; l.held = true; $('whoName').value = nameOf(page, l.who);
  const move = (label, id) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (id) b.style.setProperty('--voice', ink(id)); b.onclick = () => { l.who = id ?? addPerson().id; l.locked = true; l.held = false; whoLine = null; prune(); save(); renderLines(); $('whoMenu').hidePopover(); }; return b; };
  $('whoOld').textContent = nameOf(page, l.who);
  $('whoMove').replaceChildren(...page.people.filter((p) => p.id !== l.who).map((p) => move(p.name, p.id)), move('Someone new'));
  place($('whoMenu'), anchor); $('whoName').select();
}
function rename() {
  const p = page.people.find((x) => x.id === whoLine?.who), name = $('whoName').value.trim();
  if (!p || !name || name === p.name) return;
  const same = page.people.find((x) => x !== p && x.name.toLowerCase() === name.toLowerCase());
  if (same) { // two labels for one person: join them
    for (const l of page.lines) if (l.who === p.id) l.who = same.id;
    session?.who.forEach((id, k) => { if (id === p.id) session.who.set(k, same.id); });
    page.people = page.people.filter((x) => x !== p);
  } else { p.name = name; p.named = true; }
  save(); renderLines();
}
$('whoName').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('whoMenu').hidePopover(); });
$('whoMenu').addEventListener('beforetoggle', (e) => { if (e.newState === 'closed') { rename(); if (whoLine) whoLine.held = false; whoLine = null; } });
function addPerson(name) {
  let n = 1; while (page.people.some((p) => p.name === 'Person ' + n)) n++;
  const p = { id: uid(), name: name || 'Person ' + n, named: !!name }; page.people.push(p); return p;
}
function prune() {
  const used = new Set(page.lines.map((l) => l.who));
  page.people = page.people.filter((p) => used.has(p.id) || p.named);
  session?.who.forEach((id, k) => { if (!page.people.some((p) => p.id === id)) session.who.delete(k); });
}

/* ---------- Recording ---------- */
const elapsed = () => ((session.endedAt ?? performance.now()) - session.origin) / 1000;

function recompose() {
  const s = session; if (!s) return;
  const kept = page.lines.filter((l) => l.from !== undefined && (l.locked || l.held)), old = new Map(page.lines.filter((l) => l.from !== undefined).map((l) => [l.from, l]));
  const lines = compose(s.words, s.voices ? s.timeline() : null, kept, s.settled, s.delay).map((l) => {
    if (l.id) return l;
    const was = old.get(l.from);
    let who = null;
    if (l.who !== null) { if (!s.who.has(l.who)) s.who.set(l.who, addPerson(s.names?.[l.who]).id); who = s.who.get(l.who); }
    return { id: was && !kept.includes(was) ? was.id : uid(), t: s.base + l.t, who, text: l.text, star: was?.star, from: l.from, to: l.to };
  });
  page.lines = [...s.before, ...lines];
  prune(); keep(); save(); renderLines(); renderMeta();
}
/** Called a step behind the listening, with words that are ready to be written from place `from` on. */
function put(from, words) {
  const s = session; if (!s) return;
  s.words.splice(from, s.words.length, ...words.map((w) => ({ text: w.text, t: Math.max(0, (w.at - s.origin) / 1000) })));
  schedule(s.words.length); settle(s); recompose();
}
/** Names can change while there's little to go on. After 20 seconds they hold still until the end. */
function settle(s) {
  if (!s.voices || s.voices === 'sample') return;
  const line = s.timeline(); if (!line.length || !s.words.length) return;
  s.delay = delayOf(s.words, line, learned);
  const who = label(s.words, line, s.settled, s.delay), old = elapsed() - 20;
  for (let i = s.settled.length; i < s.words.length && s.words[i].t < old && who[i] !== null; i++) s.settled.push(who[i]);
}
function hearing(yes) { if (session && session.hearing !== yes) { session.hearing = yes; $('lines').lastElementChild?.classList.toggle('writing', yes); } }

function begin(over) {
  session = { words: [], settled: [], delay: 0, who: new Map(), before: [...page.lines], base: page.seconds, origin: performance.now(), voices: false, ...over };
  following = true; pen.times = []; pen.free = 0; render();
  session.tick = setInterval(() => { $('time').textContent = clock(session.base + elapsed()); renderMeta(); }, 500);
  $('time').textContent = clock(session.base);
}
async function start() {
  const prefs = readPrefs(); store.prefs(prefs);
  const many = (page.lines.length ? page.many : prefs.many) && Voices.supported();
  page.many = many;
  begin({});
  const s = session;
  say('Waiting for the microphone');
  if (many || Tape.supported()) {
    try {
      s.mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
    } catch (e) {
      if (session === s && (e.name === 'NotAllowedError' || e.name === 'NotFoundError')) { fatal(e.name === 'NotFoundError' ? 'audio-capture' : 'not-allowed'); return; }
    }
    if (session === s && s.mic && Tape.supported()) { s.tape = new Tape(); try { await s.tape.open(s.mic); } catch { s.tape.close(); s.tape = null; } }
    if (session !== s) { letGo(s); return; }
    s.origin = performance.now();
  }
  if (many) {
    // The voice model loads while the writing starts. Sound waits in line until it’s ready, then labels catch up.
    const lost = () => { if (session === s && !s.lost) { s.lost = true; toast('Voice labels aren’t working. Noter is still writing.'); } };
    voices.onerror = lost;
    try {
      voices.load().then(() => { s.ready = true; if (session === s && !s.stopping) say('Listening and labeling voices'); }, lost);
      if (!s.mic) throw new Error('no microphone stream');
      await voices.start(prefs.max, s.mic);
      if (session !== s) { voices.release(); return; }
      s.voices = true; s.origin = voices.startedAt; s.timeline = () => voices.timeline;
      voices.onchange = () => { if (session === s) { settle(s); recompose(); } };
    } catch (e) {
      if (session !== s) return;
      s.origin = performance.now(); lost();
    }
  }
  s.listener = new Listener({ lang: prefs.lang, tape: s.tape, on: {
    write: (from, words) => session === s && put(from, words), hearing: (x) => session === s && hearing(x), fatal,
    state: (x) => { if (session === s && !s.stopping) say(x === 'listening' ? (s.ready ? 'Listening and labeling voices' : s.voices && !s.lost ? 'Listening. Voice labels will catch up.' : 'Listening') : x === 'offline' ? 'No connection. Trying again.' : 'Reconnecting'); },
  } });
  s.listener.start(); awake();
}
function letGo(s) { s.tape?.close(); s.mic?.getTracks().forEach((t) => t.stop()); }
function fatal(code) { const text = PROBLEMS[code] || 'Something stopped the microphone. Try again.'; finish(text); }
async function stop() {
  const s = session; if (!s || s.stopping) return;
  s.stopping = true; s.endedAt = performance.now(); clearTimeout(s.play); render();
  say('Writing the last words');
  await s.listener?.stop();
  if (s.voices) { say('Checking who said what'); await voices.stop(); if (session === s) { s.settled = []; settle(s); s.settled = []; recompose(); if (s.words.length > 80) { learned = s.delay; store.prefs({ ...store.prefs(), delay: learned }); } } }
  if (session === s) finish('');
}
function finish(message) {
  const s = session; if (!s) return;
  clearInterval(s.tick); clearTimeout(s.play);
  if (s.voices) voices.release();
  letGo(s);
  page.seconds = Math.round(s.base + elapsed());
  const wrote = s.words.length > 0;
  if (s.listener) keepLog(s);
  session = null;
  page.lines = page.lines.filter((l) => l.text.trim()).map(({ from, to, locked, held, before, ...l }) => l);
  if (!page.lines.length) page.seconds = 0;
  if (store.get(page.id)) save(true);
  lock?.release().catch(() => {}); lock = null;
  $('follow').hidden = true; render(); renderPages();
  say(message || (wrote || s.sample ? '' : 'Didn’t catch any words. Check that the right microphone is on.'));
}

/** Plays a made-up interview through the same steps as real speech. */
function playSample() {
  page = newPage({ title: SAMPLE.title });
  const timeline = [];
  begin({ sample: true, voices: false, names: SAMPLE.people });
  session.timeline = () => timeline; session.voices = true; say('Playing a sample');
  const s = session, turns = SAMPLE.turns.map(([who, text]) => [who, splitWords(text)]);
  s.voices = 'sample';
  let turn = 0, n = 0;
  const all = [];
  const step = () => {
    if (session !== s) return;
    if (turn >= turns.length) { s.endedAt = performance.now(); s.voices = false; finish(''); return; }
    const [who, words] = turns[turn];
    hearing(true);
    if (n < words.length) { if (n) timeline.at(-1).to = elapsed(); else timeline.push({ from: elapsed(), to: elapsed(), who }); all.push({ text: words[n++], at: performance.now() }); s.settled.push(who); put(all.length - 1, all.slice(-1)); s.play = setTimeout(step, 130); return; }
    turn++; n = 0; s.play = setTimeout(step, 700);
  };
  s.play = setTimeout(step, 400);
}

/* ---------- Keeping up with new lines ---------- */
let auto = 0;
function follow() {
  if (!following) return;
  auto = performance.now(); window.scrollTo(0, document.documentElement.scrollHeight);
}
addEventListener('scroll', () => {
  if (!session || performance.now() - auto < 150) return;
  following = innerHeight + scrollY > document.documentElement.scrollHeight - 120; $('follow').hidden = following;
}, { passive: true });
$('follow').onclick = () => { following = true; $('follow').hidden = true; follow(); };

/* ---------- Keeping the screen on ---------- */
let lock;
const awake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* fine without it */ } };
document.addEventListener('visibilitychange', () => { if (document.hidden) save(true); else if (session && !session.sample) awake(); });
addEventListener('beforeunload', (e) => { if (session && !session.sample) { session.listener?.flush(); page.seconds = Math.round(session.base + elapsed()); e.preventDefault(); } store.save(); });

/* ---------- Setup ---------- */
let learned = store.prefs().delay; // how late words turn up on this computer, from the last recording
function readPrefs() { return { many: $('setup').elements.mode.value === 'many', max: Number($('max').value), lang: $('lang').value, delay: learned }; }
function setUp() {
  const p = store.prefs(), mine = p.lang || LANGS.find(([c]) => c === navigator.language)?.[0] || LANGS.find(([c]) => c.slice(0, 2) === navigator.language.slice(0, 2))?.[0] || 'en-US';
  $('lang').append(...LANGS.map(([c, n]) => new Option(n, c, false, c === mine)));
  if (p.max) $('max').value = p.max;
  if (Voices.supported()) $('setup').elements.mode.value = p.many ? 'many' : 'one';
  else { $('manyPick').querySelector('input').disabled = true; $('manyText').textContent = 'Labeling voices needs a computer. On a phone, Noter still writes it all down.'; }
  const show = () => { $('maxField').hidden = $('setup').elements.mode.value !== 'many'; store.prefs(readPrefs()); };
  $('setup').onchange = show; show();
  $('privacy').textContent = 'Let people know you’re writing down what they say. Your browser turns speech into text, and some browsers, including Chrome, send the sound to their own service for that. Noter never saves the sound.';
  if (!Listener.supported()) say('This browser can’t turn speech into text. Open Noter in Chrome, Edge or Safari.');
}

/* ---------- Testing on your own computer ---------- */
const testing = location.hostname === 'localhost', LOG = 'noter.testlog';
function keepLog(s) {
  if (!testing) return;
  try { localStorage.setItem(LOG, JSON.stringify({ version: VERSION, when: new Date().toISOString(), browser: navigator.userAgent, tape: !!s.listener.tape, labels: !!s.voices, delay: s.delay, turns: s.voices ? s.timeline().map((x) => [+x.from.toFixed(1), +x.to.toFixed(1), x.who]) : [], words: s.words.map((w) => [w.text, +w.t.toFixed(2)]),
    lines: page.lines.map((l) => [page.people.findIndex((p) => p.id === l.who), +l.t.toFixed(1), l.text]), origin: Math.round(s.origin), events: s.listener.trace })); } catch { /* no room */ }
}
if (testing) {
  $('test').hidden = false; $('testVersion').textContent = 'Test version ' + VERSION;
  $('log').onclick = () => { if (session?.listener) keepLog(session); const x = localStorage.getItem(LOG); x ? download('noter-test-log.json', 'application/json', x) : toast('Record something first, then save the log.'); };
  setInterval(() => session?.listener && keepLog(session), 5000);
  // Never keep testing an old copy: reload when the files have changed.
  const check = async () => { try { const t = await (await fetch('js/version.js?' + Date.now(), { cache: 'no-store' })).text(); if (!session && t.includes('VERSION') && !t.includes(`'${VERSION}'`)) location.reload(); } catch { /* server closed */ } };
  addEventListener('focus', check); check();
}

/* ---------- Buttons ---------- */
$('setup').onsubmit = (e) => e.preventDefault();
$('record').onclick = () => (session ? (session.sample ? finish('') : stop()) : start());
$('sample').onclick = playSample;
$('newPage').onclick = () => { if (open(null)) closeIndex(); };
$('openIndex').onclick = () => { document.body.classList.add('index-open'); $('openIndex').setAttribute('aria-expanded', 'true'); $('newPage').focus(); };
$('closeIndex').onclick = () => { closeIndex(); $('openIndex').focus(); };
$('search').oninput = renderPages;
$('title').oninput = () => { page.title = $('title').value; if (store.get(page.id)) { save(); renderPages(); } };
$('title').onkeydown = (e) => { if (e.key === 'Enter') e.target.blur(); };
$('copy').onclick = async () => { try { await navigator.clipboard.writeText(asText(page)); toast('Copied the whole page.'); } catch { toast('This browser wouldn’t let Noter copy. Try Download.'); } };
$('downloads').addEventListener('toggle', (e) => { if (e.newState === 'open') place2($('downloads'), $('downloadBtn')); });
function place2(menu, a) { const r = a.getBoundingClientRect(), m = menu.getBoundingClientRect(); menu.style.left = Math.max(8, Math.min(r.left, innerWidth - m.width - 8)) + 'px'; menu.style.top = r.bottom + 4 + 'px'; }
$('downloads').onclick = (e) => {
  const kind = e.target.dataset.get; if (!kind) return; $('downloads').hidePopover();
  if (kind === 'txt') download(fileName(page, 'txt'), 'text/plain', asText(page));
  if (kind === 'csv') download(fileName(page, 'csv'), 'text/csv', asCsv(page));
  if (kind === 'print') { const t = document.title; document.title = heading(page); window.print(); document.title = t; }
};
$('remove').onclick = () => {
  const gone = page, at = store.pages.indexOf(gone); store.pages.splice(at, 1); save(true); open(null);
  toast(`Deleted “${heading(gone)}”.`, 'Undo', () => { store.pages.splice(at, 0, gone); save(true); if (!session) open(gone.id); else renderPages(); });
};

setUp(); render(); renderPages();
if (store.pages.length) save();
