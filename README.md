# OXP Dock

Version 1.4.30 · Windows 10/11 · [Download (neueste Version)](https://github.com/oldschoolxp/OXP-Dock/releases/latest)

Das Dock aktualisiert sich selbst: Gibt es eine neue Version, fragt es „Jetzt aktualisieren? Ja / Nein“.
Von Hand: Einstellungen → Info → „Nach Updates suchen“.

Eigene Taskleiste für Windows 11 im OldschoolXP-Look: unten ein schwebendes Dock mit dem Neon-**OXP-Würfel** (`app/assets/oxp-wuerfel.png`, wahlweise Neon-Fenster `app/assets/flagge.png` – Einstellungen → Aussehen → Startknopf) als Startknopf,
angehefteten Programmen, offenen Fenstern und Live-Widgets.

## Was es kann

| Teil | Bedienung |
|---|---|
| **OXP-Würfel (Startknopf)** | Klick = **OXP-Startmenü**: Suche, Reiter „Angeheftet“ (mit „Zuletzt verwendet“) und „Alle Apps“ (A–Z, Klick auf einen Buchstaben = Buchstaben-Raster zum Springen), Rechtsklick auf eine App = Öffnen, Als Administrator, An Start/Dock anheften, Speicherort, Deinstallieren; „Empfohlen“ mit zuletzt genutzten Apps und Dateien; unten Konto, Ordner-Schnellknöpfe und Ein/Aus. Öffnet sich mittig über dem Dock wie bei Windows 11. Einstellungen → Startmenü: an/aus (dann Windows-Startmenü), Position (mittig/über dem Logo), Größe 80–130 %, Spalten 4–8, Aufteilung (Mehr angeheftet/Standard/Mehr Empfehlungen), Start-Reiter, Empfehlungen (Apps/Dateien), Kontoname, Ordner neben Ein/Aus, Angeheftete zurücksetzen. Rechtsklick = Menü (Windows-Startmenü, Task-Manager, Explorer, Einstellungen, Website, Twitch, Dock-Einstellungen, Dock beenden) |
| Lupe | Windows-Suche (Win+S) |
| **Programme** | angeheftete Programme + offene Fenster. Klick = starten / nach vorn holen / minimieren, bei mehreren Fenstern durchschalten. Mittelklick = neues Fenster. Rechtsklick = Fensterliste, anheften/lösen, schließen. Lila Strich = aktives Fenster |
| Anheften | Windows-„An Taskleiste anheften“ / „Von Taskleiste lösen“ (Startmenü, Explorer) wirkt aufs Dock (Ordner `User PinnedTaskBar` wird beobachtet). Außerdem Programme, Verknüpfungen, Ordner, Dateien oder Links (aus dem Browser) von überall aufs Dock ziehen oder Rechtsklick → „Am Dock anheften“. Symbole per Ziehen sortieren; offenes Programm in den angehefteten Bereich ziehen = anheften | Rechtsklick auf ein Symbol: wie in der Windows-Taskleiste inkl. „Als Administrator ausführen“, „Dateispeicherort öffnen“, „Eigenschaften“. Im Explorer-Menü (Windows 11: „Weitere Optionen anzeigen“) gibt es „Am Dock anheften“; „An Taskleiste anheften“ ist dort ausgeblendet, solange das Dock läuft.
| Drüberfahren | Namens-Blase über dem Symbol, Symbol hebt sich leicht. Optional Mac-Vergrößerung (Stärke einstellbar) |
| Aussehen | Leistenfarbe, Akzentfarbe, 7 fertige Farbkombis, Deckkraft 20–100 %, Größe 75–150 % – gilt für die Leiste **und alle Fenster des Docks** (Startmenü, Widget-Fenster, Menüs, Einstellungen, Lizenzfenster); Fenster über der Leiste werden zur Lesbarkeit nie durchsichtiger als 55 % |
| **Claude-Limit** | (aus, in Einstellungen einschalten) Sitzung (5 Std.) + Woche in %, Restzeit, Hochrechnung „bei diesem Tempo“. Liest `%USERPROFILE%.claude.credentials.json`, fragt `api.anthropic.com/api/oauth/usage`. Fehlt die Anmeldung: Klick aufs Widget → „Bei Claude anmelden“ öffnet ein Fenster, das Claude Code bei Bedarf mit dem offiziellen Anthropic-Installer einrichtet und `claude auth login` startet; danach erscheinen die Limits von selbst |
| **Live** | eigener Kanal LIVE/OFFLINE + wie viele Partner live sind (Klick = Liste, öffnet Twitch) – Daten von `oldschoolxp.de/api/live` |
| **Nächster Stream** | aus dem Streamplan (Supabase, nur lesen) mit Spiel-Bild und Countdown, Klick = nächste 5 Streams |
| Musik | Zurück / Pause / Weiter (Medientasten), zeigt Spotify-Titel |
| CPU / RAM | Auslastung, wird orange bei ≥ 90 % |
| Wetter | Open-Meteo (kostenlos, ohne Konto), Ort in den Einstellungen |
| Netzwerksymbol | Zeigt LAN, WLAN oder getrennt. Beim Darüberfahren erscheinen Netzwerkname, Internetstatus und bei authentifizierten Domänennetzwerken die Domäne. Klick = Schnelleinstellungen (Win+A) |
| Pfeil rechts | Hintergrundprogramme = **genau die Infobereich-Symbole von Windows** mit ihrem echten Bild (Name aus dem Tooltip). Klick/Doppelklick/Rechtsklick gehen wie bei der Windows-Taskleiste direkt ans Programm, Rechtsklick zeigt also **das eigene Menü des Programms**; Symbole ohne Rückruf (z. B. Windows-Sicherheit) öffnen ihre Einstellungsseite bzw. das Programmfenster. Beim Rechtsklick bleibt die Liste offen wie bei Windows; sie schließt erst bei einem Klick außerhalb von Liste und Programm-Menü. Umschalt+Rechtsklick: OXP-Menü (Öffnen, Dateispeicherort, Am Dock anheften, Beenden mit Bestätigung). Das unsichtbare Fenster liegt nur kurz (Start, beim Öffnen der Liste höchstens einmal pro Minute) vor Explorers Taskleiste, sonst scheitern Programme, die „die Taskleiste“ suchen (ITaskbarList → z. B. Discord-Installer). Dafür liest `app/infobereich.mjs` die Infobereich-Anmeldungen über ein unsichtbares eigenes `Shell_TrayWnd` mit und reicht alles unverändert an Explorer weiter |
| Uhr | Klick = Kalender über Uhrzeit und Datum · Rechtsklick = Windows-Benachrichtigungen (Win+N) |
| ganz rechts | Desktop anzeigen (Win+D) |

Vollbild-Programme (Spiele, Videos) blenden das Dock automatisch aus.

## Windows-Taskleiste

Das Dock stellt die normale Taskleiste auf „automatisch ausblenden“, versteckt sie und reserviert
unten 60 px für sich (maximierte Fenster bleiben darüber). Beim Beenden kommt alles zurück.
Stürzt das Dock ab, holt der **nächste Start** die Taskleiste zuerst zurück
(Merkzettel `%APPDATA%\oxp-dock\taskleiste-versteckt.json`).

Notfall von Hand: Rechtsklick auf den Desktop → Anpassen → Taskleiste → „Taskleiste automatisch ausblenden“ aus,
dann im Task-Manager „Windows-Explorer“ neu starten.

## Entwickeln

    npm install
    node node_modules/electron/install.js   # npm lässt Install-Skripte aus, Electron dann von Hand laden
    npm start                               # bzw. electron . --remote-debugging-port=9334 zum Prüfen
    npm run installer                       # → dist-installer/OXP-Dock-Setup-<version>.exe
    npm run release -- "Was ist neu"        # neue Version veröffentlichen (vorher Version in package.json erhöhen, gh angemeldet)

Einstellungen liegen in `%APPDATA%\oxp-dock\einstellungen.json`.

## Aufbau

- `app/main.mjs` – Hauptprozess: Dock-Fenster, Platz reservieren, Fensterliste (alle 0,7 s), Widget-Daten, Menüs, Einstellungen
- `app/win32.mjs` – Windows-Aufrufe über **koffi** (EnumWindows, SetForegroundWindow, SHAppBarMessage …)
- `app/dock.html/.css/.js` – Oberfläche des Docks
- `app/einstellungen.*` – Einstellungsfenster
- `app/oeffentlich.mjs` – öffentliche Website-Adresse + öffentlicher Supabase-Schlüssel (nur Lesen)
- Logo aus `Documents\OldschoolXP-Branding`

## Widgets (v0.3.0, rund 60 Stück)

Auswahl und Reihenfolge: Rechtsklick auf den Würfel → Dock-Einstellungen → „Widgets in der Leiste“ / „Weitere Widgets“.
Klick auf ein Widget öffnet meist ein Fenster über der Leiste (Popup), Rechtsklick/Mausrad haben oft Abkürzungen.

- **OldschoolXP:** Live-Status, nächster Stream
- **System & Windows:** Lautstärke (+Ausgabegeräte), Mikrofon, Akku ×4, Helligkeit (Laptop/DDC-Monitor), Schnellschalter (WLAN/BT/…), Nicht stören, Top-CPU, Top-RAM, Temperatur, Tastatursprache, Benachrichtigungen, Papierkorb, Speicher, Netz-Tempo, Screenshots, Hintergrundbilder, Zuletzt geöffnet, Alle Programme, Fenster-Übersicht, Sperren, CPU/RAM
- **Zeit & Produktivität:** Klappuhr, Analoguhr, Weltuhren, 7 Tage, Tagesleiste, Kalender (Outlook wenn offen + iCal-Links + Streamplan), Aufgaben, Notizen, Pomodoro, Timer, Stoppuhr, Rechner, Bildschirmzeit, Sprachnotiz, Ablage
- **Wetter, Musik & Kurse:** Wetter, stündlich, heute, Regen-Hinweis, Sonne, Läuft gerade (Windows-Mediensteuerung), Audio-Ausgabe, Krypto (CoinGecko), Aktien (Yahoo), Währungen (EZB)
- **Konten & KI:** Follower & Abos (Website `/api/social-stats`), Outlook-Mails, Gmail (IMAP + App-Passwort, verschlüsselt), GitHub (über `gh`), WhatsApp (roter Punkt bei neuen Nachrichten – zählt WhatsApp-Plaketten/-Benachrichtigungen in einer Kopie der Windows-Benachrichtigungsdatenbank `wpndatabase.db`, ohne Inhalte), Claude-Limit, KI-Limits (Claude/Codex/Gemini-CLI/DeepSeek)
- Weitere Integrationen: X und Shop-Widgets sind derzeit nicht enthalten.

Fenster-Vorschau: beim Verweilen über einem Programm mit offenen Fenstern (Live-Bilder, Klick = nach vorn, ✕ = schließen).

### Technik
- `app/baukasten.mjs` – Widget-Katalog, Datenquellen laufen nur, wenn ein Widget sie braucht
- `app/haupt/*.mjs` – je Gruppe Daten/Aktionen/Popups; `app/widgets/*.js` – Leiste; `app/popups/*.js` – Fenster
- `app/helfer/systemhelfer.ps1` – dauerhafter PowerShell-Helfer (Audio/COM, DDC, Funk, Prozesse, Netz, Medien, Outlook-COM); wird im Installer entpackt
- Testmodus: `OXP_DOCK_TEST=1` schaltet das automatische Schließen der Vorschau aus (für Tests ohne echte Maus), schreibt die Pins samt Symbol-Quelle nach `test-pins.json`; mit `OXP_DOCK_TEST_START=<programm.exe>` startet es diesen Pin nach 8 s wie per Klick
- `app/haupt/squirrel.mjs` – Discord, Slack, Teams classic, GitHub Desktop (Squirrel-Installer): diese ziehen bei jedem Update nach `app-<Version>` um. Pins merken sich daher nur den festen Hauptordner, starten über `Update.exe --processStart <name>.exe` und holen das Symbol aus dem neuesten `app-…`-Ordner; alte Einträge reparieren sich beim Start selbst

## Ideen für später

Eigenes OXP-Startmenü, Fenster-Vorschau beim Drüberfahren,
Lautstärke-Regler, Zuschauerzahl/Follower, Dock auf weiteren Bildschirmen, Selbst-Update wie beim Mod-Dashboard.
