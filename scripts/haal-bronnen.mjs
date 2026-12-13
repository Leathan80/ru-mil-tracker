// Het voorbereidende werk van de dagelijkse analysetaak: kandidaten ontdubbelen en
// bronteksten klaarzetten. Het oordeel (wat is een entry waard, wat hoort bij elkaar)
// blijft bij Claude.
//
//   node scripts/haal-bronnen.mjs lijst [--sinds 2026-12-12T06:00]
//       Haalt feed.json en pretag.json van de live site en schrijft de nog niet
//       gebruikte items naar analysis/werk/<datum>/lijst.md, met daaronder de entries
//       van de laatste week (om updates te herkennen). Zonder --sinds: alles vanaf
//       12 uur voor de vorige analyse.
//
//   node scripts/haal-bronnen.mjs haal <itemId|url> [...]
//       Haalt de artikelteksten op naar analysis/werk/<datum>/<id>.txt. Regel 1 is een
//       kant-en-klare sourceRef (JSON), daarna volgt de tekst. Exitcode 1 als er iets
//       niet gelukt is; per item staat erbij waarom.
//
// Google News-links: het echte adres wordt gezocht in de openbare overzichten van het
// medium zelf (OVERZICHT) en pas gebruikt als de paginatitel overeenkomt. Niet gevonden?
// Dan meldt het script dat; open de link in de Browser-tool en geef het echte adres mee
// als  <itemId>=<url>.
//
// analysis/werk/ staat in .gitignore.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const curl = promisify(execFile);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LIVE = 'https://ru-mil-tracker.web.app/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0 Safari/537.36';
const MIN_TEKST = 250; // korter dan dit is bij een artikel bijna altijd een mislukte uitlezing

// Waar staan de recente artikelen van media die de feed alleen via Google News kent?
// `raad` bouwt een adres uit de titel; het wordt net zo goed op paginatitel gecontroleerd.
export const OVERZICHT = {
  militarnyi: { lijsten: ['https://militarnyi.com/en/news/', 'https://militarnyi.com/en/news/?page=2', 'https://militarnyi.com/en/news/?page=3', 'https://militarnyi.com/en/news/feed/'] },
  kyivindep: { lijsten: ['https://kyivindependent.com/news-archive/rss/', 'https://kyivindependent.com/tag/russia/', 'https://kyivindependent.com/tag/war/'], raad: (t) => `https://kyivindependent.com/${slug(t)}/` },
  defexpress: { lijsten: ['https://en.defence-ua.com/', 'https://en.defence-ua.com/news/', 'https://en.defence-ua.com/weapon_and_tech/', 'https://en.defence-ua.com/analysis/', 'https://en.defence-ua.com/industries/'] },
  isw: { lijsten: ['https://understandingwar.org/feed/'], raad: (t) => `https://understandingwar.org/research/russia-ukraine/${slug(t)}/` },
};

// Vanaf deze regel volgt geen artikel meer (reacties, zijbalk, donatieblok).
const EINDE = {
  'topwar.ru': /^Подписывайтесь и будьте в курсе/,
  'armyinform.com.ua': /^(Якщо вам цікавий мілітарний контент|@armyinformcomua|\d{1,2}:\d{2}$)/,
};
const RUIS = /patreon|AI-generated content|translated and edited by humans|Support Ukrainska Pravda|Your support helps us|helped international readers understand|^Read more:|PrivatBank|cookie/i;
const GEBLOKKEERD = /gesanctioneerde partijen|VodafoneZiggo is verplicht/;

