/* Builds data/safety.json from the open data of the German Federal Foreign Office
 * (Auswärtiges Amt, "Reise- und Sicherheitshinweise", https://www.auswaertiges-amt.de/opendata/travelwarning).
 * Run from worn-road-v2/: node scripts/build-safety.cjs
 * Uses curl so the environment's proxy settings apply. Needs network access to www.auswaertiges-amt.de.
 */
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const BASE = 'https://www.auswaertiges-amt.de/opendata/travelwarning';
const get = url => JSON.parse(execFileSync('curl', ['-s', '-m', '40', '--fail', url], { maxBuffer: 64 * 1024 * 1024 }).toString('utf8'));

const decode = s => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const text = html => decode(String(html || '').replace(/<br\s*\/?>/gi, ' ').replace(/<\/(p|li|h\d)>/gi, ' . ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').replace(/(\s\.)+/g, '.').replace(/\.\s*\./g, '.').trim();
const cut = (s, n) => (s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, '') + ' …');

/** The text of one top-level section, from its <h2>/<h3> heading to the next heading of the same kind. */
function section(html, startRe, stopRe) {
  const heads = [...html.matchAll(/<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/gi)].map(m => ({ i: m.index, end: m.index + m[0].length, title: text(m[2]) }));
  const a = heads.find(h => startRe.test(h.title));
  if (!a) return '';
  const b = heads.find(h => h.i > a.i && stopRe.test(h.title));
  return text(html.slice(a.end, b ? b.i : undefined));
}

const list = get(BASE).response;
const out = { source: 'Auswärtiges Amt – Reise- und Sicherheitshinweise (Open Data)', sourceUrl: BASE, fetchedAt: new Date().toISOString(), countries: {} };
let n = 0;
for (const [id, v] of Object.entries(list)) {
  if (!v || typeof v !== 'object' || !v.countryCode) continue;
  const level = v.warning ? 'warning' : v.partialWarning ? 'partial' : v.situationWarning ? 'situation' : v.situationPartWarning ? 'situationPart' : 'none';
  const entry = { level, name: v.countryName, updated: new Date(v.lastModified * 1000).toISOString().slice(0, 10), url: 'https://www.auswaertiges-amt.de/de/service/' + id };
  try {
    const detail = Object.values(get(BASE + '/' + id).response).find(x => x && typeof x === 'object' && x.content);
    if (detail) {
      const html = detail.content;
      const current = section(html, /^Aktuelles/i, /^Sicherheit/i);
      const security = section(html, /^Sicherheit/i, /^(Terrorismus|Innenpolitische Lage|Kriminalität|Natur und Klima|Reiseinfos)/i);
      if (current) entry.current = cut(current, 700);
      if (security) entry.security = cut(security, level === 'none' ? 300 : 900);
    }
  } catch (e) { /* keep the status without text */ }
  out.countries[v.countryCode] = entry;
  n++;
}
fs.writeFileSync(path.join(__dirname, '..', 'data', 'safety.json'), JSON.stringify(out));
console.log('countries', n, 'warnings', Object.values(out.countries).filter(c => c.level !== 'none').length);
