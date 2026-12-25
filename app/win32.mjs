// Direkte Windows-Aufrufe (user32/shell32/kernel32/dwmapi) über koffi.
// Alles hier ist bewusst klein gehalten: Fensterliste, Fenster umschalten,
// Platz am unteren Bildschirmrand reservieren (AppBar) und die normale
// Windows-Taskleiste aus- und wieder einblenden.
import koffi from "koffi";
import path from "node:path";

const user32 = koffi.load("user32.dll");
const shell32 = koffi.load("shell32.dll");
const kernel32 = koffi.load("kernel32.dll");
const dwmapi = koffi.load("dwmapi.dll");
const advapi32 = koffi.load("advapi32.dll");
const gdi32 = koffi.load("gdi32.dll");

const RECT = koffi.struct("RECT", { left: "int32", top: "int32", right: "int32", bottom: "int32" });
const APPBARDATA = koffi.struct("APPBARDATA", {
  cbSize: "uint32",
  hWnd: "intptr_t",
  uCallbackMessage: "uint32",
  uEdge: "uint32",
  rc: RECT,
  lParam: "intptr_t",
});

const EnumWindowsProc = koffi.proto("bool __stdcall EnumWindowsProc(intptr_t hwnd, intptr_t lParam)");
const EnumWindows = user32.func("bool __stdcall EnumWindows(EnumWindowsProc *cb, intptr_t lParam)");
const GetWindowTextW = user32.func("int __stdcall GetWindowTextW(intptr_t hWnd, void *buf, int max)");
const GetClassNameW = user32.func("int __stdcall GetClassNameW(intptr_t hWnd, void *buf, int max)");
const IsWindowVisible = user32.func("bool __stdcall IsWindowVisible(intptr_t hWnd)");
const IsWindow = user32.func("bool __stdcall IsWindow(intptr_t hWnd)");
const IsIconic = user32.func("bool __stdcall IsIconic(intptr_t hWnd)");
const IsZoomed = user32.func("bool __stdcall IsZoomed(intptr_t hWnd)");
const GetWindow = user32.func("intptr_t __stdcall GetWindow(intptr_t hWnd, uint32 cmd)");
const GetWindowLongPtrW = user32.func("intptr_t __stdcall GetWindowLongPtrW(intptr_t hWnd, int index)");
const GetWindowThreadProcessId = user32.func("uint32 __stdcall GetWindowThreadProcessId(intptr_t hWnd, _Out_ uint32 *pid)");
const GetForegroundWindow = user32.func("intptr_t __stdcall GetForegroundWindow()");
const SetForegroundWindow = user32.func("bool __stdcall SetForegroundWindow(intptr_t hWnd)");
const BringWindowToTop = user32.func("bool __stdcall BringWindowToTop(intptr_t hWnd)");
const ShowWindow = user32.func("bool __stdcall ShowWindow(intptr_t hWnd, int cmd)");
const SetWindowPos = user32.func("bool __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int32 x, int32 y, int32 width, int32 height, uint32 flags)");
const PostMessageW = user32.func("bool __stdcall PostMessageW(intptr_t hWnd, uint32 msg, uintptr_t w, intptr_t l)");
const GetWindowRect = user32.func("bool __stdcall GetWindowRect(intptr_t hWnd, _Out_ RECT *rect)");
const FindWindowW = user32.func("intptr_t __stdcall FindWindowW(str16 cls, str16 title)");
const keybd_event = user32.func("void __stdcall keybd_event(uint8 vk, uint8 scan, uint32 flags, uintptr_t extra)");
const SHAppBarMessageRoh = shell32.func("uintptr_t __stdcall SHAppBarMessage(uint32 msg, _Inout_ APPBARDATA *data)");
// Eigene AppBar-Aufrufe müssen DIREKT bei Explorer landen: Liegt das Infobereich-Mitlesefenster des Docks
// (gleicher Prozess) vorn, gibt Windows die Ergebnisse (z. B. den freien Platz bei ABM_QUERYPOS) nicht zurück.
// infobereich.mjs setzt dafür eine Hülle, die das Fenster während des Aufrufs kurz nach hinten schiebt.
let appbarHuelle = null;
export function setAppbarHuelle(fn) {
  appbarHuelle = fn;
}
function SHAppBarMessage(msg, data) {
  return appbarHuelle ? appbarHuelle(() => SHAppBarMessageRoh(msg, data)) : SHAppBarMessageRoh(msg, data);
}
/** AppBar-Nachricht über denselben Weg wie das Dock (zum Prüfen). */
export const appbarNachricht = (msg, data) => SHAppBarMessage(msg, data);
export const APPBARDATA_GROESSE = () => koffi.sizeof(APPBARDATA);
const OpenProcess = kernel32.func("intptr_t __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)");
const CloseHandle = kernel32.func("bool __stdcall CloseHandle(intptr_t h)");
const QueryFullProcessImageNameW = kernel32.func(
  "bool __stdcall QueryFullProcessImageNameW(intptr_t h, uint32 flags, void *buf, _Inout_ uint32 *size)",
);
const DwmGetWindowAttribute = dwmapi.func("int32 __stdcall DwmGetWindowAttribute(intptr_t hWnd, uint32 attr, void *buf, uint32 size)");

const GW_OWNER = 4;
const GWL_STYLE = -16;
const GWL_EXSTYLE = -20;
const WS_CAPTION = 0x00c00000;
const WS_EX_TOOLWINDOW = 0x80;
const WS_EX_APPWINDOW = 0x40000;
const WS_EX_NOACTIVATE = 0x08000000;
const DWMWA_CLOAKED = 14;
const SW_HIDE = 0, SW_SHOW = 5, SW_MINIMIZE = 6, SW_RESTORE = 9;
const SWP_NOSIZE = 0x0001, SWP_NOZORDER = 0x0004, SWP_NOACTIVATE = 0x0010;
const WM_CLOSE = 0x10;

