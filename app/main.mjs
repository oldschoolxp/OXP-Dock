// OXP Dock – Hauptprozess.
// Ein schmales, immer sichtbares Fenster am unteren Bildschirmrand ersetzt die Windows-Taskleiste:
// OX-Startknopf, angeheftete Programme, offene Fenster und Live-Widgets.
import { app, BaseWindow, BrowserWindow, ipcMain, powerMonitor, screen, shell, Menu, dialog, nativeImage, Notification } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFile, execFileSync } from "node:child_process";
import * as win from "./win32.mjs";
import * as infobereich from "./infobereich.mjs";
import { WEBSITE, SUPABASE_URL, SUPABASE_ANON_KEY } from "./oeffentlich.mjs";
import { createBaukasten, GROUPS } from "./baukasten.mjs";
import { createSystemhelfer } from "./systemhelfer.mjs";
import { claudeUsage, anmeldungStarten, hatAnmeldung } from "./claude-login.mjs";
import { WIDGET_OPTIONEN } from "./widget-optionen.mjs";
import { initUpdater, jetztPruefen, updateZustand } from "./updater.mjs";
import * as lizenz from "./lizenz.mjs";
import { jsonLesen, jsonSchreiben } from "./speicher.mjs";
import * as squirrel from "./squirrel.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
// Messmodus (nur mit OXP_DOCK_PROFILE=1): wie viel Zeit verbrauchen die wiederkehrenden Aufgaben?
if (process.env.OXP_DOCK_PROFILE) {
  const zeiten = new Map();
  const orig = globalThis.setInterval;
  globalThis.setInterval = (fn, ms, ...rest) => {
    const name = (fn.name || fn.toString().replace(/s+/g, " ").slice(0, 60)) + " @" + ms;
    return orig(async (...a) => {
      const t = performance.now();
      try {
        await fn(...a);
      } finally {
        const z = zeiten.get(name) || { n: 0, ms: 0 };
        z.n++;
        z.ms += performance.now() - t;
        zeiten.set(name, z);
      }
    }, ms, ...rest);
  };
  orig(() => {
    const liste = [...zeiten].sort((x, y) => y[1].ms - x[1].ms).slice(0, 12);
    console.log(["PROFIL 30s:", ...liste.map(([k, v]) => `  ${v.ms.toFixed(0).padStart(6)} ms  ${String(v.n).padStart(4)}x  ${k}`)].join(String.fromCharCode(10)));
    zeiten.clear();
  }, 30_000);
}
// Einstellungen immer im selben Ordner – egal ob installiert („OXP Dock“) oder im Entwicklungsmodus („oxp-dock“)
app.setPath("userData", process.env.OXP_DOCK_DATA || path.join(app.getPath("appData"), "oxp-dock")); // OXP_DOCK_DATA nur zum Testen (frische Installation)
// Ohne Grafikkarten-Beschleunigung: spart den Grafikprozess (~150 MB). Die Leisten sind klein, das Zeichnen
// schafft der Prozessor nebenbei. OXP_DOCK_GPU=1 schaltet sie zum Vergleichen wieder ein.
if (process.env.OXP_DOCK_GPU !== "1") app.disableHardwareAcceleration();
const BASE_HEIGHT = 56; // DIP bei 100 %: Leiste 48 + je 4 Abstand oben und unten (≈ 1 mm auf einem 32-Zoll-4K-Bildschirm)
const TIP_SPACE = 64; // durchklickbarer Platz über dem Dock für auch mehrzeilige Namens-Blasen
const APPBAR_MSG = 0x8000 + 0x51; // WM_APP + x
// Größe je Bildschirm: eigene Einstellung für diesen Bildschirm (z. B. schmaler Zweitbildschirm), sonst die allgemeine.
const scaleOf = (displayId) => {
  const eigene = displayId != null ? config.displayScale?.[String(displayId)] : null;
  return typeof eigene === "number" ? eigene : config.look.scale;
};
const dockHeight = (displayId) => Math.round(BASE_HEIGHT * scaleOf(displayId));
const tipSpace = (displayId) => Math.round((TIP_SPACE + (config.look.magnify ? (config.look.magnifyLevel - 1) * 30 : 0)) * scaleOf(displayId));

if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId("de.oldschoolxp.dock");

// ---------- Einstellungen ----------

const configPath = path.join(app.getPath("userData"), "einstellungen.json");
const defaults = {
  pins: null, // null = beim ersten Start aus der Windows-Taskleiste übernehmen
  hideWindowsTaskbar: true,
  allMonitors: true, // Dock auf allen Bildschirmen
  ownStartMenu: true, // Klick auf den OXP-Würfel öffnet das OXP-Startmenü (false = Windows-Startmenü)
  // Aussehen und Inhalte des OXP-Startmenüs (Einstellungen → Startmenü)
  startMenu: { position: "mitte", groesse: 1, spalten: 6, layout: "standard", startReiter: "pins", zuletzt: true, dateien: true, konto: true, ordner: ["dokumente", "downloads", "bilder", "explorer", "einstellungen"] },
  autostart: false,
  channel: "oldschoolxptv",
  streamScope: "own", // "own" = nur eigener Kanal, "all" = alle Partner
  weatherCity: "",
  widgets: { live: true, stream: true, claude: false, media: true, system: true, weather: true }, // alt, nur noch zum Übernehmen
  widgetOrder: null, // Reihenfolge der Widgets in der Leiste (ids)
  widgetSettings: {}, // Einstellungen einzelner Widgets (z. B. Weltuhren, Kurse)
  widgetOptions: {}, // Optionen aus dem Reiter „Widget-Einstellungen“ (siehe widget-optionen.mjs)
  displayScale: {}, // eigene Größe je Bildschirm (Bildschirm-ID -> 0.75 … 1.5), fehlt = allgemeine Größe
  displayAus: {}, // Bildschirme ohne Leiste (Bildschirm-ID -> true)
  look: { barColor: "#18151f", accent: "#8f3cff", opacity: 0.94, scale: 1, magnify: false, magnifyLevel: 1.6, previews: true, fullWidth: false, startLogo: "wuerfel" },
  autoUpdate: true, // beim Start und alle paar Stunden nach neuen Versionen sehen
  autoHide: false, // Leiste einfahren und erst an der unteren Bildschirmkante wieder ausfahren
  autoHidePlatz: false, // ausgeklappt: false = über den Fenstern, true = Fenster machen Platz wie bei der festen Leiste
};
let config = loadConfig();
if (!Array.isArray(config.widgetOrder)) {
  config.widgetOrder = ["live", "stream", "claude", "media", "system", "weather"].filter((k) => config.widgets[k]);
}

function loadConfig() {
  // sicher lesen: kaputte/fehlende Datei → Zwischendatei oder neueste Sicherung (siehe speicher.mjs)
  const gelesen = jsonLesen(configPath);
  if (gelesen && gelesen.quelle !== "datei") console.warn("Einstellungen aus", gelesen.quelle, "wiederhergestellt");
  try {
    if (!gelesen) throw new Error("keine Einstellungen");
    const raw = gelesen.daten;
    return { ...defaults, ...raw, widgets: { ...defaults.widgets, ...(raw.widgets || {}) }, look: { ...defaults.look, ...(raw.look || {}) }, startMenu: { ...defaults.startMenu, ...(raw.startMenu || {}) } };
  } catch {
    // Neue Installation: Grundeinrichtung aus standard.json (so, wie das Dock „ab Werk“ aussehen soll)
    let standard = {};
    try {
      standard = JSON.parse(fs.readFileSync(path.join(here, "standard.json"), "utf8"));
      delete standard._hinweis;
    } catch {}
    return { ...structuredClone(defaults), ...standard, look: { ...defaults.look, ...(standard.look || {}) } };
  }
}
function saveConfig() {
  // nie eine halbe Datei: erst Zwischendatei, dann umbenennen; täglich eine Sicherung
  try {
    jsonSchreiben(configPath, config);
  } catch (e) {
    console.error("Einstellungen speichern fehlgeschlagen:", e.message);
  }
}

// ---------- Angeheftete Programme ----------

/**
 * Hilfsprogramm → Hauptprogramm. Manche Programme zeigen ihr Fenster über einen Helfer: Steam über
 * „bin\cef\…\steamwebhelper.exe“. Wer das offene Fenster andockte, heftete den Helfer an – der startet allein nichts,
 * also ließ sich Steam nach dem Schließen nicht mehr übers Symbol öffnen. Regel: „<name>(web)helper.exe“ gehört zu
 * „<name>.exe“ im selben oder einem der 5 Ordner darüber, falls es die gibt.
 */
const hauptCache = new Map();
function hauptProgramm(exe) {
  if (!exe || !/\.exe$/i.test(exe)) return exe;
  const key = exe.toLowerCase();
  if (hauptCache.has(key)) return hauptCache.get(key);
  let ergebnis = exe;
  const m = /^(.+?)(?:web)?helper\.exe$/i.exec(path.basename(exe));
  if (m) {
    let dir = path.dirname(exe);
    for (let i = 0; i < 6; i++) {
      const kandidat = path.join(dir, m[1] + ".exe");
      if (kandidat.toLowerCase() !== key && fs.existsSync(kandidat)) {
        ergebnis = kandidat;
        break;
      }
      const hoch = path.dirname(dir);
      if (hoch === dir) break;
      dir = hoch;
    }
  }
  hauptCache.set(key, ergebnis);
  return ergebnis;
}

/** Gruppen-Schlüssel eines Fensters/Programms: Store-Apps nach Paketname, sonst Programmdatei (Helfer → Hauptprogramm). */
function groupKey(exe) {
  const m = /\\WindowsApps\\([^\\_]+)_/i.exec(exe || "");
  return m ? "pkg:" + m[1].toLowerCase() : win.exeBaseName(hauptProgramm(exe));
}

/** Programm starten – Store-Apps und Windows-Apps über „shell:AppsFolder\…“. */
function launchPin(p) {
  if (!p) return;
  // Discord & Co. (Squirrel): immer über Update.exe --processStart starten – der Ordner app-<Version> wechselt bei jedem Update
  const pinEintrag = config.pins?.find((x) => x.path === p);
  const sq = pinEintrag?.squirrel || squirrel.squirrelApp(p);
  if (sq && squirrel.starte(sq, spawn)) return;
  p = hauptProgramm(p);
  const ueberExplorer = () => spawn("explorer.exe", [p], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  if (/^shell:/i.test(p)) return ueberExplorer();
  // openPath meldet Fehler nur als Text zurück (früher einfach verschluckt → „nichts passiert“); dann über den Explorer starten
  shell.openPath(p).then((fehler) => {
    if (!fehler) return;
    console.error("Programm starten:", p, fehler);
    try {
      ueberExplorer();
    } catch (e) {
      console.error("Programm starten (Explorer):", e.message);
    }
  });
}

/** App aus der Windows-App-Liste (Store-App wie Claude/ChatGPT oder „{Ordner}\\prog.exe“) als Pin. */
async function describeAppPin(appId, name) {
  let target = "";
  let match;
  const pkg = /^([^_!\\]+)_[a-z0-9]{13}!/i.exec(appId);
  const sq = squirrel.squirrelAusAppId(appId);
  if (pkg) match = "pkg:" + pkg[1].toLowerCase();
  else if (sq) {
    // „com.squirrel.Discord.Discord“: wie das offene Discord-Fenster gruppieren (sonst zwei Symbole)
    return { path: "shell:AppsFolder\\" + appId, target: "", match: sq.exe.toLowerCase(), name, appId, squirrel: sq };
  } else {
    try {
      // Nur echte Pfade übernehmen: Für manche Apps (z. B. Remotedesktopverbindung) kommt aus PowerShell ein leeres
      // Objekt „{}“ statt nichts. Das brachte exeBaseName zum Absturz – und damit die ganze Übernahme angehefteter
      // Apps, still bei jedem Versuch: In Windows angeheftete Store-Apps (Claude, Outlook …) kamen nie ins Dock.
      const r = await systemhelfer.call("resolveAppId", { appId });
      target = typeof r === "string" ? r : "";
    } catch {}
    match = target ? win.exeBaseName(target) : "app:" + appId.toLowerCase();
  }
  return { path: "shell:AppsFolder\\" + appId, target, match, name, appId };
}

/** Anheftliste der Windows-Taskleiste in Windows-Reihenfolge: Verknüpfungen und Apps, ohne Doppelte. */
async function windowsPinItems() {
  let items;
  try {
    items = await systemhelfer.call("windowsPins", {}, 30_000);
  } catch {
    return null;
  }
  const dateien = windowsPinLinks();
  const out = [];
  let letzteLnk = null;
  for (const it of items || []) {
    if (it.kind === "lnk") {
      const f = dateien.find((d) => it.name.toLowerCase().endsWith(d.toLowerCase()));
      letzteLnk = { pos: it.pos, found: !!f, name: (f || it.name).replace(/.lnk$/i, "").toLowerCase() };
      if (f && !out.some((x) => x.file === f)) out.push({ kind: "lnk", file: f });
    } else {
      // Windows speichert zu jeder Verknüpfung auch die App-Kennung – die überspringen
      const n = it.name.toLowerCase();
      if (letzteLnk?.found && it.pos - letzteLnk.pos < 400 && (n.startsWith(letzteLnk.name) || letzteLnk.name.startsWith(n))) continue;
      if (!out.some((x) => x.appId === it.appId)) out.push({ kind: "app", appId: it.appId, name: it.name });
    }
  }
  return out;
}

function describePin(file) {
  file = hauptProgramm(file);
  let target = file;
  let args = "";
  if (file.toLowerCase().endsWith(".lnk")) {
    try {
      const link = shell.readShortcutLink(file);
      target = link.target || file;
      args = link.args || "";
    } catch {
      /* Verknüpfung nicht lesbar – dann eben die .lnk selbst */
    }
  }
  // Discord & Co. (Squirrel): nie den Versionsordner „app-1.0.9271“ merken – der ist nach dem nächsten Update weg.
  // Gespeichert wird ein fester Weg (die Verknüpfung bzw. „<Ordner>\Discord.exe“) plus root/exe zum Starten über Update.exe.
  const sq = squirrel.squirrelApp(target, args) || squirrel.squirrelApp(file);
  if (sq) {
    const istLnk = /\.lnk$/i.test(file);
    return {
      path: istLnk ? file : path.join(sq.root, sq.exe),
      target: path.join(sq.root, "Update.exe"),
      match: sq.exe.toLowerCase(),
      name: istLnk ? path.basename(file).replace(/\.lnk$/i, "") : sq.exe.replace(/\.exe$/i, ""),
      squirrel: sq,
    };
  }
  const ps = /--processStart\s+"?([^"\s]+)"?/i.exec(args);
  // Ordner, Dokumente, Internetverknüpfungen (.url) …: kein eigenes Programm → eigener Schlüssel je Pfad
  let istProgramm = /\.exe$/i.test(target) || !!ps;
  if (!istProgramm && !/\.lnk$/i.test(file)) istProgramm = false;
  else if (!istProgramm) {
    try {
      if (!fs.statSync(target).isDirectory()) istProgramm = true; // Verknüpfung auf Programm/Store-App wie bisher
    } catch {
      istProgramm = true;
    }
  }
  const match = ps ? ps[1].toLowerCase() : istProgramm ? groupKey(target) : "datei:" + file.toLowerCase();
  const name = path.basename(file).replace(/\.(lnk|exe|url)$/i, "") || file;
  return { path: file, target, match, name };
}

/** Symbol eines Pins. Squirrel-Apps: aus der .exe im NEUESTEN app-…-Ordner (Update.exe hat nur ein Standard-Fenstersymbol). */
async function pinIcon(p) {
  if (p.squirrel) {
    const f = squirrel.symbolDatei(p.squirrel);
    const url = f ? await iconFor(f) : null;
    if (url) return url;
    // notfalls die Verknüpfung bzw. der Eintrag in der App-Liste
    if (/\.lnk$/i.test(p.path) || /^shell:/i.test(p.path)) return iconFor(p.path);
    return null;
  }
  return (await iconFor(p.target)) || (await iconFor(p.path));
}

