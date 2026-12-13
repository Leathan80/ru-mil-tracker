# Dagelijkse analyseprocedure — RU Military Tracker

Deze procedure wordt gevolgd door de dagelijkse geplande Claude-taak
(`ru-mil-tracker-daily-analysis`, ~07:00 lokaal). Werk vanuit
`D:\Claude\ru-mil-tracker\` (sinds dec. 2026; de oude OneDrive-map bestaat niet meer).

**Taakverdeling sinds 11 dec. 2026.** Claude doet alleen het oordeelswerk: kandidaten
kiezen, bronnen lezen, entries schrijven en beoordelen. Het mechanische deel doen
scripts: `scripts/merge-entries.mjs` voegt de entries samen (id's, datums,
tijdlijn, opruimen, validatie) en de GitHub Action `.github/workflows/publish.yml`
draait na de push cross-check en dossiers, commit de afgeleide bestanden en deployt.
Geen lokale `deploy.ps1` meer, behalve als noodroute.

## Eigendomsregel

`public/analysis.json` en `public/history.json` zijn eigendom van déze taak.
`public/feed.json` en `public/pretag.json` zijn eigendom van de cloud-crawler
(GitHub Actions) — nooit handmatig bewerken, alleen lezen.

## Stappen

0. **Haal de repo bij**: `node scripts/repo.mjs sync` (zet lokaal gegenereerde
   bestanden terug en doet `git pull --rebase`; de publish-Action commit afgeleide
   bestanden terug naar `master`).

1. **Maak de kandidatenlijst**:
   ```powershell
   node scripts/haal-bronnen.mjs lijst
   ```
   Dit haalt `feed.json` en `pretag.json` van de live site (niet vertrouwen op lokale
   kopieën) en schrijft `analysis/werk/<datum>/lijst.md`: alle nog niet gebruikte items
   vanaf 12 uur voor de vorige analyse, plus de entries van de laatste 7 dagen. Is er een
   run uitgevallen of wil je verder terugkijken: `--sinds 2026-12-10T06:00`.

2. **Lees alleen `lijst.md`** en kies daaruit: wat is publicatiewaardig, welke
   items horen bij dezelfde ontwikkeling (samen één entry), en wat is een update van een
   bestaande entry. De score is een hulpmiddel; kijk ook in "Overig uit de feed".
   Haal daarna de teksten van de gekozen items in één keer op:
   ```powershell
   node scripts/haal-bronnen.mjs haal <itemId> <itemId> ...
   ```
   Elk item wordt `analysis/werk/<datum>/<itemId>.txt`: regel 1 is een kant-en-klare
   `sourceRef` (met het echte adres in plaats van de Google News-link), daarna de tekst.
   Een los gevonden artikel kan mee als adres. Regels met `MIS` noemen de reden: staat
   er "open in de Browser-tool", doe dat en geef het echte adres mee als
   `<itemId>=<url>`; "geblokkeerd (EU-sancties)" overslaan en melden in het rapport.
   **Lees de teksten niet zelf** vóór het verdelen; dat doen de agents.

3. **Verdeel het researchen en schrijven over parallelle Agents.** Voor elke
   publicatiewaardige ontwikkeling uit stap 2 (niet elke kandidaat hoeft een
   entry te worden — alleen substantiële ontwikkelingen): spawn één Agent per
   ontwikkeling, allemaal tegelijk in één bericht (niet na elkaar). Batch in
   groepjes van ~6-8 tegelijk als het er veel zijn. Elke agent-prompt moet
   zelfstandig leesbaar zijn en bevatten:
   - de bron-URL('s) en titel(s) uit pretag.json voor die ontwikkeling;
   - de paden van de klaargezette tekstbestanden (stap 2), met de opdracht die volledig
     te lezen en regel 1 letterlijk als `sourceRef` over te nemen; alleen bij een
     ontbrekende tekst zelf ophalen;
   - de category/topics/significance/syndicate-regels uit §3/§5 hieronder;
   - de eis dat `nlSummary`/`enSummary` tot 3 alinea's zijn die de bron
     inhoudelijk weergeven (geen teaser), met staatsbron-caveat waar relevant;
   - de instructie om een compact resultaat terug te geven: voorgestelde
     `title`/`titleNl`, `category`, `topics`, `significance`, `syndicate`,
     `countries`, eventueel `milestones` (regels hieronder meegeven),
     `sourceRefs` (itemId/title/url/source/**date**), de afgeleide
     `publishedAt` (vroegste sourceRef-datum) en de twee samenvattingen.

   Gebruik **nieuwe agents, geen forks**: een fork neemt je hele gesprek mee en maakt het
   verdelen zinloos (13 dec. 2026: drie forks, samen bijna 900.000 tokens). Wacht op de
   echte voltooiingsmelding en controleer of het uitvoerbestand bestaat voordat je een
   resultaat gebruikt.

   Beoordeel elk agent-resultaat zelf voordat het de analysis.json in gaat:
   check of de samenvatting klopt met de bron, of category/significance/
   syndicate kloppen volgens de regels hieronder, en herschrijf of verwerp
   waar nodig — de eindverantwoordelijkheid voor kwaliteit blijft bij jou,
   niet bij de agent. Single-source-items (§4) horen in dezelfde agent-ronde
   mee, met de single-source-eisen in de prompt.

   Regels die elke agent moet volgen bij het opstellen van een entry:
   - Eén definitieve `category`: `ttp`, `weapon` of `org`.
   - Gecureerde `topics` (hergebruik de topic-ids uit `pretag.json.topics`).
   - Elk object in `sourceRefs` krijgt een `date`-veld: de publicatiedatum/tijd
     (ISO 8601) van dát brondocument. Voor items die uit `pretag.json`/
     `feed.json` komen staat deze datum al op het item (`date`-veld, overnemen
     as-is) — niet zelf hernieuwen. Voor bronnen die de agent los heeft
     opgezocht (bijv. bij het volgen van een verwijzing in de tekst): de
     dateline van het artikel gebruiken, of anders weglaten (geen datum
     verzinnen).
   - `publishedAt` op het entry-niveau: de vroegste `date` uit de
     `sourceRefs`-array van die entry (dus wanneer het onderliggende nieuws
     voor het eerst gemeld werd, niet wanneer de tracker het oppikte). Bij een
     `"update"` van een bestaande entry: `publishedAt` blijft de oorspronkelijke
     vroegste datum, tenzij een nieuw toegevoegde bron een nóg eerdere datum
     heeft.
   - `significance`: 1 (routine) tot 3 (majeure ontwikkeling).
   - `changeFlag`: `"new"` voor een development die nog niet in analysis.json
     stond, `"update"` als een bestaande entry materieel wijzigt (dan
     `sourceRefs` aanvullen, samenvattingen verversen, `updatedAt` bijwerken).
     Laat `changeFlag` weg bij routinematige doorloop zonder wijziging.
   - Meerdere bronnen over dezelfde ontwikkeling → één entry met meerdere
     `sourceRefs`, niet dubbele entries.
   - `syndicate: true` voor ontwikkelingen die relevant zijn voor het bredere
     Adepti-publiek (cross-feed naar adepti-academy.nl, zie §5); anders
     `false`. Vuistregel: significance ≥ 2 én breed begrijpelijk zonder
     RU-mil-vakkennis.
   - `firstSeen`: altijd zetten bij een nieuwe entry (ISO 8601, het moment
     van deze run). Bij een update niet wijzigen.
   - **`countries`** (verplicht voor nieuwe entries sinds 8 nov 2026): de
     landen waar de ontwikkeling *over gaat* — wie handelt, waar het gebeurt
     en wie het doelwit is. Niet: landen die alleen terloops genoemd worden,
     en niet het land van het medium. Spelling exact zoals in
     `crawler/landen.json` (bijv. "United States of America", "United
     Kingdom", "North Korea"). Een Russisch wapen dat in Oekraïne wordt
     ingezet: `["Russia", "Ukraine"]`; Russische drones boven Polen:
     `["Russia", "Poland"]`; een Russische industriemelding zonder
     buitenland: `["Russia"]`. Gebruik dezelfde landnamen in elke entry: de
     kruisverbanden met het Intel Briefing Dashboard lopen via deze namen.
   - **`milestones`** (optioneel, sinds 8 nov 2026): alleen als de entry een
     *nieuw* feit bevat over een van de vijf kernsystemen. Hiermee wordt
     gemeten hoe snel aanpassing en tegenmaatregel elkaar opvolgen; vul het
     dus alleen in bij iets dat echt nieuw is, niet bij elke vermelding van
     het systeem. Vorm:
     `[{ "system": "geran", "type": "variant", "claimant": "ua", "note": "<wat er nieuw is, in één zin>" }]`
     - `system`: `geran` (Geran-2/3/4/5 en Shahed-varianten), `gerbera`
       (incl. andere lokdrones van die familie), `kn-23` (KN-23/24,
       Hwasong-11), `umpk` (glijbomkits UMPK/UMPB), `lancet` (Lancet en
       opvolgers als Izdeliye-53/Scalpel).
     - `type`: `variant` (nieuwe versie of upgrade voor het eerst gemeld),
       `adaptation` (aanpassing van het systeem als antwoord op een
       tegenmaatregel), `countermeasure` (nieuwe tegenmaatregel tegen het
       systeem), `scale` (nieuw cijfer over productie of inzetvolume),
       `first-use` (eerste gemelde inzet in een nieuw gebied of nieuwe rol).
     - `claimant`: wie het feit claimt — `ua`, `ru`, `west`,
       `independent` (bijv. onderzoeksgroepen) of `other`. Dat is de partij
       die de bewering doet, niet het medium dat haar doorgeeft.
     - `note`: één zin met wat er precies nieuw is.
   - `node crawler/valideer.mjs` controleert de vorm van `countries` en
     `milestones`; `scripts/merge-entries.mjs` en de publish-Action draaien het mee en stoppen bij fouten.

4. **Single-source-stroom apart behandelen** (items met `stream: "single"` uit
   feed/pretag, bijv. Voyennaya Mysl, Krasnaya Zvezda, Defense Express,
   ArmyInform): eigen analysis-entries met `stream: "single"` en `origin`
   (`ru`/`ua`/…). Titel in brontaal + vertaalde titel (`title`/`titleNl`),
   samenvatting die uitlegt wat het artikel inhoudelijk beweert of bespreekt
   (ook tot 3 alinea's), met een vast caveat-zinnetje dat het single source is
   en van welke partij. Nooit vermengen met `stream: "verified"`-entries.

   **Voyennaya Mysl-uitzondering**: dit is een maandblad; de crawler's
   14/30-dagenvenster mist het vaak (nieuwe nummers verschijnen onregelmatig
   en Google News indexeert oudere artikelen door elkaar). Check daarom
   maandelijks handmatig of er een nieuw nummer is verschenen, onafhankelijk
   van wat er in pretag.json staat.

   `vm.ric.mil.ru` is direct niet bereikbaar (ECONNREFUSED, zowel http als
   https) — dit is een langdurige netwerkblokkade, geen tijdelijke storing:
   ook de Wayback Machine heeft de site sinds maart 2025 niet meer kunnen
   crawlen (laatste snapshot 2025-03-19, te checken via
   `http://web.archive.org/__wb/sparkline?output=json&url=https%3A%2F%2Fvm.ric.mil.ru%2F&collection=web`).
   CyberLeninka en eLibrary.ru indexeren het tijdschrift met jaren vertraging
   (CyberLeninka bleef bij een check in 2026 steken op jaargang 2023) en zijn
   dus ook geen bruikbare live-bron.

   **pressa-rf.ru is geen bruikbare peilbron meer.** De doorverkoper
   `https://pressa-rf.ru/rucont/edition/317659/` (rucont-editie van VM) toonde
   eerder alleen de al verschenen nummers per jaar, maar is sinds november 2026
   een abonnementsoverzicht: het noemt 2026 №1–№12 én 2027 №1–№12, zonder
   verschijningsdata. Het hoogste vermelde nummer zegt dus niets meer over wat
   er al uit is. Niet meer als eerste check gebruiken.

   Werkende aanpak: gebruik de Browser-tool (niet WebFetch — die
   weigert web.archive.org en loopt vast op Google's consent-redirect) en
   zoek via Google News RSS naar `"Военная мысль"` (evt. gecombineerd met
   een verwacht onderwerp, bijv. een wapensysteem). VM zelf wordt zelden
   direct geciteerd; nieuwe nummers duiken meestal een paar dagen later op
   via Russische staatsmedia die er losse claims uit overnemen (Life.ru,
   TASS, EADaily, NEWS.ru, Rambler e.d.) — zoek op zinsneden als
   `"Военная мысль" номер` of citaten met een auteursnaam/functie. Let op:
   losse hits op de generieke uitdrukking "военная мысль" (kleine letters,
   "militaire gedachte") zijn vaak vals-positief — alleen `«Военная мысль»`
   in aanhalingstekens of in combinatie met een tijdschrift-context telt.
   Navigeer met de Browser naar de Google News RSS-link
   (`https://news.google.com/rss/search?q=...`); bij een individueel
   artikel-item leidt `navigate` naar de item-URL vaak via een korte
   JS-redirect alsnog naar het achterliggende artikel (even `wait` en dan
   `javascript_tool` met `window.location.href` om de uiteindelijke URL
   vast te leggen voor de sourceRef).

   **Milblogger-bronnen** (Rybar, WarGonzo, Fighterbomber, Два майора — via
   `crawler/sources.json`-ids `tg-rybar`/`tg-wargonzo`/`tg-fighterbomber`/
   `tg-dvamajors`, `type: "telegram"`): dit zijn geen officiële staatsbronnen
   maar persoonlijke/redactionele Telegram-kanalen, dus een eigen behandeling:
   - Altijd `stream: "single"`, `origin: "ru"`, plus een extra veld
     `"milblogger": true` op de entry (dit routeert de kaart naar de aparte
     "Milbloggers"-tab op de site, gescheiden van de officiële `pub`-tab).
   - Caveat-zin nog terughoudender dan bij TASS/VM: benoem expliciet dat dit
     een persoonlijke/redactionele stem is, geen MoD-standpunt, en dat
     milbloggers onderling en met het MoD kunnen tegenspreken.
   - Deze vier bronnen staan sinds de pilot van augustus 2026 op
     `enabled: true` in `sources.json` en lopen dus regulier mee in
     feed/pretag; behandel ze elke ronde volgens de regels hierboven. Bij
     het toevoegen van een nieuwe milblogger-bron: eerst `enabled: false`,
     handmatig verifiëren op `t.me/s/<kanaal>`, en pas na akkoord aanzetten.
     (`state: false` blijft staan — milbloggers zijn geen staatsmedia; dat
     veld stuurt de routing naar de "Milbloggers"-tab.)

5. **Cross-feed naar Adepti**: entries met `syndicate: true` verschijnen
   automatisch op adepti-academy.nl via de widget in `Adepti/current-intel.html`
   (die `analysis.json` live cross-origin fetcht). Geen aparte actie nodig —
   alleen zorgvuldig zijn met wat `syndicate: true` krijgt.

5b. **Cross-check naar de leersites (threat sheets)**. `crawler/crosscheck.js`
   koppelt entries aan de kaart-ids van de zustersites via
   `crawler/cardmap.json` en schrijft `public/crosscheck.json`. De drie sites
   fetchen dat bestand zelf en tonen per kaart een blok "Geanalyseerde
   ontwikkelingen" — dat deel gaat automatisch. Wat *jij* elke run moet doen:

   1. Draai `node crawler/crosscheck.js` (na het schrijven van analysis.json).
   2. Loop de kaarten met `signalCount > 0` door. De signalen (`loss`,
      `variant`, `deploy`, `perf`, `scale`, `counter`) wijzen op een mogelijk
      **verouderde gecureerde kaartwaarde** op de leersite.
   3. Vergelijk zulke entries met de actuele waarde in het bronbestand van die
      site:
      - drone-academy → `drone-academy/js/data-cards.js` (`window.DRONE_CARDS`)
      - AirDefense/VKS → `VKS-leeromgeving/js/data-threats.js`
      - EW Academy → hoofdstukinhoud in `ew-leeromgeving/content/ch*.js`
        (thematisch, geen kaarten)
   4. Als een waarde daadwerkelijk achterhaald lijkt: schrijf een **voorstel**
      in het runrapport — kaart-id, huidige waarde, voorgestelde waarde,
      bronlink en waarom. **Wijzig het lesmateriaal niet zelf.** Zelfde
      afspraak als `threat-review.js` bij het intel-dashboard: gecureerde
      lesinhoud wordt door een mens aangepast, niet automatisch. Leg de
      voorstellen aan de gebruiker voor; pas ze alleen door na expliciete
      goedkeuring.
   5. Nieuw wapensysteem/dronetype gezien dat nog geen kaart-id heeft? Meld dat
      als suggestie (nieuwe kaart + regel in `cardmap.json`) in plaats van het
      stil te laten vallen.

   Let op bij het uitbreiden van `cardmap.json`: gebruik `\b`-woordgrenzen bij
   korte namen (anders matcht bijv. `verba` binnen het Nederlandse "verband") en
   het `require`-veld bij systeemnamen die samenvallen met plaatsnamen
   (Voronezh, Murmansk, Borisoglebsk).

6. **Entries in de inbox zetten.** Schrijf de goedgekeurde entries als JSON-arrays naar
   `analysis/inbox/*.json` (één of meer bestanden; naam vrij, bijv. per agent).
   - Nieuwe entry: alle velden uit §3, **zonder** `id` en `firstSeen` (die zet het script).
   - Update: `"changeFlag": "update"` + het `id` van de bestaande entry, met de volledige
     bijgewerkte tekst en de **nieuwe** `sourceRefs` (de oude blijven vanzelf staan).
   - Tijdlijn: elke entry met significance ≥ 2 krijgt een veld
     `"history": { "nl": "…", "en": "…" }` — 1-2 zinnen, bij een update beginnend met
     "Update: ". Het script zet daarmee de events in `history.json`; het veld zelf komt
     niet in `analysis.json`.

7. **Samenvoegen** (proefdraai, dan echt):
   ```powershell
   node scripts/merge-entries.mjs            # toont wat er zou gebeuren
   node scripts/merge-entries.mjs --write    # schrijft analysis.json + history.json
   ```
   Het script kent id's toe, zet `firstSeen`/`publishedAt`/`updatedAt`/`changeFlag`,
   verwijdert oude `changeFlag`s, ruimt op (verified > 30 dagen, single > 90 dagen;
   ze blijven in `history.json`), controleert vorm en stroomscheiding en draait
   `crawler/valideer.mjs` **vóór** het iets wegschrijft. Bij een fout schrijft het niets
   en noemt het per entry wat er mis is: herstel de inbox en draai opnieuw. De verwerkte
   inbox gaat naar `analysis/inbox/verwerkt/<datum>/`.
   Draai daarna `node crawler/crosscheck.js` voor stap 5b (alleen lokaal lezen; het
   resultaat wordt níet gecommit — dat doet de Action).

8. **Committen en pushen** — daarmee publiceer je:
   ```powershell
   node scripts/repo.mjs publish "Daily analysis <datum>: <korte samenvatting>"
   ```
   Dat commit alleen analysis.json, history.json, de inbox en een gewijzigde
   cardmap.json, haalt master bij, pusht en wacht op de Action (exit 1 bij falen).``
   De push start `.github/workflows/publish.yml`: valideren, `crosscheck.js`,
   `dossiers.mjs`, afgeleide bestanden (crosscheck.json, cardnews, dossiers,
   sitemap, dossier-archief) committen, deployen naar Firebase en controleren dat de
   live `analysis.json` gelijk is aan de gepushte. Controleer na een paar minuten met
   `gh run list -R Leathan80/ru-mil-tracker -w publish.yml -L 1` dat de run geslaagd is;
   faalt hij, lees de log met `gh run view --log-failed` en meld het.
   Pas `crawler/cardmap.json` aan? Commit die mee; ook die push start de Action.

   **Commit bewust alleen deze paden** — geen `git add -A`. Dat sleept werk mee dat op
   dat moment openstaat in de map en van iemand anders is (is eerder gebeurd).
   `public/feed.json`, `public/pretag.json` en lokaal gegenereerde crosscheck/cardnews
   blijven ongecommit: die zijn van de crawler respectievelijk de Action.

   **Noodroute** (alleen als de Action niet werkt): `powershell -ExecutionPolicy Bypass
   -File ./deploy.ps1`, daarna de afgeleide bestanden zelf committen.

9. **Rapporteer** aan het einde: aantal nieuwe entries, aantal updates, uitkomst
   van de Voyennaya Mysl-check, en — als stap 5b iets opleverde — de
   voorstellenlijst voor de threat sheets (kaart-id, huidige vs. voorgestelde
   waarde, bron). Expliciet melden als er niets voor te stellen valt.

## Kwaliteitscriteria

- Geen speculatie voorbij wat de bron zegt; onzekerheid benoemen ("volgens
  bron X", "nog niet onafhankelijk bevestigd").
- Eén ontwikkeling = één entry, ook als meerdere bronnen erover schrijven.
- `nlSummary`/`enSummary` zijn onafhankelijke, volwaardige vertalingen van
  elkaar — niet de een een verkorte versie van de ander.
- Bij twijfel over categorie: kies de categorie die het meest centraal staat
  in de kern van het nieuws, niet elke geraakte topic-tag.