const ABM_NEW = 0, ABM_REMOVE = 1, ABM_QUERYPOS = 2, ABM_SETPOS = 3, ABM_GETSTATE = 4, ABM_SETSTATE = 10;
const ABE_BOTTOM = 3;
const ABS_AUTOHIDE = 1, ABS_ALWAYSONTOP = 2;

const IGNORED_CLASSES = new Set(["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Windows.UI.Core.CoreWindow", "XamlExplorerHostIslandWindow"]);

const textBuf = Buffer.alloc(1024);
function readText(fn, hwnd) {
  const n = fn(hwnd, textBuf, 511);
  return n > 0 ? textBuf.toString("utf16le", 0, n * 2) : "";
}

const pathBuf = Buffer.alloc(2048);
const exeCache = new Map(); // pid -> { exe, bis } (läuft ab, weil Prozess-Nummern wiederverwendet werden)
/** Programmdatei eines Prozesses (für infobereich.mjs). */
export const exeOfPid = (pid) => exeForPid(pid);
function exeForPid(pid) {
  const z = exeCache.get(pid);
  if (z && z.bis > Date.now()) return z.exe;
  let exe = "";
  const h = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
  if (h) {
    const size = [1024];
    if (QueryFullProcessImageNameW(h, 0, pathBuf, size)) exe = pathBuf.toString("utf16le", 0, size[0] * 2);
    CloseHandle(h);
  }
  if (exeCache.size > 500) exeCache.clear();
  exeCache.set(pid, { exe, bis: Date.now() + 60_000 });
  return exe;
}

const cloakBuf = Buffer.alloc(4);
function isCloaked(hwnd) {
  cloakBuf.writeUInt32LE(0);
  return DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, cloakBuf, 4) === 0 && cloakBuf.readUInt32LE(0) !== 0;
}

/** Fenster, die Windows auch in der Taskleiste / bei Alt+Tab zeigen würde – in Z-Reihenfolge (oberstes zuerst). */
export function listWindows(ownPid) {
  const out = [];
  EnumWindows((hwnd) => {
    try {
      if (!IsWindowVisible(hwnd)) return true;
      const ex = Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
      const isApp = (ex & WS_EX_APPWINDOW) !== 0;
      if (!isApp && (ex & WS_EX_TOOLWINDOW)) return true;
      if (!isApp && GetWindow(hwnd, GW_OWNER)) return true;
      if (!isApp && (ex & WS_EX_NOACTIVATE)) return true;
      const title = readText(GetWindowTextW, hwnd);
      if (!title) return true;
      const cls = readText(GetClassNameW, hwnd);
      if (IGNORED_CLASSES.has(cls)) return true;
      if (isCloaked(hwnd)) return true;
      const pid = [0];
      GetWindowThreadProcessId(hwnd, pid);
      if (pid[0] === ownPid) return true;
      const exe = exeForPid(pid[0]);
      out.push({ hwnd: Number(hwnd), title, cls, pid: pid[0], exe, minimized: IsIconic(hwnd) });
    } catch {
      /* einzelnes Fenster überspringen */
    }
    return true;
  }, 0);
  return out;
}

export function foregroundWindow() {
  return Number(GetForegroundWindow());
}

/** Vordergrundfenster mit Prozess und Sichtbarkeit (für das Offenhalten der Hintergrundprogramme-Liste). */
export function vordergrund() {
  const hwnd = Number(GetForegroundWindow());
  const pid = [0];
  if (hwnd) GetWindowThreadProcessId(hwnd, pid);
  return { hwnd, pid: pid[0], sichtbar: !!hwnd && !!IsWindowVisible(hwnd) };
}

/** Ist gerade irgendwo ein Kontextmenü (Fensterklasse „#32768“) sichtbar? */
export function menueOffen() {
  let h = 0;
  while ((h = Number(FindWindowExW(0, h, "#32768", null)))) if (IsWindowVisible(h)) return true;
  return false;
}

const WFP_POINT = koffi.struct("OxpWfpPoint", { x: "int32", y: "int32" });
const WindowFromPoint = user32.func("intptr_t __stdcall WindowFromPoint(OxpWfpPoint p)");
const GetCursorPosW = user32.func("bool __stdcall GetCursorPos(_Out_ OxpWfpPoint *p)");
/** Prozess des Fensters unter der Maus. */
export function pidUnterMaus() {
  const p = {};
  if (!GetCursorPosW(p)) return 0;
  const hwnd = Number(WindowFromPoint(p));
  const pid = [0];
  if (hwnd) GetWindowThreadProcessId(hwnd, pid);
  return pid[0];
}

const GetAsyncKeyState = user32.func("int16 __stdcall GetAsyncKeyState(int vk)");
/** Ist gerade eine Maustaste gedrückt (links, rechts oder Mitte)? */
export const maustasteUnten = () => [1, 2, 4].some((vk) => GetAsyncKeyState(vk) & 0x8000);

export function windowRect(hwnd) {
  const r = {};
  return GetWindowRect(hwnd, r) ? r : null;
}

