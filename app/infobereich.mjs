// Infobereich-Symbole mitlesen: Die „Hintergrundprogramme“ im Dock zeigen genau die Symbole, die Windows im
// Infobereich hat – mit dem echten Bild, und Klicks gehen an das Programm wie in der Windows-Taskleiste
// (Linksklick öffnet, Rechtsklick zeigt das ECHTE Menü des Programms, z. B. Razer Synapse: „Synapse starten“ …).
//
// So funktioniert der Infobereich: Ein Programm meldet sein Symbol mit Shell_NotifyIcon an. Windows schickt dazu eine
// WM_COPYDATA-Nachricht an das Fenster der Klasse „Shell_TrayWnd“ (die Taskleiste). Klickt man das Symbol an,
// schickt die Taskleiste dem Programm seine „Rückruf-Nachricht“ – und das Programm reagiert selbst (Fenster, Menü).
//
// Das Dock legt dafür ein eigenes, unsichtbares Fenster derselben Klasse an und setzt es nach oben, sodass die
// Anmeldungen zuerst hier ankommen. JEDE Nachricht wird unverändert an die echte Taskleiste von Explorer
// weitergereicht und deren Antwort zurückgegeben – Windows merkt keinen Unterschied, und beendet sich das Dock,
// läuft alles wie vorher direkt über Explorer. (Andere Ersatz-Taskleisten wie RetroBar machen es genauso.)
// Nach dem Start bittet das Dock alle Programme mit „TaskbarCreated“, ihre Symbole neu anzumelden.
import koffi from "koffi";
import zlib from "node:zlib";
import * as win from "./win32.mjs";

const user32 = koffi.load("user32.dll");
const kernel32 = koffi.load("kernel32.dll");
const gdi32 = koffi.load("gdi32.dll");

const WNDPROC = koffi.proto("intptr_t __stdcall OxpInfobereichProc(void *hwnd, uint32 msg, uintptr_t wp, void *lp)");
const WNDCLASSEXW = koffi.struct("OxpWndClassEx", {
  cbSize: "uint32", style: "uint32", lpfnWndProc: koffi.pointer(WNDPROC), cbClsExtra: "int32", cbWndExtra: "int32",
  hInstance: "void *", hIcon: "void *", hCursor: "void *", hbrBackground: "void *", lpszMenuName: "str16", lpszClassName: "str16", hIconSm: "void *",
});
const COPYDATASTRUCT = koffi.struct("OxpCopyData", { dwData: "uintptr_t", cbData: "uint32", lpData: "void *" });
const POINT = koffi.struct("OxpPoint", { x: "int32", y: "int32" });
const RECT = koffi.struct("OxpRect", { left: "int32", top: "int32", right: "int32", bottom: "int32" });
const BITMAPINFO = koffi.struct("OxpInfoBitmapInfo", {
  biSize: "uint32", biWidth: "int32", biHeight: "int32", biPlanes: "uint16", biBitCount: "uint16", biCompression: "uint32",
  biSizeImage: "uint32", biXPelsPerMeter: "int32", biYPelsPerMeter: "int32", biClrUsed: "uint32", biClrImportant: "uint32", bmiColors: "uint32",
});

