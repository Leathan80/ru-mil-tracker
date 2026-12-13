// node --test scripts/haal-bronnen.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { artikel, besteLink, linksUit, slug, zonderSjabloon } from './haal-bronnen.mjs';

test('besteLink vindt een artikel op titel of slug en weigert een ander artikel', () => {
  const links = linksUit(`
    <a href="/en/news/geran-5-k5-k-ready-made/?utm_source=rss">Geran-5 K5-K: Ready-Made Missile Components Manufactured in China</a>
    <a href="/en/news/russian-geran-4-kamikaze-drone-found-in-moldova/"><img src="x"></a>`, 'https://militarnyi.com/en/news/');
  assert.equal(besteLink('Geran-5 K5-K: Ready-Made Missile Components Manufactured in China', links), 'https://militarnyi.com/en/news/geran-5-k5-k-ready-made/');
  assert.equal(besteLink('Russian Geran-4 Kamikaze Drone Found in Moldova', links), 'https://militarnyi.com/en/news/russian-geran-4-kamikaze-drone-found-in-moldova/');
  assert.equal(besteLink('Geran-5 Drone Downed Over Kyiv by Interceptor', links), null);
});

test('artikel stopt bij de lezersreacties en laat donatieregels weg', () => {
  const lang = 'Dit is een gewone alinea die lang genoeg is om mee te tellen.';
  const a = artikel(`<title>T</title><p>${lang}</p><p>Support Ukrainska Pravda on Patreon to help us keep reporting!</p>
    <p>Подписывайтесь и будьте в курсе свежих новостей и важнейших событий дня.</p><li>Reactie van een lezer die absoluut niet in de tekst hoort te staan.</li>`, 'topwar.ru');
  assert.deepEqual(a.regels, [lang]);
});

test('sjabloon verdwijnt, een in twee artikelen herhaalde achtergrondalinea blijft', () => {
  const mk = (...regels) => ({ host: 'h', regels });
  const u = zonderSjabloon([mk('menu', 'a', 'achtergrond'), mk('menu', 'b', 'achtergrond'), mk('menu', 'c'), mk('menu', 'd')]);
  assert.deepEqual(u.map((x) => x.regels), [['a', 'achtergrond'], ['b', 'achtergrond'], ['c'], ['d']]);
});

test('slug volgt de adressen van Kyiv Independent', () => {
  assert.equal(slug('Ukraine destroyed, suppressed over 8,000 Russian drones in one week, General Staff says'), 'ukraine-destroyed-suppressed-over-8-000-russian-drones-in-one-week-general-staff-says');
});