/** Verschiebt das Dock an die Bildschirmkante in physischen Pixeln. */
export function alignWindowBottom(hwnd, { x, bottom }) {
  const r = windowRect(hwnd);
  if (!r) return false;
  if (r.left === x && r.bottom === bottom) return true;
  return SetWindowPos(hwnd, 0, x, bottom - (r.bottom - r.top), 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
}

const SetWindowLongPtrW = user32.func("intptr_t __stdcall SetWindowLongPtrW(intptr_t hWnd, int index, intptr_t value)");
const GWL_HWNDPARENT = -8;
const WS_POPUP = 0x80000000n;

/**
 * Dock-Fenster davor schützen, beim Reservieren von Platz hochgeschoben zu werden („Leiste springt kurz hoch“).
 * Es schieben zwei unabhängig voneinander – beide müssen abgestellt sein:
 *  - Windows selbst, außer bei Werkzeugfenstern (WS_EX_TOOLWINDOW)
 *  - Chromium (passt Fenster ohne Besitzer in die neue Arbeitsfläche ein), außer das Fenster ist ein Popup mit Besitzer
 * Ändert nur, was fehlt – kann bei jedem Platzieren aufgerufen werden.
 */
export function gegenVerschiebenSichern(hwnd, besitzer) {
  const stil = BigInt.asUintN(32, BigInt(GetWindowLongPtrW(hwnd, GWL_STYLE)));
  if (!(stil & WS_POPUP)) SetWindowLongPtrW(hwnd, GWL_STYLE, Number(BigInt.asIntN(32, stil | WS_POPUP)));
  if (Number(GetWindowLongPtrW(hwnd, GWL_HWNDPARENT)) !== besitzer) SetWindowLongPtrW(hwnd, GWL_HWNDPARENT, besitzer);
  const ex = Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
  if (!(ex & WS_EX_TOOLWINDOW) || ex & 0x40000 /* WS_EX_APPWINDOW */) SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (ex | WS_EX_TOOLWINDOW) & ~0x40000);
}

export function windowClass(hwnd) {
  return readText(GetClassNameW, hwnd);
}

/**
 * Durchsichtige Überlagerung statt echtem Programmfenster? (NVIDIA GeForce Overlay, Xbox Game Bar, Discord-Overlay …)
 * Die liegen unsichtbar über dem ganzen Bildschirm und dürfen nicht als „Vollbild-Spiel“ zählen.
 */
const OVERLAY_EXES = new Set(["nvidia overlay.exe", "nvidia share.exe", "gamebar.exe", "gamebarftserver.exe", "discordoverlayhost.exe", "overwolf.exe"]);
export function isOverlayWindow(hwnd) {
  if (!hwnd) return false;
  const ex = Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
  if (ex & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | 0x20)) return true; // Werkzeugfenster, nicht aktivierbar, durchklickbar (WS_EX_TRANSPARENT)
  const pid = [0];
  GetWindowThreadProcessId(hwnd, pid);
  const exe = exeForPid(pid[0]);
  return OVERLAY_EXES.has(exe.split("\\").pop().toLowerCase());
}

/** Fenster existiert, ist sichtbar und nicht minimiert. */
export function isShownWindow(hwnd) {
  return !!hwnd && !!IsWindow(hwnd) && !!IsWindowVisible(hwnd) && !IsIconic(hwnd);
}

/** Fenster existiert und ist minimiert? */
export function isMinimized(hwnd) {
  return !!hwnd && !!IsWindow(hwnd) && !!IsIconic(hwnd);
}

export function isMaximized(hwnd) {
  return !!IsZoomed(hwnd);
}

/**
 * Ein ganz normal maximiertes Programmfenster (kein Vollbild): maximiert UND mit Windows-Titelleiste ODER mit
 * veränderbarem Rahmen. Letzteres gilt für Programme mit selbst gezeichneter Titelleiste (z. B. ElegooSlicer,
 * Bambu Studio, viele Electron-/Qt-/wx-Programme) – die galten vorher als Vollbild: Das Dock gab seinen Platz frei,
 * das Fenster wuchs darauf auf volle Höhe, und Dock und Fenster schoben sich gegenseitig hin und her.
 * Echte Vollbild-Spiele/-Videos haben weder Titelleiste noch veränderbaren Rahmen.
 */
const WS_THICKFRAME = 0x00040000;
export function isFramedMaximized(hwnd) {
  if (!IsZoomed(hwnd)) return false;
  const stil = Number(GetWindowLongPtrW(hwnd, GWL_STYLE));
  return (stil & WS_CAPTION) === WS_CAPTION || (stil & WS_THICKFRAME) !== 0;
}

// Fenster von Programmen mit Administratorrechten (Task-Manager, Programme „als Administrator“) lassen sich von
// einem normalen Programm wie dem Dock NICHT per ShowWindow wiederherstellen oder minimieren – Windows lehnt das
// still ab (Zugriff verweigert). Der Systembefehl (WM_SYSCOMMAND, wie ein Klick auf die Titelleisten-Knöpfe)
// kommt dagegen an. Deshalb: erst der normale Weg, und wenn er nichts bewirkt hat, der Systembefehl.
const WM_SYSCOMMAND = 0x112;
const SC_MINIMIZE = 0xf020, SC_RESTORE = 0xf120, SC_CLOSE = 0xf060;

const SwitchToThisWindow = user32.func("void __stdcall SwitchToThisWindow(intptr_t hWnd, bool altTab)");
let holAuftrag = 0;
/** Windows-Startmenü / Windows-Suche? Solange die vorn sind, lässt Windows kein anderes Fenster nach vorn. */
export function istStartmenue(hwnd) {
  if (!hwnd || windowClass(hwnd) !== "Windows.UI.Core.CoreWindow") return false;
  const pid = [0];
  GetWindowThreadProcessId(hwnd, pid);
  return /\\(SearchHost|SearchApp|StartMenuExperienceHost)\.exe$/i.test(exeForPid(pid[0]));
}
export function escDruecken() {
  keybd_event(0x1b, 0, 0, 0);
  keybd_event(0x1b, 0, 2, 0);
}
/**
 * Nachfassen: Ist gerade das Windows-Startmenü offen oder ein randloses Spiel vorn, lehnt Windows SetForegroundWindow
 * still ab – das Fenster wurde dann zwar wiederhergestellt, lag aber unsichtbar HINTER dem Spiel („Klick aufs Symbol tut
 * nichts“). Deshalb kurz nachsehen und den Weg von Alt+Tab nehmen. Nur solange noch dasselbe Fenster wie vorher vorn
 * ist (oder keins) – hat der Nutzer inzwischen gewechselt oder zeigt das Programm einen Dialog, bleibt alles, wie es ist.
 */