const RegisterClassExW = user32.func("uint16 __stdcall RegisterClassExW(OxpWndClassEx *wc)");
const CreateWindowExW = user32.func("void * __stdcall CreateWindowExW(uint32 ex, str16 cls, str16 title, uint32 style, int x, int y, int w, int h, void *parent, void *menu, void *inst, void *param)");
const DestroyWindow = user32.func("bool __stdcall DestroyWindow(void *hwnd)");
const DefWindowProcW = user32.func("intptr_t __stdcall DefWindowProcW(void *hwnd, uint32 msg, uintptr_t wp, void *lp)");
const SendMessageTimeoutW = user32.func("intptr_t __stdcall SendMessageTimeoutW(intptr_t hwnd, uint32 msg, uintptr_t wp, void *lp, uint32 flags, uint32 timeout, _Out_ uintptr_t *result)");
const SetWindowPos = user32.func("bool __stdcall SetWindowPos(void *hwnd, intptr_t after, int x, int y, int w, int h, uint32 flags)");
const RegisterWindowMessageW = user32.func("uint32 __stdcall RegisterWindowMessageW(str16 name)");
const PostMessageW = user32.func("bool __stdcall PostMessageW(intptr_t hwnd, uint32 msg, uintptr_t wp, uintptr_t lp)");
const IsWindow = user32.func("bool __stdcall IsWindow(intptr_t hwnd)");
const GetWindowThreadProcessId = user32.func("uint32 __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32 *pid)");
const AllowSetForegroundWindow = user32.func("bool __stdcall AllowSetForegroundWindow(uint32 pid)");
const GetCursorPos = user32.func("bool __stdcall GetCursorPos(_Out_ OxpPoint *p)");
const GetModuleHandleW = kernel32.func("void * __stdcall GetModuleHandleW(str16 name)");
const GetWindowRect = user32.func("bool __stdcall GetWindowRect(intptr_t hwnd, _Out_ OxpRect *r)");
const CopyIcon = user32.func("intptr_t __stdcall CopyIcon(intptr_t icon)");
const DestroyIcon = user32.func("bool __stdcall DestroyIcon(intptr_t icon)");
const DrawIconEx = user32.func("bool __stdcall DrawIconEx(void *hdc, int x, int y, intptr_t icon, int cx, int cy, uint32 step, void *brush, uint32 flags)");
const GetDC = user32.func("void * __stdcall GetDC(void *hwnd)");
const ReleaseDC = user32.func("int __stdcall ReleaseDC(void *hwnd, void *hdc)");
const CreateCompatibleDC = gdi32.func("void * __stdcall CreateCompatibleDC(void *hdc)");
const CreateDIBSection = gdi32.func("void * __stdcall CreateDIBSection(void *hdc, OxpInfoBitmapInfo *bmi, uint32 usage, _Out_ void **bits, void *section, uint32 offset)");
const SelectObject = gdi32.func("void * __stdcall SelectObject(void *hdc, void *obj)");
const DeleteObject = gdi32.func("bool __stdcall DeleteObject(void *obj)");
const DeleteDC = gdi32.func("bool __stdcall DeleteDC(void *hdc)");
const PatBlt = gdi32.func("bool __stdcall PatBlt(void *hdc, int x, int y, int w, int h, uint32 rop)");
const GdiFlush = gdi32.func("bool __stdcall GdiFlush()");

const WM_COPYDATA = 0x4a;
const WM_LBUTTONDOWN = 0x201, WM_LBUTTONUP = 0x202, WM_LBUTTONDBLCLK = 0x203;
const WM_RBUTTONDOWN = 0x204, WM_RBUTTONUP = 0x205, WM_CONTEXTMENU = 0x7b, NIN_SELECT = 0x400;
const HWND_TOPMOST = -1;
const SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10, SWP_NOOWNERZORDER = 0x200;
const NIM_ADD = 0, NIM_MODIFY = 1, NIM_DELETE = 2, NIM_SETVERSION = 4;
const NIF_MESSAGE = 0x1, NIF_ICON = 0x2, NIF_TIP = 0x4, NIF_STATE = 0x8, NIF_GUID = 0x20;
const NIS_HIDDEN = 0x1;
const TRAY_SIGNATUR = 0x34753423;

let fenster = null; // eigenes Shell_TrayWnd (Zeiger)
let rueckruf = null; // registrierte WndProc (muss am Leben bleiben)
let taskbarCreated = 0;
const symbole = new Map(); // "hwnd:uID" oder "g<GUID>" → { hwnd, uid, nachricht, version, tip, icon, bild, versteckt }

function loeschen(schluessel) {
  const s = symbole.get(schluessel);
  if (s?.icon) DestroyIcon(s.icon);
  symbole.delete(schluessel);
}

/**
 * Symbol (HICON) als PNG-Daten-URL, g×g Pixel. Einmal auf schwarzen, einmal auf weißen Grund gemalt – daraus ergibt
 * sich das Bild samt Transparenz, auch bei alten Symbolen ohne Alphakanal.
 */