// Hier legt Windows bei „An Taskleiste anheften“ eine Verknüpfung ab.
const WIN_PIN_DIR = path.join(process.env.APPDATA || "", "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar");

function windowsPinLinks() {
  try {
    return fs.readdirSync(WIN_PIN_DIR).filter((f) => f.toLowerCase().endsWith(".lnk"));
  } catch {
    return [];
  }
}

function isUsablePin(p) {
  return !(p.match === "explorer.exe" || (/\.lnk$/i.test(p.target) && /explorer/i.test(p.name)));
}

function importWindowsPins() {
  const pins = [describePin("C:\\Windows\\explorer.exe")];
  pins[0].name = "Explorer";
  for (const f of windowsPinLinks()) {
    const p = describePin(path.join(WIN_PIN_DIR, f));
    if (isUsablePin(p)) pins.push(p);
  }
  return pins;
}

if (!config.pins) {
  config.pins = importWindowsPins();
  saveConfig();
}
// Früher angeheftete Hilfsprogramme (z. B. steamwebhelper.exe) einmalig auf das Hauptprogramm umstellen
{
  let geaendert = false;
  config.pins = config.pins.map((p) => {
    // Selbstreparatur Discord & Co. (Squirrel): alter Versionsordner „app-1.0.xxxx“ bzw. noch ohne festen Startweg
    if (!p.squirrel && p.appId) {
      const sq = squirrel.squirrelAusAppId(p.appId);
      if (!sq) return p;
      geaendert = true;
      return { ...p, match: sq.exe.toLowerCase(), squirrel: sq };
    }
    if (!p.squirrel && p.path && !/^shell:/i.test(p.path)) {
      const neu = describePin(p.path);
      if (neu.squirrel) {
        geaendert = true;
        return neu;
      }
    }
    if (!p.path || !/\.exe$/i.test(p.path) || hauptProgramm(p.path) === p.path) return p;
    geaendert = true;
    return { ...describePin(p.path), ...(p.icon ? { icon: p.icon } : {}) };
  });
  config.pins = config.pins.filter((p, i, alle) => alle.findIndex((x) => x.match === p.match) === i);
  if (geaendert) saveConfig();
}

// „An Taskleiste anheften“ / „Von Taskleiste lösen“ aus Windows-Menüs ans Dock weitergeben:
// den Ordner beobachten und nur Änderungen übernehmen (was du im Dock selbst gelöst hast, bleibt gelöst).
let knownWinPins = new Set(windowsPinLinks());
let winPinTimer = null;
const winPinVermisst = new Map(); // Verknüpfung → seit wann sie fehlt
function syncWindowsPins() {
  const now = new Set(windowsPinLinks());
  let changed = false;
  for (const f of now) {
    if (knownWinPins.has(f)) continue;
    const p = describePin(path.join(WIN_PIN_DIR, f));
    if (isUsablePin(p) && !config.pins.some((x) => x.match === p.match)) {
      config.pins.push(p);
      changed = true;
    }
  }
  for (const f of knownWinPins) {
    if (now.has(f)) {
      winPinVermisst.delete(f);
      continue;
    }
    // Programme wie Discord schreiben ihre Verknüpfung beim Update neu (kurz weg, gleich wieder da). Erst lösen, wenn sie
    // auch einige Sekunden später noch fehlt – sonst verschwand das Symbol samt Platz im Dock.
    const seit = winPinVermisst.get(f);
    if (!seit || Date.now() - seit < 4000) {
      if (!seit) winPinVermisst.set(f, Date.now());
      now.add(f); // weiter als bekannt führen, bis es sicher ist
      clearTimeout(winPinTimer);
      winPinTimer = setTimeout(syncWindowsPins, 5000);
      continue;
    }
    winPinVermisst.delete(f);
    const full = path.join(WIN_PIN_DIR, f).toLowerCase();
    const before = config.pins.length;
    config.pins = config.pins.filter((p) => p.path.toLowerCase() !== full);
    if (config.pins.length !== before) changed = true;
  }
  knownWinPins = now;
  if (changed) {
    saveConfig();
    pushPins();
    sendSettingsState();
  }
}
// bekannte Windows-Apps merken (auch über Neustarts), damit nur wirklich neu angeheftete übernommen werden
let knownWinApps = config.appPinsImported ? new Set(config.knownWinApps || []) : null;
/** Apps (Store-Apps usw.) aus der Windows-Anheftliste übernehmen. Beim ersten Mal alle, danach nur neu angeheftete. */
async function syncWindowsAppPins() {
  const items = await windowsPinItems();
  if (!items) return;
  const apps = items.filter((x) => x.kind === "app");
  const ids = new Set(apps.map((x) => x.appId));
  let changed = false;
  const neu = !config.appPinsImported ? apps : knownWinApps ? apps.filter((x) => !knownWinApps.has(x.appId)) : [];
  for (const it of neu) {
    // eine einzelne App, die sich nicht beschreiben lässt, darf die übrigen nicht aufhalten
    const p = await describeAppPin(it.appId, it.name).catch((e) => (console.error("Angeheftete App übersprungen:", it.appId, e.message), null));
    if (!p) continue;
    if (config.pins.some((x) => x.match === p.match || x.appId === p.appId)) continue;
    // an die Stelle wie in Windows: hinter das vorherige Windows-Element, das schon im Dock ist
    let pos = config.pins.length;
    const idx = items.indexOf(it);
    for (let i = idx - 1; i >= 0; i--) {
      const vor = items[i];
      const j = config.pins.findIndex((x) => (vor.kind === "app" ? x.appId === vor.appId : path.basename(x.path).toLowerCase() === vor.file.toLowerCase()));
      if (j >= 0) {
        pos = j + 1;
        break;
      }
    }
    config.pins.splice(pos, 0, p);
    changed = true;
  }
  // in Windows gelöste Apps auch im Dock lösen
  if (knownWinApps) {
    for (const id of knownWinApps) {
      if (ids.has(id)) continue;
      const vorher = config.pins.length;
      config.pins = config.pins.filter((x) => x.appId !== id);
      if (config.pins.length !== vorher) changed = true;
    }
  }
  if (JSON.stringify([...ids].sort()) !== JSON.stringify([...(knownWinApps || [])].sort())) changed = true;
  knownWinApps = ids;
  config.knownWinApps = [...ids];
  if (!config.appPinsImported) {
    config.appPinsImported = true;
    changed = true;
  }
  if (changed) {
    saveConfig();
    pushPins();
    sendSettingsState();
  }
}

function watchWindowsPins() {
  const appSync = () => syncWindowsAppPins().catch((e) => console.error("Windows-Anheftliste (Apps):", e.message));
  setTimeout(appSync, 4000);
  // alle 20 s statt jede Minute: in Windows angeheftete Apps erscheinen so fast sofort im Dock
  setInterval(appSync, 20_000);
  try {
    fs.mkdirSync(WIN_PIN_DIR, { recursive: true });
    fs.watch(WIN_PIN_DIR, () => {
      clearTimeout(winPinTimer);
      winPinTimer = setTimeout(syncWindowsPins, 600);
    });
  } catch (e) {
    console.error("Anheft-Ordner nicht beobachtbar:", e.message);
  }
  setInterval(syncWindowsPins, 30_000); // falls ein Ereignis verloren geht
}

// ---------- Symbole ----------

const iconCache = new Map();
async function iconFor(file) {
  const key = (file || "").toLowerCase();
  if (!key) return null;
  if (iconCache.has(key)) return iconCache.get(key);
  const failedAt = iconFailed.get(key);
  if (failedAt && Date.now() - failedAt < 20_000) return null;
  // 0. Store-Apps (Fotos, Rechner …): die .exe trägt nur ein leeres Standard-Symbol, das echte liegt als Bild im App-Paket
  let url = storeAppIcon(file);
  // 1. Wie im Explorer über den Systemhelfer (scharf, 48 px, zuverlässig auch bei Edge & Co.)
  if (!url) {
    try {
      url = await systemhelfer.call("icon", { path: file, size: 48 }, 8000);
    } catch {}
  }
  // 2. Ersatz: Electron selbst – bleibt bei manchen Dateien (v. a. direkt nach dem Start) hängen
  if (!url) {
    try {
      const img = await Promise.race([app.getFileIcon(file, { size: "large" }), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 3000))]);
      if (!img.isEmpty()) url = img.toDataURL();
    } catch (e) {
      console.error("Symbol fehlt (neuer Versuch später):", file, e.message);
    }
  }
  // Kein Symbol (z. B. Systemhelfer beim Windows-Start noch beschäftigt): nicht für immer merken, sondern später nochmal.
  // Vorher blieb so ein Programm (z. B. Discord im Autostart) dauerhaft ohne Symbol.
  if (!url) {
    iconFailed.set(key, Date.now());
    return null;
  }
  iconCache.set(key, url);
  return url;
}

/** Symbol einer Store-App aus ihrem Paket (AppxManifest → Square44x44Logo, beste vorhandene Größe). */
function storeAppIcon(file) {
  const m = /^(.*\\WindowsApps\\[^\\]+)\\/i.exec(file || "");
  if (!m) return null;
  try {
    const paket = m[1];
    const manifest = fs.readFileSync(path.join(paket, "AppxManifest.xml"), "utf8");
    // die App, zu der die .exe gehört, sonst die erste
    const exeRel = path.relative(paket, file).toLowerCase();
    const apps = [...manifest.matchAll(/<Application\b[^>]*>[\s\S]*?<\/Application>/gi)].map((x) => x[0]);
    const appXml = apps.find((a) => (/Executable="([^"]+)"/i.exec(a)?.[1] || "").toLowerCase() === exeRel) || apps[0] || manifest;
    const logo = /Square44x44Logo="([^"]+)"/i.exec(appXml)?.[1] || /Square150x150Logo="([^"]+)"/i.exec(appXml)?.[1];
    if (!logo) return null;
    const dir = path.join(paket, path.dirname(logo));
    const base = path.basename(logo, path.extname(logo)).toLowerCase();
    const ext = path.extname(logo).toLowerCase();
    const kandidaten = fs.readdirSync(dir).filter((f) => f.toLowerCase().startsWith(base + ".") && f.toLowerCase().endsWith(ext));
    // Bevorzugt: targetsize-48 ohne Hintergrundplatte (unplated), dann die größte targetsize bis 64, dann scale-Varianten
    const punkte = (f) => {
      const n = f.toLowerCase();
      const ts = Number(/targetsize-(\d+)/.exec(n)?.[1] || 0);
      const sc = Number(/scale-(\d+)/.exec(n)?.[1] || 0);
      if (/contrast-/.test(n)) return -1;
      let p = ts ? 1000 - Math.abs(48 - ts) * 5 : sc ? 500 - Math.abs(200 - sc) : 100;
      if (/altform-unplated/.test(n)) p += 50;
      if (/altform-lightunplated/.test(n)) p -= 20;
      return p;
    };
    const best = kandidaten.sort((a, b) => punkte(b) - punkte(a))[0];
    if (!best || punkte(best) < 0) return null;
    const img = nativeImage.createFromPath(path.join(dir, best));
    return img.isEmpty() ? null : img.toDataURL();
  } catch {
    return null;
  }
}
const iconFailed = new Map();

// ---------- Dock-Fenster (eins pro Bildschirm) ----------

const docks = new Map(); // Bildschirm-ID -> { win, hwnd, displayId, barRect, ignoring, hiddenFs }
let dock = null; // Dock auf dem Hauptbildschirm (für Dialoge)
let desktopPaused = false;
let unlockTimer = null;
let settingsWin = null;

const displayById = (id) => screen.getAllDisplays().find((d) => d.id === id) || null;
const isDockHwnd = (h) => [...docks.values()].some((d) => d.hwnd === h);

/** Das Dock, über dem gerade die Maus ist (sonst das auf dem Hauptbildschirm). */
function entryAtCursor() {
  const p = screen.getCursorScreenPoint();
  for (const d of docks.values()) {
    const disp = displayById(d.displayId);
    if (disp && p.x >= disp.bounds.x && p.x < disp.bounds.x + disp.bounds.width && p.y >= disp.bounds.y && p.y < disp.bounds.y + disp.bounds.height) return d;
  }
  return docks.get(screen.getPrimaryDisplay().id) || [...docks.values()][0] || null;
}

/** Docks mit den angeschlossenen Bildschirmen abgleichen und alle neu ausrichten. */
let taskbarCreatedTimer = null;
function placeDock() {
  if (lizenzGesperrt || desktopPaused || quitting) return;
  // je Bildschirm abschaltbar (dort dann weder Dock noch Windows-Taskleiste); eine Leiste bleibt immer
  let wanted = (config.allMonitors ? screen.getAllDisplays() : [screen.getPrimaryDisplay()]).filter((x) => !config.displayAus?.[String(x.id)]);
  if (!wanted.length) wanted = [screen.getPrimaryDisplay()];
  const ids = new Set(wanted.map((d) => d.id));
  for (const [id, d] of docks) {
    if (ids.has(id)) continue;
    try {
      win.releaseBottom(d.hwnd);
    } catch {}
    if (!d.win.isDestroyed()) d.win.destroy();
    docks.delete(id);
  }
  for (const disp of wanted) if (!docks.has(disp.id)) createDock(disp);
  for (const d of docks.values()) placeEntry(d);
  dock = docks.get(screen.getPrimaryDisplay().id)?.win || [...docks.values()][0]?.win || null;
  // Fenster, das Tastenkürzel bei einem Admin-Programm im Vordergrund nach vorn holt (siehe win32.pressKeys)
  win.setOwnWindow((docks.get(screen.getPrimaryDisplay().id) || [...docks.values()][0])?.hwnd);
}

function placeEntry(d, fg = win.foregroundWindow()) {
  if (desktopPaused || quitting) return;
  const display = displayById(d.displayId);
  if (!display || d.win.isDestroyed()) return;
  // physische Maße des Bildschirms genau von Windows (Electron rechnet bei Skalierung bis zu 2 px daneben)
  const grob = screen.dipToScreenRect(null, display.bounds);
  const bounds = win.monitorAt(grob.x + grob.width / 2, grob.y + grob.height / 2) || grob;
  d.monitor = bounds;
  const h = dockHeight(d.displayId);
  if (fg) d.hiddenFs = fullscreenState(d, fg);
  d.placedAt = Date.now();
  if (d.hiddenFs) {
    d.win.hide();
    if (popupState?.entry === d) hidePopup();
    // Remotedesktop im echten Vollbild (auch über mehrere Bildschirme): Platz NICHT freigeben – jede Änderung der
    // Arbeitsfläche lässt die Verbindung ihr Vollbild neu aufbauen, dann landet sie nur noch auf einem Bildschirm.
    if (d.fsHwnd && win.windowClass(d.fsHwnd) === "TscShellContainerClass" && !win.isMaximized(d.fsHwnd)) return;
    // Sonst die Windows-Arbeitsfläche freigeben, damit Vollbild nicht auf die kleinere Fläche zurückfällt.
    d.platzSoll = false;
    try {
      win.releaseBottom(d.hwnd, true);
    } catch (e) {
      console.error("Platz freigeben fehlgeschlagen:", e);
    }
    return;
  }
  try {
    d.platz = { bounds, hoehe: Math.round(h * display.scaleFactor) };
    // Minimierte Remote-Verbindung, die aus der Leiste wiederhergestellt werden soll: Arbeitsfläche so lassen, wie sie ist
    if (d.rdpWartet && win.isMinimized(d.rdpWartet)) {
      // Platz nie NEU reservieren (das würde das Vollbild der Verbindung zerstören) – aber eine liegengebliebene
      // Reservierung bei eingeklapptem Dock sofort freigeben, sonst maximieren sich andere Fenster nicht mehr ganz
      if (!sollReserviert(d) && d.platzSoll) {
        d.platzSoll = false;
        platzAnwenden(d, "platzieren");
      } else d.platzAngewendet = Date.now();
    } else {
      d.rdpWartet = 0;
      d.platzSoll = sollReserviert(d);
      platzAnwenden(d, "platzieren");
    }
  } catch (e) {
    console.error("Platz reservieren fehlgeschlagen:", e);
  }
  // Fenster ist um tipSpace höher als der reservierte Bereich – dieser obere Teil ist durchklickbar.
  const total = h + tipSpace(d.displayId);
  d.barRect = { x: display.bounds.x, y: display.bounds.y + display.bounds.height - h, width: display.bounds.width, height: h };
  dockSichern(d);
  // Die Leiste liegt am Bildschirmrand. Ihre eigene AppBar verkleinert die Arbeitsfläche darüber.
  d.nativeEdge = { x: bounds.x, bottom: bounds.y + bounds.height };
  d.win.setBounds({ x: display.bounds.x, y: display.bounds.y + display.bounds.height - total, width: display.bounds.width, height: total });
  d.win.webContents.setZoomFactor(scaleOf(d.displayId));
  if (d.ready && !d.win.isVisible()) {
    d.win.showInactive();
    d.win.setAlwaysOnTop(true, "screen-saver");
  }
  win.alignWindowBottom(d.hwnd, d.nativeEdge);
  // Windows verschiebt Seitenbildschirm-Docks manchmal kurz danach noch einmal (Arbeitsfläche ändert sich) – nachziehen
  setTimeout(() => {
    if (!d.win.isDestroyed() && !d.hiddenFs && !desktopPaused && !quitting) win.alignWindowBottom(d.hwnd, d.nativeEdge);
  }, 400);
}

