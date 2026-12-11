// Voegt de entries van een dagelijkse analyserun samen in public/analysis.json en
// public/history.json. Alles wat hier gebeurt is mechanisch; het oordeel (welke
// ontwikkelingen, samenvattingen, category, significance, countries, milestones)
// komt van de analist en staat al in de inbox-bestanden.
//
// Invoer: analysis/inbox/*.json — elk bestand is een JSON-array van entry-objecten.
//   Nieuwe entry:  alle velden van een analysis-entry ZONDER id en firstSeen.
//   Update:        "changeFlag": "update" plus het "id" van de bestaande entry, met de
//                  volledige bijgewerkte tekst en de NIEUWE sourceRefs (oude blijven staan).
//   Tijdlijn:      elke entry met significance >= 2 krijgt een veld
//                  "history": { "nl": "...", "en": "..." } (1-2 zinnen; bij een update
//                  beginnend met "Update: "). Dat veld komt niet in analysis.json.
//
// Het script:
//   - kent id's toe (e-JJJJMMDD-NN, single-stream e-JJJJMMDD-sNN; telt door na
//     bestaande id's van dezelfde dag), zet firstSeen, publishedAt (vroegste
//     sourceRef-datum) en changeFlag; verwijdert changeFlag van oudere entries;
//   - voegt bij updates de sourceRefs samen en zet updatedAt;
//   - ruimt op: verified > 30 dagen, single > 90 dagen (op updatedAt/firstSeen);
//   - zet tijdlijn-events vooraan in history.json;
//   - controleert vorm en stroomscheiding (een verified-entry mag geen sourceRef uit
//     de single-stroom bevatten en andersom, gecontroleerd via feed/pretag);
//   - draait crawler/valideer.mjs op het resultaat vóór er iets wordt weggeschreven;
//   - verplaatst de verwerkte inbox-bestanden naar analysis/inbox/verwerkt/<datum>/.
//
// Gebruik:
//   node scripts/merge-entries.mjs            proefdraai: laat zien wat er zou gebeuren
//   node scripts/merge-entries.mjs --write    echt wegschrijven
//   opties: --inbox <map>   --date JJJJ-MM-DD (standaard: vandaag, lokale tijd)

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (naam, standaard) => { const i = args.indexOf(naam); return i >= 0 ? args[i + 1] : standaard; };
const WRITE = args.includes('--write');
const INBOX = resolve(opt('--inbox', join(ROOT, 'analysis', 'inbox')));
const vandaag = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const DATUM = opt('--date', vandaag);
if (!/^\d{4}-\d{2}-\d{2}$/.test(DATUM)) stop(`--date moet JJJJ-MM-DD zijn, kreeg "${DATUM}"`);
const DAG = DATUM.replace(/-/g, '');
const NU = new Date().toISOString().replace(/\.\d+Z$/, '.000Z');

const CATEGORIES = ['ttp', 'weapon', 'org'];
const STREAMS = ['verified', 'single'];

function stop(msg) { console.error(`FOUT: ${msg}`); process.exit(1); }
const lees = (p) => JSON.parse(readFileSync(p, 'utf8'));
const schrijf = (p, data) => writeFileSync(p, JSON.stringify(data, null, 2) + '\n');

// ---------- invoer ----------
if (!existsSync(INBOX)) stop(`inbox ${INBOX} bestaat niet`);
const bestanden = readdirSync(INBOX).filter((f) => f.endsWith('.json')).sort();
if (!bestanden.length) stop(`geen .json-bestanden in ${INBOX}`);

const analysis = lees(join(ROOT, 'public', 'analysis.json'));
const history = lees(join(ROOT, 'public', 'history.json'));
const topics = Object.keys((existsSync(join(ROOT, 'public', 'pretag.json')) && lees(join(ROOT, 'public', 'pretag.json')).topics) || {});

// stroom per itemId uit feed en pretag, voor de stroomscheiding
const stroomVan = new Map();
for (const f of ['feed.json', 'pretag.json']) {
  const p = join(ROOT, 'public', f);
  if (!existsSync(p)) continue;
  const d = lees(p);
  for (const it of [...(d.items || []), ...(d.candidates || [])]) if (it.id && it.stream) stroomVan.set(it.id, it.stream);
}