function bildVon(icon, g = 64) {
  const schirm = GetDC(null);
  const dc = CreateCompatibleDC(schirm);
  const bits = [null];
  const bmp = CreateDIBSection(schirm, {
    biSize: 40, biWidth: g, biHeight: -g, biPlanes: 1, biBitCount: 32, biCompression: 0,
    biSizeImage: 0, biXPelsPerMeter: 0, biYPelsPerMeter: 0, biClrUsed: 0, biClrImportant: 0, bmiColors: 0,
  }, 0, bits, null, 0);
  try {
    if (!bmp || !bits[0]) return null;
    const alt = SelectObject(dc, bmp);
    const malen = (rop) => {
      PatBlt(dc, 0, 0, g, g, rop);
      DrawIconEx(dc, 0, 0, icon, g, g, 0, null, 3 /* DI_NORMAL */);
      GdiFlush();
      return Buffer.from(koffi.decode(bits[0], koffi.array("uint8", g * g * 4, "Typed")));
    };
    const schwarz = malen(0x42 /* BLACKNESS */);
    const weiss = malen(0xff0062 /* WHITENESS */);
    SelectObject(dc, alt);
    // Deckkraft aus dem Unterschied; auf Schwarz gemalt ist die Farbe schon mit der Deckkraft verrechnet
    const px = Buffer.alloc(g * g * 4);
    let sichtbar = false;
    for (let i = 0; i < px.length; i += 4) {
      const d = Math.max(weiss[i] - schwarz[i], weiss[i + 1] - schwarz[i + 1], weiss[i + 2] - schwarz[i + 2]);
      const a = 255 - Math.min(255, Math.max(0, d));
      for (let c = 0; c < 3; c++) px[i + c] = a ? Math.min(255, Math.round((schwarz[i + c] * 255) / a)) : 0;
      px[i + 3] = a;
      if (a) sichtbar = true;
    }
    if (!sichtbar) return null;
    // PNG selbst bauen statt createFromBitmap – so gibt es keine Unklarheit über Farbreihenfolge oder Vorverrechnung
    return "data:image/png;base64," + png(px, g, g).toString("base64");
  } finally {
    if (bmp) DeleteObject(bmp);
    DeleteDC(dc);
    ReleaseDC(null, schirm);
  }
}