// Maus nur dort abfangen, wo die Leiste ist – darüber gehen Klicks an die Fenster dahinter.
// Per Mauszeiger-Abfrage statt Maus-Ereignissen, damit auch Ziehen aus dem Explorer aufs Dock klappt.
// ---------- Automatisch ausblenden ----------
// Eingefahren: Maus an die untere Bildschirmkante → Leiste fährt aus (Würfel kommt hoch, Leiste klappt auf).
// Ausgefahren: Maus weg von der Leiste (und kein Widget-Fenster/Menü offen) → nach kurzer Zeit wieder einfahren.
const AUSFAHREN_MS = 1700; // so lange dauert die Animation in der Leiste (~1,2 s, bei „Platz machen“ bis 0,4 s später)
const EINFAHREN_NACH_MS = 1200;
function einfahren(d, ein) {
  if (d.win.isDestroyed()) return;
  d.eingefahren = ein;
  d.ausfahrenSeit = ein ? 0 : Date.now();
  d.wegSeit = 0;
  clearTimeout(d.sendeTimer);
  const senden = () => !d.win.isDestroyed() && d.win.webContents.send("einfahren", d.eingefahren);
  // Bei „Fenster machen Platz“ erst den Platz reservieren und die Animation einen Moment später starten:
  // Windows schiebt das Dock nach der Reservierung kurz nach oben – das soll passieren, solange es noch unsichtbar ist
  const erstPlatz = !ein && config.autoHide && config.autoHidePlatz && d.platz && !d.hiddenFs && !d.fsFrei;
  if (erstPlatz) {
    // warten, bis Windows das Fenster verschoben und das Dock es zurückgesetzt hat (ruhig an der Kante), höchstens 0,4 s
    const start = Date.now();
    let ruhig = 0;
    const pruefen = () => {
      if (d.eingefahren || d.win.isDestroyed()) return;
      dockAnDieKante(d);
      const r = win.windowRect(d.hwnd);
      ruhig = r && d.nativeEdge && r.bottom === d.nativeEdge.bottom ? ruhig + 1 : 0;
      if ((Date.now() - start >= 140 && ruhig >= 3) || Date.now() - start > 400) senden();
      else d.sendeTimer = setTimeout(pruefen, 15);
    };
    d.sendeTimer = setTimeout(pruefen, 15);
  } else senden();
  // „Fenster machen Platz“: beim Ausklappen sofort Platz freihalten, beim Einklappen erst nach der Animation freigeben
  const rdpFrei = ein ? false : !!(d.rdpWartet && win.isMinimized(d.rdpWartet)); // beim Ausklappen nichts reservieren, solange eine Remote minimiert ist
  if (config.autoHide && config.autoHidePlatz && d.platz && !d.hiddenFs && !d.fsFrei && !rdpFrei) {
    clearTimeout(d.platzTimer);
    if (!ein) {
      d.platzSoll = true;
      platzAnwenden(d, "ausklappen");
      taskleisteNachziehen();
      // Windows verschiebt das Fenster kurz danach – gleich mehrmals zurücksetzen, damit nichts zu sehen ist
      for (const ms of [0, 10, 25, 40, 60, 90, 130, 200, 300]) setTimeout(() => dockAnDieKante(d), ms);
    } else {
      d.platzTimer = setTimeout(() => {
        if (d.eingefahren && !d.win.isDestroyed()) {
          d.platzSoll = sollReserviert(d);
          platzAnwenden(d, "einklappen");
          taskleisteNachziehen();
        }
      }, 300);
    }
  }
}

// ---------- Platz für Fenster (Arbeitsfläche) ----------
// Sollzustand an EINER Stelle: soll die Leiste gerade Platz freihalten?
function sollReserviert(d) {
  if (d.hiddenFs || d.fsFrei) return false; // Vollbild: Platz freigeben (auch wenn das Dock kurz darüber liegt)
  if (!config.autoHide) return true; // feste Leiste
  return !!(config.autoHidePlatz && d.eingefahren === false); // ausgeblendet: nur ausgeklappt und nur wenn gewünscht
}

/** Setzt die Reservierung auf d.platzSoll (idempotent). Die Anmeldung bei Windows wird dabei immer geprüft/erneuert. */
function platzAnwenden(d, grund = "") {
  if (!d.platz || d.win.isDestroyed()) return;
  try {
    if (d.platzSoll) {
      const r = win.reserveBottom(d.hwnd, d.platz.bounds, d.platz.hoehe, APPBAR_MSG);
      if (r.neu && grund === "wächter") console.warn("Platz: Anmeldung bei Windows war verloren – neu angemeldet");
    } else win.releaseBottom(d.hwnd, grund === "wächter");
    d.platzAngewendet = Date.now();
    // Fenster, die der neuen Arbeitsfläche nicht gefolgt sind, kurz danach anstoßen
    clearTimeout(d.nachziehTimer);
    d.nachziehTimer = setTimeout(() => {
      try {
        const a = win.arbeitsflaecheAt(d.platz.bounds.x + d.platz.bounds.width / 2, d.platz.bounds.y + d.platz.bounds.height / 2);
        if (a && !d.hiddenFs) {
          const n = win.maximierteNachziehen(a, process.pid);
          if (n) console.warn("Platz: " + n + " maximierte(s) Fenster angestoßen");
        }
      } catch {}
    }, 700);
  } catch (e) {
    console.error("Platz anwenden fehlgeschlagen:", e);
  }
}

/**
 * Wächter: Windows verwirft Anmeldungen still (Explorer-Neustart, Entsperren, Ruhezustand, Bildschirmwechsel, andere
 * Programme). Stimmt die tatsächlich reservierte Höhe nicht mit dem Sollzustand überein, wird neu angemeldet.
 */
function waechterHeilt(d) {
  const jetzt = Date.now();
  d.heilungen = (d.heilungen || []).filter((t) => jetzt - t < 120_000);
  d.heilungen.push(jetzt);
  // bei mehr als 3 Heilungen in 2 Minuten: Abstände verlängern, statt ewig neu anzumelden (z. B. wenn ein anderes Programm dagegenhält)
  if (d.heilungen.length > 3) d.waechterPause = jetzt + Math.min(30_000, 2000 * 2 ** (d.heilungen.length - 3));
  platzAnwenden(d, "wächter");
}
function platzWaechter() {
  if (desktopPaused || quitting) return;
  for (const d of docks.values()) {
    if (d.win.isDestroyed() || !d.platz || d.platzSoll === undefined) continue;
    if (d.hiddenFs) continue; // Vollbild (u. a. Remotedesktop über mehrere Bildschirme): Arbeitsfläche nicht anfassen
    if (Date.now() - (d.platzAngewendet || 0) < 1200) continue; // frisch gesetzt: erst ausklingen lassen
    if (Date.now() < (d.waechterPause || 0)) continue; // Rückzug nach wiederholten Fehlschlägen
    const cx = d.platz.bounds.x + d.platz.bounds.width / 2;
    const cy = d.platz.bounds.y + d.platz.bounds.height / 2;
    const ist = win.reserviertUnten(cx, cy);
    if (ist === null) continue;
    if (d.platzSoll) {
      if (ist < d.platz.hoehe - 2) {
        d.platzFehler = (d.platzFehler || 0) + 1;
        if (d.platzFehler >= 2) {
          d.platzFehler = 0;
          waechterHeilt(d);
        }
      } else d.platzFehler = 0;
    } else {
      // Aus: mehr als die Fremdreservierung (z. B. eine andere Leiste) darf nicht reserviert sein
      if (d.fremd === undefined || ist < d.fremd) d.fremd = ist;
      if (ist > d.fremd + 2) {
        d.platzFehler2 = (d.platzFehler2 || 0) + 1;
        if (d.platzFehler2 >= 2) {
          d.platzFehler2 = 0;
          waechterHeilt(d);
          d.fremd = ist; // ab jetzt als Fremdreservierung hinnehmen
        }
      } else d.platzFehler2 = 0;
    }
  }
}
// nach einer Platz-Änderung reagiert Explorer etwas verzögert – mehrmals kurz hintereinander nachsehen
function taskleisteNachziehen() {
  if (!taskbarHidden) return;
  for (const ms of [0, 20, 50, 100, 200, 400]) setTimeout(() => {
    try {
      win.keepWindowsTaskbarHidden();
    } catch {}
  }, ms);
}
function dockAnDieKante(d) {
  if (!d.nativeEdge || d.hiddenFs || desktopPaused || quitting || d.win.isDestroyed() || !d.win.isVisible()) return;
  const r = win.windowRect(d.hwnd);
  if (r && (r.bottom !== d.nativeEdge.bottom || r.left !== d.nativeEdge.x)) win.alignWindowBottom(d.hwnd, d.nativeEdge);
}
function autoHideRunde(d, p, over) {
  if (!config.autoHide) {
    if (d.eingefahren) einfahren(d, false);
    return over;
  }
  if (d.eingefahren === undefined) einfahren(d, true);
  const disp = displayById(d.displayId);
  if (!disp) return over;
  const b = disp.bounds;
  if (d.eingefahren) {
    // ganz unten an der Kante dieses Bildschirms?
    if (p.x >= b.x && p.x < b.x + b.width && p.y >= b.y + b.height - 2 && p.y < b.y + b.height + 2) einfahren(d, false);
    return false; // eingefahren ist die Leiste durchklickbar
  }
  const r = d.barRect;
  const bx = d.barX || { x: r.x, width: r.width };
  // großzügiger Bereich: Leiste plus etwas darüber (vergrößerte Symbole, Namens-Blasen) und die untere Kante
  const nah = p.x >= bx.x - 30 && p.x < bx.x + bx.width + 30 && p.y >= r.y - 70 && p.y <= b.y + b.height + 2;
  const offen = (popupState?.entry === d && popup && !popup.isDestroyed() && popup.isVisible()) || d.menuOffen;
  if (nah || offen || Date.now() - d.ausfahrenSeit < AUSFAHREN_MS) d.wegSeit = 0;
  else if (!d.wegSeit) d.wegSeit = Date.now();
  else if (Date.now() - d.wegSeit > EINFAHREN_NACH_MS) einfahren(d, true);
  return over;
}

/** So weit ragen vergrößerte Symbole höchstens über die Leiste hinaus (DIP). */
const ueberstand = (d) => (config.look.magnify ? Math.round(((config.look.magnifyLevel || 1.6) - 1) * 40 * scaleOf(d.displayId)) : 0);
ipcMain.handle("maus-auf-leiste", (e, auf) => {
  for (const d of docks.values()) if (!d.win.isDestroyed() && d.win.webContents === e.sender) d.mausAufLeiste = !!auf;
});
function updateMousePassThrough() {
  const p = screen.getCursorScreenPoint();
  for (const d of docks.values()) {
    if (d.win.isDestroyed() || !d.barRect) continue;
    const r = d.barRect;
    const bx = d.barX || { x: r.x, width: r.width };
    const over = autoHideRunde(d, p, p.x >= bx.x && p.x < bx.x + bx.width && p.y >= r.y + 4 - (d.mausAufLeiste && d.ignoring === false ? ueberstand(d) : 0) && p.y <= r.y + r.height);
    const ignore = !over;
    if (ignore === d.ignoring) continue;
    d.ignoring = ignore;
    d.win.setIgnoreMouseEvents(ignore, { forward: true });
    if (ignore) d.win.webContents.send("mouse-left-bar", true);
  }
}

// Unsichtbares Fenster, dem alle Leisten „gehören“ (siehe win32.gegenVerschiebenSichern). Wird nie geschlossen –
// mit ihm würde Windows auch die Leisten schließen.
let dockBesitzer = null;
function dockSichern(d) {
  try {
    if (!dockBesitzer || dockBesitzer.isDestroyed()) dockBesitzer = new BaseWindow({ show: false, skipTaskbar: true, focusable: false, width: 1, height: 1 });
    win.gegenVerschiebenSichern(d.hwnd, Number(dockBesitzer.getNativeWindowHandle().readBigUInt64LE(0)));
  } catch (e) {
    console.error("Leiste gegen Verschieben sichern:", e.message);
  }
}

function createDock(display) {
  const w = new BrowserWindow({
    width: 800,
    height: BASE_HEIGHT + TIP_SPACE,
    x: display.bounds.x,
    y: display.bounds.y + display.bounds.height - BASE_HEIGHT - TIP_SPACE,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    hasShadow: false,
    thickFrame: false,
    show: false,
    title: "OXP Dock",
    icon: path.join(here, "assets", "icon.ico"),
    // eigener Bereich je Bildschirm: Chromium merkt sich die Vergrößerung pro Adresse – sonst übernähmen alle Leisten
    // (und das Einstellungsfenster) die Größe, die zuletzt irgendwo gesetzt wurde
    webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, sandbox: true, partition: "oxp-leiste-" + display.id },
  });
  const d = { win: w, hwnd: Number(w.getNativeWindowHandle().readBigUInt64LE(0)), displayId: display.id, barRect: null, ignoring: null, hiddenFs: false, ready: false };
  docks.set(display.id, d);
  dockSichern(d);
  w.setAlwaysOnTop(true, "screen-saver");
  w.loadFile(path.join(here, "dock.html"));
  // Windows meldet über diese Nachricht, wenn sich Taskleisten verschieben.
  // Explorer wurde neu gestartet: alle Anmeldungen sind weg – Platz neu anmelden und Windows-Taskleiste wieder verstecken
  try {
    w.hookWindowMessage(win.taskbarCreatedNachricht(), () => {
      // alle Docks bekommen die Nachricht – nur einmal reagieren
      if (taskbarCreatedTimer) return;
      console.warn("Explorer neu gestartet (TaskbarCreated) – Platz und Taskleiste neu setzen");
      taskbarCreatedTimer = setTimeout(() => {
        taskbarCreatedTimer = null;
        if (quitting) return;
        if (config.hideWindowsTaskbar && taskbarHidden) win.hideWindowsTaskbar();
        placeDock();
      }, 800);
    });
  } catch (e) {
    console.error("TaskbarCreated:", e.message);
  }
  w.hookWindowMessage(APPBAR_MSG, (wParam) => {
    // ABN_POSCHANGED – nur gelegentlich nachziehen, sonst lösen sich mehrere Docks gegenseitig endlos aus
    if (wParam.readUInt32LE(0) === 1 && Date.now() - (d.placedAt || 0) > 1500) placeEntry(d);
  });
  // Windows kann ein Fenster nach einer Änderung der Arbeitsfläche von selbst verschieben.
  const checkPosition = () => {
    if (d.positionQueued) return;
    d.positionQueued = true;
    setImmediate(() => {
      try {
        if (!desktopPaused && !quitting && !d.hiddenFs && d.nativeEdge && !w.isDestroyed()) {
          win.alignWindowBottom(d.hwnd, d.nativeEdge);
        }
      } finally {
        d.positionQueued = false;
      }
    });
  };
  w.on("move", checkPosition);
  w.on("resize", checkPosition);
  w.once("ready-to-show", () => {
    d.ready = true;
    placeEntry(d);
  });
  w.webContents.on("did-finish-load", () => d.eingefahren !== undefined && w.webContents.send("einfahren", d.eingefahren));
  // Wurde das Dock schon vor dem ersten Zeichnen versteckt (Vollbild beim Start, z. B. Remotedesktop),
  // kommt „ready-to-show“ nie – dann bliebe die Leiste für immer unsichtbar.
  w.webContents.once("did-finish-load", () =>
    setTimeout(() => {
      if (d.ready || w.isDestroyed()) return;
      d.ready = true;
      placeEntry(d);
    }, 800),
  );
  return d;
}