function nachfassen(hwnd, stoerer, startWarOffen) {
  const auftrag = ++holAuftrag;
  for (const ms of [40, 140, 320, 600]) {
    setTimeout(() => {
      try {
        if (auftrag !== holAuftrag || !IsWindow(hwnd) || IsIconic(hwnd)) return;
        const fg = Number(GetForegroundWindow());
        if (fg === Number(hwnd)) return;
        if (istStartmenue(fg)) escDruecken(); // Suche mit Text: das erste Esc leert nur das Feld
        else if (fg && !stoerer.has(fg)) {
          // Nach dem Schließen des Startmenüs holt Windows irgendein voriges Fenster – das zählt noch als Störer
          const pid = [0], ziel = [0];
          GetWindowThreadProcessId(fg, pid);
          GetWindowThreadProcessId(hwnd, ziel);
          if (!startWarOffen || pid[0] === ziel[0]) return void (holAuftrag += 1);
        }
        SwitchToThisWindow(hwnd, true);
      } catch {}
    }, ms);
  }
}

/** Fenster nach vorn holen. weitereStoerer: Fenster, die Windows währenddessen von selbst nach vorn holen kann (Spiel). */
export function activate(hwnd, weitereStoerer = []) {
  if (!IsWindow(hwnd)) return;
  const startWarOffen = istStartmenue(Number(GetForegroundWindow()));
  if (startWarOffen) escDruecken();
  const stoerer = new Set([Number(GetForegroundWindow()), ...weitereStoerer.map(Number)].filter((h) => h && h !== Number(hwnd)));
  if (IsIconic(hwnd) && windowClass(hwnd) === "TscShellContainerClass") {
    // Remotedesktop: wie die Windows-Taskleiste den Systembefehl "Wiederherstellen" schicken – nur so kehrt die Verbindung
    // in ihren vorigen Zustand zurueck (Vollbild ueber alle Bildschirme). ShowWindow wuerde sie als normales Fenster oeffnen.
    PostMessageW(hwnd, WM_SYSCOMMAND, SC_RESTORE, 0);
    setTimeout(() => {
      try {
        if (IsWindow(hwnd) && IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE);
      } catch {}
    }, 600);
  } else if (IsIconic(hwnd)) {
    ShowWindow(hwnd, SW_RESTORE);
    if (IsIconic(hwnd)) PostMessageW(hwnd, WM_SYSCOMMAND, SC_RESTORE, 0);
  }
  if (!SetForegroundWindow(hwnd)) {
    // Windows lässt sich manchmal nur „überreden“, wenn gerade eine Taste gedrückt wurde.
    keybd_event(0x12, 0, 0, 0); // Alt drücken
    SetForegroundWindow(hwnd);
    keybd_event(0x12, 0, 2, 0); // Alt loslassen
  }
  BringWindowToTop(hwnd);
  nachfassen(hwnd, stoerer, startWarOffen);
}

export function minimize(hwnd) {
  holAuftrag += 1; // ein noch laufendes Nach-vorn-Holen abbrechen
  ShowWindow(hwnd, SW_MINIMIZE);
  if (!IsIconic(hwnd)) PostMessageW(hwnd, WM_SYSCOMMAND, SC_MINIMIZE, 0);
}

export function close(hwnd) {
  // Admin-Fenster nehmen WM_CLOSE von uns nicht an – dort den Systembefehl „Schließen“ schicken
  if (isElevatedWindow(hwnd)) PostMessageW(hwnd, WM_SYSCOMMAND, SC_CLOSE, 0);
  else PostMessageW(hwnd, WM_CLOSE, 0, 0);
}

/** Tastenkombination drücken, z. B. [0x5B] = Windows-Taste, [0x5B, 0x41] = Win+A. */
export function pressKeys(keys) {
  if (keys.includes(VK.WIN)) startGewolltZeit = Date.now();
  // Ist gerade ein Programm mit Administratorrechten vorn (z. B. OBS), verwirft Windows die Tastendrücke.
  // Dann erst das eigene Dock-Fenster nach vorn holen – das darf das Dock direkt nach einem Klick darauf.
  try {
    if (eigenesFenster && isElevatedWindow(GetForegroundWindow())) SetForegroundWindow(eigenesFenster);
  } catch {}
  for (const k of keys) keybd_event(k, 0, 0, 0);
  for (const k of [...keys].reverse()) keybd_event(k, 0, 2, 0);
}

const OpenProcessToken = advapi32.func("bool __stdcall OpenProcessToken(intptr_t proc, uint32 access, _Out_ intptr_t *token)");
const GetTokenInformation = advapi32.func("bool __stdcall GetTokenInformation(intptr_t token, int cls, _Out_ uint32 *info, uint32 len, _Out_ uint32 *ret)");

/**
 * Läuft das Programm dieses Fensters mit Administratorrechten (z. B. OBS „als Administrator“)? Dann verwirft Windows
 * künstliche Tastendrücke des Docks (UIPI), solange es vorn ist – Windows-Taste, Win+A usw. kämen nie an.
 */
