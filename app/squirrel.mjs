// Programme mit „Squirrel“-Installer (Discord, Slack, Teams classic, GitHub Desktop …).
//
// Diese Programme liegen in „%LOCALAPPDATA%\<Name>\app-<Version>\<Name>.exe“ und ziehen bei JEDEM Update in einen neuen
// Ordner „app-<neue Version>“; der alte wird gelöscht. Wer das offene Discord-Fenster ans Dock heftete, bekam den alten
// Ordner gespeichert: nach dem nächsten Discord-Update fehlte erst das Symbol, dann startete auch nichts mehr.
// Der dauerhafte Startweg ist „<Ordner>\Update.exe --processStart <Name>.exe“ (so starten auch Windows' eigene
// Verknüpfungen). Das Symbol holen wir immer frisch aus dem neuesten „app-…“-Ordner – Update.exe selbst trägt nur ein
// leeres Standard-Fenstersymbol.
import fs from "node:fs";
import path from "node:path";

const APP_ORDNER = /^app-(\d+(?:\.\d+)*)/i;

function existiert(f) {
  try {
    return fs.existsSync(f);
  } catch {
    return false;
  }
}

/** Versionen „1.0.9271“ vergleichen (größer = neuer). */
function vergleiche(a, b) {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** Alle „app-<Version>“-Ordner, neueste zuerst. */
function appOrdner(root) {
  let namen;
  try {
    namen = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return namen
    .filter((d) => d.isDirectory() && APP_ORDNER.test(d.name))
    .map((d) => ({ name: d.name, version: APP_ORDNER.exec(d.name)[1] }))
    .sort((a, b) => vergleiche(b.version, a.version))
    .map((d) => path.join(root, d.name));
}

/**
 * Gehört diese Datei zu einem Squirrel-Programm? Dann { root, exe } (exe = Dateiname wie „Discord.exe“), sonst null.
 * Erkannt werden: „<root>\app-<Version>\X.exe“ (auch wenn der Ordner schon gelöscht ist), „<root>\Update.exe“ mit
 * „--processStart X.exe“ und „<root>\X.exe“ (Discords Starter im Hauptordner). Bedingung immer: „<root>\Update.exe“ gibt es.
 */
export function squirrelApp(file, args = "") {
  if (!file || typeof file !== "string") return null;
  const f = path.normalize(file);
  if (!/\.exe$/i.test(f)) return null;
  const name = path.basename(f);
  const dir = path.dirname(f);
  // 1. Update.exe --processStart X.exe
  if (/^update\.exe$/i.test(name)) {
    const ps = /--processStart(?:AndWait)?\s+"?([^"\s]+\.exe)"?/i.exec(args || "");
    if (ps && existiert(path.join(dir, "Update.exe"))) return { root: dir, exe: ps[1] };
    return null;
  }
  // 2. <root>\app-<Version>\X.exe
  if (APP_ORDNER.test(path.basename(dir))) {
    const root = path.dirname(dir);
    if (existiert(path.join(root, "Update.exe"))) return { root, exe: name };
    return null;
  }
  // 3. <root>\X.exe – nur wenn es daneben Update.exe UND einen app-…-Ordner mit X.exe gibt (sonst könnte es ein
  //    ganz normales Programm sein, das zufällig eine eigene Update.exe mitbringt)
  if (existiert(path.join(dir, "Update.exe")) && appOrdner(dir).some((d) => existiert(path.join(d, name)))) return { root: dir, exe: name };
  return null;
}

/** Die .exe im neuesten vorhandenen „app-…“-Ordner (für das Symbol), sonst null. */
export function neuesteExe(sq) {
  if (!sq) return null;
  for (const d of appOrdner(sq.root)) {
    const f = path.join(d, sq.exe);
    if (existiert(f)) return f;
  }
  return null;
}

/** Datei, aus der das Symbol kommt: neueste .exe, sonst „app.ico“ im Hauptordner (legt der Squirrel-Installer an). */
export function symbolDatei(sq) {
  if (!sq) return null;
  const exe = neuesteExe(sq);
  if (exe) return exe;
  const ico = path.join(sq.root, "app.ico");
  return existiert(ico) ? ico : null;
}

/** Programm starten wie Windows' eigene Verknüpfung: Update.exe --processStart X.exe. Gibt false zurück, wenn es nicht geht. */
export function starte(sq, spawn) {
  const update = path.join(sq?.root || "", "Update.exe");
  if (!sq || !existiert(update)) return false;
  try {
    spawn(update, ["--processStart", sq.exe], { cwd: sq.root, detached: true, stdio: "ignore", windowsHide: false }).unref();
    return true;
  } catch (e) {
    console.error("Squirrel-Start:", update, e.message);
    return false;
  }
}

/**
 * Windows-App-Kennung einer Squirrel-App, z. B. „com.squirrel.Discord.Discord“ → { root: %LOCALAPPDATA%\Discord, exe: Discord.exe }.
 */
export function squirrelAusAppId(appId, localAppData = process.env.LOCALAPPDATA || "") {
  const m = /^com\.squirrel\.([^.\\]+)\.([^\\]+)$/i.exec(appId || "");
  if (!m || !localAppData) return null;
  const root = path.join(localAppData, m[1]);
  if (!existiert(path.join(root, "Update.exe"))) return null;
  return { root, exe: m[2] + ".exe" };
}