export const slug = (t) => t.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/['’‘"“”]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const woorden = (t) => new Set(slug(t).split('-').filter((w) => w.length > 2 || /\d/.test(w)));
// Welk deel van de woorden van a komt ook in b voor?
export function dekking(a, b) {
  const A = woorden(a), B = woorden(b);
  if (!A.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / A.size;
}

const ENT = { nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', laquo: '«', raquo: '»', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…' };
export const ontcijfer = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const kaal = (h) => ontcijfer(h.replace(/<\/?(?:a|b|i|u|em|strong|span|sup|sub|mark)\b[^>]*>/gi, '').replace(/<[^>]+>/g, ' ')).replace(/[​﻿]/g, '').replace(/\s+/g, ' ').trim();

// Via curl met browser-user-agent, zoals de procedure (§3) voorschrijft: Ukrainska Pravda,
// Euromaidan Press en ISW geven Node's fetch een 403.
async function pagina(url) {
  if (!/^https?:\/\//.test(url)) return { status: 0, url, html: '', fout: 'ongeldig adres' };
  for (let poging = 1; ; poging++) {
    try {
      const { stdout } = await curl('curl', ['-sSL', '-4', '-m', '40', '--compressed', '--proto', '=http,https', '-A', UA, '-w', '\n%{http_code} %{url_effective}', '--', url], { encoding: 'utf8', maxBuffer: 5e7 });
      const n = stdout.lastIndexOf('\n');
      const [status, eind] = stdout.slice(n + 1).split(' ');
      return { status: +status, url: eind, html: stdout.slice(0, n) };
    } catch (e) {
      if (poging === 2) return { status: 0, url, html: '', fout: (e.stderr || e.message).trim().slice(0, 120) };
    }
  }
}

export function linksUit(html, basis) {
  const uit = new Map(); // adres -> langste bijbehorende titel
  const zet = (u, t) => {
    try {
      const a = new URL(ontcijfer(u), basis);
      for (const k of [...a.searchParams.keys()]) if (k.startsWith('utm_')) a.searchParams.delete(k);
      u = a.href;
    } catch { return; }
    if ((uit.get(u) ?? '').length < t.length || !uit.has(u)) uit.set(u, t);
  };
  for (const [, item] of html.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const pak = (tag) => (item.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`)) || [])[1]?.replace(/<!\[CDATA\[|\]\]>/g, '').trim();
    if (pak('link')) zet(pak('link'), kaal(pak('title') || ''));
  }
  for (const [, href, binnen] of html.matchAll(/<a\b[^>]*?href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const alt = (binnen.match(/alt="([^"]+)"/) || [])[1] || '';
    const tekst = kaal(binnen);
    zet(href, tekst.length >= alt.length ? tekst : ontcijfer(alt));
  }
  return uit;
}

// Beste kandidaat bij een titel; null als niets overtuigend genoeg is.
export function besteLink(titel, links) {
  let best = null;
  for (const [url, t] of links) {
    const laatste = decodeURIComponent(new URL(url).pathname).split('/').filter(Boolean).pop() || '';
    const score = Math.max(t ? Math.min(dekking(titel, t), dekking(t, titel)) : 0, slug(laatste).split('-').length >= 4 ? dekking(slug(laatste), titel) * 0.9 : 0);
    if (score >= 0.75 && (!best || score > best.score)) best = { url, score };
  }
  return best?.url ?? null;
}

export function artikel(html, host) {
  const meta = (n) => (html.match(new RegExp(`<meta[^>]+(?:property|name)="${n}"[^>]+content="([^"]+)"`, 'i')) || html.match(new RegExp(`<meta[^>]+content="([^"]+)"[^>]+(?:property|name)="${n}"`, 'i')) || [])[1];
  const titel = ontcijfer(meta('og:title') || (html.match(/<title[^>]*>([^<]+)/i) || [])[1] || '').trim();
  const datum = meta('article:published_time') || (html.match(/"datePublished":\s*"([^"]+)/) || [])[1];
  const schoon = html.replace(/<(script|style|nav|header|footer|aside|noscript)\b[\s\S]*?<\/\1>/gi, '');
  const einde = EINDE[host.replace(/^www\./, '')];
  const regels = [];
  for (const [, , binnen] of schoon.matchAll(/<(p|li|h1|h2|h3|blockquote)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)) {
    const r = kaal(binnen);
    if (einde?.test(r)) break;
    if (r.length > 40 && !RUIS.test(r) && !regels.includes(r)) regels.push(r);
  }
  return { titel, datum, regels };
}

// Regels die in (bijna) alle artikelen van een site staan zijn sjabloon (menu, zijbalk).
// Bewust ruim: een achtergrondalinea die een medium in twee of drie artikelen herhaalt is
// inhoud en moet blijven. Wat rommel te veel is beter dan stil verdwenen tekst.
export function zonderSjabloon(artikelen) {
  const telling = new Map();
  for (const a of artikelen) for (const r of new Set(a.regels)) {
    const k = `${a.host}\n${r}`;
    telling.set(k, (telling.get(k) || 0) + 1);
  }
  const perHost = (h) => artikelen.filter((a) => a.host === h).length;
  for (const a of artikelen) {
    const grens = Math.max(3, Math.ceil(perHost(a.host) * 0.6));
    a.regels = a.regels.filter((r) => telling.get(`${a.host}\n${r}`) < grens);
  }
  return artikelen;
}

const lees = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const werkmap = () => {
  const d = new Date();
  const dag = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const p = join(ROOT, 'analysis', 'werk', dag);
  mkdirSync(p, { recursive: true });
  return p;
};
function alleItems() {
  const m = new Map();
  for (const it of [...lees('public/feed.json').items, ...lees('public/pretag.json').candidates]) m.set(it.id, { ...m.get(it.id), ...it });
  return m;
}

async function lijst(args) {
  const i = args.indexOf('--sinds');
  const vorige = lees('public/analysis.json');
  const sinds = i >= 0 ? new Date(args[i + 1]) : new Date(new Date(vorige.updated) - 12 * 3600e3);
  if (Number.isNaN(+sinds)) { console.error('FOUT: --sinds is geen geldige datum'); process.exit(1); }

  for (const f of ['feed.json', 'pretag.json']) {
    const r = await pagina(LIVE + f);
    try { JSON.parse(r.html); } catch { console.error(`FOUT: ${f} niet opgehaald (${r.status} ${r.fout || ''})`); process.exit(1); }
    writeFileSync(join(ROOT, 'public', f), r.html);
  }
  const gebruikt = new Set();
  for (const e of [...vorige.entries, ...lees('public/history.json').events]) for (const s of e.sourceRefs || []) { gebruikt.add(s.url); if (s.itemId) gebruikt.add(s.itemId); }

  const items = [...alleItems().values()].filter((c) => !gebruikt.has(c.id) && !gebruikt.has(c.url));
  const nieuw = items.filter((c) => new Date(c.date) >= sinds);
  const rij = (c) => `${c.id}|${c.score ?? '-'}|${c.date.slice(5, 16)}|${c.source}|${c.title.replace(/\s+/g, ' ').slice(0, 190)}`;
  const blok = (kop, f) => {
    const r = nieuw.filter(f).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.date.localeCompare(a.date));
    return `## ${kop} (${r.length})\n\n${r.map(rij).join('\n')}\n`;
  };
  const week = new Date(Date.now() - 7 * 864e5).toISOString();
  const recent = vorige.entries.filter((e) => (e.updatedAt || e.firstSeen || '') > week);
  const pad = join(werkmap(), 'lijst.md');
  writeFileSync(pad, [
    `# Kandidaten vanaf ${sinds.toISOString()}\n\nid|score|datum|bron|titel. Al gebruikte items zijn weggelaten.\n`,
    blok('Verified, met score', (c) => c.stream === 'verified' && c.score != null),
    blok('Single-source, met score', (c) => c.stream === 'single' && c.score != null),
    blok('Overig uit de feed', (c) => c.score == null),
    `## Entries van de laatste 7 dagen (${recent.length})\n\n${recent.map((e) => `${e.id}|sig${e.significance}|${e.title.slice(0, 200)}`).join('\n')}\n`,
  ].join('\n'));
  console.log(`${nieuw.length} nieuwe items, ${items.length - nieuw.length} oudere ongebruikte weggelaten, ${recent.length} recente entries\n${pad}`);
}

async function zoekAdres(it, overzichten) {
  const o = OVERZICHT[it.source];
  if (!o) return null;
  if (!overzichten.has(it.source)) overzichten.set(it.source, (async () => {
    const links = new Map();
    for (const u of o.lijsten) {
      const r = await pagina(u);
      if (r.status === 200) for (const [k, v] of linksUit(r.html, r.url)) if (new URL(k).host === new URL(u).host && (links.get(k) ?? '').length <= v.length) links.set(k, v);
    }
    return links;
  })());
  return besteLink(it.title, await overzichten.get(it.source)) || o.raad?.(it.title) || null;
}

async function haalEen(arg, items, overzichten) {
  const m = arg.match(/^([0-9a-f]{12})(?:=(https?:\/\/.+))?$/);
  if (!m && !/^https?:\/\//.test(arg)) return { id: arg, fout: 'geen itemId of adres' };
  const it = m ? items.get(m[1]) : null;
  if (m && !it) return { id: m[1], fout: 'staat niet in feed of pretag' };
  const id = m ? m[1] : 'x-' + createHash('sha1').update(arg).digest('hex').slice(0, 10);
  let url = m ? m[2] || it.url : arg;
  const gezocht = new URL(url).host === 'news.google.com';
  if (gezocht) {
    url = await zoekAdres(it, overzichten);
    if (!url) return { id, titel: it.title, fout: `echt adres niet gevonden; open in de Browser-tool: ${it.url}` };
  }
  const tg = url.match(/^https:\/\/t\.me\/(?:s\/)?([^/]+)\/(\d+)/);
  const r = await pagina(tg ? `https://t.me/${tg[1]}/${tg[2]}?embed=1&mode=tme` : url);
  if (r.status !== 200) {
    const reden = r.status ? `HTTP ${r.status}` : r.fout;
    return { id, titel: it?.title, fout: gezocht ? `geraden adres klopt niet (${reden}); open in de Browser-tool: ${it.url}` : reden };
  }
  if (GEBLOKKEERD.test(r.html)) return { id, titel: it?.title, fout: 'door de provider geblokkeerd (EU-sancties); overslaan' };
  const ref = { ...(it && { itemId: id }), title: it?.title, url: tg ? url : it && !gezocht && !m[2] ? it.url : r.url, source: it?.sourceName || it?.source, date: it?.date };
  if (tg) {
    const t = (r.html.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/) || [])[1];
    if (!t) return { id, titel: it?.title, fout: 'geen berichttekst (alleen beeld of verwijderd)' };
    return { id, host: 't.me', ref, regels: [ontcijfer(t.replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '')).trim()], tg: true, it };
  }
  const host = new URL(r.url).host;
  const a = artikel(r.html, host);
  if (gezocht && Math.max(dekking(it.title, a.titel), dekking(a.titel, it.title)) < 0.7) return { id, titel: it.title, fout: `paginatitel wijkt af ("${a.titel.slice(0, 70)}"); open in de Browser-tool: ${it.url}` };
  if (!ref.title) ref.title = a.titel;
  if (!ref.source) ref.source = host.replace(/^www\./, '');
  if (!ref.date) { const d = new Date(a.datum); if (Number.isNaN(+d)) delete ref.date; else ref.date = d.toISOString(); }
  return { id, host, ref, regels: a.regels, it };
}

async function haal(args) {
  if (!args.length) { console.error('Gebruik: node scripts/haal-bronnen.mjs haal <itemId|itemId=url|url> [...]'); process.exit(1); }
  const items = alleItems(), overzichten = new Map(), uit = [], rij = [...new Set(args)];
  await Promise.all(Array.from({ length: 4 }, async () => { // vier tegelijk, beleefd genoeg voor kleine sites
    for (let a; (a = rij.shift());) uit.push(await haalEen(a, items, overzichten).catch((e) => ({ id: a, fout: e.message })));
  }));
  const goed = uit.filter((u) => !u.fout), map = werkmap();
  zonderSjabloon(goed.filter((u) => !u.tg));
  for (const u of goed) {
    const tekst = u.regels.join('\n');
    if (!u.tg && tekst.length < MIN_TEKST) { u.fout = `maar ${tekst.length} tekens tekst gevonden; lees ${u.ref.url} in de Browser-tool`; continue; }
    const stroom = u.it ? `stream: ${u.it.stream}${u.it.origin ? `, origin: ${u.it.origin}` : ''}${u.it.state ? ', staatsbron' : ''}` : 'stream: niet uit de feed, zelf bepalen';
    writeFileSync(join(map, `${u.id}.txt`), `${JSON.stringify(u.ref)}\n${stroom}\n\n${tekst}\n`);
    console.log(`ok    ${u.id}  ${String(tekst.length).padStart(6)}  ${u.ref.url.slice(0, 110)}${u.tg && tekst.endsWith('…') ? '  (LET OP: afgekapt)' : ''}`);
  }
  const mis = uit.filter((u) => u.fout);
  for (const u of mis) console.log(`MIS   ${u.id}  ${(u.titel || '').slice(0, 60)} — ${u.fout}`);
  console.log(`\n${uit.length - mis.length} opgehaald, ${mis.length} mislukt\n${map}`);
  if (mis.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'lijst') await lijst(args);
  else if (cmd === 'haal') await haal(args);
  else { console.error('Gebruik: node scripts/haal-bronnen.mjs lijst|haal ...'); process.exit(1); }
}