export function isElevatedWindow(hwnd) {
  if (!hwnd) return false;
  const pid = [0];
  GetWindowThreadProcessId(hwnd, pid);
  if (!pid[0]) return false;
  const h = OpenProcess(0x1000, false, pid[0]); // PROCESS_QUERY_LIMITED_INFORMATION
  if (!h) return true; // nicht mal lesen dürfen → höher eingestuft
  try {
    const token = [0];
    if (!OpenProcessToken(h, 0x0008, token)) return true; // TOKEN_QUERY verweigert → erhöht
    try {
      const info = [0];
      const ret = [0];
      if (!GetTokenInformation(token[0], 20, info, 4, ret)) return false; // TokenElevation
      return info[0] !== 0;
    } finally {
      CloseHandle(token[0]);
    }
  } finally {
    CloseHandle(h);
  }
}

/** Startmenü öffnen, ohne Tastendruck: Nachricht an die Windows-Taskleiste (WM_SYSCOMMAND / SC_TASKLIST). */
let startGewolltZeit = 0;
/** Hat das Dock das Windows-Startmenü gerade selbst geöffnet (Rechtsklick → „Windows-Startmenü“)? Dann nicht ersetzen. */
export const startGewollt = () => Date.now() - startGewolltZeit < 2000;
export function openStartMenu() {
  startGewolltZeit = Date.now();
  const tray = explorerTray();
  return tray ? PostMessageW(tray, 0x0112, 0xf130, 0) : false;
}

let eigenesFenster = 0;
/** Das Dock-Fenster, das pressKeys bei Bedarf nach vorn holt. */
export function setOwnWindow(hwnd) {
  eigenesFenster = Number(hwnd) || 0;
}

/** Startmenü: normal per Windows-Taste; ist ein Admin-Programm vorn, über die Windows-Taskleiste. */
export function startMenu() {
  let erhoeht = false;
  try {
    erhoeht = isElevatedWindow(GetForegroundWindow());
  } catch {}
  if (erhoeht && openStartMenu()) return;
  pressKeys([VK.WIN]);
}

export const VK = {
  WIN: 0x5b, A: 0x41, D: 0x44, N: 0x4e, S: 0x53, E: 0x45, X: 0x58,
  MEDIA_NEXT: 0xb0, MEDIA_PREV: 0xb1, MEDIA_PLAY_PAUSE: 0xb3,
};

// ---------- Windows-Taskleiste aus-/einblenden ----------

const FindWindowExW = user32.func("intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, str16 cls, str16 title)");

// Das Dock legt für die Infobereich-Menüs ein eigenes, unsichtbares Fenster der Klasse „Shell_TrayWnd“ an
// (siehe infobereich.mjs). Alles, was die echte Windows-Taskleiste meint, muss an diesem Fenster vorbei.
let eigenesTray = 0;
export function setEigenesTrayFenster(hwnd) {
  eigenesTray = Number(hwnd) || 0;
}
/** Die echte Taskleiste von Explorer (nicht das Mitlese-Fenster des Docks). */
export function explorerTray() {
  let h = 0;
  for (let i = 0; i < 8; i++) {
    h = Number(FindWindowExW(0, h, "Shell_TrayWnd", null));
    if (!h) return 0;
    if (h === eigenesTray) continue;
    // nur das Fenster von Explorer – auch ein zweites Dock (oder ein Test) legt so ein Fenster an
    const pid = [0];
    GetWindowThreadProcessId(h, pid);
    if (/\\explorer\.exe$/i.test(exeOfPid(pid[0]))) return h;
  }
  return 0;
}

/** Haupt-Taskleiste zuerst, dann die Taskleisten der weiteren Bildschirme. */
function trayWindows() {
  const list = [];
  const main = explorerTray();
  if (main) list.push(main);
  let h = 0;
  for (let i = 0; i < 16; i++) {
    h = Number(FindWindowExW(0, h, "Shell_SecondaryTrayWnd", null));
    if (!h) break;
    list.push(h);
  }
  return list;
}

let savedState = null;

/** Normale Taskleiste auf „automatisch ausblenden“ stellen und verstecken. Gibt den alten Zustand zurück. */
// ---------- Windows-Taskleiste ganz unsichtbar ----------
// Automatisch ausgeblendet zeigt Windows die Taskleiste trotzdem, sobald die Maus die untere Kante berührt.
// Deshalb bekommt sie zusätzlich eine winzige Fensterregion außerhalb ihrer Fläche: selbst wenn Windows sie
// einblendet, ist nichts davon zu sehen und sie nimmt keine Klicks an. Beim Beenden wird die Region entfernt.
const SetWindowRgn = user32.func("int __stdcall SetWindowRgn(intptr_t hWnd, intptr_t hRgn, bool bRedraw)");
const GetWindowRgnBox = user32.func("int __stdcall GetWindowRgnBox(intptr_t hWnd, _Out_ RECT *lprc)");
const CreateRectRgn = gdi32.func("intptr_t __stdcall CreateRectRgn(int x1, int y1, int x2, int y2)");
function taskleisteUnsichtbar(t) {
  const r = {};
  // schon „unsere“ Region (1×1 Pixel außerhalb, bei -2/-2)? Dann nichts tun
  if (GetWindowRgnBox(t, r) === 2 && r.left === -2 && r.top === -2) return;
  SetWindowRgn(t, CreateRectRgn(-2, -2, -1, -1), true); // die Region gehört danach Windows, kein Freigeben nötig
}