function pauseDesktop() {
  clearTimeout(unlockTimer);
  unlockTimer = null;
  desktopPaused = true;
  hidePopup();
}

function resumeDesktop() {
  clearTimeout(unlockTimer);
  desktopPaused = true;
  // Windows kann Vordergrundfenster und Bildschirmgrößen erst nach dem Entsperrsignal wiederherstellen.
  unlockTimer = setTimeout(() => {
    unlockTimer = null;
    desktopPaused = false;
    placeDock();
  }, 1500);
}

// ---------- Fensterliste (wird regelmäßig abgefragt) ----------

let lastForeground = 0;
let letztesFenster = 0; // wie lastForeground, aber ohne Startmenüs (Windows und OXP)
const iconStore = new Map(); // Programmdatei (klein geschrieben) -> Symbol als data-URL
let lastWindowsJson = "";
let windowsState = [];

/** Deckt das Vordergrundfenster den Bildschirm dieses Docks ganz ab (Spiel, Video im Vollbild)? */
function isFullscreenOn(fg, d) {
  if (!fg || isDockHwnd(fg)) return false;
  // Unsichtbare Überlagerungen (z. B. NVIDIA GeForce Overlay beim Öffnen der NVIDIA App) sind kein Vollbild –
  // vorher verschwand das Dock dabei und kam erst mit der Windows-Taste zurück.
  if (win.isOverlayWindow(fg)) return false;
  const cls = win.windowClass(fg);
  if (["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"].includes(cls)) return false;
  const r = win.windowRect(fg);
  // genaue Maße des Bildschirms, auf dem dieses Dock liegt – direkt von Windows
  const b = d.monitor || win.monitorOfWindow(d.hwnd);
  // Remotedesktop (mstsc): maximiert = soll den ganzen Bildschirm bekommen. Bliebe die Leiste mit ihrer
  // Reservierung, würde Windows das Fenster verkleinern und die Verbindung käme nie ins echte Vollbild.
  if (cls === "TscShellContainerClass" && win.isMaximized(fg) && r && b) {
    const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
    return cx >= b.x && cx < b.x + b.width && cy >= b.y && cy < b.y + b.height;
  }
  // Ohne AppBar können auch normal maximierte Fenster bis zum Bildschirmrand reichen.
  if (win.isFramedMaximized(fg)) return false;
  if (!r || !b) return false;
  const t = 3; // kleine Toleranz (Fensterränder, Rundung)
  // Höhe großzügiger: Remotedesktop legt sein Vollbild auf Seitenbildschirmen mit versetzter Oberkante
  // (z. B. 10 px zu hoch) an. Ein normal maximiertes Fenster ist um die Reservierung (≥ 40 px) kürzer.
  const hoch = Math.min(r.bottom, b.y + b.height) - Math.max(r.top, b.y);
  return r.left <= b.x + t && r.right >= b.x + b.width - t && hoch >= b.height - 16;
}

/** Dock liegt gerade auf Wunsch über einem Vollbild-Spiel (Windows-Taste)? Endet, wenn Startmenü/Menü zu sind und die Maus weg ist. */
function fsFreiGilt(d) {
  if (!win.isShownWindow(d.fsFrei.hwnd)) return false; // Spiel minimiert oder beendet
  if (Date.now() - d.fsFrei.seit < 1500 || d.menuOffen) return true;
  if (popupState?.entry === d) return true;
  const p = screen.getCursorScreenPoint();
  const r = d.barRect;
  const bx = d.barX || r;
  return !!r && p.x >= bx.x - 30 && p.x < bx.x + bx.width + 30 && p.y >= r.y - 70 && p.y <= r.y + r.height + 2;
}

/** Vollbild auf dem Bildschirm dieses Docks? Merkt sich das Vollbild-Fenster, damit die Leiste nicht
 *  wieder darüber erscheint, nur weil auf einem anderen Bildschirm geklickt wurde. */
function fullscreenState(d, fg) {
  // Per Windows-Taste über ein Vollbild-Spiel geholt: so lange zeigen, wie das Dock gebraucht wird
  if (d.fsFrei) {
    if (fsFreiGilt(d)) return false;
    d.fsFrei = null;
  }
  if (isFullscreenOn(fg, d)) {
    d.fsHwnd = fg;
    return true;
  }
  // Auch eine Remotedesktop-Verbindung im Vollbild, die gerade nicht vorn ist (z. B. nach dem Start des Docks)
  // gleich nach dem Start ist die Fensterliste noch leer – dann direkt nachsehen, bevor Platz reserviert wird
  const liste = windowsState.length ? windowsState : win.listWindows(process.pid);
  const rdp = liste.filter((w) => w.cls === "TscShellContainerClass").map((w) => w.hwnd);
  const kandidaten = [d.fsHwnd, ...rdp].filter(Boolean);
  if (!kandidaten.length) return false;
  // Ein anderes Fenster auf DIESEM Bildschirm ist jetzt vorn → es liegt über dem Vollbild, Leiste wieder zeigen
  const r = fg && !isDockHwnd(fg) ? win.windowRect(fg) : null;
  const b = d.monitor;
  const fgHier = r && b && !["Progman", "WorkerW"].includes(win.windowClass(fg)) && (r.left + r.right) / 2 >= b.x && (r.left + r.right) / 2 < b.x + b.width && (r.top + r.bottom) / 2 >= b.y && (r.top + r.bottom) / 2 < b.y + b.height;
  if (!fgHier) {
    const h = kandidaten.find((k) => win.isShownWindow(k) && isFullscreenOn(k, d));
    if (h) {
      d.fsHwnd = h;
      return true;
    }
  }
  // Remotedesktop im Vollbild wurde gerade minimiert: Arbeitsfläche NICHT ändern, bis die Verbindung wieder da ist.
  // Jede Änderung (Platz reservieren) lässt sie beim Wiederherstellen ihr Vollbild über alle Bildschirme verlieren.
  if (d.fsHwnd && win.windowClass(d.fsHwnd) === "TscShellContainerClass" && win.isMinimized(d.fsHwnd)) d.rdpWartet = d.fsHwnd;
  d.fsHwnd = 0;
  return false;
}

let pollLaeuft = false;
async function pollWindows() {
  if (desktopPaused || quitting || pollLaeuft) return; // nie zwei Abfragen gleichzeitig
  pollLaeuft = true;
  try {
    const fg = win.foregroundWindow(); // (Taskleiste unsichtbar halten übernimmt die 60-ms-Schleife)
    if (fg && !isDockHwnd(fg)) lastForeground = fg;
    if (fg && !isDockHwnd(fg) && fg !== popupHwnd() && !win.istStartmenue(fg)) letztesFenster = fg;
    if (fg) for (const d of docks.values()) {
      const warFrei = !!d.fsFrei;
      // nach „über dem Spiel gezeigt“ auch bei gleichem Zustand neu anlegen (Platz wieder reservieren)
      if (fullscreenState(d, fg) !== d.hiddenFs || (warFrei && !d.fsFrei)) placeEntry(d, fg);
    }
    // Selbstkorrektur: Windows schiebt ein Dock manchmal ohne Move-Ereignis um die eigene Reservierung nach oben
    // (z. B. nach Neustart/Update auf einem Seitenbildschirm) – dann „schwebt“ die Leiste. Mit frisch gemessenem
    // Bildschirm vergleichen und neu anlegen.
    for (const d of docks.values()) {
      if (d.hiddenFs || d.win.isDestroyed() || !d.win.isVisible() || Date.now() - (d.placedAt || 0) < 1500) continue;
      const r = win.windowRect(d.hwnd);
      if (!r) continue;
      const m = win.monitorAt((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      if (!m || (Math.abs(r.bottom - (m.y + m.height)) <= 1 && Math.abs(r.left - m.x) <= 1)) continue;
      // direkt an die frisch gemessene Kante setzen (nicht über setBounds – das kann genau diese Verschiebung erzeugen)
      d.monitor = m;
      d.nativeEdge = { x: m.x, bottom: m.y + m.height };
      win.alignWindowBottom(d.hwnd, d.nativeEdge);
    }

    const list = win.listWindows(process.pid);
    const neueSymbole = {};
    for (const w of list) {
      w.group = groupKey(w.exe);
      w.iconKey = (w.exe || "").toLowerCase();
      if (w.iconKey && !iconStore.has(w.iconKey)) {
        const url = await iconFor(w.exe);
        if (url) {
          iconStore.set(w.iconKey, url);
          neueSymbole[w.iconKey] = url;
        }
      }
    }
    if (Object.keys(neueSymbole).length) send("icons", neueSymbole);
    windowsState = list;
    const json = JSON.stringify({ list, lastForeground });
    if (json !== lastWindowsJson) {
      lastWindowsJson = json;
      send("windows", { list, foreground: lastForeground });
    }
  } catch (e) {
    console.error("Fensterliste:", e);
  } finally {
    pollLaeuft = false;
  }
}

// ---------- Popup über der Leiste (Fenster-Vorschau, Widget-Fenster) ----------
// Ein einziges durchsichtiges Fenster, das je nach Bedarf eine „Ansicht“ zeigt.
// Vorschau: ohne Fokus, verschwindet, sobald die Maus weder auf dem Symbol noch auf der Vorschau ist.
// Widget-Fenster (Lautstärke, Kalender …): mit Fokus, verschwindet beim Wegklicken.

let popup = null;
let popupState = null; // { view, anchor:{x,y,width,height} (DIP, Bildschirm), sticky:boolean, key }
let popupLeftAt = 0;

function createPopup() {
  popup = new BrowserWindow({
    width: 300,
    height: 200,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    thickFrame: false,
    show: false,
    title: "OXP Dock Popup",
    paintWhenInitiallyHidden: true,
    webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false, partition: "oxp-popup" },
  });
  popup.setAlwaysOnTop(true, "screen-saver", 1);
  popup.loadFile(path.join(here, "popup.html"));
  popup.on("blur", () => {
    if (trayMenueAktiv) return; // Menü eines Hintergrundprogramms ist offen – die Liste bleibt wie bei Windows stehen
    if (popupState?.sticky) hidePopup();
  });
}

/**
 * Rechtsklick in „Hintergrundprogramme“: Das Programm zeigt sein eigenes Menü, die Liste bleibt dabei offen – wie im
 * Infobereich von Windows 11. Viele Programme zeichnen ihr Menü selbst (Razer, Discord, Steam …), deshalb wird nicht
 * nach dem Menü gesucht, sondern nur auf Klicks geachtet: Klick in die Liste oder ins Programm (sein Menü) → bleibt
 * offen; Klick irgendwo anders → Liste zu. Esc in der Liste schließt sie wie immer.
 */
let trayMenueAktiv = false;
let trayMenueTimer = 0;
function trayMenueOeffnen(senden, zielPid) {
  if (!popup || popup.isDestroyed() || !popup.isVisible()) return senden();
  const zustand = popupState;
  clearInterval(trayMenueTimer);
  trayMenueAktiv = true;
  popup.setAlwaysOnTop(false); // das Menü des Programms muss über der Liste liegen (auch wenn es kein „oberstes“ Fenster ist)
  const ende = () => {
    clearInterval(trayMenueTimer);
    trayMenueAktiv = false;
    if (popup && !popup.isDestroyed()) popup.setAlwaysOnTop(true, "screen-saver", 1);
  };
  if (!senden()) {
    ende();
    return false;
  }
  let warUnten = true; // der Rechtsklick selbst zählt nicht
  trayMenueTimer = setInterval(() => {
    if (!popup || popup.isDestroyed() || !popup.isVisible() || popupState !== zustand) return ende();
    const unten = win.maustasteUnten();
    const neu = unten && !warUnten;
    warUnten = unten;
    if (!neu) return;
    const p = screen.getCursorScreenPoint(), b = popup.getBounds();
    if (p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height) return; // in die Liste
    if (zielPid && win.pidUnterMaus() === zielPid) return; // ins Menü des Programms
    ende();
    hidePopup();
  }, 30);
  return true;
}

/** Ansicht öffnen. anchorRect: Bereich des auslösenden Elements in Dock-Fenster-Koordinaten (CSS-Pixel). */
function openPopup(view, payload, anchorRect, { sticky = false, key = view, entry = entryAtCursor() } = {}) {
  if (!popup || popup.isDestroyed()) return;
  if (!entry || entry.win.isDestroyed()) return;
  const db = entry.win.getBounds();
  const z = scaleOf(entry.displayId);
  const anchor = { x: db.x + anchorRect.x * z, y: db.y + anchorRect.y * z, width: anchorRect.width * z, height: anchorRect.height * z };
  const display = view === "calendar" ? displayById(entry.displayId) : null;
  let limits = null;
  if (display) {
    const d = display.bounds;
    const barTop = entry.barRect?.y ?? d.y + d.height - dockHeight(entry.displayId);
    // 8 DIP Bildschirmrand, 8 DIP Abstand zur Leiste und 24 CSS-Pixel für Kartenrand und Innenabstand.
    limits = { width: Math.floor((d.width - 16) / z) - 24, height: Math.floor((barTop - d.y - 16) / z) - 24 };
  }
  clearThumbs();
  popupState = { view, anchor, sticky, key, size: null, entry, limits };
  popupLeftAt = 0;
  popup.webContents.send("popup-view", { view, payload, look: config.look, limits });
}

function placePopup(width, height) {
  if (!popupState || !popup || popup.isDestroyed()) return;
  const d = displayById(popupState.entry?.displayId)?.bounds || screen.getPrimaryDisplay().bounds;
  const barRect = popupState.entry?.barRect;
  const z = scaleOf(popupState.entry?.displayId);
  const w = Math.ceil(width * z);
  const h = Math.ceil(height * z);
  const cx = popupState.anchor.x + popupState.anchor.width / 2;
  const x = Math.round(Math.min(Math.max(cx - w / 2, d.x + 8), d.x + d.width - w - 8));
  // über vergrößerten Symbolen (Mac-Effekt) entsprechend höher setzen
  const lift = popupState.key?.startsWith("preview:") && config.look.magnify ? Math.round((config.look.magnifyLevel - 1) * 30 * z) : 0;
  const y = Math.round((barRect?.y ?? d.y + d.height - dockHeight(popupState.entry?.displayId)) - h - 8 - lift);
  popupState.size = { x, y, width: w, height: h };
  popup.setBounds({ x, y, width: w, height: h });
  popup.webContents.setZoomFactor(z);
  if (popupState.sticky) {
    popup.show();
    popup.focus();
    // per Windows-Taste geöffnet: Windows gibt den Fokus sonst nicht her – Tippen soll gleich in der Suche landen
    if (popupState.key === "w:start" && Date.now() - startTasteZeit < 2000) win.activate(Number(popup.getNativeWindowHandle().readBigUInt64LE(0)));
  } else popup.showInactive();
  popup.setAlwaysOnTop(true, "screen-saver", 1);
}

function hidePopup() {
  clearThumbs();
  if (popupState?.key?.startsWith("preview:")) send("preview-closed", true);
  popupState = null;
  if (popup && !popup.isDestroyed() && popup.isVisible()) {
    popup.webContents.send("popup-view", { view: null });
    popup.hide();
  }
}

/** Nicht-feste Popups (Vorschau) schließen, wenn die Maus weder auf Auslöser noch auf Popup ist. */
function checkPopupHover() {
  if (!popupState || popupState.sticky || !popupState.size) return;
  if (process.env.OXP_DOCK_TEST) return; // beim automatischen Testen gibt es keine echte Maus
  const p = screen.getCursorScreenPoint();
  const inRect = (r, pad = 0) => r && p.x >= r.x - pad && p.x <= r.x + r.width + pad && p.y >= r.y - pad && p.y <= r.y + r.height + pad;
  // die Lücke zwischen Symbol und Vorschau zählt mit
  const bridge = { x: popupState.anchor.x, y: popupState.size.y + popupState.size.height, width: popupState.anchor.width, height: popupState.anchor.y - (popupState.size.y + popupState.size.height) };
  if (inRect(popupState.anchor, 2) || inRect(popupState.size, 2) || inRect(bridge)) {
    popupLeftAt = 0;
    return;
  }
  if (!popupLeftAt) popupLeftAt = Date.now();
  else if (Date.now() - popupLeftAt > 280) hidePopup();
}

ipcMain.handle("popup-size", (e, { width, height }) => {
  if (popup && e.sender === popup.webContents) placePopup(width, height);
});
ipcMain.handle("popup-close", () => hidePopup());

ipcMain.handle("bar-rect", (e, { left, width }) => {
  for (const d of docks.values()) {
    if (d.win.webContents !== e.sender) continue;
    const b = d.win.getBounds();
    const z = scaleOf(d.displayId);
    d.barX = { x: b.x + left * z, width: width * z };
  }
});

// Live-Video-Hintergrund für „Läuft gerade“: welches Fenster spielt gerade? (Titel passt zum Lied/Video, sonst die App)
ipcMain.handle("np-quelle", () => {
  const m = baukasten.data.media;
  if (!m?.active) return null;
  const titel = String(m.title || "").toLowerCase().slice(0, 30);
  const app = String(m.app || "").toLowerCase().replace(/.exe$/, "");
  // nur ein Fenster, dessen Titel wirklich zum Lied/Video passt – sonst zeigt man womöglich ein ganz anderes
  // Fenster (z. B. Chrome mit einem anderen Tab vorne)
  const passt = (titel.length >= 4 && windowsState.find((w) => w.title.toLowerCase().includes(titel))) || null;
  void app;
  return passt ? { id: `window:${passt.hwnd}:0`, hwnd: passt.hwnd, minimized: passt.minimized } : null;
});

// ---------- Lizenz ----------
// Ohne gültige Lizenz (Testphase vorbei, Schlüssel gesperrt …) läuft keine Leiste: Die Windows-Taskleiste
// bleibt bzw. kommt zurück, und ein Fenster fragt nach dem Schlüssel.
let lizenzGesperrt = true;
let lizenzStatus = null;
let lizenzWin = null;

function dockStarten() {
  if (!lizenzGesperrt) return;
  lizenzGesperrt = false;
  if (config.hideWindowsTaskbar) hideTaskbar();
  placeDock();
}
function dockStoppen() {
  if (lizenzGesperrt) return;
  lizenzGesperrt = true;
  hidePopup();
  for (const d of docks.values()) {
    try {
      win.releaseBottom(d.hwnd);
    } catch {}
    if (!d.win.isDestroyed()) d.win.destroy();
  }
  docks.clear();
  dock = null;
  if (taskbarHidden) showTaskbar();
}
/** Rechtsklick in Eingabefeldern: Ausschneiden, Kopieren, Einfügen (Electron hat dafür kein eigenes Menü). */
function bearbeitenMenue(w) {
  w.webContents.on("context-menu", (_e, p) => {
    if (!p.isEditable) return;
    Menu.buildFromTemplate([
      { label: "Ausschneiden", role: "cut", enabled: p.editFlags.canCut },
      { label: "Kopieren", role: "copy", enabled: p.editFlags.canCopy },
      { label: "Einfügen", role: "paste", enabled: p.editFlags.canPaste },
      { type: "separator" },
      { label: "Alles auswählen", role: "selectAll" },
    ]).popup({ window: w });
  });
}
function lizenzFenster() {
  if (lizenzWin && !lizenzWin.isDestroyed()) return lizenzWin.show(), lizenzWin.focus();
  lizenzWin = new BrowserWindow({
    width: 500,
    height: 560,
    resizable: false,
    maximizable: false,
    title: "OXP Dock – Lizenz",
    backgroundColor: "#121016",
    autoHideMenuBar: true,
    icon: path.join(here, "assets", "icon.ico"),
    webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, sandbox: true },
  });
  bearbeitenMenue(lizenzWin);
  lizenzWin.loadFile(path.join(here, "lizenz.html"));
}
function lizenzAnwenden(s) {
  lizenzStatus = s;
  if (s.valid) {
    dockStarten();
    if (lizenzWin && !lizenzWin.isDestroyed()) setTimeout(() => lizenzWin?.close(), 1200);
    // kurz vor Ende der Testphase einmal am Tag erinnern
    const tage = s.expiresAt ? (new Date(s.expiresAt) - Date.now()) / 864e5 : null;
    if (s.trial && tage !== null && tage <= 3 && config.lizenzErinnert !== new Date().toDateString()) {
      config.lizenzErinnert = new Date().toDateString();
      saveConfig();
      try {
        new Notification({ title: "OXP Dock – Testphase", body: `Die Testphase endet in ${Math.ceil(tage)} Tag(en). Schlüssel eingeben: Einstellungen → Info.` }).show();
      } catch {}
    }
  } else {
    dockStoppen();
    lizenzFenster();
  }
  const text = lizenz.beschreibung(s);
  settingsWin?.webContents.send("lizenz-status", { ...s, text });
  return { ...s, text };
}
async function lizenzStart() {
  lizenzAnwenden(await lizenz.pruefen());
  setInterval(async () => lizenzAnwenden(await lizenz.pruefen()), 6 * 60 * 60_000);
}
ipcMain.handle("lizenz-status", () => (lizenzStatus ? { ...lizenzStatus, text: lizenz.beschreibung(lizenzStatus), look: config.look } : { look: config.look }));
ipcMain.handle("lizenz-pruefen", async () => lizenzAnwenden(await lizenz.pruefen()));
ipcMain.handle("lizenz-eingeben", async (_e, key) => {
  if (typeof key !== "string" || !/^DOCK-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(key.trim())) return { valid: false, text: "Ungültiges Format." };
  const s = await lizenz.pruefen(key);
  if (!s.valid) return { ...s, text: lizenz.grundText(s.reason) }; // falscher Schlüssel: bisherigen Zustand behalten
  return lizenzAnwenden(s);
});

