import { Store, newPage, uid, clock, wordCount } from './store.js';
import { Listener, splitWords } from './listener.js';
import { Voices } from './voices.js';
import { compose } from './compose.js';
import { asText, asCsv, download, fileName, heading, nameOf } from './export.js';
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
  $('lines').replaceChildren(); $('pencil').hidden = true; say('');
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
function write(el, text, fresh) {
  const old = el.dataset.text ?? '';
  if (old === text) return;
  el.dataset.text = text;
  if (!fresh || still.matches || !text.startsWith(old)) { plain(el, text); return; }
  // Keep the words already there and ink in the new ones.
  const words = text.slice(old.length).match(/\s*\S+/g) || [];
  words.forEach((w, i) => { const s = document.createElement('span'); s.className = 'w'; s.style.setProperty('--i', Math.min(i, 30)); s.textContent = w; el.append(s); });
  clearTimeout(el.settle);
  el.settle = setTimeout(() => { if (el !== document.activeElement) plain(el, el.dataset.text); }, 250 + Math.min(words.length, 30) * 55);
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
    el.style.setProperty('--voice', INKS[Math.max(0, page.people.findIndex((p) => p.id === l.who)) % INKS.length]);
    el.classList.toggle('star', !!l.star);
    const mark = el.querySelector('.mark'); mark.setAttribute('aria-pressed', !!l.star); mark.setAttribute('aria-label', 'Highlight this line'); mark.title = 'Highlight';
    const said = el.querySelector('.said'); said.setAttribute('aria-label', name ? `${name} said` : 'Line');
    if (editing !== l.id) write(said, l.text, !!session);
    last = el;
  });
  if (session) follow();
}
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
$('lines').addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target.matches('.said')) e.target.blur(); });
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
  const move = (label, id) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = () => { l.who = id ?? addPerson().id; l.locked = true; l.held = false; whoLine = null; prune(); save(); renderLines(); $('whoMenu').hidePopover(); }; return b; };
  const note = document.createElement('p'); note.textContent = 'Or move only this line to';
  $('whoMove').replaceChildren(note, ...page.people.filter((p) => p.id !== l.who).map((p) => move(p.name, p.id)), move('Someone new'));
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
  const lines = compose(s.words, s.voices ? s.timeline() : null, kept).map((l) => {
    if (l.id) return l;
    const was = old.get(l.from);
    let who = null;
    if (l.who !== null) { if (!s.who.has(l.who)) s.who.set(l.who, addPerson(s.names?.[l.who]).id); who = s.who.get(l.who); }
    return { id: was && !kept.includes(was) ? was.id : uid(), t: s.base + l.t, who, text: l.text, star: was?.star, from: l.from, to: l.to };
  });
  page.lines = [...s.before, ...lines];
  prune(); keep(); save(); renderLines(); renderMeta();
}
function heard(words) {
  if (!session || !words.length) return;
  words.forEach((w, i) => session.words.push({ text: w.text, t: Math.max(0, (w.at - session.origin) / 1000), end: i === words.length - 1 }));
  recompose();
}
function partial(text) { $('pencil').textContent = text; $('pencil').hidden = !text; if (text) follow(); }

function begin(over) {
  session = { words: [], who: new Map(), before: [...page.lines], base: page.seconds, origin: performance.now(), voices: false, ...over };
  following = true; partial(''); render();
  session.tick = setInterval(() => { $('time').textContent = clock(session.base + elapsed()); renderMeta(); }, 500);
  $('time').textContent = clock(session.base);
}
async function start() {
  const prefs = readPrefs(); store.prefs(prefs);
  const many = (page.lines.length ? page.many : prefs.many) && Voices.supported();
  page.many = many;
  begin({});
  const s = session;
  if (many) {
    say('Waiting for the microphone');
    // The voice model loads while the writing starts. Sound waits in line until it’s ready, then labels catch up.
    const lost = () => { if (session === s && !s.lost) { s.lost = true; toast('Voice labels aren’t working. Noter is still writing.'); } };
    voices.onerror = lost;
    try {
      voices.load().then(() => { s.ready = true; if (session === s && !s.stopping) say('Listening and labeling voices'); }, lost);
      await voices.start(prefs.max);
      if (session !== s) { voices.release(); return; }
      s.voices = true; s.origin = voices.startedAt; s.timeline = () => voices.timeline;
      voices.onchange = () => session === s && recompose();
    } catch (e) {
      if (session !== s) return;
      if (e.name === 'NotAllowedError' || e.name === 'NotFoundError') { fatal(e.name === 'NotFoundError' ? 'audio-capture' : 'not-allowed'); return; }
      s.origin = performance.now(); lost();
    }
  }
  s.listener = new Listener({ lang: prefs.lang, on: {
    partial, words: heard, fatal,
    state: (x) => { if (session === s && !s.stopping) say(x === 'listening' ? (s.ready ? 'Listening and labeling voices' : s.voices && !s.lost ? 'Listening. Voice labels will catch up.' : 'Listening') : x === 'offline' ? 'No connection. Trying again.' : 'Reconnecting'); },
  } });
  say('Waiting for the microphone');
  s.listener.start(); awake();
}
function fatal(code) { const text = PROBLEMS[code] || 'Something stopped the microphone. Try again.'; finish(text); }
async function stop() {
  const s = session; if (!s || s.stopping) return;
  s.stopping = true; s.endedAt = performance.now(); clearTimeout(s.play); render();
  say('Writing the last words');
  await s.listener?.stop();
  if (s.voices) { say('Checking who said what'); await voices.stop(); if (session === s) recompose(); }
  if (session === s) finish('');
}
function finish(message) {
  const s = session; if (!s) return;
  clearInterval(s.tick); clearTimeout(s.play);
  if (s.voices) voices.release();
  page.seconds = Math.round(s.base + elapsed());
  const wrote = s.words.length > 0;
  session = null; partial('');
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
  const step = () => {
    if (session !== s) return;
    if (turn >= turns.length) { s.endedAt = performance.now(); s.voices = false; finish(''); return; }
    const [who, words] = turns[turn];
    if (n < words.length) { n++; timeline.push({ t: elapsed(), who }); partial(words.slice(0, n).join(' ')); s.play = setTimeout(step, 110); return; }
    partial(''); const now = performance.now();
    heard(words.map((text, i) => ({ text, at: now - (words.length - i) * 100 })));
    turn++; n = 0; s.play = setTimeout(step, 650);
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
addEventListener('beforeunload', (e) => { if (session && !session.sample) { const p = $('pencil').textContent; if (p) heard(splitWords(p).map((text) => ({ text, at: performance.now() }))); page.seconds = Math.round(session.base + elapsed()); e.preventDefault(); } store.save(); });

/* ---------- Setup ---------- */
function readPrefs() { return { many: $('setup').elements.mode.value === 'many', max: Number($('max').value), lang: $('lang').value }; }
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