export function hideWindowsTaskbar() {
  const tray = trayWindows()[0];
  if (!tray) return null;
  const abd = { cbSize: koffi.sizeof(APPBARDATA), hWnd: tray, uCallbackMessage: 0, uEdge: 0, rc: { left: 0, top: 0, right: 0, bottom: 0 }, lParam: 0 };
  const jetzt = Number(SHAppBarMessage(ABM_GETSTATE, abd));
  if (savedState === null) savedState = jetzt;
  abd.lParam = ABS_AUTOHIDE | (savedState & ABS_ALWAYSONTOP);
  // nur ändern, wenn nötig – jedes ABM_SETSTATE meldet allen Programmen eine neue Arbeitsfläche
  // (eine Remotedesktop-Verbindung über mehrere Bildschirme fällt dann auf einen Bildschirm zurück)
  if ((jetzt & ABS_AUTOHIDE) !== ABS_AUTOHIDE) SHAppBarMessage(ABM_SETSTATE, abd);
  for (const t of trayWindows()) {
    ShowWindow(t, SW_HIDE);
    taskleisteUnsichtbar(t);
  }
  return savedState;
}

/** Wird regelmäßig aufgerufen: Windows blendet die Taskleiste z. B. beim Startmenü gern wieder ein. */
// die Taskleisten-Fenster nur alle 2 s neu suchen (wird sehr oft aufgerufen)
let trayCache = { zeit: 0, liste: [] };
export function keepWindowsTaskbarHidden() {
  if (Date.now() - trayCache.zeit > 2000 || trayCache.liste.some((t) => !IsWindow(t))) trayCache = { zeit: Date.now(), liste: trayWindows() };
  for (const t of trayCache.liste) {
    if (IsWindowVisible(t)) ShowWindow(t, SW_HIDE);
    taskleisteUnsichtbar(t); // z. B. nach einem Neustart von Explorer wieder setzen
  }
}

export function restoreWindowsTaskbar(previousState) {
  const tray = trayWindows()[0];
  if (!tray) return;
  const state = previousState ?? savedState ?? 0;
  const abd = { cbSize: koffi.sizeof(APPBARDATA), hWnd: tray, uCallbackMessage: 0, uEdge: 0, rc: { left: 0, top: 0, right: 0, bottom: 0 }, lParam: state };
  SHAppBarMessage(ABM_SETSTATE, abd);
  for (const t of trayWindows()) {
    SetWindowRgn(t, 0, true); // Region entfernen: Taskleiste wieder ganz sichtbar
    ShowWindow(t, SW_SHOW);
  }
  savedState = null;
}

// ---------- Eigene Docks als AppBar anmelden (reservieren den Platz unten, eins pro Bildschirm) ----------

const registered = new Set();

/**
 * Meldet ein Dock an und reserviert `height` Pixel (physisch) am unteren Rand von `bounds` (physisch).
 * Die Anmeldung wird bei JEDEM Aufruf neu angefragt (Windows antwortet „schon angemeldet“, wenn sie noch gilt): Explorer-Neustart,
 * Entsperren, Ruhezustand, Bildschirmwechsel oder andere Programme können sie still verwerfen – ein gemerkter „ist angemeldet“-Wert
 * wäre dann falsch, und die Fenster würden nie wieder Platz machen.
 * Gibt das endgültige Rechteck zurück; `neu` ist true, wenn die Anmeldung vorher nicht (mehr) bestand.
 */
export function reserveBottom(hwnd, bounds, height, callbackMessage) {
  const base = { cbSize: koffi.sizeof(APPBARDATA), hWnd: hwnd, uCallbackMessage: callbackMessage, uEdge: ABE_BOTTOM, rc: { left: 0, top: 0, right: 0, bottom: 0 }, lParam: 0 };
  const neu = Number(SHAppBarMessage(ABM_NEW, base)) !== 0;
  registered.add(hwnd);
  const abd = { ...base, rc: { left: bounds.x, right: bounds.x + bounds.width, top: bounds.y + bounds.height - height, bottom: bounds.y + bounds.height } };
  SHAppBarMessage(ABM_QUERYPOS, abd);
  abd.rc.top = abd.rc.bottom - height;
  SHAppBarMessage(ABM_SETPOS, abd);
  return { x: abd.rc.left, y: abd.rc.top, width: abd.rc.right - abd.rc.left, height: abd.rc.bottom - abd.rc.top, neu };
}

/** Ein Dock abmelden – ohne Angabe alle. `erzwingen`: auch dann abmelden, wenn wir es nicht (mehr) als angemeldet kennen. */
export function releaseBottom(hwnd, erzwingen = false) {
  for (const h of hwnd ? [hwnd] : [...registered]) {
    if (!registered.has(h) && !erzwingen) continue;
    SHAppBarMessage(ABM_REMOVE, { cbSize: koffi.sizeof(APPBARDATA), hWnd: h, uCallbackMessage: 0, uEdge: 0, rc: { left: 0, top: 0, right: 0, bottom: 0 }, lParam: 0 });
    registered.delete(h);
  }
}

export function exeBaseName(p) {
  return path.basename(p || "").toLowerCase();
}

// ---------- Weitere Systemfunktionen für Widgets ----------

const SYSTEM_POWER_STATUS = koffi.struct("SYSTEM_POWER_STATUS", {
  ACLineStatus: "uint8",
  BatteryFlag: "uint8",
  BatteryLifePercent: "uint8",
  SystemStatusFlag: "uint8",
  BatteryLifeTime: "uint32",
  BatteryFullLifeTime: "uint32",
});
const GetSystemPowerStatus = kernel32.func("bool __stdcall GetSystemPowerStatus(_Out_ SYSTEM_POWER_STATUS *s)");