const fouten = [];
const nieuw = [], updates = [];
for (const f of bestanden) {
  let arr;
  try { arr = lees(join(INBOX, f)); } catch (e) { stop(`${f}: geen geldige JSON (${e.message})`); }
  if (!Array.isArray(arr)) stop(`${f}: verwacht een JSON-array`);
  arr.forEach((e, i) => {
    const w = `${f}[${i}]${e.id ? ' ' + e.id : ''}`;
    e._bron = w;
    if (e.changeFlag === 'update') {
      if (!e.id) fouten.push(`${w}: update zonder id`);
      updates.push(e);
    } else {
      if (e.id) fouten.push(`${w}: nieuwe entry mag geen id hebben (zet changeFlag "update" voor een update)`);
      nieuw.push(e);
    }
    if (!STREAMS.includes(e.stream)) fouten.push(`${w}: stream moet verified of single zijn`);
    if (!CATEGORIES.includes(e.category)) fouten.push(`${w}: category moet ttp, weapon of org zijn`);
    if (![1, 2, 3].includes(e.significance)) fouten.push(`${w}: significance moet 1, 2 of 3 zijn`);
    if (typeof e.syndicate !== 'boolean') fouten.push(`${w}: syndicate ontbreekt (true/false)`);
    if (e.syndicate && e.significance < 2) fouten.push(`${w}: syndicate true vereist significance >= 2`);
    for (const k of ['title', 'titleNl', 'enSummary', 'nlSummary']) if (!e[k] || typeof e[k] !== 'string') fouten.push(`${w}: ${k} ontbreekt`);
    if (!Array.isArray(e.topics) || !e.topics.length) fouten.push(`${w}: topics ontbreekt`);
    else if (topics.length) for (const t of e.topics) if (!topics.includes(t)) fouten.push(`${w}: onbekend topic "${t}"`);
    if (e.stream === 'single' && !e.origin) fouten.push(`${w}: single-entry zonder origin`);
    if (e.stream === 'verified' && (e.origin || e.milblogger)) fouten.push(`${w}: verified-entry met origin/milblogger`);
    if (!Array.isArray(e.sourceRefs) || !e.sourceRefs.length) fouten.push(`${w}: sourceRefs ontbreekt`);
    for (const s of e.sourceRefs || []) {
      if (!s.url || !s.title || !s.source) fouten.push(`${w}: sourceRef zonder url/title/source`);
      if (s.date && Number.isNaN(Date.parse(s.date))) fouten.push(`${w}: ongeldige datum "${s.date}" in sourceRef`);
      const st = s.itemId && stroomVan.get(s.itemId);
      if (st && st !== e.stream) fouten.push(`${w}: sourceRef ${s.itemId} komt uit de ${st}-stroom maar de entry is ${e.stream}`);
    }
    if (e.significance >= 2 && !(e.history && e.history.nl && e.history.en)) fouten.push(`${w}: significance >= 2 maar "history": {nl, en} ontbreekt`);
  });
}

// ---------- updates ----------
const bestaand = new Map(analysis.entries.map((e) => [e.id, e]));
const gezienItem = new Map();
for (const e of analysis.entries) for (const s of e.sourceRefs || []) if (s.itemId) gezienItem.set(s.itemId, e.id);
const updateIds = new Set();
for (const u of updates) {
  const oud = bestaand.get(u.id);
  if (!oud) { fouten.push(`${u._bron}: update van onbekende entry ${u.id}`); continue; }
  if (updateIds.has(u.id)) fouten.push(`${u._bron}: ${u.id} wordt twee keer bijgewerkt`);
  updateIds.add(u.id);
  if (oud.stream !== u.stream) fouten.push(`${u._bron}: stream wijkt af van de bestaande entry`);
}
for (const e of nieuw) for (const s of e.sourceRefs || []) {
  if (s.itemId && gezienItem.has(s.itemId)) console.warn(`let op: ${e._bron}: ${s.itemId} staat al in ${gezienItem.get(s.itemId)} — misschien een update?`);
}

if (fouten.length) { console.error(fouten.map((f) => '  - ' + f).join('\n')); stop(`${fouten.length} fout(en) in de inbox; niets weggeschreven`); }

const vroegste = (refs) => refs.map((s) => s.date).filter(Boolean).sort()[0];

// ---------- id's ----------
const volgnr = (prefix) => {
  const re = new RegExp(`^e-${DAG}-${prefix}(\\d+)$`);
  return Math.max(0, ...analysis.entries.map((e) => +(re.exec(e.id) || [])[1] || 0));
};
let vNr = volgnr(''), sNr = volgnr('s');
nieuw.sort((a, b) => (a.stream === b.stream ? b.significance - a.significance : a.stream === 'verified' ? -1 : 1));

