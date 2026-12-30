// Luoghi da visitare: elenco da Wikidata (pubblico dominio) per l'area di una tappa.
// Si scarica una volta sola per tappa, resta sul dispositivo e la ricerca avviene qui, senza rete.
const POI = (() => {
  const VERSION = 1;                       // da alzare se cambiano filtro o formato: l'elenco si riscarica
  const MAX_AGE = 180 * 864e5;             // dopo 6 mesi l'elenco si aggiorna (se c'è rete)
  const MAX_KM2 = 30000;                   // oltre (stati, grandi regioni) l'elenco sarebbe troppo pesante
  const ENDPOINT = 'https://query.wikidata.org/sparql';

  // ---------- testo ----------
  const FOLD = { 'ø': 'o', 'ł': 'l', 'ß': 'ss', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'æ': 'ae', 'œ': 'oe', 'ı': 'i', 'ħ': 'h' };
  const SAINT = new Set(['saint', 'sainte', 'san', 'santo', 'santa', 'sant', 'sankt', 'ste', 's', 'ss', 'santi', 'sv']);
  const SAINT_TYPED = ['saint', 'sainte', 'santo', 'santa', 'sankt', 'santi'];
  const STOP = new Set('the of in at a an and il lo la le i gli l un una di d del dello della dei degli delle dell da a al allo alla ai agli alle all e ed con su per de des du les der die das den und van von het el los las y do dos'.split(' '));
  const words = s => String(s || '').toLowerCase().replace(/[øłßđðþæœıħ]/g, c => FOLD[c]).normalize('NFD').replace(/\p{M}/gu, '')
      .replace(/['’‘`´]s(?![\p{L}\p{N}])/gu, 's')
      .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  function tokens(s) {
    const t = words(s).map(w => SAINT.has(w) ? 'st' : w);
    const k = t.filter(w => !STOP.has(w));
    return k.length ? k : t;
  }
  // distanza tra due parole (lettere sbagliate, mancanti, in più o scambiate); si ferma oltre max
  function dist(a, b, max) {
    const n = a.length, m = b.length;
    if (Math.abs(n - m) > max) return max + 1;
    let p2 = null, p = Array.from({ length: m + 1 }, (_, j) => j);
    for (let i = 1; i <= n; i++) {
      const c = [i]; let best = i;
      for (let j = 1; j <= m; j++) {
        let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (p2 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
        c.push(v); if (v < best) best = v;
      }
      if (best > max) return max + 1;
      p2 = p; p = c;
    }
    return p[m];
  }

  // ---------- indice e ricerca ----------
  // item: { id, n: nome, a: altri nomi, c: [lon, lat], s: notorietà, k: tipo }
  function buildIndex(items) {
    const vocab = new Map(), names = [];
    items.forEach((it, i) => {
      for (const nm of new Set([it.n, ...(it.a || [])])) {
        const tk = tokens(nm); if (!tk.length) continue;
        const id = names.push({ i, len: tk.length, alt: nm === it.n ? '' : nm }) - 1;
        // "San Severo" si trova anche scrivendo "Sansevero"
        words(nm).forEach((w, j, all) => { if (SAINT.has(w) && w.length > 2 && all[j + 1]) tk.push(w + all[j + 1]); });
        for (const w of new Set(tk)) { let l = vocab.get(w); if (!l) vocab.set(w, l = []); l.push(id); }
      }
    });
    return { items, vocab, words: [...vocab.keys()], names };
  }
  function wordScores(ix, q, last) {
    const out = [];
    const max = q.length >= 6 ? 2 : q.length >= 4 ? 1 : 0;
    const saint = last && q.length >= 2 && SAINT_TYPED.some(w => w.startsWith(q));
    for (const w of ix.words) {
      let s = 0;
      if (w === q) s = 1;
      else if (saint && w === 'st') s = .9;
      else if (w.startsWith(q) && (last || q.length >= 3)) s = .92 - Math.min(.12, (w.length - q.length) * .015);
      else if (max && !/^\d/.test(q)) {
        const d = dist(q, w, max);
        if (d <= max) s = d === 1 ? .78 : .58;
        else if (last && q.length >= 5 && w.length > q.length && dist(q, w.slice(0, q.length), 1) <= 1) s = .62;
      }
      if (s) out.push([w, s]);
    }
    return out;
  }
  function search(ix, text, limit = 8) {
    const res = new Map();
    match(ix, [...new Set(tokens(text))], res);
    // e "San Severo" trova "Sansevero"
    const raw = words(text), at = raw.findIndex((w, j) => SAINT.has(w) && w.length > 2 && raw[j + 1]?.length > 2);
    if (at >= 0) match(ix, [...new Set(tokens([...raw.slice(0, at), raw[at] + raw[at + 1], ...raw.slice(at + 2)].join(' ')))], res);
    const sorted = [...res].sort((a, b) => b[1][0] - a[1][0]);
    // se c'è una corrispondenza buona, quelle molto più deboli sono solo rumore
    const floor = sorted.length ? sorted[0][1][0] - .3 : 0;
    // alt = l'altro nome che corrisponde, quando non è quello mostrato (es. Tempio di Mitra per "Mithraeum")
    return sorted.filter(x => x[1][0] >= floor).slice(0, limit).map(([i, [, alt]]) => ({ ...ix.items[i], alt }));
  }
  function match(ix, qs, res) {
    if (!qs.length || (qs.length === 1 && qs[0].length < 2)) return;
    const acc = new Map(); // nome -> [somma, parole trovate]
    qs.forEach((q, n) => {
      const best = new Map();
      for (const [w, s] of wordScores(ix, q, n === qs.length - 1)) for (const id of ix.vocab.get(w)) if ((best.get(id) || 0) < s) best.set(id, s);
      for (const [id, s] of best) { const a = acc.get(id) || [0, 0]; a[0] += s; a[1]++; acc.set(id, a); }
    });
    const need = qs.length >= 3 ? qs.length - 1 : qs.length;
    for (const [id, [sum, hit]] of acc) {
      if (hit < need) continue;
      const nm = ix.names[id], it = ix.items[nm.i];
      const s = sum / qs.length - .15 * (qs.length - hit) - .02 * Math.min(6, Math.max(0, nm.len - hit)) + .035 * Math.min(6.5, Math.log2(1 + it.s));
      if (!(res.get(nm.i)?.[0] >= s)) res.set(nm.i, [s, nm.alt]);
    }
  }

  // ---------- scaricamento ----------
  // lingua locale: serve per trovare i luoghi anche col nome scritto sul posto
  const LOCAL = { FR: ['fr'], ES: ['es', 'ca'], PT: ['pt'], BR: ['pt'], DE: ['de'], AT: ['de'], CH: ['de', 'fr'], BE: ['fr', 'nl'], NL: ['nl'], LU: ['fr', 'de'], PL: ['pl'], CZ: ['cs'], SK: ['sk'], HU: ['hu'], RO: ['ro'], HR: ['hr'], SI: ['sl'], BA: ['bs', 'hr'], AL: ['sq'], DK: ['da'], SE: ['sv'], NO: ['nb'], FI: ['fi'], IS: ['is'], EE: ['et'], LV: ['lv'], LT: ['lt'], TR: ['tr'], VN: ['vi'], ID: ['id'], MX: ['es'], AR: ['es'], CL: ['es'], PE: ['es'], CO: ['es'], CU: ['es'], EC: ['es'], BO: ['es'], UY: ['es'], CR: ['es'], GT: ['es'], CA: ['fr'], MA: ['fr'], TN: ['fr'], SN: ['fr'] };
  const km2 = b => (b[2] - b[0]) * 111.32 * Math.cos((b[1] + b[3]) / 2 * Math.PI / 180) * (b[3] - b[1]) * 110.57;
  // almeno 2,5 km intorno al centro: le tappe piccole (un borgo, un quartiere) hanno senso con i dintorni
  function areaOf(b) {
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    const hx = Math.max((b[2] - b[0]) / 2, 2.5 / (111.32 * Math.cos(cy * Math.PI / 180))), hy = Math.max((b[3] - b[1]) / 2, 2.5 / 110.57);
    return [cx - hx, cy - hy, cx + hx, cy + hy].map(x => +x.toFixed(4));
  }
  // luoghi con almeno una pagina Wikipedia/Commons/Wikivoyage dentro il riquadro.
  // Righe (q, k, v): s = notorietà (numero di pagine), p = punto, sigla di lingua = nome, a = altro nome, t = tipo,
  // f = segnale (T TripAdvisor, A Atlas Obscura, H bene protetto, E avvenimento con data)
  function queryFor(b, cc) {
    const langs = ['it', 'en', 'mul', ...(LOCAL[cc] || [])].map(l => `"${l}"`).join(',');
    return `SELECT (STRAFTER(STR(?i),"entity/") AS ?q) ?k ?v WHERE { hint:Query hint:optimizer "None".
SERVICE wikibase:box { ?i wdt:P625 ?p. bd:serviceParam wikibase:cornerSouthWest "Point(${b[0]} ${b[1]})"^^geo:wktLiteral; wikibase:cornerNorthEast "Point(${b[2]} ${b[3]})"^^geo:wktLiteral. }
?i wikibase:sitelinks ?s. FILTER(?s>0)
{ ?i wikibase:sitelinks ?v. BIND("s" AS ?k) }
UNION { ?i wdt:P625 ?v. BIND("p" AS ?k) }
UNION { ?i rdfs:label ?v. BIND(LANG(?v) AS ?k) FILTER(?k IN (${langs})) }
UNION { ?i skos:altLabel ?v. FILTER(LANG(?v) IN ("it","en")) BIND("a" AS ?k) }
UNION { ?i wdt:P31 ?t. BIND("t" AS ?k) BIND(STRAFTER(STR(?t),"entity/") AS ?v) }
UNION { ?i wdt:P3134 ?x. BIND("f" AS ?k) BIND("T" AS ?v) }
UNION { ?i wdt:P7772 ?x. BIND("f" AS ?k) BIND("A" AS ?v) }
UNION { ?i wdt:P1435 ?x. BIND("f" AS ?k) BIND("H" AS ?v) }
UNION { ?i wdt:P585 ?x. BIND("f" AS ?k) BIND("E" AS ?v) } }`;
  }
  function parseCSV(text) {
    const rows = []; let i = 0, row = [], n = text.length;
    while (i < n) {
      let v;
      if (text[i] === '"') {
        let j = i + 1; v = '';
        for (;;) { const e = text.indexOf('"', j); if (e < 0) { v += text.slice(j); i = n; break; } v += text.slice(j, e); if (text[e + 1] === '"') { v += '"'; j = e + 2; } else { i = e + 1; break; } }
      } else { let j = i; while (j < n && text[j] !== ',' && text[j] !== '\n' && text[j] !== '\r') j++; v = text.slice(i, j); i = j; }
      row.push(v);
      if (text[i] === ',') { i++; if (i >= n) row.push(''); continue; }
      if (text[i] === '\r') i++;
      if (text[i] === '\n') i++;
      rows.push(row); row = [];
    }
    return rows;
  }

  // ---------- filtro ----------
  // tipi.json: { vai: [[etichetta, classi]], solo: { gruppo: classi }, mai: classi }, classi = differenze in base 36
  function readTipi(j) {
    const m = new Map();
    const each = (str, fn) => { let x = 0; for (const d of str.split(' ')) if (d) { x += parseInt(d, 36); fn('Q' + x); } };
    each(j.mai, q => m.set(q, { mai: true }));
    for (const g in j.solo) { const v = { solo: g, d: j.nomi[g] }; each(j.solo[g], q => m.set(q, v)); }
    j.vai.forEach(([d, str], i) => { const v = { vai: i, d }; each(str, q => m.set(q, v)); });
    return m;
  }
  // stazioni, strade, scuole, aziende e uffici entrano solo se turisticamente rilevanti
  function relevant(g, f, s, extra) {
    if (extra || f.has('T') || f.has('A')) return true;
    if (g === 'strada') return s >= 4;
    if (g === 'locale') return s >= 5;
    // quasi ogni fermata ha la sua pagina in molte lingue: per le stazioni la soglia è più alta
    return f.has('H') && s >= (g === 'stazione' || g === 'linea' ? 30 : 15);
  }
  function toItems(rows, tipi) {
    const raw = new Map();
    for (const [q, k, v] of rows) {
      if (q[0] !== 'Q') continue;
      let r = raw.get(q); if (!r) raw.set(q, r = { l: {}, a: [], t: [], f: new Set() });
      if (k === 'p') { const m = v.match(/Point\((\S+) (\S+)\)/i); if (m && !r.c) r.c = [+(+m[1]).toFixed(5), +(+m[2]).toFixed(5)]; }
      else if (k === 's') r.s = +v;
      else if (k === 't') r.t.push(v); else if (k === 'f') r.f.add(v); else if (k === 'a') r.a.push(v); else r.l[k] = v;
    }
    const out = [];
    for (const [id, r] of raw) {
      if (!r.c) continue;
      const { it, en, mul, ...loc } = r.l;
      const n = it || en || mul || Object.values(loc)[0];
      if (!n) continue;
      let vai = null, solo = null, mai = false;
      for (const t of r.t) {
        const k = tipi.get(t); if (!k) continue;
        if (k.mai) mai = true; else if (k.solo) solo = solo || k; else if (!vai || k.vai < vai.vai) vai = k;
      }
      const attr = r.t.includes('Q570116');
      if (!vai) {
        if (solo) { if (!relevant(solo.solo, r.f, r.s, attr)) continue; }
        else if ((mai || r.f.has('E')) && !attr) continue;
      }
      const a = [...new Set([en, mul, ...Object.values(loc), ...r.a])].filter(x => x && x !== n);
      out.push({ id, n: n[0].toUpperCase() + n.slice(1), a, c: r.c, s: r.s, d: (vai || solo)?.d || 'Luogo di interesse' });
    }
    return out;
  }

  // ---------- memoria sul dispositivo (separata da trip e foto) ----------
  let dbp;
  const db = () => dbp = dbp || new Promise((res, rej) => {
    const r = indexedDB.open('viaggi-luoghi', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('aree', { keyPath: 'k' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  async function store(mode, fn) {
    const d = await db();
    return new Promise((res, rej) => { const t = d.transaction('aree', mode), r = fn(t.objectStore('aree')); t.oncomplete = () => res(r.result); t.onerror = t.onabort = () => rej(t.error); });
  }
  let tipiP;
  const tipi = () => tipiP = tipiP || fetch('data/tipi.json?v=' + VERSION).then(r => { if (!r.ok) throw new Error('tipi'); return r.json(); }).then(readTipi).catch(e => { tipiP = null; throw e; });
  async function download(b, cc) {
    const u = new URL(ENDPOINT); u.searchParams.set('query', queryFor(b, cc));
    const [t, r] = await Promise.all([tipi(), fetch(u, { headers: { Accept: 'text/csv' } })]);
    if (!r.ok) throw new Error('elenco non disponibile (' + r.status + ')');
    const rows = parseCSV(await r.text());
    // se il servizio va fuori tempo, la risposta si interrompe con un errore scritto in coda: non va salvata
    if (!rows.length || rows[0].join() !== 'q,k,v' || rows.some(x => x.length !== 3)) throw new Error('elenco incompleto');
    return toItems(rows, t);
  }
  const running = new Map();
  // restituisce i luoghi dell'area, oppure null se l'area è troppo grande
  function load(bbox, cc) {
    const b = areaOf(bbox);
    if (km2(b) > MAX_KM2) return Promise.resolve(null);
    const k = b.join(',');
    if (!running.has(k)) running.set(k, (async () => {
      let old; try { old = await store('readonly', s => s.get(k)); } catch { }
      if (old && old.v === VERSION && Date.now() - old.t < MAX_AGE) return old.items;
      try {
        const items = await download(b, cc);
        try { await store('readwrite', s => s.put({ k, v: VERSION, t: Date.now(), items })); } catch { }
        return items;
      } catch (e) { if (old) return old.items; throw e; }
    })().finally(() => running.delete(k)));
    return running.get(k);
  }

  return { VERSION, MAX_AGE, MAX_KM2, tokens, dist, buildIndex, search, areaOf, km2, queryFor, parseCSV, readTipi, toItems, load };
})();
if (typeof module !== 'undefined') module.exports = POI;
