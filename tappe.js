// Tappe di tutti i trip messe insieme: quali sono la stessa tappa e che cosa c'è in ognuna. Solo calcoli, niente interfaccia.
const STOPS = (({ dist }, { tokens }) => {
  const NEAR = .3;   // km: due posti con lo stesso nome ma più lontani di così sono posti diversi (due locali di una catena)
  const plain = s => tokens(s).join(' ');   // senza maiuscole, accenti, punteggiatura e articoli

  function extent(g) {
    const b = [180, 90, -180, -90];
    for (const [x, y] of g.coordinates.flat(g.type === 'Polygon' ? 1 : 2)) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
    return b;
  }
  // quanta parte hanno in comune due rettangoli, da 0 a 1
  function overlap(a, b) {
    const size = r => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
    const both = size([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
    return both / (size(a) + size(b) - both || 1);
  }
  // in OpenStreetMap lo stesso luogo può comparire due volte (Palma città e Palma comune, Parigi anche tre):
  // è la stessa tappa se coincidono nome e area; la provincia o la regione con lo stesso nome restano un'altra tappa
  const same = (a, b) => a.key === b.key || (plain(a.name) === plain(b.name) && overlap(extent(a.geom), extent(b.geom)) > .8);

  // [{ key, s: forma e nome della tappa, all: [{ t: trip, s: la tappa in quel trip }] }]
  function groups(trips) {
    const byKey = new Map(), byName = new Map(), out = [];
    for (const t of trips) for (const s of t.stops) {
      let g = byKey.get(s.key);
      if (!g) {
        const name = plain(s.name), alike = byName.get(name) || [];
        g = alike.find(x => same(x.s, s));
        if (!g) { out.push(g = { key: s.key, s, all: [] }); byName.set(name, [...alike, g]); }
        byKey.set(s.key, g);
      }
      g.all.push({ t, s });
    }
    return out;
  }

  const sum = cats => Object.values(cats || {}).reduce((a, v) => a + v, 0);
  const when = t => t.end || t.start || '';
  const recent = (a, b) => when(b.t).localeCompare(when(a.t)) || (b.t.updated || 0) - (a.t.updated || 0);
  // voto medio, categoria per categoria; una scheda con tutti zeri è una scheda senza voti e non abbassa la media
  function average(list) {
    const voted = list.filter(r => sum(r.cats)), of = voted.length ? voted : list;
    return Object.fromEntries(Object.keys(of[0].cats).map(c => [c, of.reduce((a, r) => a + (r.cats[c] || 0), 0) / of.length]));
  }
  // le voci di una categoria ('restaurants', 'lodgings', 'shops', 'places') da tutti i trip della tappa.
  // Lo stesso posto in più trip è una voce sola: dati del trip più recente, voto medio, e in all le singole schede [{ t, r }]
  function items(group, k) {
    const found = [];
    for (const { t, s } of group.all) for (const r of s[k]) {
      const name = plain(r.name);
      const x = name && found.find(f => f.name === name && f.all.every(o => !o.r.loc || !r.loc || dist(o.r.loc, r.loc) <= NEAR));
      if (x) x.all.push({ t, r }); else found.push({ name, all: [{ t, r }] });
    }
    const out = found.map(({ all }) => {
      all.sort(recent);
      const list = all.map(o => o.r), pick = f => list.find(r => r[f])?.[f], x = { ...list[0], address: pick('address') || '', loc: pick('loc') || null, all };
      if (x.cats) x.cats = average(list);
      if (x.photos) x.photos = list.flatMap(r => r.photos);
      if ('sells' in x) x.sells = pick('sells') || '';
      return x;
    });
    // dal voto più alto, a parità il trip più recente; negozi e luoghi non hanno voti: in ordine alfabetico
    const az = (a, b) => !a.name - !b.name || (a.name || '').localeCompare(b.name || '', 'it'); // chi non ha nome in fondo
    return out.sort((a, b) => a.cats ? sum(b.cats) - sum(a.cats) || recent(a.all[0], b.all[0]) || az(a, b) : az(a, b));
  }
  return { same, groups, items };
})(typeof module === 'undefined' ? PLAN : require('./plan.js'), typeof module === 'undefined' ? POI : require('./poi.js'));
if (typeof module !== 'undefined') module.exports = STOPS;
