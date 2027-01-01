// Scrive data/bandiere/*.webp, le bandiere dei pin, e nella cartella delle fonti bandiere.json (misure, e quali sono fatte solo di strisce: quelle si stirano sulla forma).
// Uso: node tools/pin/bandiere.js [cartella delle fonti]     (serve sharp, che scarica.py installa nella cartella delle fonti)
// Paesi: flag-icons (MIT); suddivisioni: Hata (per codice ISO) e le bandiere di Wikimedia Commons già scaricate. Le altre l'app le prende da Commons quando servono.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const FONTI = process.argv[2] || '/tmp/fonti', sharp = require(require.resolve('sharp', { paths: [FONTI] })), OUT = path.join(__dirname, '../../data/bandiere');
const md5 = t => crypto.createHash('md5').update(t).digest('hex'), commons = t => path.join(FONTI, 'commons', md5(t));
const tabella = f => { const [h, ...r] = fs.readFileSync(path.join(__dirname, f), 'utf8').trim().split('\n').map(l => l.split('\t')); return r.map(c => Object.fromEntries(h.map((k, i) => [k, c[i] || '']))); };

// a strisce se ogni riga, oppure ogni colonna, è di un colore solo
async function strisce(png) {
  const W = 64, H = 48, { data, info } = await sharp(png).resize(W, H, { fit: 'fill', kernel: 'nearest' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const px = (x, y, c) => data[(y * W + x) * info.channels + c]; let v = 0, o = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) { v = Math.max(v, Math.abs(px(x, y, c) - px(x, 5, c))); o = Math.max(o, Math.abs(px(x, y, c) - px(5, y, c))); }
  return v < 12 || o < 12 ? 1 : 0;
}
async function webp(da, nome, w, h, quality, background = '#fff') {
  const svg = fs.readFileSync(da).subarray(0, 300).toString().includes('<'), m = await sharp(da, svg ? { density: 72, limitInputPixels: false } : {}).metadata(), r = m.width / m.height;
  w ||= Math.round(r >= 1 ? Math.min(420, Math.max(330, 280 * r)) : Math.max(200, 400 * r)); h ||= Math.round(w / r);
  const png = await sharp(da, svg ? { density: Math.max(1, Math.min(2400, 72 * w / m.width)), limitInputPixels: false } : {}).resize(w, h, { fit: 'fill' }).flatten({ background }).png().toBuffer();
  await sharp(png).webp({ quality, effort: 6 }).toFile(path.join(OUT, nome + '.webp'));
  return { w, h, s: await strisce(png) };
}
(async () => {
  fs.mkdirSync(OUT, { recursive: true }); for (const f of fs.readdirSync(OUT)) if (f.endsWith('.webp')) fs.unlinkSync(path.join(OUT, f));
  const out = { paesi: {}, suddivisioni: {} }, lavori = [];
  for (const { id, bandiera } of tabella('paesi.tsv')) lavori.push(async () => {
    out.paesi[id] = await webp(bandiera ? commons(bandiera) : path.join(FONTI, `npm/flag-icons/flags/4x3/${id.toLowerCase()}.svg`), id.toLowerCase(), 480, bandiera ? 0 : 360, 82, id === 'NP' ? '#ce0000' : '#fff');
  });
  for (const b of new Set(tabella('suddivisioni.tsv').map(r => r.bandiera).filter(Boolean))) {
    const hata = b.startsWith('hata:') && b.slice(5), da = hata ? path.join(FONTI, `npm/hata/dist/svg/${hata}.svg`) : commons(b), nome = hata || 'c' + md5(b).slice(0, 8);
    if (hata || fs.existsSync(da)) lavori.push(async () => { try { out.suddivisioni[nome] = await webp(da, nome, 0, 0, 80); } catch (e) { console.log('errore', b, e.message); } });
  }
  await Promise.all([1, 2, 3, 4].map(async () => { while (lavori.length) await lavori.shift()(); }));
  fs.writeFileSync(path.join(FONTI, 'bandiere.json'), JSON.stringify(out));
  const tot = fs.readdirSync(OUT).filter(f => f.endsWith('.webp')).reduce((a, f) => a + fs.statSync(path.join(OUT, f)).size, 0);
  console.log(Object.keys(out.paesi).length, 'Paesi,', Object.keys(out.suddivisioni).length, 'suddivisioni,', Math.round(tot / 1024), 'KB');
})();
