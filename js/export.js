import { clock } from './store.js';
export const nameOf = (page, who) => page.people.find((p) => p.id === who)?.name ?? '';
export const heading = (page) => page.title || 'Untitled page';

export function asText(page) {
  const date = new Date(page.created).toLocaleString([], { dateStyle: 'long', timeStyle: 'short' });
  const body = page.lines.filter((l) => l.text.trim()).map((l) => {
    const n = nameOf(page, l.who);
    return `[${clock(l.t)}] ${n ? n + ': ' : ''}${l.text}`;
  });
  return `${heading(page)}\n${date}\n\n${body.join('\n\n')}\n`;
}
/** Quotes a cell, and stops spreadsheets from running text that looks like a formula. */
const cell = (v) => `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
export function asCsv(page) {
  const rows = [['Time', 'Speaker', 'Text', 'Highlighted'], ...page.lines.filter((l) => l.text.trim()).map((l) => [clock(l.t), nameOf(page, l.who), l.text, l.star ? 'yes' : ''])];
  return '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
export const fileName = (page, ext) => (heading(page).replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 60) || 'noter') + '.' + ext;
export function download(name, type, text) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
