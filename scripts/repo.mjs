// Git-stappen van de dagelijkse analysetaak, zodat die niet elke run met de hand
// (en foutgevoelig) worden uitgevoerd.
//
//   node scripts/repo.mjs sync
//       Begin van een run: zet lokaal gegenereerde bestanden terug (crosscheck,
//       cardnews, dossiers — die commit de publish-Action) en haalt master bij.
//
//   node scripts/repo.mjs publish "Daily analysis <datum>: <samenvatting>"
//       Commit ALLEEN analysis.json, history.json, de inbox en (als gewijzigd)
//       crawler/cardmap.json, haalt master bij, pusht, en wacht op de
//       publish-Action. Exitcode 1 als de Action faalt.
//
// feed.json en pretag.json zijn van de crawler en worden nooit gecommit; ze mogen
// lokaal gewijzigd blijven (--autostash neemt ze mee over de rebase heen).

import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'Leathan80/ru-mil-tracker';
const AFGELEID = ['public/crosscheck.json', 'public/cardnews', 'public/d', 'public/en/d', 'public/sitemap-dossiers.xml', 'analysis/dossier-archief.json'];
const EIGEN = ['public/analysis.json', 'public/history.json', 'analysis/inbox', 'crawler/cardmap.json'];

function run(cmd, args, { mag = false, stil = false } = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8' });
  if (!stil) process.stdout.write(r.stdout || '');
  if (r.status !== 0 && !mag) {
    process.stderr.write(r.stderr || '');
    console.error(`FOUT: ${cmd} ${args.join(' ')} (exit ${r.status})`);
    process.exit(1);
  }
  return r;
}
const git = (...a) => run('git', a);

function herstelAfgeleid() {
  // Alleen bestaande, getrackte paden terugzetten; nieuwe ongetrackte dossierbestanden weghalen.
  git('checkout', '--', ...AFGELEID);
  run('git', ['clean', '-fdq', '--', 'public/d', 'public/en/d', 'public/cardnews'], { mag: true });
}

function bijhalen() {
  git('pull', '--rebase', '--autostash', '--quiet');
}

const [cmd, bericht] = process.argv.slice(2);

if (cmd === 'sync') {
  herstelAfgeleid();
  bijhalen();
  console.log('Repo bijgewerkt.');
} else if (cmd === 'publish') {
  if (!bericht) { console.error('Gebruik: node scripts/repo.mjs publish "<commitbericht>"'); process.exit(1); }
  const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { stil: true }).stdout.trim();
  if (branch !== 'master') { console.error(`FOUT: op branch ${branch}, verwacht master`); process.exit(1); }
  git('add', '--', ...EIGEN);
  const staged = run('git', ['diff', '--cached', '--name-only'], { stil: true }).stdout.trim().split('\n').filter(Boolean);
  if (!staged.length) { console.error('Niets te committen in analysis.json/history.json/inbox.'); process.exit(1); }
  const vreemd = staged.filter((f) => !EIGEN.some((p) => f === p || f.startsWith(p + '/')));
  if (vreemd.length) { console.error(`FOUT: onverwachte bestanden gestaged: ${vreemd.join(', ')}`); process.exit(1); }
  console.log(`Commit: ${staged.length} bestand(en)`);
  git('commit', '-q', '-m', `${bericht}\n\nCo-Authored-By: Claude <noreply@anthropic.com>`);
  const sha = run('git', ['rev-parse', 'HEAD'], { stil: true }).stdout.trim();
  herstelAfgeleid();
  bijhalen();
  git('push', '--quiet');
  const gepusht = run('git', ['rev-parse', 'HEAD'], { stil: true }).stdout.trim();
  console.log(`Gepusht (${gepusht.slice(0, 7)}${gepusht !== sha ? `, na rebase van ${sha.slice(0, 7)}` : ''}). Wachten op publish.yml...`);

  // De run voor deze commit opzoeken en volgen.
  let id = '';
  for (let i = 0; i < 20 && !id; i++) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6000); // 6 s wachten
    const r = run('gh', ['run', 'list', '-R', REPO, '-w', 'publish.yml', '-c', gepusht, '--json', 'databaseId', '-q', '.[0].databaseId'], { mag: true, stil: true });
    id = (r.stdout || '').trim();
  }
  if (!id) { console.error(`Geen publish-run gevonden voor ${gepusht.slice(0, 7)}; controleer: gh run list -R ${REPO} -w publish.yml`); process.exit(1); }
  const w = run('gh', ['run', 'watch', id, '-R', REPO, '--exit-status', '--interval', '15'], { mag: true, stil: true });
  if (w.status !== 0) {
    console.error(`publish-run ${id} is MISLUKT. Log: gh run view ${id} -R ${REPO} --log-failed`);
    process.exit(1);
  }
  console.log(`publish-run ${id} geslaagd: live staat deze analyse.`);
} else {
  console.error('Gebruik: node scripts/repo.mjs sync | publish "<commitbericht>"');
  process.exit(1);
}
