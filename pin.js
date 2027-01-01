// I miei viaggi: in che Paese e in che suddivisione cade ogni tappa, e i conti di ogni pin. Solo calcoli, niente interfaccia.
const PIN = (({ groups, plain }) => {
  // ---------- geometria ----------
  const polysOf = g => g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
  const ringArea = r => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(a / 2); };
  // gli anelli dei file in data/ sono [x, y, dx, dy, dx, dy…] in numeri interi: k quanti ce ne sono in un grado
  const points = (r, k) => { let x = 0, y = 0; const out = []; for (let i = 0; i < r.length; i += 2) out.push([(x += r[i]) / k, (y += r[i + 1]) / k]); return out; };
  function boxOf(r) { const b = [180, 90, -180, -90]; for (const [x, y] of r) { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; } return b; }
  const shape = polys => polys.map(p => ({ p, b: boxOf(p[0]) })); // una forma pronta per i confronti: ogni pezzo col rettangolo che lo contiene
  function inRing([x, y], r) { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [a, b] = r[i], [d, e] = r[j]; if (b > y !== e > y && x < (d - a) * (y - b) / (e - b) + a) c = !c; } return c; }
  const inside = (q, sh) => sh.some(({ p, b }) => q[0] >= b[0] && q[0] <= b[2] && q[1] >= b[1] && q[1] <= b[3] && inRing(q, p[0]) && !p.slice(1).some(h => inRing(q, h)));
  // distanza tra un punto e il bordo di una forma, in gradi di latitudine (uno sono 111 km)
  function away([x, y], sh) {
    const k = Math.cos(y * Math.PI / 180); let m = Infinity;
    for (const { p: [r], b } of sh) {
      if (Math.hypot(Math.max(b[0] - x, 0, x - b[2]) * k, Math.max(b[1] - y, 0, y - b[3])) >= m) continue;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const ax = (r[j][0] - x) * k, ay = r[j][1] - y, dx = (r[i][0] - r[j][0]) * k, dy = r[i][1] - r[j][1], t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
        m = Math.min(m, Math.hypot(ax + t * dx, ay + t * dy));
      }
    }
    return m;
  }
  // punti sparsi nell'area della tappa, ognuno con la parte di area che rappresenta; di un arcipelago bastano i 40 pezzi più grandi
  const GRID = 8;
  function sample(geom) {
    const out = [];
    for (const { p, a } of polysOf(geom).map(p => ({ p, a: ringArea(p[0]) })).sort((x, y) => y.a - x.a).slice(0, 40)) {
      const [one] = shape([p]), { b } = one, pts = [];
      for (let i = 0; i < GRID; i++) for (let j = 0; j < GRID; j++) { const q = [b[0] + (i + .5) / GRID * (b[2] - b[0]), b[1] + (j + .5) / GRID * (b[3] - b[1])]; if (inside(q, [one])) pts.push(q); }
      if (!pts.length) pts.push(p[0][0]); // un pezzo troppo sottile per la griglia
      for (const q of pts) out.push({ q, w: a / pts.length });
    }
    return out;
  }
  // un luogo che su OpenStreetMap è solo un punto ha per forma il cerchio disegnato dall'app (circle): di quello conta il centro
  const isDot = ({ geom: { type, coordinates: [r] }, center: c }) => !!c && type === 'Polygon' && r.length === 49 && r[0][1] === c[1];
  const spots = s => isDot(s) ? [{ q: s.center, w: 1 }] : sample(s.geom);
  const share = (pts, sh) => { let all = 0, k = 0; for (const { q, w } of pts) { all += w; if (inside(q, sh)) k += w; } return all ? k / all : 0; }; // quanta parte della tappa sta in una forma, da 0 a 1
  // la più vicina tra più forme, se è entro max gradi
  function nearest(pts, list, shapeOf, max) {
    if (!pts.length) return null;
    const [{ q }] = pts; let best = null, m = max;
    for (const x of list) { const d = away(q, shapeOf(x)); if (d < m) { m = d; best = x; } }
    return best;
  }

  // ---------- in che Paese ----------
  const codeOf = (s, t) => s.cc ?? t.place.cc ?? ''; // le tappe salvate prima delle tappe sparse non hanno il codice, ma stanno per forza nel luogo del trip
  // list = data/paesi.json. Un pin può valere anche per altri codici (cc): Porto Rico su OpenStreetMap ha il codice degli Stati Uniti
  function atlas(list) {
    const byId = new Map(list.map(p => [p.id, p])), byCode = new Map(), ready = new Map(), known = new Map(); let raw = null;
    for (const p of list) for (const c of p.cc || []) byCode.set(c, [...(byCode.get(c) || []), p]);
    for (const p of list) byCode.set(p.id, [...(byCode.get(p.id) || []), p]);
    const border = p => { if (!ready.has(p.id)) ready.set(p.id, shape((raw[p.id] || []).map(q => q.map(r => points(r, 1e3))))); return ready.get(p.id); }; // raw = data/confini.json: { id: [[anello, buchi…]…] }
    const sure = cc => byCode.get(cc)?.length === 1 ? byCode.get(cc)[0] : null;
    const hasStarted = trips => today => trips.filter(t => started(t, today));
    function country(s, t) {
      const cc = codeOf(s, t), one = sure(cc); if (one) return one.id;
      const id = cc + '|' + s.key; if (known.has(id)) return known.get(id);
      const some = byCode.get(cc), pts = spots(s); let best = null, k = 0;
      // sul confine tra un territorio e lo Stato di quel codice vince lo Stato, se l'altro non ne ha almeno una volta e mezza (il centro di Nicosia è sulla linea verde)
      for (const p of some || list) { const v = share(pts, border(p)) * (p.id === cc ? 1.5 : 1); if (v > k) { k = v; best = p; } }
      // senza un codice la tappa è a cavallo di più Paesi (o in mare): conta solo se almeno metà è in uno
      if (some ? !best : k < .5) best = nearest(pts, some || list, border, some ? Infinity : k ? 0 : .3);
      known.set(id, best?.id || null);
      return best?.id || null;
    }
    return {
      get: id => byId.get(id),
      needsBorders: (trips, today) => !raw && hasStarted(trips)(today).some(t => t.stops.some(s => !sure(codeOf(s, t)))),
      setBorders: json => { raw = json; },
      country,
      // i pin ottenuti: Map(id → { total: tappe registrate, different: tappe diverse, last: data della più recente, all: [[{ t, s }…]…] una riga per tappa diversa })
      visited(trips, today) {
        const out = new Map();
        for (const { all } of groups(hasStarted(trips)(today))) {
          const { s, t } = all.find(x => x.s.cc) || all[0], id = country(s, t); if (!id) continue;
          const v = out.get(id) || { total: 0, different: 0, last: '', all: [] }; out.set(id, v);
          v.total += all.length; v.different++; v.all.push(all);
          for (const x of all) if (when(x.t) > v.last) v.last = when(x.t);
        }
        return out;
      },
    };
  }
  const started = (t, today) => !(t.start || t.end) || (t.start || t.end) <= today; // senza date = già fatto
  const when = t => t.end || t.start || '';

  // ---------- in che suddivisione ----------
  // { f: i file dei confini, se non c'è solo il suo, s: suddivisioni } = data/pin/XX.json, files = { XX: data/admin1/XX.json }
  // map: la forma che ha sulla mappa; sh: quella vera (o), dove la mappa è imprecisa
  function parts(id, { f = [id], s }, files) {
    const all = new Map(f.flatMap(k => files[k].features.map(x => [x.properties.g, polysOf(x.geometry)])));
    return s.map(x => {
      const map = shape([x.g, ...(x.u || [])].flatMap(g => all.get(g.includes('|') ? g : f[0] + '|' + g) || [])), sh = x.o ? shape(x.o.map(q => q.map(r => points(r, 1e4)))) : map;
      return { ...x, name: plain(x.n.replace(' (città)', '')), map, sh, size: sh.reduce((a, { p }) => a + ringArea(p[0]), 0) };
    });
  }
  // una tappa grande come l'Italia, o a cavallo di tre regioni, non ne ha nessuna
  function part(s, list, near = .25) {
    if (s.type === 'country') return null;
    const pts = spots(s), me = isDot(s) ? [] : shape(polysOf(s.geom)), name = plain(s.name), fine = list.filter(x => x.o).sort((a, b) => a.size - b.size), got = new Map(); let sum = 0;
    for (const { q, w } of pts) { // ogni punto della tappa va a una sola suddivisione: prima i contorni veri (dal più piccolo: una città dentro la sua provincia), poi quelli della mappa
      const x = fine.find(x => inside(q, x.sh)) || list.find(x => inside(q, x.map)); sum += w;
      if (x) got.set(x, (got.get(x) || 0) + w);
    }
    // k: quanta tappa sta nella suddivisione; all: quanta suddivisione sta nella tappa
    const hit = list.map(x => ({ x, k: (got.get(x) || 0) / sum, all: share(x.pts = x.pts || sample({ type: 'MultiPolygon', coordinates: x.sh.map(q => q.p) }), me) })).filter(h => h.k || h.all);
    if (!hit.length) return nearest(pts, list, x => x.sh, near);
    const most = a => a.length ? a.reduce((x, y) => y.k > x.k ? y : x) : null, whole = hit.filter(h => h.all >= .5), alike = hit.filter(h => h.x.name === name);
    // prima quella con lo stesso nome (sulla mappa Tbilisi è più piccola del comune vero), poi quella che contiene almeno metà della tappa
    const one = most(alike.filter(h => whole.includes(h))) || most(alike) || (whole.length < 2 && most(hit.filter(h => h.k >= hit.reduce((a, x) => a + x.k, 0) / 2)));
    return one ? one.x : null;
  }
  // le suddivisioni visitate di un pin: Set di g. Le tappe con codice IL contano nel pin Palestina senza suddivisione
  const visitedParts = (v, list) => new Set(v.all.map(all => { const { s, t } = all.find(x => x.s.cc) || all[0]; return codeOf(s, t) === 'IL' ? null : part(s, list)?.g; }).filter(Boolean));
  return { atlas, started, parts, part, visitedParts };
})(typeof module === 'undefined' ? STOPS : require('./tappe.js'));
if (typeof module !== 'undefined') module.exports = PIN;