// ---------- Kontextmenüs ----------
// Windows schließt ein Menü nur bei Klick daneben, wenn sein Fenster im Vordergrund ist.
// Das Dock ist sonst nie im Vordergrund (damit es anderen Fenstern den Fokus nicht klaut) –
// daher für die Dauer des Menüs kurz fokussierbar machen.
function showMenu(template) {
  const entry = entryAtCursor();
  if (!entry || entry.win.isDestroyed()) return;
  const w = entry.win;
  hidePopup();
  let gewaehlt = false;
  const markieren = (items) =>
    items.map((it) => {
      const neu = { ...it };
      if (it.click) neu.click = (...args) => ((gewaehlt = true), it.click(...args));
      if (Array.isArray(it.submenu)) neu.submenu = markieren(it.submenu);
      return neu;
    });
  entry.menuOffen = true;
  w.setFocusable(true);
  w.focus();
  Menu.buildFromTemplate(markieren(template)).popup({
    window: w,
    callback: () => {
      entry.menuOffen = false;
      w.setFocusable(false);
      w.blur();
      // nur wenn nichts gewählt wurde zum vorherigen Fenster zurück – sonst würde z. B. die Einstellung gleich wieder verdeckt
      if (!gewaehlt && lastForeground) win.activate(lastForeground);
    },
  });
}

// Rechtsklick auf eine freie Stelle der Leiste: Inhalt des Original-Menüs der Windows-Taskleiste
ipcMain.handle("bar-menu", () =>
  showMenu([
    { label: "Task-Manager", click: () => shell.openPath(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "Taskmgr.exe")) },
    { type: "separator" },
    { label: "Taskleisteneinstellungen", click: () => shell.openExternal("ms-settings:taskbar") },
  ]),
);

// ---------- Fenster-Vorschau ----------

// Live-Vorschau: Windows (DWM) zeichnet die Fenster direkt in die Kästchen des Popups –
// auch minimierte Fenster, ohne Bildschirmfotos aller Fenster zu machen.
let liveThumbs = [];
function clearThumbs() {
  for (const t of liveThumbs) {
    try {
      win.thumbClear(t);
    } catch {}
  }
  liveThumbs = [];
}
const popupHwnd = () => (popup && !popup.isDestroyed() ? Number(popup.getNativeWindowHandle().readBigUInt64LE(0)) : 0);

ipcMain.handle("preview-show", async (_e, { match, rect }) => {
  if (!config.look.previews) return;
  const wins = windowsState.filter((w) => groupKey(w.exe) === match).slice(0, 6);
  if (!wins.length) return;
  const items = wins.map((w) => ({ hwnd: w.hwnd, title: w.title, icon: iconStore.get(w.iconKey) || null, minimized: w.minimized, active: w.hwnd === lastForeground }));
  openPopup("preview", { items }, rect, { key: "preview:" + match });
});
// Das Popup meldet, wo die Bild-Kästchen liegen (CSS-Pixel) – dort zeichnet Windows die Fenster hinein
ipcMain.handle("preview-rects", (e, boxes) => {
  if (!popup || e.sender !== popup.webContents || !popupState?.key?.startsWith("preview:") || !Array.isArray(boxes)) return;
  clearThumbs();
  const disp = displayById(popupState.entry?.displayId) || screen.getPrimaryDisplay();
  const f = scaleOf(popupState.entry?.displayId) * disp.scaleFactor;
  const dest = popupHwnd();
  const erlaubt = new Set(windowsState.map((w) => w.hwnd));
  for (const bx of boxes.slice(0, 6)) {
    if (!erlaubt.has(bx.hwnd)) continue;
    const id = win.thumbShow(dest, bx.hwnd, { x: Math.round(bx.x * f), y: Math.round(bx.y * f), width: Math.round(bx.width * f), height: Math.round(bx.height * f) });
    if (id) liveThumbs.push(id);
  }
  return liveThumbs.length;
});
ipcMain.handle("preview-hide", () => {
  if (popupState && !popupState.sticky) hidePopup();
});
ipcMain.handle("preview-activate", (_e, hwnd) => {
  hidePopup();
  win.activate(hwnd);
});
ipcMain.handle("preview-close-window", (_e, hwnd) => win.close(hwnd));

// ---------- Widget-Baukasten ----------

const systemhelfer = createSystemhelfer(here, {
  onEvent: (name) => {
    if (name === "wintaste") windowsTaste();
    if (name === "startmenue") startmenueErsetzen().catch((e) => console.error("Startmenü ersetzen:", e.message));
  },
  onReady: () => windowsTasteAbgleichen(),
});

// ---------- Windows-Taste: öffnet das OXP-Startmenü ----------
let startTasteZeit = 0;
let startVorher = 0; // Fenster, das vor dem Öffnen vorn war
let startUeberSpiel = false; // … und es war ein Vollbild-Spiel
function windowsTasteAbgleichen() {
  const an = !lizenzGesperrt && !quitting && config.ownStartMenu !== false && docks.size > 0;
  systemhelfer.call("wintaste", { an }, 10_000).catch((e) => console.error("Windows-Taste:", e.message));
}
/** Das Windows-Startmenü ging auf, obwohl das OXP-Startmenü gemeint war (Admin-Programm vorn): schließen und ersetzen. */
let ersetztGerade = false;
async function startmenueErsetzen() {
  if (ersetztGerade || win.startGewollt() || desktopPaused || quitting || config.ownStartMenu === false || !startDock()) return;
  ersetztGerade = true;
  try {
    const vorher = letztesFenster;
    // erst ganz schließen lassen – sonst nähme es dem OXP-Startmenü gleich wieder den Fokus
    for (let i = 0; i < 25 && win.istStartmenue(win.foregroundWindow()); i++) {
      if (i % 8 === 0) win.escDruecken();
      await new Promise((r) => setTimeout(r, 25));
    }
    if (win.istStartmenue(win.foregroundWindow())) return; // ließ sich nicht schließen: Windows-Startmenü stehen lassen
    windowsTaste(vorher);
  } finally {
    ersetztGerade = false;
  }
}
/** Leiste, über der das Startmenü aufgehen soll (nicht bei Remotedesktop im Vollbild – die Verbindung verträgt keine Änderung). */
function startDock() {
  const bereit = (d) => d && d.ready && !d.win.isDestroyed();
  const rdp = (d) => d.hiddenFs && (!d.fsHwnd || win.windowClass(d.fsHwnd) === "TscShellContainerClass");
  return [entryAtCursor(), ...docks.values()].find((x) => bereit(x) && !rdp(x));
}
function windowsTaste(vorher = 0) {
  if (desktopPaused || quitting) return;
  // zweiter Druck: schließen und zurück zum vorigen Fenster
  if (popupState?.key === "w:start") {
    if (popupState.entry?.fsFrei) popupState.entry.fsFrei.seit = 0; // Leiste über dem Spiel gleich wieder wegnehmen
    hidePopup();
    // echte Vollbild-Spiele minimieren sich, sobald etwas anderes vorn ist – dann das Spiel zurückholen
    if (win.isShownWindow(startVorher) || (startUeberSpiel && win.isMinimized(startVorher))) win.activate(startVorher);
    return;
  }
  // Leiste unter der Maus, sonst irgendeine sichtbare. Verdeckt ein Vollbild-Spiel (auch randlos) die Leiste, kommt sie
  // samt OXP-Startmenü darüber – früher ging dann das Windows-Startmenü auf. Nur bei Remotedesktop-Vollbild bleibt es
  // dabei (die Verbindung verträgt keine Änderung).
  const d = startDock();
  if (!d) return win.openStartMenu();
  startTasteZeit = Date.now();
  startVorher = vorher || win.foregroundWindow();
  startUeberSpiel = d.hiddenFs;
  if (d.hiddenFs) {
    d.fsFrei = { hwnd: d.fsHwnd, seit: Date.now() };
    placeEntry(d);
  }
  if (config.autoHide && d.eingefahren) einfahren(d, false);
  d.win.webContents.send("start-taste", true);
}
const baukasten = createBaukasten({ send: (ch, p) => send(ch, p), getConfig: () => config });
{
  const w = baukasten.ctx.widget;
  w({ id: "live", group: "oxp", name: "Live-Status", desc: "Bist du live? Welche Partner sind live?" });
  w({ id: "stream", group: "oxp", name: "Nächster Stream", desc: "Aus dem Streamplan der Website" });
  baukasten.ctx.popup("claude", async () => ({}));
  baukasten.ctx.action("claude", async (a) => {
    if (a === "refresh") await refreshClaude();
    if (a === "open") shell.openExternal("https://claude.ai/settings/usage");
    if (a === "login") startClaudeLogin();
  });
  w({ id: "claude", group: "konten", name: "Claude-Nutzungslimit", desc: "Sitzung + Woche. Liest deine Claude-Code-Anmeldung auf diesem PC und fragt damit nur bei Anthropic nach." });
  w({ id: "media", group: "wetter", name: "Musik-Tasten", desc: "Zurück / Pause / Weiter, zeigt Spotify-Titel" });
  w({ id: "system", group: "system", name: "CPU, RAM & GPU", desc: "Auslastung von Prozessor, Arbeitsspeicher und Grafikkarte als Balken" });
  w({ id: "weather", group: "wetter", name: "Wetter", desc: "Temperatur, Tageshoch/-tief (Ort in den Daten-Einstellungen)" });
}

