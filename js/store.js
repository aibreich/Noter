// Pages are kept in this browser's own storage.
const KEY = 'noter.pages.v2', OLD = 'noterAppData', PREFS = 'noter.prefs.v2';
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export function clock(s) {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
}
export const wordCount = (page) => page.lines.reduce((n, l) => n + (l.text.trim() ? l.text.trim().split(/\s+/).length : 0), 0);

export function newPage(over = {}) {
  return { id: uid(), title: '', created: Date.now(), seconds: 0, people: [], lines: [], ...over };
}

/** Notecards saved by the first version of Noter become pages, so nobody loses notes. */
export function fromOld(raw) {
  try {
    const { notecards = [] } = JSON.parse(raw) || {};
    return notecards.filter((c) => c?.content).map((c) => newPage({
      title: 'Imported notes', created: Number(c.id) || Date.now(), seconds: c.sessionDuration || 0,
      lines: [{ id: uid(), t: 0, who: null, text: String(c.content) }],
    }));
  } catch { return []; }
}

export class Store {
  constructor(storage) {
    this.storage = storage; this.pages = []; this.ok = true;
    try {
      const saved = storage.getItem(KEY);
      this.pages = saved ? JSON.parse(saved) : fromOld(storage.getItem(OLD));
    } catch { this.ok = false; }
  }
  /** Returns false if the browser refused to save. */
  save() {
    try { this.storage.setItem(KEY, JSON.stringify(this.pages)); this.ok = true; } catch { this.ok = false; }
    return this.ok;
  }
  get(id) { return this.pages.find((p) => p.id === id); }
  sorted() { return [...this.pages].sort((a, b) => b.created - a.created); }
  search(q) {
    const s = q.trim().toLowerCase();
    if (!s) return this.sorted().map((page) => ({ page }));
    return this.sorted().map((page) => {
      const line = page.lines.find((l) => l.text.toLowerCase().includes(s));
      const named = page.title.toLowerCase().includes(s) || page.people.some((p) => p.name.toLowerCase().includes(s));
      return line || named ? { page, line } : null;
    }).filter(Boolean);
  }
  prefs(next) {
    try {
      if (next) this.storage.setItem(PREFS, JSON.stringify(next));
      return JSON.parse(this.storage.getItem(PREFS)) || {};
    } catch { return next || {}; }
  }
}
