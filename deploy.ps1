# Veilige handmatige deploy voor RU Military Tracker — noodroute. Normaal deployt
# .github/workflows/publish.yml na een push van analysis.json/history.json.
#
# feed.json en pretag.json zijn EIGENDOM van de cloud-crawler (GitHub Actions, elke
# ~4 uur). Een lokale `firebase deploy` uploadt de hele public/-map en zou een
# verouderde lokale kopie over de verse cloud-versie heen zetten. Daarom halen we
# hier eerst de actuele bestanden van de live site op vóór we deployen.
#
# analysis.json en history.json zijn EIGENDOM van de lokale dagelijkse analysetaak
# — die blijven dus lokaal (niet ophalen), zodat een verse analyse niet wordt
# teruggedraaid.
#
# Gebruik: pwsh ./deploy.ps1   (vanuit de projectmap)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "Actuele crawler-bestanden van de site halen (crawler-eigendom)..."
curl.exe -s "https://ru-mil-tracker.web.app/feed.json" -o "public/feed.json"
curl.exe -s "https://ru-mil-tracker.web.app/pretag.json" -o "public/pretag.json"

# Vorm van de gestructureerde velden (countries, milestones) controleren. Bij een fout
# stoppen: die velden voeden de trend- en cyclusanalyse en zijn achteraf lastig te herstellen.
Write-Host "Gestructureerde velden in analysis.json controleren..."
node crawler/valideer.mjs
if ($LASTEXITCODE -ne 0) { throw "crawler/valideer.mjs vond fouten in analysis.json; niet gedeployd." }

# crosscheck.json wordt lokaal opnieuw gegenereerd uit de verse analysis.json,
# zodat de zustersites direct de nieuwste analyse-koppelingen zien.
Write-Host "Cross-check opnieuw opbouwen uit de lokale analysis.json..."
node crawler/crosscheck.js

# Dossierpagina's per onderwerp: statische HTML met de analyse erin, zodat een
# zoekmachine meer ziet dan de lege app-schil. Het script houdt zelf een
# append-only archief bij (analysis/dossier-archief.json), omdat analysis.json
# maar ~90 dagen terugloopt en een dossier juist moet aangroeien.
Write-Host "Dossierpagina's bijwerken..."
node crawler/dossiers.mjs

Write-Host "Deployen naar Firebase Hosting..."
# Node kreeg in dec. 2026 een TLS-fout naar googleapis via IPv6 (melding: "Assertion
# failed: resolving hosting target..."); IPv4 eerst lost dat op.
$env:NODE_OPTIONS = "--dns-result-order=ipv4first"
firebase deploy --only hosting