/** Kleines PNG aus BGRA-Pixeln (nicht vorverrechnet). */
function png(bgra, w, h) {
  const roh = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    roh[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const q = (y * w + x) * 4, z = y * (w * 4 + 1) + 1 + x * 4;
      roh[z] = bgra[q + 2];
      roh[z + 1] = bgra[q + 1];
      roh[z + 2] = bgra[q];
      roh[z + 3] = bgra[q + 3];
    }
  }
  const stueck = (typ, daten) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(daten.length);
    const td = Buffer.concat([Buffer.from(typ, "ascii"), daten]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const kopf = Buffer.alloc(13);
  kopf.writeUInt32BE(w, 0);
  kopf.writeUInt32BE(h, 4);
  kopf[8] = 8;
  kopf[9] = 6; // RGBA
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), stueck("IHDR", kopf), stueck("IDAT", zlib.deflateSync(roh)), stueck("IEND", Buffer.alloc(0))]);
}
let crcTabelle = null;
function crc32(buf) {
  if (!crcTabelle) {
    crcTabelle = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTabelle[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const b of buf) c = crcTabelle[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Inhalt einer Infobereich-Anmeldung (SHELLTRAYDATA mit NOTIFYICONDATA in 32-Bit-Form) auswerten.
 * Aufbau von NOTIFYICONDATA: cbSize 0, hWnd 4, uID 8, uFlags 12, uCallbackMessage 16, hIcon 20, szTip 24 (128 Zeichen),
 * dwState 280, dwStateMask 284, szInfo 288, uVersion 800, szInfoTitle 804, dwInfoFlags 932, guidItem 936.
 */
function merken(bytes) {
  if (bytes.length < 8 + 24) return;
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  if (b.readUInt32LE(0) !== TRAY_SIGNATUR) return;
  const aktion = b.readUInt32LE(4);
  const n = 8; // Beginn von NOTIFYICONDATA
  const hwnd = b.readUInt32LE(n + 4);
  const uid = b.readUInt32LE(n + 8);
  const flags = b.readUInt32LE(n + 12);
  const guid = flags & NIF_GUID && b.length >= n + 952 ? b.toString("hex", n + 936, n + 952) : "";
  const schluessel = guid && !/^0+$/.test(guid) ? "g" + guid : hwnd + ":" + uid;
  if (aktion === NIM_DELETE) return void loeschen(schluessel);
  if (aktion !== NIM_ADD && aktion !== NIM_MODIFY && aktion !== NIM_SETVERSION) return;
  const s = symbole.get(schluessel) || { hwnd, uid, nachricht: 0, version: 0, tip: "", icon: 0, bild: undefined, versteckt: false };
  if (hwnd) s.hwnd = hwnd;
  s.uid = uid;
  if (flags & NIF_MESSAGE) s.nachricht = b.readUInt32LE(n + 16);
  if (flags & NIF_ICON) {
    // Kopie anlegen, solange das Programm noch auf die Antwort wartet – sein eigener Griff ist danach evtl. gelöscht
    const griff = b.readInt32LE(n + 20);
    const neu = griff ? Number(CopyIcon(griff)) || 0 : 0;
    if (s.icon) DestroyIcon(s.icon);
    s.icon = neu;
    s.bild = undefined;
  }
  if (flags & NIF_TIP && b.length >= n + 24 + 256) s.tip = b.toString("utf16le", n + 24, n + 24 + 256).replace(/\0[\s\S]*$/, "");
  if (flags & NIF_STATE && b.length >= n + 288 && b.readUInt32LE(n + 284) & NIS_HIDDEN) s.versteckt = !!(b.readUInt32LE(n + 280) & NIS_HIDDEN);
  if (aktion === NIM_SETVERSION && b.length >= n + 804) s.version = b.readUInt32LE(n + 800);
  symbole.set(schluessel, s);
}

function fensterProc(hwnd, msg, wp, lp) {
  if (msg === WM_COPYDATA && lp) {
    try {
      const cds = koffi.decode(lp, COPYDATASTRUCT);
      if (Number(cds.dwData) === 1 && cds.lpData && cds.cbData) merken(koffi.decode(cds.lpData, koffi.array("uint8", cds.cbData, "Typed")));
    } catch {}
    // unverändert an die echte Taskleiste weiterreichen und deren Antwort zurückgeben
    const ziel = win.explorerTray();
    if (!ziel) return 1; // Explorer gerade nicht da: Programmen trotzdem „erledigt“ melden
    const antwort = [0];
    const ok = SendMessageTimeoutW(ziel, WM_COPYDATA, wp, lp, 0x2 /* SMTO_ABORTIFHUNG */, 4000, antwort);
    return ok ? Number(antwort[0]) : 0;
  }
  // Alles Eigene der Taskleiste (Nachrichten ab WM_USER und die per RegisterWindowMessage angemeldeten, z. B. für
  // ITaskbarList/Fortschrittsanzeige in der Taskleiste) gehört Explorer: unverändert weiterreichen, sonst antwortet
  // unser leeres Fenster mit „nicht vorhanden“ – dann stürzen Installer wie der von Discord ab (HrInit → E_NOTIMPL).
  if (msg >= 0x400) {
    const ziel = win.explorerTray();
    if (ziel) {
      const antwort = [0];
      const ok = SendMessageTimeoutW(ziel, msg, wp, lp, 0x2 /* SMTO_ABORTIFHUNG */, 4000, antwort);
      return ok ? Number(antwort[0]) : 0;
    }
  }
  return DefWindowProcW(hwnd, msg, wp, lp);
}

/**
 * Unser Fenster vor das von Explorer setzen – nur dann landen die Anmeldungen zuerst hier. Dabei Position und Größe
 * der echten Taskleiste übernehmen (unsichtbar): Windows misst für „Wo ist die Taskleiste?“ (ABM_GETTASKBARPOS)
 * direkt dieses Fenster aus, sonst bekämen Programme ein leeres Rechteck.
 */
let vorne = false;
export function nachVorn() {
  if (!fenster) return;
  vorne = true;
  const r = {};
  const ziel = win.explorerTray();
  if (ziel && GetWindowRect(ziel, r)) SetWindowPos(fenster, HWND_TOPMOST, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOACTIVATE | SWP_NOOWNERZORDER);
  else SetWindowPos(fenster, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
}

/**
 * Fenster wieder hinter Explorers Taskleiste. WICHTIG: Liegt es vorn, findet auch alles andere, das nach „der
 * Taskleiste“ sucht, unser leeres Fenster – z. B. ITaskbarList.HrInit (WPF-Programme, Squirrel-Installer wie der
 * von Discord) scheitert dann mit E_NOTIMPL und stürzt ab. Deshalb liegt es nur kurz zum Einsammeln vorn.
 */
function hinten() {
  vorne = false;
  if (!fenster) return;
  SetWindowPos(fenster, -2 /* HWND_NOTOPMOST */, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
  SetWindowPos(fenster, 1 /* HWND_BOTTOM */, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
}

let erfassenLaeuft = null;
let letzteErfassung = 0;
/**
 * Symbole einsammeln: Fenster kurz nach vorn, alle Programme per „TaskbarCreated“ bitten, ihre Symbole neu anzumelden
 * (die Anmeldungen kommen jetzt bei uns an und werden unverändert an Explorer weitergereicht), dann wieder nach hinten.
 * Höchstens einmal pro Minute (Ausnahme: erzwingen = Start, dann länger warten – manche Programme melden sich spät).
 */
export function erfassen(erzwingen = false, dauer = 1500) {
  if (!fenster) return Promise.resolve();
  if (erfassenLaeuft) return erfassenLaeuft;
  if (!erzwingen && Date.now() - letzteErfassung < 60_000) return Promise.resolve();
  erfassenLaeuft = new Promise((fertig) => {
    nachVorn();
    taskbarCreated = taskbarCreated || RegisterWindowMessageW("TaskbarCreated");
    PostMessageW(0xffff /* HWND_BROADCAST */, taskbarCreated, 0, 0);
    setTimeout(() => {
      hinten();
      letzteErfassung = Date.now();
      erfassenLaeuft = null;
      fertig();
    }, erzwingen ? 2500 : dauer);
  });
  return erfassenLaeuft;
}

export function starten() {
  if (fenster) return true;
  try {
    rueckruf = koffi.register(fensterProc, koffi.pointer(WNDPROC));
    const inst = GetModuleHandleW(null);
    RegisterClassExW({
      cbSize: koffi.sizeof(WNDCLASSEXW), style: 0, lpfnWndProc: rueckruf, cbClsExtra: 0, cbWndExtra: 0, hInstance: inst,
      hIcon: null, hCursor: null, hbrBackground: null, lpszMenuName: null, lpszClassName: "Shell_TrayWnd", hIconSm: null,
    });
    // unsichtbar, ohne Taskleisten-Eintrag (WS_EX_TOOLWINDOW), ganz oben (WS_EX_TOPMOST)
    fenster = CreateWindowExW(0x80 | 0x8, "Shell_TrayWnd", "", 0x80000000 /* WS_POPUP */, 0, 0, 0, 0, null, null, inst, null);
    if (!fenster) throw new Error("Fenster nicht angelegt");
    win.setEigenesTrayFenster(Number(koffi.address(fenster)));
    win.setAppbarHuelle(beiseite);
    hinten();
    erfassen(true);
    return true;
  } catch (e) {
    console.error("Infobereich mitlesen nicht möglich:", e.message);
    beenden();
    return false;
  }
}

/** Für die eigenen AppBar-Aufrufe des Docks kurz hinter Explorers Taskleiste treten (siehe win32.SHAppBarMessage). */
function beiseite(aufruf) {
  if (!fenster) return aufruf();
  SetWindowPos(fenster, -2 /* HWND_NOTOPMOST */, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
  SetWindowPos(fenster, 1 /* HWND_BOTTOM */, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
  const warVorne = vorne;
  try {
    return aufruf();
  } finally {
    if (warVorne) nachVorn();
  }
}

export function beenden() {
  win.setAppbarHuelle(null);
  if (fenster) {
    try {
      DestroyWindow(fenster);
    } catch {}
  }
  fenster = null;
  win.setEigenesTrayFenster(0);
  for (const k of [...symbole.keys()]) loeschen(k);
}

/** Alle sichtbaren Infobereich-Symbole – genau das, was Windows selbst im Infobereich hat. */
/** Bildgröße in echten Pixeln (wie die Originaltaskleiste: 16 Punkte × Windows-Skalierung) – passend gemalt, daher scharf. */
let bildPx = 32;
export function setzeBildGroesse(px) {
  px = Math.max(16, Math.min(128, Math.round(px) || 32));
  if (px === bildPx) return;
  bildPx = px;
  for (const s of symbole.values()) s.bild = undefined; // neu malen
}

export function liste() {
  const out = [];
  for (const [schluessel, s] of [...symbole]) {
    if (!IsWindow(s.hwnd)) {
      loeschen(schluessel); // Programm beendet, ohne sein Symbol abzumelden
      continue;
    }
    if (s.versteckt) continue;
    if (s.bild === undefined) {
      try {
        s.bild = s.icon ? bildVon(s.icon, bildPx) : null;
      } catch (e) {
        console.error("Infobereich-Symbol:", e.message);
        s.bild = null;
      }
    }
    const pid = [0];
    GetWindowThreadProcessId(s.hwnd, pid);
    out.push({ key: schluessel, tip: s.tip, pid: pid[0], path: win.exeOfPid(pid[0]), icon: s.bild, klickbar: !!s.nachricht });
  }
  return out;
}

/** Symbol zu einem Schlüssel aus liste() oder (für angeheftete Apps) zum Pfad der .exe. */
function finden(wer) {
  const s = symbole.get(wer);
  if (s) return s.nachricht && IsWindow(s.hwnd) ? s : null;
  const ziel = String(wer || "").toLowerCase();
  for (const x of symbole.values()) {
    if (!x.nachricht || x.versteckt || !IsWindow(x.hwnd)) continue;
    const pid = [0];
    GetWindowThreadProcessId(x.hwnd, pid);
    if (win.exeOfPid(pid[0]).toLowerCase() === ziel) return x;
  }
  return null;
}
export const symbolFuer = (wer) => finden(wer);

/** Das Programm darf gleich sein Fenster/Menü nach vorn holen (muss passieren, solange das Dock noch vorn ist). */
export function erlauben(wer) {
  const s = finden(wer);
  if (!s) return false;
  const pid = [0];
  GetWindowThreadProcessId(s.hwnd, pid);
  AllowSetForegroundWindow(pid[0]);
  return true;
}

/**
 * Klick auf ein Symbol – genau wie die Windows-Taskleiste: Rückruf-Nachricht an das Programm.
 * art: "klick" (links), "doppel" (Doppelklick), "kontext" (rechts → das Programm zeigt sein eigenes Menü an der Maus).
 * Ab NOTIFYICON_VERSION 4 stehen Mausposition in wParam und Ereignis+uID in lParam, davor uID in wParam.
 */
export function senden(wer, art = "klick") {
  const s = finden(wer);
  if (!s) return false;
  const neu = s.version >= 3;
  const folge = art === "kontext" ? [WM_RBUTTONDOWN, WM_RBUTTONUP, ...(neu ? [WM_CONTEXTMENU] : [])]
    : art === "doppel" ? [WM_LBUTTONDBLCLK, WM_LBUTTONUP]
    : [WM_LBUTTONDOWN, WM_LBUTTONUP, ...(neu ? [NIN_SELECT] : [])];
  const p = {};
  GetCursorPos(p);
  for (const m of folge) {
    if (s.version >= 4) PostMessageW(s.hwnd, s.nachricht, (((p.y & 0xffff) << 16) | (p.x & 0xffff)) >>> 0, (((s.uid & 0xffff) << 16) | m) >>> 0);
    else PostMessageW(s.hwnd, s.nachricht, s.uid, m);
  }
  return true;
}

/** Prozess, dem das Symbol gehört (0 = unbekannt). */
export function pidVon(wer) {
  const s = finden(wer);
  if (!s) return 0;
  const pid = [0];
  GetWindowThreadProcessId(s.hwnd, pid);
  return pid[0];
}

/** Rechtsklick auf eine angeheftete App: Infobereich-Menü des Programms (Pfad der .exe). */
export function kontextmenue(exePfad) {
  return erlauben(exePfad) && senden(exePfad, "kontext");
}

export const aktiv = () => !!fenster;
export const anzahl = () => symbole.size;
