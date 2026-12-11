// Baut aus dem Logo auf schwarzem Grund (werkzeuge/logo-quelle.jpg) alle Programm-Bilder:
//   app/assets/flagge.png  (256, wählbarer Startknopf „Neon-Fenster“)   werkzeuge/flagge.ico  (nur Vorrat – Programmsymbol bleibt der Würfel)
//   optional ein 512er-PNG, z. B. für die Website.
// Schwarz wird durchsichtig (Deckkraft aus der Helligkeit), so bleibt das Neonleuchten erhalten.
// Aufruf: electron werkzeuge/logo-bauen.cjs [ziel-512.png]
const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const extra = process.argv.slice(2).find((a) => a.endsWith(".png"));
app.setPath("userData", path.join(require("os").tmpdir(), "oxp-logo-bauen"));
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadURL("about:blank");
  const quelle = "data:image/jpeg;base64," + fs.readFileSync(path.join(__dirname, "logo-quelle.jpg")).toString("base64");
  const res = await w.webContents.executeJavaScript(`(async () => {
    const img = new Image(); img.src = ${JSON.stringify(quelle)}; await img.decode();
    const W = img.naturalWidth, H = img.naturalHeight;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, W, H), p = d.data;
    const BODEN = 8, VOLL = 135; // dunkler = durchsichtig, ab VOLL deckend
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, m = Math.max(p[i], p[i + 1], p[i + 2]);
      if (m > 150) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const a = Math.max(0, Math.min(1, (m - BODEN) / (VOLL - BODEN)));
      // Farbe zurückrechnen: auf Schwarz sieht das Ergebnis aus wie die Vorlage
      if (a > 0) for (let k = 0; k < 3; k++) p[i + k] = Math.min(255, Math.round(p[i + k] / a));
      p[i + 3] = Math.round(a * 255);
    }
    g.putImageData(d, 0, 0);
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, kern = Math.max(x1 - x0, y1 - y0);
    // Ausschnitt quadratisch um die vier Fenster; rand = Platz fürs Leuchten, zum Bildrand hin ausgeblendet
    function ausschnitt(rand) {
      const seite = Math.round(kern * (1 + 2 * rand));
      const o = document.createElement('canvas'); o.width = o.height = seite;
      const og = o.getContext('2d', { willReadFrequently: true });
      og.drawImage(c, Math.round(mx - seite / 2), Math.round(my - seite / 2), seite, seite, 0, 0, seite, seite);
      const od = og.getImageData(0, 0, seite, seite), q = od.data, saum = Math.max(1, seite * rand * .9);
      for (let y = 0; y < seite; y++) for (let x = 0; x < seite; x++) {
        const i = (y * seite + x) * 4;
        if (q[i + 3] === 255) continue; // die Fenster selbst nie ausblenden
        const t = Math.min(1, Math.min(x, y, seite - 1 - x, seite - 1 - y) / saum);
        q[i + 3] = Math.round(q[i + 3] * t * t * (3 - 2 * t));
      }
      og.putImageData(od, 0, 0);
      return o;
    }
    // in Halbierungsschritten verkleinern (scharf und ohne Flimmern)
    function png(quellbild, groesse) {
      let a = quellbild;
      while (a.width / 2 >= groesse) {
        const h = document.createElement('canvas'); h.width = h.height = Math.round(a.width / 2);
        const hg = h.getContext('2d'); hg.imageSmoothingQuality = 'high'; hg.drawImage(a, 0, 0, h.width, h.height); a = h;
      }
      const o = document.createElement('canvas'); o.width = o.height = groesse;
      const og = o.getContext('2d'); og.imageSmoothingQuality = 'high'; og.drawImage(a, 0, 0, groesse, groesse);
      return o.toDataURL('image/png').split(',')[1];
    }
    const normal = ausschnitt(.09), eng = ausschnitt(.025);
    return { box: [x0, y0, x1, y1], logo: png(normal, 256), web: png(normal, 512),
      ico: [16, 24, 32, 48, 64, 128, 256].map((s) => [s, png(s <= 48 ? eng : normal, s)]) };
  })()`);
  fs.writeFileSync(path.join(root, "app/assets/flagge.png"), Buffer.from(res.logo, "base64"));
  if (extra) fs.writeFileSync(extra, Buffer.from(res.web, "base64"));
  // ICO: Kopf, Verzeichnis, dann die PNG-Bilder
  const bilder = res.ico.map(([s, b]) => [s, Buffer.from(b, "base64")]);
  const kopf = Buffer.alloc(6 + 16 * bilder.length);
  kopf.writeUInt16LE(1, 2);
  kopf.writeUInt16LE(bilder.length, 4);
  let versatz = kopf.length;
  bilder.forEach(([s, b], i) => {
    const o = 6 + i * 16;
    kopf[o] = kopf[o + 1] = s === 256 ? 0 : s;
    kopf.writeUInt16LE(1, o + 4);
    kopf.writeUInt16LE(32, o + 6);
    kopf.writeUInt32LE(b.length, o + 8);
    kopf.writeUInt32LE(versatz, o + 12);
    versatz += b.length;
  });
  fs.writeFileSync(path.join(root, "werkzeuge/flagge.ico"), Buffer.concat([kopf, ...bilder.map(([, b]) => b)]));
  console.log("Fenster im Bild:", res.box.join(","), "- logo.png und icon.ico geschrieben");
  app.quit();
});