/** Lädt alle Widget-Module aus app/haupt. */
async function loadWidgetModules() {
  const dir = path.join(here, "haupt");
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".mjs")).sort();
  } catch {}
  const helpers = { pinApp: async (appId, name) => {
      const p = await describeAppPin(appId, name);
      if (config.pins.some((x) => x.match === p.match || x.appId === p.appId)) return;
      config.pins.push(p);
      saveConfig();
      pushPins();
      sendSettingsState();
    }, iconFor: (f) => iconFor(f), popupData: (id, req) => baukasten.popupData(id, req), streamData: () => data.stream, win, shell, app, here, systemhelfer, dialog, nativeImage, Menu, dock: () => dock, saveConfig, configPath, WEBSITE, getJson: (u, h) => getJson(u, h), windows: () => windowsState, foreground: () => lastForeground, openPopup, hidePopup,
    // für Hintergrundprogramme und das OXP-Startmenü
    pinFile: (f) => pin(f), config: () => config, openSettings: () => openSettings(), pins: () => config.pins,
    // echtes Infobereich-Menü eines Programms: Dock-Fenster vorher schließen, sonst läge es über dem Menü
    trayMenue: (pfad) => {
      if (!infobereich.erlauben(pfad)) return false;
      hidePopup();
      return infobereich.senden(pfad, "kontext");
    },
    // Hintergrundprogramme = echte Infobereich-Symbole (siehe infobereich.mjs). Klicks gehen ans Programm wie bei
    // der Windows-Taskleiste; vorher darf es nach vorn (geht nur, solange das Dock-Fenster noch vorn ist).
    tray: {
      aktiv: () => infobereich.aktiv(),
      // Symbolgröße wie in der Windows-Taskleiste: 16 Punkte (× Windows-Skalierung), unabhängig von der Dock-Größe
      masse: () => {
        const disp = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
        const z = scaleOf(disp.id) || 1;
        infobereich.setzeBildGroesse(16 * disp.scaleFactor);
        return { css: Math.round((16 / z) * 100) / 100 };
      },
      aktualisieren: () => infobereich.erfassen(),
      liste: () => infobereich.liste(),
      klick: (key, art) => {
        if (!infobereich.erlauben(key)) return false;
        if (art === "kontext") return trayMenueOeffnen(() => infobereich.senden(key, art), infobereich.pidVon(key));
        return infobereich.senden(key, art);
      },
    } };
  for (const f of files) {
    try {
      const mod = await import(new URL("./haupt/" + f, import.meta.url).href);
      await mod.default(baukasten.ctx, helpers);
    } catch (e) {
      console.error("Widget-Modul " + f + ":", e);
    }
  }
  baukasten.sync();
}

ipcMain.handle("widget-popup", (e, args) => widgetPopup(e, args));
async function widgetPopup(e, { id, rect, source }) {
  if (!baukasten.hasPopup(id)) return false;
  const entry = [...docks.values()].find((d) => d.win.webContents === e.sender);
  if (!entry) return false;
  const key = id === "calendar" && source === "clock" ? "w:calendar:clock" : "w:" + id;
  if (popupState?.key === key && popupState.entry === entry) {
    hidePopup(); // zweiter Klick schließt
    return true;
  }
  const payload = await baukasten.popupData(id, {});
  openPopup(id, payload, rect, { sticky: true, key, entry });
  pushData(); // aktuelle Widget-Daten auch ins Widget-Fenster (ohne Programmliste/Symbole)
  return true;
}
ipcMain.handle("widget-action", async (_e, { id, action, value }) => baukasten.act(id, action, value));
ipcMain.handle("widget-popup-refresh", async (_e, { id, req }) => {
  if (!popupState?.key.startsWith("w:") || popupState.view !== id) return;
  const state = popupState;
  const payload = await baukasten.popupData(id, req);
  if (popupState !== state || !popup || popup.isDestroyed()) return;
  popup.webContents.send("popup-view", { view: id, payload, look: config.look, limits: state.limits });
});

// ---------- Widget-Daten ----------

const data = { live: null, stream: null, weather: null, system: null, claude: null, network: null };

let networkPending = false;
async function refreshNetwork() {
  if (networkPending || desktopPaused) return; // gesperrt: nicht messen
  networkPending = true;
  let value;
  try {
    value = await systemhelfer.call("networkStatus", {}, 8000);
  } catch {
    value = { unavailable: true };
  } finally {
    networkPending = false;
  }
  if (JSON.stringify(value) === JSON.stringify(data.network)) return;
  data.network = value;
  send("widget", { key: "network", value });
}

function send(channel, payload) {
  for (const d of docks.values()) if (!d.win.isDestroyed()) d.win.webContents.send(channel, payload);
  if ((channel === "widget" || channel === "config") && popup && !popup.isDestroyed() && popupState) popup.webContents.send(channel, payload);
}

async function pushPins() {
  const pins = [];
  for (const p of config.pins) pins.push({ ...p, icon: await pinIcon(p) });
  send("pins", pins);
  // Testmodus: Ergebnis zum Nachprüfen ablegen (welcher Pin hat ein Symbol, woher kommt es)
  if (process.env.OXP_DOCK_TEST) {
    const ergebnis = pins.map((p) => ({ name: p.name, match: p.match, path: p.path, squirrel: p.squirrel || null, symbolDatei: p.squirrel ? squirrel.symbolDatei(p.squirrel) : p.target, icon: p.icon ? p.icon.slice(0, 40) + "…(" + p.icon.length + ")" : null }));
    try {
      fs.writeFileSync(path.join(app.getPath("userData"), "test-pins.json"), JSON.stringify(ergebnis, null, 1));
    } catch {}
  }
  // fehlende Symbole später nochmal holen
  if (pins.some((p) => !p.icon) && pinRetries++ < 6) setTimeout(pushPins, 25_000);
}
let pinRetries = 0;

function pushData() {
  for (const [k, v] of Object.entries(data)) if (v) send("widget", { key: k, value: v });
  baukasten.pushAll();
}

function pushAll() {
  pushPins();
  send("config", publicConfig());
  for (const [k, v] of Object.entries(data)) if (v) send("widget", { key: k, value: v });
  baukasten.pushAll();
  if (iconStore.size) send("icons", Object.fromEntries(iconStore));
  lastWindowsJson = "";
}

function publicConfig() {
  const widgets = Object.fromEntries(config.widgetOrder.map((id) => [id, true]));
  return { widgets, widgetOrder: config.widgetOrder, widgetSettings: config.widgetSettings, widgetOptions: config.widgetOptions || {}, look: config.look, channel: config.channel, weatherCity: config.weatherCity, hideWindowsTaskbar: config.hideWindowsTaskbar, allMonitors: config.allMonitors, ownStartMenu: config.ownStartMenu !== false, startMenu: config.startMenu, autoUpdate: config.autoUpdate !== false, autoHide: !!config.autoHide, autoHidePlatz: !!config.autoHidePlatz, autostart: config.autostart, streamScope: config.streamScope };
}

// ---------- Claude-Nutzungslimit ----------
// Nur wenn das Widget in der Leiste ist: Claude-Code-Anmeldung dieses Windows-Kontos lesen (bei Bedarf
// erneuern, siehe claude-login.mjs) und bei Anthropic die eigene Auslastung abfragen.
async function refreshClaude() {
  if (!config.widgetOrder.includes("claude")) return;
  try {
    data.claude = await claudeUsage();
  } catch (e) {
    console.error("Claude-Nutzung:", e.message);
    data.claude = { error: "gerade nicht abrufbar" };
  }
  send("widget", { key: "claude", value: data.claude });
}

// Anmelden per Klick: Fenster öffnen und alle 3 s prüfen, ob die Abfrage klappt (höchstens 15 Min.), dann sofort anzeigen.
let claudeLoginWatch = null;
function startClaudeLogin() {
  anmeldungStarten();
  data.claude = { error: "Anmeldung läuft im neuen Fenster …", needsLogin: true, pending: true };
  send("widget", { key: "claude", value: data.claude });
  clearInterval(claudeLoginWatch);
  const bis = Date.now() + 15 * 60_000;
  let laeuft = false;
  claudeLoginWatch = setInterval(async () => {
    if (Date.now() > bis) {
      clearInterval(claudeLoginWatch);
      return refreshClaude();
    }
    // Bei abgelaufener Anmeldung liegt die Datei schon da, deshalb auf eine funktionierende Abfrage warten.
    if (laeuft || !hatAnmeldung()) return;
    laeuft = true;
    const u = await claudeUsage().catch(() => null);
    laeuft = false;
    if (u && !u.error) {
      clearInterval(claudeLoginWatch);
      data.claude = u;
      send("widget", { key: "claude", value: data.claude });
    }
  }, 3000);
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${res.status} bei ${url}`);
  return res.json();
}

let partners = [];
async function refreshLive() {
  try {
    const j = await getJson(`${WEBSITE}/api/live`);
    partners = j.partners || [];
    const own = partners.find((p) => p.login?.toLowerCase() === config.channel.toLowerCase());
    data.live = {
      own: own ? { name: own.name, login: own.login, isLive: !!own.isLive, logoUrl: own.logoUrl } : null,
      liveOthers: partners.filter((p) => p.isLive && p !== own).map((p) => ({ name: p.name, login: p.login, logoUrl: p.logoUrl })),
    };
    send("widget", { key: "live", value: data.live });
  } catch (e) {
    console.error("Live:", e.message);
  }
}

async function refreshStream() {
  try {
    if (!partners.length) await refreshLive();
    const own = partners.find((p) => p.login?.toLowerCase() === config.channel.toLowerCase());
    const since = new Date(Date.now() - 12 * 3600_000).toISOString();
    let url = `${SUPABASE_URL}/rest/v1/streams?select=title,game,starts_at,ends_at,owner_id,category_box_art_url&is_cancelled=eq.false&ends_at=gte.${encodeURIComponent(new Date().toISOString())}&starts_at=gte.${encodeURIComponent(since)}&order=starts_at.asc&limit=5`;
    if (config.streamScope === "own" && own) url += `&owner_id=eq.${own.id}`;
    const rows = await getJson(url, { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` });
    const next = rows[0] || null;
    if (next) {
      const owner = partners.find((p) => p.id === next.owner_id);
      next.ownerName = owner?.name || "";
    }
    data.stream = { next, upcoming: rows };
    send("widget", { key: "stream", value: data.stream });
  } catch (e) {
    console.error("Streamplan:", e.message);
  }
}

let weatherCoords = null;
async function refreshWeather() {
  if (!config.weatherCity) {
    data.weather = { missing: true };
    send("widget", { key: "weather", value: data.weather });
    return;
  }
  try {
    if (!weatherCoords || weatherCoords.city !== config.weatherCity) {
      const g = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(config.weatherCity)}&count=1&language=de`);
      const hit = g.results?.[0];
      if (!hit) {
        data.weather = { error: "Ort nicht gefunden" };
        send("widget", { key: "weather", value: data.weather });
        return;
      }
      weatherCoords = { city: config.weatherCity, name: hit.name, lat: hit.latitude, lon: hit.longitude };
    }
    const w = await getJson(
      `https://api.open-meteo.com/v1/forecast?latitude=${weatherCoords.lat}&longitude=${weatherCoords.lon}&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`,
    );
    data.weather = {
      place: weatherCoords.name,
      temp: Math.round(w.current.temperature_2m),
      code: w.current.weather_code,
      isDay: !!w.current.is_day,
      max: Math.round(w.daily.temperature_2m_max[0]),
      min: Math.round(w.daily.temperature_2m_min[0]),
    };
    send("widget", { key: "weather", value: data.weather });
  } catch (e) {
    console.error("Wetter:", e.message);
  }
}

let lastCpu = os.cpus();
function refreshSystem() {
  if (desktopPaused || !config.widgetOrder.includes("system")) return; // nur messen, wenn das Widget in der Leiste ist
  const now = os.cpus();
  let idle = 0, total = 0;
  now.forEach((c, i) => {
    const a = lastCpu[i]?.times || c.times;
    const t = c.times;
    const dt = t.user + t.nice + t.sys + t.irq + t.idle - (a.user + a.nice + a.sys + a.irq + a.idle);
    total += dt;
    idle += t.idle - a.idle;
  });
  lastCpu = now;
  const cpu = total > 0 ? Math.round(100 * (1 - idle / total)) : 0;
  const ram = Math.round(100 * (1 - os.freemem() / os.totalmem()));
  data.system = { cpu, ram, ramGb: (os.totalmem() - os.freemem()) / 1024 ** 3, ramTotalGb: os.totalmem() / 1024 ** 3, gpu: gpuStand };
  send("widget", { key: "system", value: data.system });
}

// ---------- Grafikkarte (GPU) für das Widget „CPU & Arbeitsspeicher“ ----------
// NVIDIA: nvidia-smi (schnell, mit Speicher und Temperatur). Sonst (AMD/Intel): Windows-Leistungsindikatoren
// „GPU Engine … 3D“ über typeperf. Läuft nur, wenn das Widget in der Leiste ist und „GPU zeigen“ an ist.
let gpuStand = null;
let gpuLaeuft = false;
let gpuQuelle = null; // "nvidia" | "windows" | "keine"
const ausfuehren = (cmd, args, timeout) =>
  new Promise((res) => execFile(cmd, args, { windowsHide: true, timeout, encoding: "utf8" }, (err, out) => res(err ? null : out || "")));