/** Akku: { hasBattery, percent, charging, plugged, saver, secondsLeft } */
export function battery() {
  const s = {};
  if (!GetSystemPowerStatus(s)) return { hasBattery: false };
  const none = (s.BatteryFlag & 128) !== 0 || s.BatteryFlag === 255;
  return {
    hasBattery: !none,
    percent: s.BatteryLifePercent === 255 ? null : s.BatteryLifePercent,
    plugged: s.ACLineStatus === 1,
    charging: (s.BatteryFlag & 8) !== 0,
    saver: s.SystemStatusFlag === 1,
    secondsLeft: s.BatteryLifeTime === 0xffffffff ? null : s.BatteryLifeTime,
  };
}

const GetKeyboardLayout = user32.func("intptr_t __stdcall GetKeyboardLayout(uint32 threadId)");
const GetKeyboardLayoutList = user32.func("int __stdcall GetKeyboardLayoutList(int n, _Out_ intptr_t *list)");

/** Tastatursprache des Vordergrundfensters als Sprachkennung (z. B. 0x0407 = Deutsch). */
export function keyboardLayout(hwnd) {
  const pid = [0];
  const tid = hwnd ? GetWindowThreadProcessId(hwnd, pid) : 0;
  const hkl = Number(GetKeyboardLayout(tid));
  const count = GetKeyboardLayoutList(0, null);
  return { langId: hkl & 0xffff, count };
}

/** Zur nächsten Tastatursprache wechseln (wie Win+Leertaste) – im Vordergrundfenster. */
export function nextKeyboardLayout(hwnd) {
  if (hwnd) PostMessageW(hwnd, 0x50, 0, 1); // WM_INPUTLANGCHANGEREQUEST, HKL_NEXT
}

const SHQUERYRBINFO = koffi.struct("SHQUERYRBINFO", { cbSize: "uint32", _pad: "uint32", size: "int64", items: "int64" });
const SHQueryRecycleBinW = shell32.func("int32 __stdcall SHQueryRecycleBinW(str16 root, _Inout_ SHQUERYRBINFO *info)");
const SHEmptyRecycleBinW = shell32.func("int32 __stdcall SHEmptyRecycleBinW(intptr_t hwnd, str16 root, uint32 flags)");

export function recycleBin() {
  const info = { cbSize: koffi.sizeof(SHQUERYRBINFO), _pad: 0, size: 0, items: 0 };
  const hr = SHQueryRecycleBinW(null, info);
  return hr === 0 ? { items: Number(info.items), bytes: Number(info.size) } : { items: 0, bytes: 0 };
}

/** Papierkorb leeren – Windows fragt selbst noch einmal nach. */
export function emptyRecycleBin() {
  return SHEmptyRecycleBinW(0, null, 0) === 0;
}

const SystemParametersInfoW = user32.func("bool __stdcall SystemParametersInfoW(uint32 action, uint32 param, str16 value, uint32 flags)");
export function setWallpaper(file) {
  return SystemParametersInfoW(0x0014, 0, file, 0x01 | 0x02); // SPI_SETDESKWALLPAPER, speichern + allen melden
}

const LockWorkStation = user32.func("bool __stdcall LockWorkStation()");
export function lock() {
  return LockWorkStation();
}

// ---------- Live-Vorschaubilder wie in der Windows-Taskleiste (DWM-Thumbnails) ----------
// Windows zeichnet das Fenster selbst live in unser Popup – klappt auch bei minimierten Fenstern
// (Windows hebt deren letztes Bild auf) und kostet kaum Rechenzeit.
const SIZE = koffi.struct("SIZE", { cx: "int32", cy: "int32" });
const DWM_THUMBNAIL_PROPERTIES = koffi.struct("DWM_THUMBNAIL_PROPERTIES", {
  dwFlags: "uint32",
  rcDestination: RECT,
  rcSource: RECT,
  opacity: "uint8",
  fVisible: "int",
  fSourceClientAreaOnly: "int",
});
const DwmRegisterThumbnail = dwmapi.func("int32 __stdcall DwmRegisterThumbnail(intptr_t dest, intptr_t src, _Out_ intptr_t *thumb)");
const DwmUnregisterThumbnail = dwmapi.func("int32 __stdcall DwmUnregisterThumbnail(intptr_t thumb)");
const DwmUpdateThumbnailProperties = dwmapi.func("int32 __stdcall DwmUpdateThumbnailProperties(intptr_t thumb, DWM_THUMBNAIL_PROPERTIES *p)");
const DwmQueryThumbnailSourceSize = dwmapi.func("int32 __stdcall DwmQueryThumbnailSourceSize(intptr_t thumb, _Out_ SIZE *s)");

/** Zeigt das Fenster `src` live im Rechteck `box` (physische Pixel, relativ zu `dest`). Gibt die Kennung zurück oder 0. */
export function thumbShow(dest, src, box) {
  const out = [0];
  if (DwmRegisterThumbnail(dest, src, out) !== 0 || !out[0]) return 0;
  const id = Number(out[0]);
  const s = {};
  let w = box.width, h = box.height;
  if (DwmQueryThumbnailSourceSize(id, s) === 0 && s.cx > 0 && s.cy > 0) {
    // Seitenverhältnis behalten, mittig in die Box
    const f = Math.min(box.width / s.cx, box.height / s.cy);
    w = Math.round(s.cx * f);
    h = Math.round(s.cy * f);
  }
  const x = Math.round(box.x + (box.width - w) / 2);
  const y = Math.round(box.y + (box.height - h) / 2);
  DwmUpdateThumbnailProperties(id, {
    dwFlags: 0x1 | 0x4 | 0x8 | 0x10, // Ziel, Deckkraft, sichtbar, nur Inhalt ohne Rahmen
    rcDestination: { left: x, top: y, right: x + w, bottom: y + h },
    rcSource: { left: 0, top: 0, right: 0, bottom: 0 },
    opacity: 255,
    fVisible: 1,
    fSourceClientAreaOnly: 1,
  });
  return id;
}