const schoon = ({ _bron, history: _h, ...rest }) => rest;
const events = [];
const nieuweEntries = nieuw.map((e) => {
  const id = e.stream === 'single' ? `e-${DAG}-s${String(++sNr).padStart(2, '0')}` : `e-${DAG}-${String(++vNr).padStart(2, '0')}`;
  const r = { id, changeFlag: 'new', ...schoon(e), firstSeen: NU };
  r.changeFlag = 'new';
  r.publishedAt = vroegste(r.sourceRefs) || r.publishedAt || NU;
  if (e.significance >= 2) events.push(event(r, e.history, r.sourceRefs));
  return r;
});

const bijgewerkt = updates.map((u) => {
  const oud = bestaand.get(u.id);
  const sleutel = (s) => s.itemId || s.url;
  const gezien = new Set(oud.sourceRefs.map(sleutel));
  const toegevoegd = u.sourceRefs.filter((s) => !gezien.has(sleutel(s)) && gezien.add(sleutel(s)));
  const refs = [...oud.sourceRefs, ...toegevoegd];
  const r = { id: oud.id, changeFlag: 'update', ...oud, ...schoon(u), sourceRefs: refs, firstSeen: oud.firstSeen, updatedAt: NU };
  r.changeFlag = 'update';
  const v = vroegste(refs);
  r.publishedAt = v && v < oud.publishedAt ? v : oud.publishedAt;
  if (!toegevoegd.length) console.warn(`let op: update ${u.id} voegt geen nieuwe sourceRefs toe`);
  if (u.significance >= 2) events.push(event(r, u.history, toegevoegd.length ? toegevoegd : refs));
  return r;
});

function event(r, h, refs) {
  return {
    date: DATUM, category: r.category, topics: r.topics, significance: r.significance,
    titleNl: r.titleNl, titleEn: r.title, summaryNl: h.nl, summaryEn: h.en, sourceRefs: refs,
  };
}

// ---------- samenvoegen en opruimen ----------
const rest = analysis.entries.filter((e) => !updateIds.has(e.id)).map(({ changeFlag, ...e }) => e);
let alle = [...bijgewerkt, ...nieuweEntries, ...rest];
const nuMs = Date.now();
const voor = alle.length;
const opgeruimd = [];
alle = alle.filter((e) => {
  const t = Date.parse(e.updatedAt || e.firstSeen || e.publishedAt);
  const maxDagen = e.stream === 'single' ? 90 : 30;
  const houd = !(t < nuMs - maxDagen * 864e5);
  if (!houd) opgeruimd.push(e.id);
  return houd;
});
const nieuwAnalysis = { ...analysis, updated: NU, entries: alle };
const nieuwHistory = { ...history, updated: NU, events: [...events, ...history.events] };

// ---------- valideren vóór wegschrijven ----------
const tmp = join(tmpdir(), `analysis-merge-${process.pid}.json`);
schrijf(tmp, nieuwAnalysis);
const v = spawnSync(process.execPath, [join(ROOT, 'crawler', 'valideer.mjs'), tmp], { encoding: 'utf8' });
rmSync(tmp, { force: true });
process.stdout.write(v.stdout || '');
if (v.status !== 0) { process.stderr.write(v.stderr || ''); stop('valideer.mjs keurt het resultaat af; niets weggeschreven'); }

// ---------- rapport ----------
const nV = nieuweEntries.filter((e) => e.stream === 'verified').length;
console.log(`\n${DATUM}: ${nieuweEntries.length} nieuw (${nV} verified, ${nieuweEntries.length - nV} single), ${bijgewerkt.length} update(s), ${opgeruimd.length} opgeruimd, ${events.length} tijdlijn-event(s)`);
for (const e of [...bijgewerkt, ...nieuweEntries]) {
  console.log(`  ${e.id.padEnd(16)} ${e.changeFlag.padEnd(6)} ${e.stream.padEnd(8)} ${e.category.padEnd(6)} sig${e.significance}${e.syndicate ? ' SYN' : '    '} ${e.title.slice(0, 90)}`);
}
console.log(`  analysis.json: ${analysis.entries.length} → ${alle.length} entries (vóór opruimen ${voor})`);

if (!WRITE) { console.log('\nProefdraai: niets weggeschreven. Herhaal met --write.'); process.exit(0); }

schrijf(join(ROOT, 'public', 'analysis.json'), nieuwAnalysis);
schrijf(join(ROOT, 'public', 'history.json'), nieuwHistory);
const archief = join(INBOX, 'verwerkt', DATUM);
mkdirSync(archief, { recursive: true });
for (const f of bestanden) renameSync(join(INBOX, f), join(archief, f));
console.log(`\nWeggeschreven. Inbox verplaatst naar ${archief}.`);