async function refreshGpu() {
  if (desktopPaused || gpuLaeuft || !config.widgetOrder.includes("system") || config.widgetOptions?.system?.gpu === false || gpuQuelle === "keine") return;
  gpuLaeuft = true;
  try {
    if (gpuQuelle !== "windows") {
      const out = await ausfuehren("nvidia-smi", ["--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu", "--format=csv,noheader,nounits"], 4000);
      const z = out?.split(/\r?\n/).find((l) => l.trim());
      const t = z?.split(",").map((s) => s.trim());
      if (t && t.length >= 4 && Number.isFinite(Number(t[1]))) {
        gpuQuelle = "nvidia";
        gpuStand = { pct: Math.round(Number(t[1])), name: t[0], vramGb: Number(t[2]) / 1024, vramTotalGb: Number(t[3]) / 1024, temp: Number.isFinite(Number(t[4])) ? Math.round(Number(t[4])) : null };
        return;
      }
      if (gpuQuelle === "nvidia") return; // kurz nicht erreichbar – beim nächsten Mal wieder
    }
    // zwei Messungen im Abstand von 1 s (die erste ist bei Raten-Zählern immer 0)
    const out = await ausfuehren("typeperf", ["\\GPU Engine(*engtype_3D)\\Utilization Percentage", "-sc", "2", "-si", "1"], 8000);
    const zeilen = (out || "").split(/\r?\n/).filter((l) => l.startsWith('"') && !l.startsWith('"(PDH'));
    const letzte = zeilen[zeilen.length - 1];
    if (!letzte) {
      gpuQuelle = "keine"; // keine Grafikkarten-Werte auf diesem PC – nicht weiter versuchen
      gpuStand = null;
      return;
    }
    gpuQuelle = "windows";
    const summe = letzte.split(",").slice(1).reduce((s, v) => s + (Number(v.replace(/"/g, "")) || 0), 0);
    gpuStand = { pct: Math.min(100, Math.round(summe)) };
  } finally {
    gpuLaeuft = false;
  }
}

// ---------- Aktionen aus dem Dock ----------

function groupWindows(match) {
  return windowsState.filter((w) => groupKey(w.exe) === match);
}

ipcMain.handle("hello", () => pushAll());
// Startmenü: klappte nicht, solange ein Programm mit Administratorrechten (z. B. OBS) vorn war – siehe win32.startMenu
// Klick auf den OXP-Würfel: eigenes OXP-Startmenü über dem Würfel, oder (Einstellung aus) das Windows-Startmenü.
// Position wie bei Windows 11: mittig über der Leiste (rect.mitte = sichtbarer Teil des Docks), sonst über dem Würfel.
ipcMain.handle("start-menu", (e, rect) => {
  if (config.ownStartMenu === false || !rect) return win.startMenu();
  const mitte = config.startMenu?.position !== "wuerfel" && rect.mitte ? rect.mitte : null;
  return widgetPopup(e, { id: "start", rect: mitte || rect, source: "start" });
});
ipcMain.handle("keys", (_e, name) => {
  const map = { search: [win.VK.WIN, win.VK.S], quick: [win.VK.WIN, win.VK.A], notifications: [win.VK.WIN, win.VK.N], desktop: [win.VK.WIN, win.VK.D] };
  if (map[name]) win.pressKeys(map[name]);
});
ipcMain.handle("media", (_e, what) => {
  const vk = { prev: win.VK.MEDIA_PREV, play: win.VK.MEDIA_PLAY_PAUSE, next: win.VK.MEDIA_NEXT }[what];
  if (vk) win.pressKeys([vk]);
});

/** Klick auf ein Symbol: Programm starten, Fenster nach vorn holen, minimieren oder durchschalten. */
ipcMain.handle("click-group", (_e, { match, pinPath }) => {
  const wins = groupWindows(match);
  if (!wins.length) {
    if (pinPath) launchPin(pinPath);
    return;
  }
  // frisch nachsehen statt der bis zu 0,7 s alten Liste: ein minimiertes Fenster ist nie „vorn“ (sonst minimierte der Klick es nochmal)
  const fg = win.foregroundWindow();
  const vorn = fg && !isDockHwnd(fg) ? fg : lastForeground;
  const activeIdx = wins.findIndex((w) => w.hwnd === vorn && !win.isMinimized(w.hwnd));
  const spiele = [...docks.values()].flatMap((d) => [d.fsHwnd, d.fsFrei?.hwnd]).filter(Boolean);
  if (activeIdx === -1) {
    // Programme, deren Fenster von einem Helfer kommen (Steam: steamwebhelper), haben oft Neben-Fenster wie die
    // Freundesliste. Ein Klick soll das HAUPTfenster bringen: das mit dem Namen des angehefteten Programms – und gibt es
    // das gerade nicht (Steam liegt im Infobereich, nur die Freundesliste ist offen), das Programm starten, das zeigt es.
    const pin = config.pins.find((p) => p.match === match);
    const helfer = wins.some((w) => (w.exe || "").toLowerCase() !== hauptProgramm(w.exe || "").toLowerCase());
    if (pin && helfer) {
      const haupt = wins.find((w) => w.title.trim().toLowerCase() === String(pin.name || "").trim().toLowerCase());
      if (haupt) return win.activate(haupt.hwnd, spiele);
      if (pinPath) return launchPin(pinPath);
    }
    return win.activate(wins[0].hwnd, spiele);
  }
  if (wins.length === 1) return win.minimize(wins[0].hwnd);
  // mehrere Fenster: zum nächsten (hintersten) wechseln
  win.activate(wins[wins.length - 1].hwnd, spiele);
});

ipcMain.handle("launch-new", (_e, pinPath) => launchPin(pinPath));
ipcMain.handle("open-url", (_e, url) => {
  if (/^https:\/\//.test(url)) shell.openExternal(url);
});

ipcMain.handle("group-menu", (_e, { match, pinPath, name }) => {
  const wins = groupWindows(match);
  const pinned = config.pins.some((p) => p.match === match);
  const items = [];
  for (const w of wins) items.push({ label: w.title.length > 60 ? w.title.slice(0, 57) + "…" : w.title, click: () => win.activate(w.hwnd) });
  if (wins.length) items.push({ type: "separator" });
  const launchPath = pinPath || wins[0]?.exe;
  if (launchPath) items.push({ label: wins.length ? `Neues Fenster: ${name}` : `${name} starten`, click: () => launchPin(launchPath) });
  // Wie das Menü der Windows-Taskleiste: Als Administrator, Dateispeicherort, Eigenschaften
  const pinEintrag = config.pins.find((p) => p.match === match);
  const dateiPfad = pinEintrag && !/^shell:/i.test(pinEintrag.path) ? pinEintrag.path : wins[0]?.exe;
  const ziel = pinEintrag?.target && fs.existsSync(pinEintrag.target) ? pinEintrag.target : dateiPfad;
  if (launchPath && /\.(exe|lnk|bat|cmd)$/i.test(launchPath) && !/^shell:/i.test(launchPath)) {
    items.push({
      label: "Als Administrator ausführen",
      click: () => {
        const q = (s) => s.replace(/'/g, "''");
        spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", `Start-Process -FilePath '${q(hauptProgramm(launchPath))}' -Verb RunAs`], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      },
    });
  }
  if (pinned) items.push({ label: "Vom Dock lösen", click: () => unpin(match) });
  else if (wins[0]?.exe) items.push({ label: "Am Dock anheften", click: () => pin(wins[0].exe) });
  if (ziel && !/^shell:/i.test(ziel)) {
    items.push({ type: "separator" });
    items.push({ label: "Dateispeicherort öffnen", click: () => shell.showItemInFolder(ziel) });
    items.push({ label: "Eigenschaften", click: () => systemhelfer.call("properties", { path: dateiPfad || ziel }, 15_000).catch((e) => console.error("Eigenschaften:", e.message)) });
  }
  if (wins.length) {
    items.push({ type: "separator" });
    items.push({ label: wins.length > 1 ? "Alle Fenster schließen" : "Fenster schließen", click: () => wins.forEach((w) => win.close(w.hwnd)) });
  }
  showMenu(items);
});

ipcMain.handle("start-menu-context", () => {
  showMenu([
    { label: "Windows-Startmenü", click: () => win.startMenu() },
    { type: "separator" },
    { label: "Task-Manager", click: () => shell.openPath("C:\\Windows\\System32\\Taskmgr.exe") },
    { label: "Explorer", click: () => shell.openPath("C:\\Windows\\explorer.exe") },
    { label: "Windows-Einstellungen", click: () => shell.openExternal("ms-settings:") },
    { label: "Ausführen …", click: () => win.pressKeys([win.VK.WIN, 0x52]) },
    { type: "separator" },
    { label: "OldschoolXP-Website", click: () => shell.openExternal(WEBSITE) },
    { label: "Twitch-Kanal", click: () => shell.openExternal(`https://www.twitch.tv/${config.channel}`) },
    { type: "separator" },
    { label: "Dock-Einstellungen …", click: openSettings },
    { label: "Dock beenden", click: () => app.quit() },
  ]);
});

ipcMain.handle("live-menu", () => {
  const items = [];
  const own = data.live?.own;
  if (own) items.push({ label: `${own.name} – ${own.isLive ? "LIVE" : "offline"}`, click: () => shell.openExternal(`https://www.twitch.tv/${own.login}`) });
  if (data.live?.liveOthers?.length) {
    items.push({ type: "separator" }, { label: "Partner gerade live", enabled: false });
    for (const p of data.live.liveOthers) items.push({ label: p.name, click: () => shell.openExternal(`https://www.twitch.tv/${p.login}`) });
  }
  items.push({ type: "separator" }, { label: "Live-Seite öffnen", click: () => shell.openExternal(`${WEBSITE}/live`) });
  showMenu(items);
});

ipcMain.handle("stream-menu", () => {
  const fmt = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const items = (data.stream?.upcoming || []).map((s) => ({
    label: `${fmt.format(new Date(s.starts_at))}  ${s.game || s.title}`,
    click: () => shell.openExternal(`${WEBSITE}/kalender`),
  }));
  if (!items.length) items.push({ label: "Keine geplanten Streams", enabled: false });
  items.push({ type: "separator" }, { label: "Streamplan öffnen", click: () => shell.openExternal(`${WEBSITE}/kalender`) });
  showMenu(items);
});

ipcMain.handle("dropped-files", (_e, { files = [], urls = [], beforeMatch }) => {
  // Alles anheftbar: Programme, Verknüpfungen, Ordner, Dokumente, .url-Dateien
  for (const f of files) {
    try {
      if (fs.existsSync(f)) pin(f, beforeMatch);
    } catch (e) {
      console.error("Anheften:", f, e.message);
    }
  }
  // Internetadressen (aus dem Browser gezogen): als .url-Datei ablegen, die öffnet sich im Standardbrowser
  for (const u of urls) {
    try {
      const url = new URL(u);
      if (!/^https?:$/.test(url.protocol)) continue;
      const dir = path.join(app.getPath("userData"), "Links");
      fs.mkdirSync(dir, { recursive: true });
      const name = url.hostname.replace(/^www\./, "").replace(/[^\w.-]/g, "_");
      const datei = path.join(dir, `${name}-${Math.abs([...url.href].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)).toString(36)}.url`);
      fs.writeFileSync(datei, `[InternetShortcut]\r\nURL=${url.href}\r\n`);
      pin(datei, beforeMatch);
    } catch (e) {
      console.error("Link anheften:", u, e.message);
    }
  }
});

/** Symbol im Dock verschoben: Reihenfolge ändern – oder ein offenes, nicht angeheftetes Programm dabei anheften. */
ipcMain.handle("reorder-pin", (_e, { match, beforeMatch }) => {
  let idx = config.pins.findIndex((p) => p.match === match);
  let item;
  if (idx === -1) {
    const w = windowsState.find((x) => groupKey(x.exe) === match);
    if (!w?.exe) return;
    item = describePin(w.exe);
  } else {
    [item] = config.pins.splice(idx, 1);
  }
  let to = beforeMatch ? config.pins.findIndex((p) => p.match === beforeMatch) : -1;
  if (to === -1) to = config.pins.length;
  config.pins.splice(to, 0, item);
  saveConfig();
  pushPins();
  sendSettingsState();
});

function pin(file, beforeMatch = null) {
  const p = describePin(file);
  if (config.pins.some((x) => x.match === p.match)) return;
  const to = beforeMatch ? config.pins.findIndex((x) => x.match === beforeMatch) : -1;
  if (to === -1) config.pins.push(p);
  else config.pins.splice(to, 0, p);
  saveConfig();
  pushPins();
  sendSettingsState();
}
function unpin(match) {
  const weg = config.pins.filter((p) => p.match === match);
  config.pins = config.pins.filter((p) => p.match !== match);
  saveConfig();
  pushPins();
  sendSettingsState();
  unpinInWindows(match, weg).catch((e) => console.error("Von Windows-Taskleiste lösen:", e.message));
}

/**
 * „Vom Dock lösen“ löst auch in der Windows-Taskleiste – sonst käme es beim nächsten Abgleich bzw. nach dem Beenden
 * des Docks wieder. Gesucht wird die passende Verknüpfung im Windows-Anheftordner (gleiches Programm) und die App.
 */
async function unpinInWindows(match, pins) {
  const files = windowsPinLinks()
    .map((f) => path.join(WIN_PIN_DIR, f))
    .filter((f) => pins.some((p) => p.path?.toLowerCase() === f.toLowerCase()) || describePin(f).match === match);
  const appId = pins.find((p) => p.appId)?.appId || null;
  if (!files.length && !appId) return;
  // gleich als bekannt markieren, damit der Abgleich das Lösen nicht als „in Windows gelöst“ doppelt verarbeitet
  await systemhelfer.call("unpinFromTaskbar", { files, appId }, 20_000);
  knownWinPins = new Set(windowsPinLinks());
}

// ---------- Einstellungsfenster ----------

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 760,
    minHeight: 520,
    title: "OXP Dock – Einstellungen",
    backgroundColor: "#16141c",
    autoHideMenuBar: true,
    icon: path.join(here, "assets", "icon.ico"),
    webPreferences: { preload: path.join(here, "preload.cjs"), contextIsolation: true, sandbox: true },
  });
  bearbeitenMenue(settingsWin);
  settingsWin.loadFile(path.join(here, "einstellungen.html"));
}

async function sendSettingsState() {
  if (!settingsWin || settingsWin.isDestroyed()) return;
  const pins = [];
  for (const p of config.pins) pins.push({ ...p, icon: await pinIcon(p) });
  // Bildschirme für „Größe je Bildschirm“ (Hauptbildschirm zuerst)
  const prim = screen.getPrimaryDisplay().id;
  const displays = screen
    .getAllDisplays()
    .sort((a, b) => (b.id === prim) - (a.id === prim) || a.bounds.x - b.bounds.x)
    .map((d, i) => ({
      id: String(d.id),
      name: `Bildschirm ${i + 1}${d.id === prim ? " (Haupt)" : ""}${d.label ? " · " + d.label : ""}`,
      size: `${Math.round(d.size.width * d.scaleFactor)} × ${Math.round(d.size.height * d.scaleFactor)}`,
      scale: typeof config.displayScale?.[String(d.id)] === "number" ? config.displayScale[String(d.id)] : null,
      aus: !!config.displayAus?.[String(d.id)],
    }));
  settingsWin.webContents.send("settings-state", { config: publicConfig(), displays, pins, catalog: baukasten.catalog.map((w) => ({ ...w, options: WIDGET_OPTIONEN[w.id] || [] })), groups: GROUPS, version: app.getVersion() });
}

ipcMain.handle("settings-load", () => {
  sendSettingsState();
  settingsWin?.webContents.send("update-status", updateZustand());
});
ipcMain.handle("update-check", () => jetztPruefen());
ipcMain.handle("settings-save", (_e, patch) => {
  const before = { ...config, widgetOrder: [...config.widgetOrder], look: { ...config.look } };
  if (typeof patch.weatherCity === "string") config.weatherCity = patch.weatherCity.trim().slice(0, 80);
  if (typeof patch.channel === "string" && /^[a-z0-9_]{2,30}$/i.test(patch.channel.trim())) config.channel = patch.channel.trim().toLowerCase();
  if (patch.streamScope === "own" || patch.streamScope === "all") config.streamScope = patch.streamScope;
  if (typeof patch.hideWindowsTaskbar === "boolean") config.hideWindowsTaskbar = patch.hideWindowsTaskbar;
  if (typeof patch.autostart === "boolean") config.autostart = patch.autostart;
  if (typeof patch.autoUpdate === "boolean") config.autoUpdate = patch.autoUpdate;
  if (typeof patch.ownStartMenu === "boolean") {
    config.ownStartMenu = patch.ownStartMenu;
    windowsTasteAbgleichen();
  }
  if (patch.startMenu && typeof patch.startMenu === "object") {
    const s = patch.startMenu;
    const m = (config.startMenu = { ...defaults.startMenu, ...(config.startMenu || {}) });
    if (s.position === "mitte" || s.position === "wuerfel") m.position = s.position;
    if (typeof s.groesse === "number") m.groesse = Math.min(1.3, Math.max(0.8, Math.round(s.groesse * 20) / 20));
    if (typeof s.spalten === "number") m.spalten = Math.min(8, Math.max(4, Math.round(s.spalten)));
    if (["mehrPins", "standard", "mehrEmpfohlen"].includes(s.layout)) m.layout = s.layout;
    if (s.startReiter === "pins" || s.startReiter === "alle") m.startReiter = s.startReiter;
    for (const k of ["zuletzt", "dateien", "konto"]) if (typeof s[k] === "boolean") m[k] = s[k];
    const ORDNER = ["dokumente", "downloads", "bilder", "musik", "videos", "persoenlich", "netzwerk", "explorer", "einstellungen"];
    if (Array.isArray(s.ordner)) m.ordner = ORDNER.filter((o) => s.ordner.includes(o));
    if (s.pinsZuruecksetzen) delete config.startPins; // beim nächsten Öffnen neu vorbelegt
  }
  if (typeof patch.autoHidePlatz === "boolean" && patch.autoHidePlatz !== !!config.autoHidePlatz) {
    config.autoHidePlatz = patch.autoHidePlatz;
    setTimeout(placeDock, 100);
  }
  if (typeof patch.autoHide === "boolean" && patch.autoHide !== !!config.autoHide) {
    config.autoHide = patch.autoHide;
    for (const d of docks.values()) einfahren(d, patch.autoHide);
    setTimeout(placeDock, 100); // Platz freigeben bzw. wieder reservieren
  }
  if (typeof patch.allMonitors === "boolean" && patch.allMonitors !== config.allMonitors) {
    config.allMonitors = patch.allMonitors;
    setTimeout(placeDock, 100);
  }
  if (Array.isArray(patch.widgetOrder)) {
    const known = new Set(baukasten.catalog.map((w) => w.id));
    config.widgetOrder = [...new Set(patch.widgetOrder.filter((id) => typeof id === "string" && known.has(id)))];
  }
  // eine Widget-Option setzen – nur Optionen, die es in widget-optionen.mjs gibt
  if (patch.widgetOption && typeof patch.widgetOption.id === "string") {
    const { id, key, value } = patch.widgetOption;
    const def = (WIDGET_OPTIONEN[id] || []).find((o) => o.key === key);
    if (def) {
      let v = value;
      if (def.type === "toggle") v = !!v;
      if (def.type === "range") v = Math.min(def.max, Math.max(def.min, Number(v) || def.default));
      if (def.type === "select" && !def.choices.some(([c]) => c === v)) v = def.default;
      if (def.type === "color" && !/^#[0-9a-f]{6}$/i.test(String(v))) v = def.default;
      config.widgetOptions ||= {};
      (config.widgetOptions[id] ||= {})[key] = v;
    }
  }
  if (patch.widgetOptionsReset && typeof patch.widgetOptionsReset === "string" && config.widgetOptions) delete config.widgetOptions[patch.widgetOptionsReset];
  // eigene Größe für einen Bildschirm (scale: null = wieder die allgemeine Größe)
  if (patch.displayAus && /^-?\d+$/.test(String(patch.displayAus.id)) && typeof patch.displayAus.aus === "boolean") {
    const id = String(patch.displayAus.id);
    config.displayAus ||= {};
    if (patch.displayAus.aus) config.displayAus[id] = true;
    else delete config.displayAus[id];
    // nie alle abschalten
    if (screen.getAllDisplays().every((x) => config.displayAus[String(x.id)])) delete config.displayAus[id];
    setTimeout(placeDock, 50);
  }
  if (patch.displayScale && /^-?\d+$/.test(String(patch.displayScale.id))) {
    const { id, scale } = patch.displayScale;
    config.displayScale ||= {};
    if (typeof scale === "number") config.displayScale[String(id)] = Math.min(1.5, Math.max(0.75, Math.round(scale * 20) / 20));
    else delete config.displayScale[String(id)];
    setTimeout(placeDock, 50);
  }
  if (patch.widgetSetting && typeof patch.widgetSetting.id === "string") {
    config.widgetSettings[patch.widgetSetting.id] = patch.widgetSetting.value;
  }
  saveConfig();

  if (before.hideWindowsTaskbar !== config.hideWindowsTaskbar) {
    if (config.hideWindowsTaskbar) hideTaskbar();
    else showTaskbar();
    setTimeout(placeDock, 300);
  }
  if (before.autostart !== config.autostart) applyAutostart();
  if (patch.look && typeof patch.look === "object") {
    const l = patch.look;
    const hex = (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
    if (hex(l.barColor)) config.look.barColor = l.barColor;
    if (hex(l.accent)) config.look.accent = l.accent;
    if (typeof l.opacity === "number") config.look.opacity = Math.min(1, Math.max(0.2, l.opacity));
    if (typeof l.scale === "number") config.look.scale = Math.min(1.5, Math.max(0.75, Math.round(l.scale * 20) / 20));
    if (typeof l.magnify === "boolean") config.look.magnify = l.magnify;
    if (typeof l.previews === "boolean") config.look.previews = l.previews;
    if (typeof l.fullWidth === "boolean") config.look.fullWidth = l.fullWidth;
    if (l.startLogo === "wuerfel" || l.startLogo === "flagge") config.look.startLogo = l.startLogo; // Startknopf: OXP-Würfel oder Neon-Fenster
    if (typeof l.magnifyLevel === "number") config.look.magnifyLevel = Math.min(2.2, Math.max(1.2, l.magnifyLevel));
    saveConfig();
    if (before.look.scale !== config.look.scale || before.look.magnify !== config.look.magnify || before.look.magnifyLevel !== config.look.magnifyLevel) placeDock();
  }
  if (!before.widgetOrder.includes("claude") && config.widgetOrder.includes("claude")) refreshClaude();
  baukasten.sync();
  if (before.weatherCity !== config.weatherCity) refreshWeather();
  if (before.channel !== config.channel || before.streamScope !== config.streamScope) refreshLive().then(refreshStream);
  send("config", publicConfig());
  sendSettingsState();
});
ipcMain.handle("settings-move-pin", (_e, { index, dir }) => {
  const j = index + dir;
  if (j < 0 || j >= config.pins.length) return;
  [config.pins[index], config.pins[j]] = [config.pins[j], config.pins[index]];
  saveConfig();
  pushPins();
  sendSettingsState();
});
ipcMain.handle("settings-remove-pin", (_e, index) => {
  config.pins.splice(index, 1);
  saveConfig();
  pushPins();
  sendSettingsState();
});
ipcMain.handle("settings-add-pin", async () => {
  const r = await dialog.showOpenDialog(settingsWin, { title: "Programm anheften", properties: ["openFile"], filters: [{ name: "Programme", extensions: ["exe", "lnk"] }] });
  if (!r.canceled && r.filePaths[0]) pin(r.filePaths[0]);
});
ipcMain.handle("settings-import-windows-pins", () => {
  for (const p of importWindowsPins()) if (!config.pins.some((x) => x.match === p.match)) config.pins.push(p);
  saveConfig();
  pushPins();
  sendSettingsState();
});
ipcMain.handle("quit", () => app.quit());

function applyAutostart() {
  if (!app.isPackaged) return; // im Entwicklungsmodus nicht eintragen
  app.setLoginItemSettings({ openAtLogin: config.autostart, path: process.execPath });
}

// ---------- Aufräumen: Windows-Taskleiste immer zurückholen ----------

// Merkzettel auf der Festplatte: Solange die Taskleiste versteckt ist, steht hier ihr alter Zustand.
// Stürzt das Dock ab, holt der nächste Start die Taskleiste damit zuerst zurück.
const markerPath = path.join(app.getPath("userData"), "taskleiste-versteckt.json");
let taskbarHidden = false;
let quitting = false;

function hideTaskbar() {
  const prev = win.hideWindowsTaskbar();
  if (prev === null) return;
  taskbarHidden = true;
  try {
    if (!fs.existsSync(markerPath)) fs.writeFileSync(markerPath, JSON.stringify({ state: prev }));
  } catch {}
}

function showTaskbar() {
  taskbarHidden = false;
  let prev;
  try {
    prev = JSON.parse(fs.readFileSync(markerPath, "utf8")).state;
  } catch {}
  win.restoreWindowsTaskbar(prev);
  // Explorer zeigt die Leiste nach dem Umschalten manchmal erst beim zweiten Versuch
  setTimeout(() => {
    if (!taskbarHidden) win.restoreWindowsTaskbar(prev);
  }, 400);
  try {
    fs.rmSync(markerPath, { force: true });
  } catch {}
}

function recoverAfterCrash() {
  if (!fs.existsSync(markerPath)) return;
  console.log("Letzter Lauf wurde nicht sauber beendet – Windows-Taskleiste wird zurückgeholt.");
  showTaskbar();
}

let cleanedUp = false;
function cleanup() {
  quitting = true;
  // Infobereich-Mitlesefenster weg: Programme melden ihre Symbole danach wieder direkt bei Explorer
  try {
    infobereich.beenden();
  } catch {}
  try {
    systemhelfer.stop();
  } catch {}
  if (cleanedUp) return;
  cleanedUp = true;
  explorerMenueAus();
  try {
    win.releaseBottom();
  } catch {}
  try {
    if (taskbarHidden || fs.existsSync(markerPath)) {
      const prev = (() => { try { return JSON.parse(fs.readFileSync(markerPath, "utf8")).state; } catch { return undefined; } })();
      win.restoreWindowsTaskbar(prev);
      fs.rmSync(markerPath, { force: true });
    }
  } catch {}
}
app.on("before-quit", () => (quitting = true));
app.on("will-quit", cleanup);
process.on("exit", cleanup);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => app.quit());
// Ein einzelner unerwarteter Fehler (z. B. ein fehlgeschlagener Windows-Aufruf in einem Timer) beendet das Dock nicht mehr.
// Erst bei gehäuften Fehlern (mehr als 8 in einer Minute) wird sauber aufgeräumt und beendet.
const fehlerZeiten = [];
function fehlerProtokoll(e) {
  try {
    fs.appendFileSync(path.join(app.getPath("userData"), "fehler.log"), `${new Date().toISOString()} ${e?.stack || e}
`);
  } catch {}
}
process.on("uncaughtException", (e) => {
  console.error(e);
  fehlerProtokoll(e);
  const jetzt = Date.now();
  fehlerZeiten.push(jetzt);
  while (fehlerZeiten.length && jetzt - fehlerZeiten[0] > 60_000) fehlerZeiten.shift();
  if (fehlerZeiten.length > 8) {
    cleanup();
    app.exit(1);
  }
});
process.on("unhandledRejection", (e) => {
  console.error(e);
  fehlerProtokoll(e);
});

// ---------- Explorer-Kontextmenü ----------
// Rechtsklick auf Datei/Verknüpfung/Ordner im Explorer: „Am Dock anheften“ (im klassischen Menü, Windows 11: „Weitere Optionen
// anzeigen“). Solange das Dock läuft, ist „An Taskleiste anheften“ dort ausgeblendet; beim Beenden kommt es zurück.
const EXPLORER_VERBEN = ["*", "Directory"];
const TASKBAR_PIN_CLSID = "{90AA3A4E-1CBA-4233-B8BB-535773D48449}";
const BLOCKED_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Shell Extensions\\Blocked";
const regSync = (...args) => {
  try {
    execFileSync("reg.exe", args, { windowsHide: true, stdio: "ignore", timeout: 5000 });
  } catch {}
};
function explorerMenueAn() {
  if (!app.isPackaged || config.explorerMenue === false) return;
  for (const v of EXPLORER_VERBEN) {
    const k = `HKCU\\Software\\Classes\\${v}\\shell\\OXPDock`;
    regSync("add", k, "/ve", "/d", "Am Dock anheften", "/f");
    regSync("add", k, "/v", "Icon", "/d", `"${process.execPath}"`, "/f");
    regSync("add", k + "\\command", "/ve", "/d", `"${process.execPath}" --anheften "%1"`, "/f");
  }
  regSync("add", BLOCKED_KEY, "/v", TASKBAR_PIN_CLSID, "/d", "", "/f");
}
function explorerMenueAus() {
  if (!app.isPackaged) return;
  regSync("delete", BLOCKED_KEY, "/v", TASKBAR_PIN_CLSID, "/f");
}
/** „--anheften <Pfad>“ (vom Explorer-Menü): anheften; true, wenn es darum ging. */
function anhefteAusArgs(argv) {
  const i = argv.indexOf("--anheften");
  if (i < 0) return false;
  for (const f of argv.slice(i + 1)) {
    try {
      if (f && !f.startsWith("--") && fs.existsSync(f)) pin(f);
    } catch (e) {
      console.error("Anheften (Explorer):", f, e.message);
    }
  }
  return true;
}

// ---------- Start ----------

app.on("second-instance", (_e, argv) => {
  if (anhefteAusArgs(argv || [])) return;
  return lizenzGesperrt ? lizenzFenster() : openSettings();
});
app.on("window-all-closed", (e) => e.preventDefault?.());

app.whenReady().then(() => {
  recoverAfterCrash();
  lizenzStart();
  createPopup();
  // Infobereich mitlesen, damit der Rechtsklick in „Hintergrundprogramme“ die echten Programm-Menüs öffnet;
  // das Fenster liegt nur kurz zum Einsammeln vorn (sonst stürzen Programme ab, die „die Taskleiste“ suchen)
  infobereich.starten();
  explorerMenueAn();
  anhefteAusArgs(process.argv);
  loadWidgetModules();
  initUpdater({
    fenster: () => (settingsWin && !settingsWin.isDestroyed() ? settingsWin : null),
    onStatus: (z) => settingsWin && !settingsWin.isDestroyed() && settingsWin.webContents.send("update-status", z),
    automatisch: () => config.autoUpdate !== false,
  });
  powerMonitor.on("lock-screen", pauseDesktop);
  powerMonitor.on("unlock-screen", resumeDesktop);
  powerMonitor.on("resume", () => setTimeout(() => !desktopPaused && placeDock(), 2500)); // nach dem Ruhezustand alles neu setzen
  setInterval(platzWaechter, 1000);
  windowsTasteAbgleichen();
  setInterval(windowsTasteAbgleichen, 15_000); // folgt Einstellung und Lizenz
  screen.on("display-metrics-changed", (_event, _display, metrics) => {
    // Die eigene AppBar-Reservierung ändert die Arbeitsfläche, nicht die Bildschirmmaße.
    if (metrics.some((metric) => metric !== "workArea")) setTimeout(placeDock, 200);
  });
  // Bildschirm an- oder abgesteckt: Leisten neu setzen und offene Einstellungen („Größe je Bildschirm“) auffrischen
  screen.on("display-added", () => setTimeout(() => (placeDock(), sendSettingsState()), 500));
  screen.on("display-removed", () => setTimeout(() => (placeDock(), sendSettingsState()), 500));

  watchWindowsPins();
  // Testmodus: angeheftetes Programm wie per Klick starten (OXP_DOCK_TEST_START=<match>, z. B. discord.exe)
  if (process.env.OXP_DOCK_TEST && process.env.OXP_DOCK_TEST_START) {
    setTimeout(() => {
      const p = config.pins.find((x) => x.match === process.env.OXP_DOCK_TEST_START.toLowerCase());
      if (p) launchPin(p.path);
    }, 8000);
  }
  setInterval(() => {
    if (desktopPaused || quitting) return; // gesperrt/beendet: nichts zu tun
    updateMousePassThrough();
    checkPopupHover();
    // Windows-Taskleiste in kurzen Abständen unsichtbar halten: Explorer stellt sie bei jeder Änderung der
    // Arbeitsfläche (z. B. beim Aus-/Einklappen des Docks) neu auf und kann ihr dabei die unsichtbare Form nehmen
    if (taskbarHidden) {
      try {
        win.keepWindowsTaskbarHidden();
      } catch {}
    }
    // Leiste an der Bildschirmkante halten: ändert sich die Arbeitsfläche (Ausklappen mit „Fenster machen Platz“,
    // andere Leisten), schiebt Windows das Dock um den freigehaltenen Platz nach oben – sofort zurücksetzen
    for (const d of docks.values()) dockAnDieKante(d);
  }, 60);
  setInterval(pollWindows, 700);
  setInterval(refreshClaude, 5 * 60_000);
  refreshClaude();
  setInterval(refreshSystem, 2000);
  refreshGpu();
  setInterval(refreshGpu, 5000); // startet einen Messprozess – nicht öfter als nötig
  refreshNetwork();
  setInterval(refreshNetwork, 5000);
  setInterval(refreshLive, 60_000);
  setInterval(refreshStream, 5 * 60_000);
  setInterval(refreshWeather, 15 * 60_000);
  refreshLive().then(refreshStream);
  refreshWeather();
  applyAutostart();
});