export function thumbClear(id) {
  if (id) DwmUnregisterThumbnail(id);
}

// ---------- Genaue Bildschirmmaße direkt von Windows ----------
// (Electron rechnet bei Skalierung manchmal 1–2 Pixel daneben – für die Vollbild-Erkennung zu ungenau)
const MONITORINFO = koffi.struct("MONITORINFO", { cbSize: "uint32", rcMonitor: RECT, rcWork: RECT, dwFlags: "uint32" });
const POINT = koffi.struct("POINT", { x: "int32", y: "int32" });
const MonitorFromWindow = user32.func("intptr_t __stdcall MonitorFromWindow(intptr_t hwnd, uint32 flags)");
const MonitorFromPoint = user32.func("intptr_t __stdcall MonitorFromPoint(POINT pt, uint32 flags)");
const GetMonitorInfoW = user32.func("bool __stdcall GetMonitorInfoW(intptr_t mon, _Inout_ MONITORINFO *info)");

function monitorRect(mon) {
  const info = { cbSize: koffi.sizeof(MONITORINFO), rcMonitor: {}, rcWork: {}, dwFlags: 0 };
  if (!mon || !GetMonitorInfoW(mon, info)) return null;
  const r = info.rcMonitor;
  return { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top };
}
/** Bildschirm (physische Pixel), auf dem ein Fenster liegt. */
export function monitorOfWindow(hwnd) {
  return monitorRect(Number(MonitorFromWindow(hwnd, 2))); // MONITOR_DEFAULTTONEAREST
}
/** Von Windows reservierte Pixel am unteren Rand des Bildschirms an einem Punkt (Bildschirm unten − Arbeitsfläche unten). */
export function reserviertUnten(x, y) {
  const info = { cbSize: koffi.sizeof(MONITORINFO), rcMonitor: {}, rcWork: {}, dwFlags: 0 };
  const mon = Number(MonitorFromPoint({ x: Math.round(x), y: Math.round(y) }, 2));
  if (!mon || !GetMonitorInfoW(mon, info)) return null;
  return info.rcMonitor.bottom - info.rcWork.bottom;
}
/** Arbeitsfläche (physische Pixel) des Bildschirms an einem Punkt. */
export function arbeitsflaecheAt(x, y) {
  const info = { cbSize: koffi.sizeof(MONITORINFO), rcMonitor: {}, rcWork: {}, dwFlags: 0 };
  const mon = Number(MonitorFromPoint({ x: Math.round(x), y: Math.round(y) }, 2));
  if (!mon || !GetMonitorInfoW(mon, info)) return null;
  const a = info.rcWork;
  return { x: a.left, y: a.top, width: a.right - a.left, height: a.bottom - a.top };
}

const RegisterWindowMessageW = user32.func("uint32 __stdcall RegisterWindowMessageW(str16 text)");
/** Nachrichten-Nummer „TaskbarCreated“ – Explorer schickt sie nach einem Neustart; alle Anmeldungen (AppBars) sind dann weg. */
export const taskbarCreatedNachricht = () => RegisterWindowMessageW("TaskbarCreated");

/**
 * Maximierte Fenster auf einem Bildschirm, die der geänderten Arbeitsfläche nicht gefolgt sind (Unterkante weicht ab),
 * zum Neuberechnen ihres maximierten Rahmens anstoßen. Windows macht das normalerweise selbst; manche Programme verpassen es.
 * Gibt zurück, wie viele Fenster angestoßen wurden.
 */
const extBuf = Buffer.alloc(16);
export function maximierteNachziehen(arbeit, ownPid) {
  let angestossen = 0;
  const FLAGS = 0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0020; // NOSIZE | NOMOVE | NOZORDER | NOACTIVATE | FRAMECHANGED
  EnumWindows((hwnd) => {
    try {
      if (!IsWindowVisible(hwnd) || IsIconic(hwnd) || !IsZoomed(hwnd) || isCloaked(hwnd)) return true;
      const pid = [0];
      GetWindowThreadProcessId(hwnd, pid);
      if (pid[0] === ownPid) return true;
      // Remotedesktop und Vollbild-Fenster nie anstossen: jede Aenderung laesst die Verbindung ihr Vollbild neu aufbauen
      if (windowClass(hwnd) === "TscShellContainerClass" || !isFramedMaximized(hwnd)) return true;
      if (DwmGetWindowAttribute(hwnd, 9, extBuf, 16) !== 0) return true; // DWMWA_EXTENDED_FRAME_BOUNDS
      const links = extBuf.readInt32LE(0), oben = extBuf.readInt32LE(4), rechts = extBuf.readInt32LE(8), unten = extBuf.readInt32LE(12);
      // liegt das Fenster auf diesem Bildschirm (Mitte in der Arbeitsfläche-Breite und oben an der Arbeitsfläche)?
      const mitte = (links + rechts) / 2;
      if (mitte < arbeit.x || mitte >= arbeit.x + arbeit.width) return true;
      if (Math.abs(links - arbeit.x) > 16 || Math.abs(oben - arbeit.y) > 16) return true;
      if (Math.abs(unten - (arbeit.y + arbeit.height)) <= 3) return true; // passt
      SetWindowPos(hwnd, 0, 0, 0, 0, 0, FLAGS);
      angestossen++;
    } catch {}
    return true;
  }, 0);
  return angestossen;
}

/** Bildschirm (physische Pixel) an einem Punkt. */
export function monitorAt(x, y) {
  return monitorRect(Number(MonitorFromPoint({ x: Math.round(x), y: Math.round(y) }, 2)));
}
