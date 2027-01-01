'use strict';
{
// ---------- utilità ----------
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const clone = o => JSON.parse(JSON.stringify(o));
const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
function fmtDate(s) { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; }
function fmtRange(a, b) { if (!a && !b) return 'Date non indicate'; if (a && b && a !== b) return `${fmtDate(a)} – ${fmtDate(b)}`; return fmtDate(a || b); }
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2800); }
function confirmDlg(text, yes = 'Elimina') {
  return new Promise(res => {
    $('#dlgText').textContent = text; $('#dlgYes').textContent = yes; $('#dialog').hidden = false;
    const done = v => { $('#dialog').hidden = true; $('#dlgYes').onclick = $('#dlgNo').onclick = null; res(v); };
    $('#dlgYes').onclick = () => done(true); $('#dlgNo').onclick = () => done(false);
  });
}
const TYPE_IT = { country: 'Stato', state: 'Regione', region: 'Regione', province: 'Provincia', county: 'Contea / provincia', state_district: 'Distretto', municipality: 'Comune', city: 'Città', town: 'Città', village: 'Paese', hamlet: 'Frazione', suburb: 'Quartiere', quarter: 'Quartiere', neighbourhood: 'Zona', city_district: 'Municipio / distretto', island: 'Isola', archipelago: 'Arcipelago', continent: 'Continente', peak: 'Vetta', tourism: 'Attrazione', attraction: 'Attrazione', museum: 'Museo', park: 'Parco', road: 'Strada', square: 'Piazza' };
const FED = ['US', 'DE', 'AT', 'AU', 'BR', 'MX', 'IN', 'NG', 'MY', 'VE'];
const typeName = (t, cc) => t === 'state' && FED.includes(cc) ? 'Stato federato' : TYPE_IT[t];
const typeLabel = r => typeName(r.addresstype, (r.address?.country_code || '').toUpperCase()) || TYPE_IT[r.type] || (r.addresstype || r.type || 'Luogo').replace(/_/g, ' ');
const LODGING = ['Albergo', 'B&B', 'Casa / appartamento', 'Ostello', 'Campeggio', 'Altro'];

// ---------- geometria ----------
function ringsOf(g) {
  if (!g) return [];
  if (g.type === 'Polygon') return [g.coordinates];
  if (g.type === 'MultiPolygon') return g.coordinates;
  return [];
}
function bboxOfCoords(list) {
  let w = 180, s = 90, e = -180, n = -90;
  const walk = a => { if (typeof a[0] === 'number') { w = Math.min(w, a[0]); e = Math.max(e, a[0]); s = Math.min(s, a[1]); n = Math.max(n, a[1]); } else a.forEach(walk); };
  walk(list);
  return [w, s, e, n];
}
function ringArea(r) { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(a / 2); }
// bbox della parte più grande (così gli USA inquadrano gli stati contigui e l'Italia la penisola)
function mainBbox(g) {
  const polys = ringsOf(g);
  if (!polys.length) return null;
  const big = polys.reduce((a, p) => ringArea(p[0]) > ringArea(a[0]) ? p : a);
  return bboxOfCoords(big);
}
function circle(center, km, n = 48) {
  const [lon, lat] = center, out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n * 2 * Math.PI;
    out.push([lon + km / (111.32 * Math.cos(lat * Math.PI / 180)) * Math.cos(t), lat + km / 110.57 * Math.sin(t)]);
  }
  return { type: 'Polygon', coordinates: [out] };
}
function radiusFor(type) {
  if (['city', 'town', 'municipality'].includes(type)) return 3;
  if (['village', 'suburb', 'quarter', 'island'].includes(type)) return 1.2;
  return 0.35;
}
function areaGeom(r) {
  const g = r.geojson;
  if (g && (g.type === 'Polygon' || g.type === 'MultiPolygon')) return g;
  return circle([+r.lon, +r.lat], radiusFor(r.addresstype || r.type));
}

// ---------- ricerca (Nominatim / OpenStreetMap) ----------
let lastQ = 0;
async function nominatim(params, what = 'search') {
  const wait = lastQ + 1100 - Date.now(); lastQ = Math.max(Date.now(), lastQ + 1100); // al massimo una al secondo, anche se ne partono più insieme
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  const u = new URL('https://nominatim.openstreetmap.org/' + what);
  const p = { format: 'jsonv2', addressdetails: 1, polygon_geojson: 1, polygon_threshold: 0.001, namedetails: 1, 'accept-language': 'it', limit: 8, ...params };
  for (const k in p) u.searchParams.set(k, p[k]);
  const r = await fetch(u);
  if (!r.ok) throw new Error('ricerca non riuscita (' + r.status + ')');
  return r.json();
}
function placeFrom(r) {
  return {
    key: r.osm_type + ':' + r.osm_id,
    name: r.name || r.display_name.split(',')[0],
    label: r.display_name,
    type: r.addresstype || r.type,
    cc: (r.address?.country_code || '').toUpperCase(),
    en: (r.namedetails?.['name:en'] || r.namedetails?.name || r.name || '').replace(/^(greater|city of) /i, ''), // "Greater London", "City of Edinburgh"
    city: r.address?.city || r.address?.town || r.address?.village || r.address?.municipality || '',
    country: r.address?.country || '',
    center: [+r.lon, +r.lat],
    bbox: r.boundingbox ? [+r.boundingbox[2], +r.boundingbox[0], +r.boundingbox[3], +r.boundingbox[1]] : null,
    geom: areaGeom(r),
    isArea: !!(r.geojson && /Polygon/.test(r.geojson.type)),
  };
}

// ---------- stato ----------
let trips = [];
let selected = null;   // luogo cercato
let draft = null;      // trip in modifica
let draftOrig = null;
let openStops = new Set();
let newPhotos = [], removedPhotos = [];
const photoURL = new Map();
async function photoSrc(id) {
  if (photoURL.has(id)) return photoURL.get(id);
  const p = await DB.getPhoto(id);
  if (!p) return '';
  const u = URL.createObjectURL(p.blob); photoURL.set(id, u); return u;
}
async function fillPhotos(root) {
  for (const img of root.querySelectorAll('img[data-ph]')) img.src = await photoSrc(img.dataset.ph);
}

// ---------- mappa ----------
const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/dark',
  center: [12.5, 41.9], zoom: 2.2, minZoom: 1, maxZoom: 19,
  dragRotate: false, pitchWithRotate: false, touchPitch: false,
  attributionControl: { compact: true },
});
map.touchZoomRotate.disableRotation();
window.viaggiMap = map; // utile per il debug dalla console
map.keyboard.disableRotation();
map.on('error', e => { if (/style|fetch/i.test(String(e?.error?.message))) toast('Mappa non raggiungibile: controlla la connessione'); });

const EMPTY = { type: 'FeatureCollection', features: [] };
let mapReady = false;
map.on('load', () => {
  const style = map.getStyle();
  // etichette in italiano dove disponibili
  for (const l of style.layers) {
    const tf = l.layout && l.layout['text-field'];
    if (l.type === 'symbol' && tf && JSON.stringify(tf).includes('name'))
      map.setLayoutProperty(l.id, 'text-field', ['coalesce', ['get', 'name:it'], ['get', 'name:latin'], ['get', 'name']]);
  }
  const firstSym = style.layers.find(l => l.type === 'symbol')?.id;
  const vsrc = Object.keys(style.sources).find(k => style.sources[k].type === 'vector');
  // confini nazionali sempre ben visibili
  if (vsrc) map.addLayer({
    id: 'country-borders', type: 'line', source: vsrc, 'source-layer': 'boundary',
    filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['coalesce', ['get', 'maritime'], 0], 1]],
    paint: { 'line-color': '#c3ccda', 'line-opacity': .8, 'line-width': ['interpolate', ['linear'], ['zoom'], 1, .6, 5, 1.3, 10, 2.2] },
  }, firstSym);

  map.addSource('admin1', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'admin1-line', type: 'line', source: 'admin1', paint: { 'line-color': '#8fb4e8', 'line-width': ['interpolate', ['linear'], ['zoom'], 2, .6, 8, 1.6], 'line-dasharray': [3, 2], 'line-opacity': .9 } }, firstSym);
  map.addLayer({ id: 'admin1-label', type: 'symbol', source: 'admin1', layout: { 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 3, 10, 7, 13], 'text-max-width': 8 }, paint: { 'text-color': '#bcd3f5', 'text-halo-color': '#0e1116', 'text-halo-width': 1.4 } });

  map.addSource('sel', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'sel-fill', type: 'fill', source: 'sel', paint: { 'fill-color': '#4cc9f0', 'fill-opacity': .07 } }, firstSym);
  map.addLayer({ id: 'sel-line', type: 'line', source: 'sel', paint: { 'line-color': '#4cc9f0', 'line-width': 2.2 } }, firstSym);

  map.addSource('stops', { type: 'geojson', data: EMPTY });
  map.addSource('stopPts', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'stops-fill', type: 'fill', source: 'stops', paint: { 'fill-color': '#3ddc84', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10, .33, 14, .1] } }, firstSym);
  map.addLayer({ id: 'stops-line', type: 'line', source: 'stops', paint: { 'line-color': '#3ddc84', 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1, 12, 2.5] } }, firstSym);
  map.addLayer({ id: 'stops-dot', type: 'circle', source: 'stopPts', paint: { 'circle-color': '#3ddc84', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 4, 8, 6], 'circle-stroke-color': '#06210f', 'circle-stroke-width': 1.5, 'circle-opacity': ['interpolate', ['linear'], ['zoom'], 9, 1, 12, 0], 'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 9, 1, 12, 0] } });
  map.addLayer({ id: 'stops-label', type: 'symbol', source: 'stopPts', layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 2, 12, 10, 15], 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-allow-overlap': false }, paint: { 'text-color': '#7dffb5', 'text-halo-color': '#06140c', 'text-halo-width': 1.8 } });

  // città di residenza, in rosso e sopra le tappe: resta rossa anche se lì ci sono dei trip
  map.addSource('home', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'home-fill', type: 'fill', source: 'home', filter: ['==', ['get', 'k'], 'area'], paint: { 'fill-color': '#ff4d4f', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10, .33, 14, .1] } }, firstSym);
  map.addLayer({ id: 'home-line', type: 'line', source: 'home', filter: ['==', ['get', 'k'], 'area'], paint: { 'line-color': '#ff4d4f', 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1, 12, 2.5] } }, firstSym);
  map.addLayer({ id: 'home-dot', type: 'circle', source: 'home', filter: ['==', ['get', 'k'], 'pt'], paint: { 'circle-color': '#ff4d4f', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 4, 8, 6], 'circle-stroke-color': '#2a0607', 'circle-stroke-width': 1.5, 'circle-opacity': ['interpolate', ['linear'], ['zoom'], 9, 1, 12, 0], 'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 9, 1, 12, 0] } });
  map.addLayer({ id: 'home-label', type: 'symbol', source: 'home', filter: ['==', ['get', 'k'], 'pt'], layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 2, 12, 10, 15], 'text-offset': [0, 1.1], 'text-anchor': 'top' }, paint: { 'text-color': '#ff9a9b', 'text-halo-color': '#1a0506', 'text-halo-width': 1.8 } });

  // migliori ristoranti (stelline gialle) e miglior albergo (puntino arancione): solo a zoom da quartiere
  map.addImage('best-star', starImage(), { pixelRatio: 2 });
  map.addSource('pois', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'poi-hotel', type: 'circle', source: 'pois', minzoom: 14, filter: ['==', ['get', 'k'], 'lodgings'], paint: { 'circle-color': '#ff8c1a', 'circle-radius': 8, 'circle-stroke-color': '#2a1400', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'poi-rest', type: 'symbol', source: 'pois', minzoom: 14, filter: ['==', ['get', 'k'], 'restaurants'], layout: { 'icon-image': 'best-star', 'icon-allow-overlap': true, 'icon-size': 1 } });
  // attrazioni da visitare del viaggio aperto per ultimo, viola come nella torta
  map.addSource('sights', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'sights-dot', type: 'circle', source: 'sights', minzoom: 8, paint: { 'circle-color': SLICE.attrazioni, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 5, 13, 8], 'circle-stroke-color': '#efeaff', 'circle-stroke-width': 1.5 } });
  map.addLayer({ id: 'sights-label', type: 'symbol', source: 'sights', minzoom: 11, layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-max-width': 9 }, paint: { 'text-color': '#d3c9ff', 'text-halo-color': '#130c26', 'text-halo-width': 1.8 } });
  for (const id of ['stops-fill', 'stops-dot', 'stops-label', 'poi-rest', 'poi-hotel', 'sights-dot', 'sights-label']) {
    map.on('mouseenter', id, () => map.getCanvas().style.cursor = 'pointer');
    map.on('mouseleave', id, () => map.getCanvas().style.cursor = '');
  }
  mapReady = true;
  renderMapTrips(); renderHome(); drawSights();
});

function starImage() {
  const c = document.createElement('canvas'); c.width = c.height = 52;
  const g = c.getContext('2d'); g.beginPath();
  for (let i = 0; i < 10; i++) { const r = i % 2 ? 10 : 23, a = -Math.PI / 2 + i * Math.PI / 5; g.lineTo(26 + r * Math.cos(a), 27 + r * Math.sin(a)); }
  g.closePath(); g.fillStyle = '#ffc93c'; g.fill(); g.lineWidth = 3; g.strokeStyle = '#3a2a00'; g.stroke();
  return g.getImageData(0, 0, 52, 52);
}
let popup;
function showPin(p, at, offset = 14) {
  const box = document.createElement('div'), put = (tag, text, cls = '') => { const x = document.createElement(tag); x.textContent = text; x.className = cls; box.append(x); return x; };
  put('b', p.name);
  const info = { sight: p.cost, restaurants: `Ristorante · ${dec(p.total, 2)}/5 stelle`, lodgings: `${p.kind} · ${dec(p.total, 2)}/10`, shops: p.sells }[p.k];
  if (info) put('div', info + (p.many ? ' (media)' : ''), 'pv');
  if (p.address) put('small', p.address);
  if (p.k === 'sight') Object.assign(put('a', 'Apri in Google Maps'), { href: p.link, target: '_blank', rel: 'noopener noreferrer' });
  popup?.remove(); popup = new maplibregl.Popup({ offset, closeButton: false, maxWidth: '260px' }).setLngLat(at).setDOMContent(box).addTo(map);
}
map.on('click', e => {
  const poi = map.queryRenderedFeatures(e.point, { layers: ['sights-dot', 'sights-label', 'poi-rest', 'poi-hotel'].filter(l => map.getLayer(l)) })[0];
  if (poi) return showPin(poi.properties, poi.geometry.coordinates);
  const hit = stopsAt(e.point);
  if (!hit.length) { if (!$('#sheet').hidden && selected === null) closeSheet(); return; }
  hit.length > 1 ? chooseStop(hit) : openStop(hit[0].key);
});
// la tappa toccata: prima puntino e nome, poi l'area; se se ne sovrappongono più d'una vince la più piccola.
// Solo quando sotto il dito ci sono i puntini di più tappe, perché la mappa è troppo lontana, si restituiscono tutte
function stopsAt(p) {
  const z = map.getZoom(), at = (geo, layer) => map.getLayer(layer) ? map.queryRenderedFeatures(geo, { layers: [layer] }).map(f => f.properties) : [];
  const smallest = list => [...new Map(list.map(x => [x.key, x])).values()].sort((a, b) => a.area - b.area);
  const label = at(p, 'stops-label');
  let dots = z < 11 ? at(p, 'stops-dot') : []; // da vicino i puntini non si vedono più
  if (z < 11 && !dots.length && !label.length) dots = at([[p.x - 8, p.y - 8], [p.x + 8, p.y + 8]], 'stops-dot');
  if (smallest(dots).length > 1) return smallest([...dots, ...label]);
  const named = smallest([...dots, ...label]);
  return (named.length ? named : z < 13 ? smallest(at(p, 'stops-fill')) : []).slice(0, 1);
}

function renderMapTrips() {
  if (!mapReady) return;
  const gs = STOPS.groups(trips), polys = [], pts = [];
  for (const { key, s } of gs) {
    const properties = { name: s.name, key, area: ringsOf(s.geom).reduce((a, p) => a + ringArea(p[0]), 0) };
    polys.push({ type: 'Feature', geometry: s.geom, properties });
    pts.push({ type: 'Feature', geometry: { type: 'Point', coordinates: s.center }, properties });
  }
  map.getSource('stops').setData({ type: 'FeatureCollection', features: polys });
  map.getSource('pois').setData({ type: 'FeatureCollection', features: gs.flatMap(bestPois) });
  map.getSource('stopPts').setData({ type: 'FeatureCollection', features: pts });
}

// le attrazioni restano sulla mappa finché non si apre un altro viaggio
let shown = '';
function drawSights() {
  if (!mapReady) return;
  const list = seenIn(trips.find(t => t.id === shown)?.plan).filter(x => x.s.c);
  map.getSource('sights').setData({ type: 'FeatureCollection', features: list.map(({ s, to }) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: s.c }, properties: { k: 'sight', name: s.n, address: s.addr || '', link: SIGHTS.mapsLink(s, to), cost: ticketText(s) } })) });
}
const ticketText = s => s.price == null ? 'Prezzo del biglietto non trovato' : s.src === 'compreso' ? `Compreso nel biglietto di ${s.who}` : s.price ? `Biglietto ${cents(s.price)}` : 'Ingresso gratis';
function fitSights(t) {
  const at = seenIn(t.plan).map(x => x.s.c).filter(Boolean), lon = at.map(c => c[0]), lat = at.map(c => c[1]);
  map.fitBounds([[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]], { padding: { top: 100, bottom: 70, left: 60, right: 60 }, duration: 1400, maxZoom: 15.5 });
}
// indirizzo e posizione delle attrazioni di un viaggio salvato: si cercano la prima volta che si apre, una alla volta, e restano nel viaggio
const seeking = new Set();
async function findSights(id) {
  const now = sid => { const t = trips.find(x => x.id === id), x = seenIn(t?.plan).find(x => x.s.id === sid); return x && { t, ...x }; }; // il viaggio può cambiare mentre si cerca
  const left = () => seenIn(trips.find(x => x.id === id)?.plan).filter(x => x.s.addr == null).map(x => x.s.id);
  if (seeking.has(id) || !left().length) return;
  seeking.add(id);
  let bad = 0;
  for (let again = 0; again < 2 && bad < 3; again++) for (const sid of left()) {
    const a = now(sid); if (!a || bad > 2) continue; // tre rifiuti di fila: si riprova alla prossima apertura
    try {
      const found = await SIGHTS.locate(a.s, a.to, nominatim), put = t => { t.plan = PLAN.upgrade(t.plan); return seenIn(t.plan).filter(x => x.s.id === sid).map(x => Object.assign(x.s, found)); }; bad = 0;
      DB.patchTrip(id, put).catch(() => {}); const t = trips.find(x => x.id === id); // si salva a parte: intanto il viaggio può essere stato modificato
      if (t) { for (const s of put(t)) drawPlace(s, t); if (shown === id) drawSights(); }
    } catch { bad++; }
  }
  seeking.delete(id);
  for (const sid of left()) { const a = now(sid); drawPlace(a.s, a.t); }
}

function renderHome() {
  if (!mapReady) return;
  const h = home(), of = (k, geometry) => ({ type: 'Feature', geometry, properties: { k, name: h.name } });
  map.getSource('home').setData(h ? { type: 'FeatureCollection', features: [of('area', h.geom), of('pt', { type: 'Point', coordinates: h.center })] } : EMPTY);
}

// per ogni tappa (tutti i trip insieme): 5 ristoranti e 1 albergo col totale più alto, solo se "ci ritornerei?" > 0;
// a parità di voto vince il trip più recente
const bestPois = g => [['restaurants', 5], ['lodgings', 1]].flatMap(([k, n]) => STOPS.items(g, k).filter(x => x.loc && x.cats.torno > 0).slice(0, n)
  .map(x => ({ type: 'Feature', geometry: { type: 'Point', coordinates: x.loc }, properties: pinOf(k, x) })));
const pinOf = (k, x) => ({ k, name: x.name || 'Senza nome', total: x.cats ? total(k, x) : 0, kind: x.kind || '', sells: x.sells || '', address: x.address, many: !!x.cats && x.all.length > 1 });
const admin1Cache = {};
async function showAdmin1(cc) {
  if (!mapReady) return;
  if (!cc) { map.getSource('admin1').setData(EMPTY); return; }
  try {
    if (!admin1Cache[cc]) {
      const r = await fetch(`data/admin1/${cc}.json`);
      admin1Cache[cc] = r.ok ? await r.json() : EMPTY;
    }
    map.getSource('admin1').setData(admin1Cache[cc]);
  } catch { map.getSource('admin1').setData(EMPTY); }
}

function fitPlace(p) {
  const pad = { top: 90, bottom: Math.min(innerHeight * .45, 320), left: 30, right: 30 };
  if (p.isArea) {
    const b = mainBbox(p.geom) || p.bbox;
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: pad, duration: 1600, maxZoom: 16 });
  } else {
    const z = { city: 11, town: 12, village: 13, suburb: 14 }[p.type] || 16;
    map.flyTo({ center: p.center, zoom: z, padding: pad, duration: 1600 });
  }
}

// ---------- ricerca principale ----------
const q = $('#q');
q.addEventListener('input', () => $('#clearBtn').hidden = !q.value);
$('#clearBtn').onclick = () => { q.value = ''; $('#clearBtn').hidden = true; clearSelection(); q.focus(); };
$('#searchForm').addEventListener('submit', async e => {
  e.preventDefault();
  const text = q.value.trim();
  if (!text) { q.focus(); return; }
  q.blur();
  openSheet('<div class="loading">Cerco…</div>');
  try {
    const res = await nominatim({ q: text });
    if (!res.length) { openSheet(`<p>Nessun risultato per <b>${esc(text)}</b>.</p>`); return; }
    if (res.length === 1) { selectPlace(placeFrom(res[0])); return; }
    openSheet(`<p class="sub">Risultati per “${esc(text)}”</p>` + res.map((r, i) =>
      `<button class="res" data-i="${i}"><b>${esc(r.name || r.display_name.split(',')[0])}</b><small>${esc(typeLabel(r))} · ${esc(r.display_name)}</small></button>`).join(''));
    $('#sheetBody').onclick = ev => { const b = ev.target.closest('.res'); if (b) selectPlace(placeFrom(res[+b.dataset.i])); };
  } catch (err) { openSheet(`<p>La ricerca non ha funzionato: ${esc(err.message)}. Riprova tra un attimo.</p>`); }
});

function selectPlace(p) {
  selected = p;
  q.value = p.name; $('#clearBtn').hidden = false;
  if (mapReady) map.getSource('sel').setData(p.isArea ? { type: 'Feature', geometry: p.geom, properties: {} } : EMPTY);
  showAdmin1(p.type === 'country' ? p.cc : null);
  fitPlace(p);
  renderPlaceSheet();
}
function clearSelection() {
  selected = null;
  if (mapReady) { map.getSource('sel').setData(EMPTY); showAdmin1(null); }
  closeSheet();
}
function tripsAtPlace(p) { return trips.filter(t => t.place.key === p.key || t.stops.some(s => STOPS.same(s, p))); }
function tripItem(t) {
  const info = [t.plan ? `Budget ${eur(PLAN.budget(t.plan).total)}` : '', t.stops.length || !t.plan ? `${t.stops.length} ${t.stops.length === 1 ? 'tappa' : 'tappe'}` : ''].filter(Boolean).join(' · ');
  return `<button class="tripItem" data-trip="${esc(t.id)}"><span><b>${esc(t.title)}</b><small>${esc(fmtRange(t.start, t.end))} · ${esc(info)}</small></span><span class="dot${t.plan && t.stops.every(s => s.planned && bare(s)) ? ' plan' : ''}"></span></button>`; // viola finché è solo pianificato
}
function renderPlaceSheet() {
  const p = selected, here = tripsAtPlace(p);
  openSheet(`<h2>${esc(p.name)}</h2><p class="sub">${esc(typeName(p.type, p.cc) || p.type || '')}${p.label ? ' · ' + esc(p.label) : ''}</p>
    <button class="btn wide" id="addTrip">+ Aggiungi trip</button>
    <button class="btn plan wide" id="planTrip">Pianifica trip</button>
    ${here.length ? `<h3>I tuoi trip qui</h3>${here.map(tripItem).join('')}` : ''}`);
  $('#addTrip').onclick = () => openEditor(null, p);
  $('#planTrip').onclick = () => startPlan(p);
  $('#sheetBody').onclick = ev => { const b = ev.target.closest('[data-trip]'); if (b) openViewer(b.dataset.trip); };
}

// ---------- scheda della tappa: tutto quello che c'è lì, da tutti i trip ----------
function chooseStop(list) {
  selected = null;
  openSheet(`<h2>Quale tappa?</h2><p class="sub">Qui ce ne sono ${list.length} molto vicine: scegline una, oppure ingrandisci la mappa.</p>${[...list].sort((a, b) => a.name.localeCompare(b.name, 'it')).map(p => `<button class="tripItem" data-stopkey="${esc(p.key)}"><b>${esc(p.name)}</b><span class="dot"></span></button>`).join('')}`);
  $('#sheetBody').onclick = e => { const b = e.target.closest('[data-stopkey]'); if (b) openStop(b.dataset.stopkey); };
}
const voteHTML = (k, r, ast = '') => k === 'places' || (k === 'shops' && !r.sells) ? '' : `<div class="votes">${k === 'restaurants' ? starsHTML(total(k, r)) : k === 'lodgings' ? `<span class="badge">${dec(total(k, r), 2)}/10</span><small>${esc(r.kind)}</small>` : `<span>${esc(r.sells)}</span>`}${ast}</div>`;
const moreHTML = (k, r) => CATS[k] ? catsViewHTML(k, r) : r.photos?.length ? `<div class="photos">${r.photos.map(ph => `<div class="ph"><img data-ph="${esc(ph)}" data-zoom alt=""></div>`).join('')}</div>` : '';
function openStop(key) {
  const g = STOPS.groups(trips).find(x => x.key === key); if (!g) return;
  closeSheet();
  const from = [...new Set(g.all.map(x => x.t))].sort((a, b) => (b.start || '').localeCompare(a.start || '')), rows = [];
  const row = (k, x) => {
    const i = rows.push({ k, x }) - 1, name = esc(x.name || 'Senza nome'), t = x.all[0].t, titles = [...new Set(x.all.map(o => o.t))].map(t => t.title).join(', '), many = x.all.length > 1;
    const ast = many ? `<button class="ast" data-ast="${i}" aria-expanded="false" aria-label="Vedi le singole schede di ${name}">*</button>` : '';
    return `<div class="stopRow"${x.loc ? ` data-row="${i}"` : ''}>
      <div class="votes">${x.loc ? `<button class="toMap">${name}</button>` : `<b>${name}</b>`}${CATS[k] ? '' : ast}</div>
      ${voteHTML(k, x, CATS[k] ? ast : '')}
      ${x.loc || x.address ? `<small class="addr2">${esc(x.address || 'Mostra sulla mappa')}</small>` : ''}
      <small>${x.all.every(o => o.t === t) ? `${esc(t.title)} · ${esc(fmtRange(t.start, t.end))}` : `In più trip: ${esc(titles)}`}</small>
      ${many && CATS[k] ? '' : moreHTML(k, x)}
      ${many ? `<div data-solo="${i}" hidden>${x.all.map(({ t, r }) => `<div class="item"><b>${esc(t.title)}</b><small>${esc(fmtRange(t.start, t.end))}</small>${voteHTML(k, r)}${r.address ? `<small class="addr2">${esc(r.address)}</small>` : ''}${moreHTML(k, r)}</div>`).join('')}</div>` : ''}</div>`;
  };
  const body = [['restaurants', 'Ristoranti'], ['lodgings', 'Dove ho dormito'], ['shops', 'Negozi interessanti'], ['places', 'Luoghi da visitare']].map(([k, title]) => {
    const list = STOPS.items(g, k);
    return list.length ? `<details class="card" open><summary>${title} <span class="count">${list.length}</span><span class="chev">›</span></summary>${list.map(x => row(k, x)).join('')}</details>` : '';
  }).join('');
  openPage(`
    <div class="bar"><button class="iconBtn" id="stClose">Chiudi</button><span class="t">${esc(g.s.name)}</span><span style="width:44px"></span></div>
    <h2 style="margin-top:14px">${esc(g.s.name)}</h2>
    <p class="sub">${from.length > 1 ? `In ${from.length} trip: ${esc(from.map(t => t.title).join(', '))}` : `Nel trip ${esc(from[0].title)} · ${esc(fmtRange(from[0].start, from[0].end))}`}</p>
    ${rows.some(({ x }) => x.all.length > 1) ? '<p class="note"><b class="astKey">*</b> Posto presente più volte, con il voto medio: tocca l’asterisco per vedere le singole schede.</p>' : ''}
    ${body || '<p class="empty">Qui non hai ancora aggiunto niente. Per farlo apri il trip dal menu e tocca Modifica.</p>'}
  `);
  fillPhotos($('#pageBody'));
  $('#stClose').onclick = closePage;
  $('#pageBody').onclick = e => {
    const img = e.target.closest('img[data-zoom]');
    if (img) { $('#lightbox img').src = img.src; $('#lightbox').hidden = false; return; }
    const ast = e.target.closest('[data-ast]');
    if (ast) { const box = $(`[data-solo="${ast.dataset.ast}"]`); box.hidden = !box.hidden; ast.setAttribute('aria-expanded', !box.hidden); return; }
    const r = !e.target.closest('[data-solo]') && e.target.closest('[data-row]');
    if (!r) return;
    const { k, x } = rows[+r.dataset.row];
    closePage(); map.flyTo({ center: x.loc, zoom: Math.max(map.getZoom(), 16.5), duration: 1400 }); showPin(pinOf(k, x), x.loc, 8);
  };
}

// ---------- pannelli ----------
function openSheet(html) { $('#sheetBody').innerHTML = html; $('#sheetBody').onclick = null; $('#sheet').hidden = false; $('#sheet').scrollTop = 0; }
function closeSheet() { $('#sheet').hidden = true; }
function openPage(html) { $('#pageBody').onclick = $('#pageBody').onchange = null; $('#pageBody').innerHTML = html; $('#page').hidden = false; $('#page').scrollTop = 0; }
function closePage() { $('#page').hidden = true; $('#pageBody').innerHTML = ''; }

// ---------- stelle (solo visualizzazione) ----------
// la parte gialla è un riquadro che taglia la stella: una sfumatura con un id sparisce quando il primo esempio nella pagina è nascosto
const STAR_D = 'M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5l-5.9 3.1 1.2-6.5L2.5 9.5l6.6-.9z';
const STAR = f => { const w = 2.5 + 19 * f; return `<svg viewBox="0 0 24 24"><path fill="#3a4352" d="${STAR_D}"/>${f ? `<svg width="${w}" height="24" viewBox="0 0 ${w} 24"><path fill="#ffc93c" d="${STAR_D}"/></svg>` : ''}</svg>`; };
const num = v => String(v).replace('.', ',');
function starsHTML(v) {
  let h = '<span class="stars ro">';
  for (let i = 1; i <= 5; i++) { const f = Math.min(1, Math.max(0, v - i + 1)); h += `<span class="s">${STAR(f)}</span>`; }
  return h + `</span><span class="starVal">${dec(v, 2)}/5</span>`;
}

// ---------- voti a categorie ----------
// Ristoranti: 5 categorie da 0 / ½ / 1 stella (totale 0–5). Alberghi: 5 categorie da 0 / 1 / 2 punti (totale 0–10).
const CATS = {
  restaurants: { steps: [0, .5, 1], list: [['pos', 'Posizione'], ['menu', 'Menù'], ['amb', 'Ambiente'], ['conto', 'Conto'], ['torno', 'Ci ritornerei?']] },
  lodgings: { steps: [0, 1, 2], list: [['pos', 'Posizione'], ['camera', 'Camera'], ['amb', 'Ambiente'], ['costo', 'Costo'], ['torno', 'Ci ritornerei?']] },
};
const blankCats = k => Object.fromEntries(CATS[k].list.map(([c]) => [c, 0]));
const total = (k, r) => CATS[k].list.reduce((a, [c]) => a + (r.cats?.[c] || 0), 0);
// i voti dati con la versione precedente (stars/score) non si convertono: si ripartono da zero con le categorie
function upgradeTrip(t) {
  t.transports = t.transports || [];
  if (t.plan) t.plan = PLAN.upgrade(t.plan);
  for (const s of t.stops) {
    for (const k of ['restaurants', 'lodgings']) for (const r of s[k]) if (!r.cats) r.cats = blankCats(k);
    for (const k of ['restaurants', 'lodgings', 'shops', 'places']) for (const r of s[k]) { if (r.address == null) r.address = ''; if (r.loc === undefined) r.loc = null; }
  }
  return t;
}
function catsEditHTML(k, r, path) {
  const c = CATS[k];
  return `<div class="cats">${c.list.map(([id, label]) => `<div class="cat"><span>${label}</span><span class="seg">${c.steps.map(v =>
    `<button type="button" class="${(r.cats[id] || 0) === v ? 'on' : ''}" data-cat="${id}" data-val="${v}" ${path}>${v === .5 ? '½' : v}</button>`).join('')}</span></div>`).join('')}</div>`;
}
function catsViewHTML(k, r) {
  const c = CATS[k];
  return `<div class="catsView">${c.list.map(([id, label]) => `<span>${label} <b>${num(r.cats?.[id] || 0)}</b></span>`).join('')}</div>`;
}

// ---------- editor trip ----------
function blankStop(r) {
  const p = placeFrom(r);
  return { id: uid(), key: p.key, name: p.name, type: p.type, cc: p.cc, center: p.center, geom: p.geom, restaurants: [], lodgings: [], shops: [], places: [] };
}
function openEditor(tripId, place) {
  closeSheet();
  const t = tripId && trips.find(x => x.id === tripId);
  draftOrig = t || null;
  draft = t ? upgradeTrip(clone(t)) : { id: uid(), title: place.name, place: { key: place.key, name: place.name, type: place.type, cc: place.cc, bbox: place.bbox, center: place.center }, start: '', end: '', stops: [], transports: [], created: Date.now() };
  newPhotos = []; removedPhotos = []; addrResults = {}; poiUI.clear();
  openStops = new Set(draft.stops.map(s => s.id));
  renderEditor();
}
function renderEditor() {
  const d = draft;
  openPage(`
  <div class="bar"><button class="iconBtn" id="edCancel">Annulla</button><span class="t">${draftOrig ? 'Modifica trip' : 'Nuovo trip'}</span><button class="iconBtn" id="edSave">Salva</button></div>
  <label class="f" for="edTitle">Nome del trip</label>
  <input class="in" id="edTitle" value="${esc(d.title)}">
  <p class="sub" style="margin-top:6px">Luogo: ${esc(d.place.name)}</p>
  <div class="two">
    <div><label class="f" for="edStart">Dal</label><input class="in" type="date" id="edStart" value="${esc(d.start)}"></div>
    <div><label class="f" for="edEnd">Al</label><input class="in" type="date" id="edEnd" value="${esc(d.end)}"></div>
  </div>
  <div class="sec"><h4>Trasporti<button data-addtr="1">+ Trasporto</button></h4>
  ${d.transports.map((tr, j) => `<div class="item"><button class="x" data-deltr="${j}" aria-label="Rimuovi">&times;</button>
    <input class="in" data-tr="${j}" data-f="type" value="${esc(tr.type)}" placeholder="Tipo (es. metro, Bolt, volo interno)">
    <input class="in" data-tr="${j}" data-f="note" value="${esc(tr.note)}" placeholder="Nota (facoltativa)">
    <div class="cat"><span>Voto</span><span class="seg">${[1, 2, 3, 4, 5].map(v => `<button type="button" class="${tr.score === v ? 'on' : ''}" data-trscore="${v}" data-tr="${j}">${v}</button>`).join('')}</span></div></div>`).join('') || '<p class="empty">Nessuno</p>'}</div>
  <h3>Tappe</h3>
  <div class="stopSearch"><input class="in" id="stopQ" placeholder="Cerca una tappa in tutto il mondo" enterkeyhint="search"><button class="ghost" id="stopGo">Cerca</button></div>
  <div id="stopRes"></div>
  ${d.stops.some(s => s.key === d.place.key) ? '' : `<button class="ghost wide" id="stopSelf" style="margin-top:8px">Aggiungi ${esc(d.place.name)} come tappa</button>`}
  <div id="stops">${d.stops.map((s, i) => stopEditorHTML(s, i)).join('') || '<p class="empty">Nessuna tappa ancora: cercane una qui sopra.</p>'}</div>
  ${draftOrig ? '<button class="danger wide" id="edDelete" style="margin-top:24px">Elimina trip</button>' : ''}
  `);
  fillPhotos($('#pageBody'));
}
let addrResults = {};
function addrHTML(k, r, i, j) {
  const p = `data-s="${i}" data-k="${k}" data-i="${j}"`;
  const res = addrResults[r.id];
  return `<div class="addr"><input class="in" ${p} data-f="address" value="${esc(r.address)}" placeholder="Indirizzo"><button type="button" class="ghost" data-findaddr="1" ${p}>Trova</button></div>
  ${r.loc ? `<p class="locOk"><span class="dot"></span>Posizione salvata sulla mappa <button type="button" class="linkBtn" data-clearloc="1" ${p}>togli</button></p>` : ''}
  ${res ? (res.length ? res.map((x, n) => `<button type="button" class="res" data-pickaddr="${n}" ${p}><small>${esc(x.display_name)}</small></button>`).join('') : '<p class="empty">Indirizzo non trovato: prova a scriverlo in modo diverso.</p>') : ''}`;
}
function stopEditorHTML(s, i) {
  const sec = (k, title, addLabel, body) => `<div class="sec"><h4>${title}<button data-add="${k}" data-s="${i}">+ ${addLabel}</button></h4>${body || '<p class="empty">Nessuno</p>'}</div>`;
  const f = (k, j, field, val, ph) => `<input class="in" data-s="${i}" data-k="${k}" data-i="${j}" data-f="${field}" value="${esc(val)}" placeholder="${ph}">`;
  const x = (k, j) => `<button class="x" data-del="${k}" data-s="${i}" data-i="${j}" aria-label="Rimuovi">&times;</button>`;
  const path = (k, j) => `data-s="${i}" data-k="${k}" data-i="${j}"`;
  return `<details class="card" data-stop="${esc(s.id)}" ${openStops.has(s.id) ? 'open' : ''}>
  <summary><span class="dot"></span>${esc(s.name)}<span class="chev">›</span></summary>
  ${sec('restaurants', 'Ristoranti', 'Ristorante', s.restaurants.map((r, j) => `<div class="item">${x('restaurants', j)}${f('restaurants', j, 'name', r.name, 'Nome del ristorante')}${addrHTML('restaurants', r, i, j)}
     ${catsEditHTML('restaurants', r, path('restaurants', j))}<div class="tot">${starsHTML(total('restaurants', r))}</div></div>`).join(''))}
  ${sec('lodgings', 'Dove ho dormito', 'Alloggio', s.lodgings.map((r, j) => `<div class="item">${x('lodgings', j)}${f('lodgings', j, 'name', r.name, 'Nome della struttura')}
     <select class="in" data-s="${i}" data-k="lodgings" data-i="${j}" data-f="kind">${LODGING.map(o => `<option ${o === r.kind ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>${addrHTML('lodgings', r, i, j)}
     ${catsEditHTML('lodgings', r, path('lodgings', j))}<div class="tot">Totale <span class="badge">${total('lodgings', r)}/10</span></div></div>`).join(''))}
  ${sec('shops', 'Negozi interessanti', 'Negozio', s.shops.map((r, j) => `<div class="item">${x('shops', j)}${f('shops', j, 'name', r.name, 'Nome del negozio')}${f('shops', j, 'sells', r.sells, 'Cosa vende')}${addrHTML('shops', r, i, j)}</div>`).join(''))}
  ${sec('places', 'Luoghi da visitare', 'Luogo', poiHTML(s, i) + s.places.map((r, j) => `<div class="item">${x('places', j)}${f('places', j, 'name', r.name, 'Nome del luogo')}${addrHTML('places', r, i, j)}
     <div class="photos">${r.photos.map((ph, n) => `<div class="ph"><img data-ph="${esc(ph)}" alt=""><button class="x" data-delph="${n}" data-s="${i}" data-i="${j}" aria-label="Rimuovi foto">&times;</button></div>`).join('')}
     <label class="addPh">+ Foto<input type="file" accept="image/*" multiple data-s="${i}" data-i="${j}"></label></div></div>`).join(''))}
  <button class="ghost wide" data-delstop="${i}" style="margin-top:12px">Rimuovi tappa</button>
  </details>`;
}
// ---------- luoghi da visitare: ricerca nell'elenco della tappa ----------
// stopId -> { q: testo, st: 'load' | 'ok' | 'err' | 'big', ix: indice, osm: null | 'load' | 'err' | risultati, osmQ }
const poiUI = new Map();
const poiOf = s => { let u = poiUI.get(s.id); if (!u) poiUI.set(s.id, u = { q: '', st: '', ix: null, osm: null, res: [] }); return u; };
function poiHTML(s, i) {
  return `<div class="poi"><input class="in" type="search" data-poiq="${i}" value="${esc(poiOf(s).q)}" placeholder="Cerca un luogo in ${esc(s.name)}" aria-label="Cerca un luogo da visitare in ${esc(s.name)}" enterkeyhint="search" autocomplete="off" autocorrect="off" spellcheck="false">
    <div data-poires="${esc(s.id)}" aria-live="polite">${poiResHTML(s, i)}</div></div>`;
}
function poiResHTML(s, i) {
  const u = poiOf(s), q = u.q.trim();
  if (q.length < 2) return u.st === 'load' ? `<p class="empty">Scarico i luoghi di ${esc(s.name)}…</p>` : '';
  const row = (r, n, from) => `<button type="button" class="res" data-poipick="${n}" data-from="${from}" data-s="${i}"><b>${esc(r.n)}</b><small>${esc(r.d)}${r.alt ? ' · ' + esc(r.alt) : ''}${s.places.some(p => p.src && p.src === r.id) ? ' · già aggiunto' : ''}</small></button>`;
  let h = '';
  if (u.st === 'load') h += `<p class="empty">Scarico i luoghi di ${esc(s.name)}: serve solo la prima volta…</p>`;
  else if (u.st === 'err') h += `<p class="empty">L’elenco dei luoghi non è raggiungibile adesso: ${u.wait ? `riprovo da solo tra ${u.wait < 1e5 ? 'un minuto' : u.wait / 6e4 + ' minuti'}` : 'riprova più tardi'}. Intanto puoi cercare su OpenStreetMap.</p>`;
  else if (u.st === 'big') h += `<p class="empty">${esc(s.name)} è troppo grande per i suggerimenti: aggiungi come tappa una città, oppure cerca su OpenStreetMap.</p>`;
  else if (u.st === 'ok') {
    u.res = POI.search(u.ix, q);
    h += u.res.map((r, n) => row(r, n, 'wd')).join('') || `<p class="empty">Nessun luogo trovato per “${esc(q)}”.</p>`;
  }
  if (u.osm === 'load') h += '<p class="empty">Cerco su OpenStreetMap…</p>';
  else if (u.osm === 'err') h += '<p class="empty">OpenStreetMap non risponde, riprova tra un attimo.</p>';
  else if (u.osm) h += `<p class="poiSrc">Da © OpenStreetMap</p>` + (u.osm.map((r, n) => row(r, n, 'osm')).join('') || '<p class="empty">Niente nemmeno su OpenStreetMap: con “+ Luogo” puoi scriverlo a mano.</p>');
  if (!u.osm || u.osm === 'err') h += `<button type="button" class="ghost wide" data-poiosm="${i}">Non c’è? Cerca su OpenStreetMap</button>`;
  return h;
}
function poiRefresh(s) {
  const box = document.querySelector(`[data-poires="${CSS.escape(s.id)}"]`), i = draft ? draft.stops.indexOf(s) : -1;
  if (box && i >= 0) box.innerHTML = poiResHTML(s, i);
}
async function poiLoad(s) {
  const u = poiOf(s);
  if (u.st === 'load' || u.st === 'ok' || u.st === 'big') return;
  if (u.st === 'err' && Date.now() - u.errAt < (u.wait || 15 * 60e3) - 1000) return; // il servizio chiede di non insistere
  u.st = 'load'; poiRefresh(s);
  try {
    const items = await POI.load(mainBbox(s.geom), s.cc || draft.place.cc);
    if (items) { u.ix = POI.buildIndex(items); u.st = 'ok'; } else u.st = 'big';
  } catch {
    // il servizio può chiedere di aspettare un minuto: si riprova da soli, sempre più di rado, finché il trip è aperto
    u.st = 'err'; u.errAt = Date.now(); u.tries = (u.tries || 0) + 1;
    u.wait = [65e3, 3 * 60e3, 15 * 60e3][u.tries - 1];
    if (u.wait) setTimeout(() => { if (draft && draft.stops.includes(s) && poiUI.get(s.id) === u) poiLoad(s); }, u.wait);
  }
  poiRefresh(s);
}
async function poiOsm(s) {
  const u = poiOf(s), text = u.q.trim(); if (!text) return;
  u.osm = 'load'; poiRefresh(s);
  const b = mainBbox(s.geom), m = .02;
  let out;
  try {
    let res = await nominatim({ q: text, limit: 6, polygon_geojson: 0, viewbox: `${b[0] - m},${b[3] + m},${b[2] + m},${b[1] - m}`, bounded: 1 });
    if (!res.length) res = await nominatim({ q: `${text}, ${s.name}`, limit: 6, polygon_geojson: 0 });
    out = res.map(r => ({ id: 'osm:' + r.osm_type + ':' + r.osm_id, n: r.name || r.display_name.split(',')[0], d: (TYPE_IT[r.type] || TYPE_IT[r.addresstype] ? (TYPE_IT[r.type] || TYPE_IT[r.addresstype]) + ' · ' : '') + r.display_name, c: [+r.lon, +r.lat], address: r.display_name }));
  } catch { out = 'err'; }
  if (u.q.trim() !== text) return; // nel frattempo il testo è cambiato
  u.osm = out; poiRefresh(s);
}
function poiPick(s, r) {
  if (s.places.some(p => p.src && p.src === r.id)) { toast('Questo luogo c’è già'); return; }
  s.places.push({ id: uid(), name: r.n, address: r.address || '', loc: r.c, photos: [], src: r.id });
  const u = poiOf(s); u.q = ''; u.osm = null;
  renderEditorKeepScroll();
  toast(`Luogo aggiunto: ${r.n}`);
}
$('#pageBody').addEventListener('focusin', e => {
  const i = e.target.dataset?.poiq;
  if (draft && i != null) poiLoad(draft.stops[+i]);
});

// eventi dell'editor (delegati)
$('#pageBody').addEventListener('input', e => {
  if (!draft) return;
  const el = e.target;
  if (el.dataset.poiq != null) {
    const s = draft.stops[+el.dataset.poiq], u = poiOf(s);
    u.q = el.value; u.osm = null;
    poiLoad(s); poiRefresh(s);
    return;
  }
  if (el.id === 'edTitle') draft.title = el.value;
  else if (el.id === 'edStart') draft.start = el.value;
  else if (el.id === 'edEnd') draft.end = el.value;
  else if (el.dataset.tr != null && el.dataset.f) draft.transports[+el.dataset.tr][el.dataset.f] = el.value;
  else if (el.dataset.f) {
    const item = draft.stops[+el.dataset.s][el.dataset.k][+el.dataset.i];
    item[el.dataset.f] = el.value;
    // indirizzo cambiato: la posizione va ritrovata, tranne quando arriva già dall'elenco dei luoghi
    if (el.dataset.f === 'address' && !item.src) item.loc = null;
  }
});
$('#pageBody').addEventListener('change', async e => {
  const el = e.target;
  if (!draft || el.type !== 'file' || !el.files.length) return;
  const place = draft.stops[+el.dataset.s].places[+el.dataset.i];
  toast('Carico le foto…');
  for (const file of el.files) {
    try {
      const blob = await compress(file);
      const id = uid();
      await DB.putPhoto({ id, blob });
      newPhotos.push(id); place.photos.push(id);
    } catch { toast('Una foto non è stata letta'); }
  }
  askPersist();
  renderEditorKeepScroll();
});
$('#pageBody').addEventListener('toggle', e => {
  const d = e.target.closest?.('details[data-stop]');
  if (d) d.open ? openStops.add(d.dataset.stop) : openStops.delete(d.dataset.stop);
}, true);
$('#pageBody').addEventListener('click', async e => {
  if (!draft) return;
  const t = e.target.closest('button'); if (!t) return;
  const ds = t.dataset;
  const item = () => draft.stops[+ds.s][ds.k][+ds.i];
  if (t.id === 'edCancel') return cancelEditor();
  if (t.id === 'edSave') return saveEditor();
  if (t.id === 'edDelete') return deleteTrip(draft.id);
  if (t.id === 'stopGo') return searchStop();
  if (t.id === 'stopSelf') return addStopFromPlace();
  if (ds.cat) { item().cats[ds.cat] = +ds.val; return renderEditorKeepScroll(); }
  if (ds.addtr) { draft.transports.push({ id: uid(), type: '', note: '', score: 0 }); return renderEditorKeepScroll(); }
  if (ds.deltr) { draft.transports.splice(+ds.deltr, 1); return renderEditorKeepScroll(); }
  if (ds.trscore) { draft.transports[+ds.tr].score = +ds.trscore; return renderEditorKeepScroll(); }
  if (ds.poiosm) return poiOsm(draft.stops[+ds.poiosm]);
  if (ds.poipick) { const s = draft.stops[+ds.s], u = poiOf(s); return poiPick(s, (ds.from === 'osm' ? u.osm : u.res)[+ds.poipick]); }
  if (ds.findaddr) return findAddress(draft.stops[+ds.s], item());
  if (ds.pickaddr) {
    const it = item(), r = addrResults[it.id][+ds.pickaddr];
    it.loc = [+r.lon, +r.lat]; if (!it.address.trim()) it.address = r.display_name;
    delete addrResults[it.id]; return renderEditorKeepScroll();
  }
  if (ds.clearloc) { item().loc = null; return renderEditorKeepScroll(); }
  if (ds.add) {
    const s = draft.stops[+ds.s], k = ds.add;
    const blank = { restaurants: { name: '', cats: blankCats('restaurants') }, lodgings: { name: '', kind: LODGING[0], cats: blankCats('lodgings') }, shops: { name: '', sells: '' }, places: { name: '', photos: [] } }[k];
    s[k].push({ id: uid(), address: '', loc: null, ...blank });
    return renderEditorKeepScroll();
  }
  if (ds.del) { draft.stops[+ds.s][ds.del].splice(+ds.i, 1); return renderEditorKeepScroll(); }
  if (ds.delph) {
    const pl = draft.stops[+ds.s].places[+ds.i];
    removedPhotos.push(...pl.photos.splice(+ds.delph, 1)); return renderEditorKeepScroll();
  }
  if (ds.delstop) {
    const s = draft.stops[+ds.delstop];
    if (await confirmDlg(`Rimuovere la tappa “${s.name}” con tutte le sue valutazioni?`, 'Rimuovi')) {
      s.places.forEach(p => removedPhotos.push(...p.photos));
      draft.stops.splice(+ds.delstop, 1); renderEditorKeepScroll();
    }
    return;
  }
  if (ds.stopres) {
    const r = stopResults[+ds.stopres];
    const s = blankStop(r);
    if (draft.stops.some(x => STOPS.same(x, s))) { toast('Questa tappa c’è già'); return; }
    draft.stops.push(s); openStops.add(s.id);
    stopResults = []; stopSeq++; renderEditorKeepScroll();
    toast(`Tappa aggiunta: ${s.name}`);
  }
});
$('#pageBody').addEventListener('keydown', e => { if (e.target.dataset?.poiq != null && e.key === 'Enter') { e.preventDefault(); e.target.blur(); return; } if (e.target.id === 'stopQ' && e.key === 'Enter') { e.preventDefault(); searchStop(); } });
function renderEditorKeepScroll() { const y = $('#page').scrollTop; renderEditor(); $('#page').scrollTop = y; }

// cerca l'indirizzo dentro la tappa (se non lo trova lì, prova aggiungendo il nome della tappa)
async function findAddress(stop, it) {
  const text = (it.address || it.name || '').trim();
  if (!text) { toast('Scrivi prima l’indirizzo o il nome'); return; }
  toast('Cerco l’indirizzo…');
  const b = mainBbox(stop.geom);
  try {
    let res = [];
    if (b) { const m = .02; res = await nominatim({ q: text, limit: 5, polygon_geojson: 0, viewbox: `${b[0] - m},${b[3] + m},${b[2] + m},${b[1] - m}`, bounded: 1 }); }
    if (!res.length) res = await nominatim({ q: `${text}, ${stop.name}`, limit: 5, polygon_geojson: 0 });
    addrResults[it.id] = res;
  } catch { toast('Ricerca non riuscita, riprova'); return; }
  renderEditorKeepScroll();
}

let stopResults = [], stopSeq = 0;
// in tutto il mondo: prima i risultati dentro il luogo del trip, poi gli altri
async function searchStop() {
  const text = $('#stopQ').value.trim(); if (!text) return;
  const me = ++stopSeq, d = draft, b = d.place.bbox, found = stopResults = [];
  const wait = msg => `<div class="loading">${msg}</div>`, out = () => me === stopSeq && d === draft ? $('#stopRes') : null; // null: intanto è partita un'altra ricerca o l'editor è chiuso
  out().innerHTML = wait('Cerco…');
  let failed = false;
  for (const where of [...(b ? [{ viewbox: `${b[0]},${b[3]},${b[2]},${b[1]}`, bounded: 1 }] : []), {}]) {
    const n = found.length;
    try { for (const r of await nominatim({ q: text, limit: 6, ...where })) if (!found.some(x => STOPS.same(placeFrom(x), placeFrom(r)))) found.push(r); } catch { failed = true; }
    const box = out(); if (!box) return;
    box.querySelector('.loading')?.remove(); // le righe già presenti restano dove sono: il dito potrebbe essere già lì
    const first = box.querySelector('.res') ? n : 0; // se intanto l'editor si è ridisegnato si rimettono tutte
    box.insertAdjacentHTML('beforeend', found.slice(first).map((r, i) => `<button class="res" data-stopres="${first + i}"><b>${esc(r.name || r.display_name.split(',')[0])}</b><small>${esc(typeLabel(r))} · ${esc(r.display_name)}</small></button>`).join('') + (where.bounded ? wait('Cerco anche nel resto del mondo…') : ''));
  }
  if (failed) out().insertAdjacentHTML('beforeend', `<p class="empty">La ricerca non ${found.length ? 'è completa' : 'ha funzionato'}: il servizio non risponde. Riprova tra un attimo.</p>`);
  else if (!found.length) out().innerHTML = `<p class="empty">Nessun risultato per “${esc(text)}”.</p>`;
}
async function addStopFromPlace() {
  // la tappa coincide con il luogo del trip: ricarico la sua forma
  const p = selected && selected.key === draft.place.key ? selected : null;
  let s;
  if (p) s = { id: uid(), key: p.key, name: p.name, type: p.type, cc: p.cc, center: p.center, geom: p.geom, restaurants: [], lodgings: [], shops: [], places: [] };
  else {
    const [type, id] = draft.place.key.split(':');
    const res = await nominatim({ q: draft.place.name, limit: 5 });
    const r = res.find(x => x.osm_type === type && String(x.osm_id) === id) || res[0];
    if (!r) { toast('Non trovo la forma del luogo'); return; }
    s = blankStop(r);
  }
  draft.stops.push(s); openStops.add(s.id); renderEditorKeepScroll();
}
async function cancelEditor() {
  for (const id of newPhotos) await DB.delPhoto(id);
  draft = null; closePage();
  if (draftOrig) openViewer(draftOrig.id);
  else if (selected) renderPlaceSheet();
}
async function saveEditor() {
  const d = draft;
  if (!d.title.trim()) { toast('Dai un nome al trip'); $('#edTitle').focus(); return; }
  if (d.start && d.end && d.end < d.start) { toast('La data di fine è prima di quella di inizio'); return; }
  d.title = d.title.trim(); d.updated = Date.now();
  await DB.putTrip(d);
  for (const id of removedPhotos) { await DB.delPhoto(id); photoURL.delete(id); }
  askPersist();
  await loadTrips();
  draft = null;
  toast('Trip salvato');
  openViewer(d.id);
}
async function deleteTrip(id) {
  const t = trips.find(x => x.id === id); if (!t) return;
  if (!await confirmDlg(`Eliminare il trip “${t.title}” con tutte le foto? Non si può annullare.`)) return;
  for (const s of t.stops) for (const p of s.places) for (const ph of p.photos) await DB.delPhoto(ph);
  for (const ph of newPhotos) await DB.delPhoto(ph);
  await DB.delTrip(id);
  draft = null; closePage(); await loadTrips(); toast('Trip eliminato');
}

// ---------- foto ----------
async function compress(file, max = 1600) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    src = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
  }
  const w = src.width, h = src.height, k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('foto')), 'image/jpeg', .8));
}
let persistAsked = false;
function askPersist() { if (!persistAsked && navigator.storage?.persist) { persistAsked = true; navigator.storage.persist().catch(() => {}); } }

// ---------- visualizzazione trip ----------
function openViewer(id) {
  const t = trips.find(x => x.id === id); if (!t) return;
  closeSheet();
  const stop = s => {
    const parts = [];
    const addr = r => r.address ? `<small>${esc(r.address)}</small>` : '';
    if (s.restaurants.length) parts.push(`<div class="sec"><h4>Ristoranti</h4>${s.restaurants.map(r => `<div class="vrow col"><div class="vtop"><span>${esc(r.name || 'Senza nome')}${addr(r)}</span><span class="nowrap">${starsHTML(total('restaurants', r))}</span></div>${catsViewHTML('restaurants', r)}</div>`).join('')}</div>`);
    if (s.lodgings.length) parts.push(`<div class="sec"><h4>Dove ho dormito</h4>${s.lodgings.map(r => `<div class="vrow col"><div class="vtop"><span>${esc(r.name || 'Senza nome')}<small>${esc(r.kind)}${r.address ? ' · ' + esc(r.address) : ''}</small></span><span class="badge">${total('lodgings', r)}/10</span></div>${catsViewHTML('lodgings', r)}</div>`).join('')}</div>`);
    if (s.shops.length) parts.push(`<div class="sec"><h4>Negozi interessanti</h4>${s.shops.map(r => `<div class="vrow"><span>${esc(r.name || 'Senza nome')}<small>${esc(r.sells)}</small>${addr(r)}</span></div>`).join('')}</div>`);
    if (s.places.length) parts.push(`<div class="sec"><h4>Luoghi da visitare</h4>${s.places.map(r => `<div style="margin:8px 0 14px"><b>${esc(r.name || 'Senza nome')}</b>${addr(r).replace('<small>', '<small style="display:block;color:var(--muted)">')}${r.photos.length ? `<div class="photos big">${r.photos.map(ph => `<div class="ph"><img data-ph="${esc(ph)}" data-zoom alt=""></div>`).join('')}</div>` : ''}</div>`).join('')}</div>`);
    return `<details class="card" open><summary><span class="dot"></span>${esc(s.name)}<span class="chev">›</span></summary>
      ${parts.join('') || '<p class="empty">Nessuna valutazione per questa tappa.</p>'}
      <button class="ghost wide" data-fly="${esc(s.id)}" style="margin-top:10px">Mostra sulla mappa</button></details>`;
  };
  openPage(`
    <div class="bar"><button class="iconBtn" id="vwClose">Chiudi</button><span class="t">${esc(t.title)}</span><button class="iconBtn" id="vwEdit">Modifica</button></div>
    <h2 style="margin-top:14px">${esc(t.title)}</h2>
    <p class="sub">${esc([fmtRange(t.start, t.end), t.plan?.stays.length > 1 ? '' : t.place.name].filter(Boolean).join(' · '))}</p>
    ${t.plan ? planCardHTML(t) : ''}
    ${t.transports.length ? `<div class="card"><h4 class="cardH">Trasporti</h4>${t.transports.map(tr => `<div class="vrow"><span>${esc(tr.type || 'Trasporto')}<small>${esc(tr.note)}</small></span><span class="badge">${tr.score ? tr.score + '/5' : '–'}</span></div>`).join('')}</div>` : ''}
    ${t.stops.map(stop).join('') || '<p class="empty">Nessuna tappa. Tocca Modifica per aggiungerne.</p>'}
  `);
  fillPhotos($('#pageBody'));
  shown = id; drawSights();
  if (t.plan) {
    bindPie();
    if (seenIn(t.plan).length) {
      findSights(id);
      $('#planMap').onclick = () => {
        const now = trips.find(x => x.id === id) || t;
        if (!seenIn(now.plan).some(x => x.s.c)) { toast(seeking.has(id) ? 'Sto ancora cercando le posizioni' : 'Non ho trovato la posizione di queste attrazioni'); return; }
        closePage(); fitSights(now);
      };
    }
    $('#planOpen').onclick = () => openPlanResult(t);
    $('#planAgain').onclick = () => renderPlanForm(formFrom(t));
  }
  $('#vwClose').onclick = closePage;
  $('#vwEdit').onclick = () => openEditor(t.id);
  $('#pageBody').onclick = e => {
    const fly = e.target.closest('[data-fly]');
    if (fly) { const s = t.stops.find(x => x.id === fly.dataset.fly); closePage(); const b = mainBbox(s.geom); if (b) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 80, duration: 1400, maxZoom: 16 }); return; }
    const img = e.target.closest('img[data-zoom]');
    if (img) { $('#lightbox img').src = img.src; $('#lightbox').hidden = false; }
  };
}
$('#lightbox').onclick = () => $('#lightbox').hidden = true;

// ---------- menu ----------
$('#menuBtn').onclick = openMenu;
function openMenu() {
  closeSheet();
  const list = [...trips].sort((a, b) => (b.start || '').localeCompare(a.start || ''));
  openPage(`
    <div class="bar"><button class="iconBtn" id="mnClose">Chiudi</button><span class="t">I miei trip</span><span style="width:44px"></span></div>
    ${list.map(tripItem).join('') || '<p class="empty" style="margin-top:16px">Ancora nessun trip. Cerca un luogo con la lente e tocca “Aggiungi trip”.</p>'}
    <h3>Impostazioni</h3>
    <button class="tripItem" id="mnPrefs"><span><b>Preferenze dell’Utente</b><small>${home() ? `Città di residenza: ${esc(home().name)}` : 'Città di residenza, valore del tempo, budget'}</small></span><span class="chev">›</span></button>
    <h3>Backup</h3>
    <p class="sub">Trip, foto e scelte di mezzi e alloggi sono salvati solo su questo dispositivo. Esporta un backup ogni tanto: se cancelli i dati del browser o cambi telefono, lo reimporti da qui.</p>
    <div class="row"><button class="ghost" id="exp">Esporta backup</button><label class="ghost" style="display:inline-grid;place-items:center;border-radius:14px;min-height:46px;padding:0 18px;font-weight:600;cursor:pointer">Importa backup<input type="file" id="imp" accept="application/json,.json" hidden></label></div>
  `);
  $('#mnClose').onclick = closePage;
  $('#mnPrefs').onclick = () => openPrefs(openMenu);
  $('#exp').onclick = exportBackup;
  $('#imp').onchange = e => importBackup(e.target.files[0]);
  $('#pageBody').onclick = e => {
    const b = e.target.closest('[data-trip]');
    if (b) { const t = trips.find(x => x.id === b.dataset.trip); flyToTrip(t); openViewer(t.id); }
  };
}
function flyToTrip(t) {
  const all = t.stops.map(s => mainBbox(s.geom)).filter(Boolean);
  if (!all.length) { if (t.place.center) map.flyTo({ center: t.place.center, zoom: 6 }); return; }
  const b = bboxOfCoords(all.map(x => [[x[0], x[1]], [x[2], x[3]]]));
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 80, duration: 0, maxZoom: 14 });
}
const blobToDataURL = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
async function exportBackup() {
  toast('Preparo il backup…');
  const photos = await DB.allPhotos();
  const data = { app: 'viaggi', version: 1, exported: new Date().toISOString(), trips: await DB.allTrips(), photos: [], scelte: await DB.allChoices().catch(() => []), settings: { casa: home(), preferenze: conf.get('preferenze', {}) } };
  for (const p of photos) data.photos.push({ id: p.id, data: await blobToDataURL(p.blob) });
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const now = new Date(), stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `viaggi-backup-${stamp}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function importBackup(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'viaggi' || !Array.isArray(data.trips)) throw new Error();
    for (const p of data.photos || []) { const blob = await (await fetch(p.data)).blob(); await DB.putPhoto({ id: p.id, blob }); }
    for (const t of data.trips) await DB.putTrip(t);
    for (const c of data.scelte || []) await DB.putChoice(c);
    for (const k of ['casa', 'preferenze']) if (data.settings?.[k]) conf.set(k, data.settings[k]);
    renderHome();
    await loadTrips(); openMenu(); toast(`Importati ${data.trips.length} trip`);
  } catch { toast('Questo file non è un backup valido'); }
}

// ---------- i miei viaggi: i pin dei Paesi visitati ----------
const DATA_V = 1; // alzare quando cambiano data/paesi.json, data/confini.json o data/pin
const pinFiles = new Map();
function pinFile(u) { // si legge una volta sola; se la rete manca si riprova alla prossima apertura
  if (!pinFiles.has(u)) pinFiles.set(u, fetch(`data/${u}?v=${DATA_V}`).then(r => { if (!r.ok) throw new Error(u); return r.json(); }).catch(e => { pinFiles.delete(u); throw e; }));
  return pinFiles.get(u);
}
let atlas = null, pinList = null, pinsAt = { y: 0, open: false }, pinN = 0;
async function readPins() {
  if (!atlas) { pinList = (await pinFile('paesi.json')).sort((a, b) => a.n.localeCompare(b.n, 'it')); atlas = PIN.atlas(pinList); }
  if (atlas.needsBorders(trips, today())) atlas.setBorders(await pinFile('confini.json'));
  return atlas.visited(trips, today());
}
// un pin ha la forma del posto: grigio se non è visitato, altrimenti con la bandiera stesa nel rettangolo flag.b [x, y, larghezza, altezza]
function pinSVG(d, flag) {
  const id = 'pin' + ++pinN, svg = (cls, body) => `<svg class="pinSvg${cls}" viewBox="-1 -1 102 102" aria-hidden="true">${body}</svg>`;
  if (!flag) return svg(' off', `<path d="${d}"/>`);
  return svg('', `<g class="base"><path id="${id}" d="${d}"/></g><clipPath id="${id}c"><use href="#${id}"/></clipPath><image clip-path="url(#${id}c)" preserveAspectRatio="none" ${flagAttrs(flag).map(([k, v]) => `${k}="${esc(v)}"`).join(' ')}/><use class="edge" href="#${id}"/>`);
}
const flagAttrs = ({ src, b }) => [...(src ? [['href', src]] : []), ...['x', 'y', 'width', 'height'].map((k, i) => [k, +b[i].toFixed(1)])];
const flagSrc = f => `data/bandiere/${f.toLowerCase()}.webp`;
const pinCell = (p, flag, tap) => tap ? `<button class="pinCell" data-pin="${esc(p.id)}">${pinSVG(p.d, flag)}<span>${esc(p.n)}</span></button>` : `<div class="pinCell${flag ? '' : ' off'}"${p.g ? ` data-part="${esc(p.g)}"` : ''}>${pinSVG(p.d, flag)}<span>${esc(p.n)}</span></div>`;
const pinBar = (id, back, title) => `<div class="bar"><button class="iconBtn" id="${id}">${back}</button><span class="t">${esc(title)}</span><span style="width:44px"></span></div>`;
const PIN_ERR = '<p class="empty" style="margin-top:16px">Non riesco a caricare i pin: controlla la connessione e riapri questa schermata.</p>';

$('#pinsBtn').onclick = () => { pinsAt = { y: 0, open: false }; openPins(); };
async function openPins() {
  closeSheet();
  openPage(pinBar('pnClose', 'Chiudi', 'I miei viaggi') + '<div id="pinsBody"><div class="loading">Carico i pin…</div></div>');
  $('#pnClose').onclick = closePage;
  const box = $('#pinsBody'); let got;
  try { got = await readPins(); } catch { box.innerHTML = PIN_ERR; return; }
  if (!box.isConnected) return; // nel frattempo la schermata è stata chiusa
  const mine = pinList.filter(p => got.has(p.id));
  box.innerHTML = `${mine.length ? `<div class="pins">${mine.map(p => pinCell(p, { src: flagSrc(p.id), b: p.b }, true)).join('')}</div>` : '<p class="empty" style="margin:16px 0">Ancora nessun pin. Quando un trip è iniziato, i Paesi delle sue tappe compaiono qui con la loro bandiera.</p>'}
    <details class="drop" id="pnNot"><summary class="caps">NOT FOUND<span class="chev">›</span></summary><div class="pins"></div></details>
    <p class="poiSrc">Forme da Natural Earth e © OpenStreetMap contributors. Bandiere da flag-icons, Hata e Wikimedia Commons: <a href="data/bandiere/crediti.html" target="_blank" rel="noopener">autori e licenze</a>.</p>`;
  const not = $('#pnNot'), fill = () => { const g = not.querySelector('.pins'); if (not.open && !g.firstChild) g.innerHTML = pinList.filter(p => !got.has(p.id)).map(p => pinCell(p)).join(''); };
  not.open = pinsAt.open; fill();
  not.ontoggle = () => { pinsAt.open = not.open; fill(); };
  $('#page').scrollTop = pinsAt.y;
  $('#pageBody').onclick = e => { const b = e.target.closest('[data-pin]'); if (b) { pinsAt.y = $('#page').scrollTop; openPin(atlas.get(b.dataset.pin), got.get(b.dataset.pin)); } };
}
async function openPin(p, v) {
  const stat = (label, value, cls = '') => `<div><small>${label}</small><b${cls}>${value}</b></div>`;
  openPage(`${pinBar('pnBack', 'Indietro', p.n)}
    <div class="pinTop">${pinSVG(p.d, { src: flagSrc(p.id), b: p.b })}<div class="stats">${stat('Tappe registrate', v.total)}${stat('Tappe diverse', v.different)}${stat('La più recente', v.last ? fmtDate(v.last) : 'Senza data', ' class="d"')}</div></div>
    ${p.s ? `<details class="drop" open><summary>${esc(p.s)}<span class="chev">›</span></summary><div id="pnParts"><div class="loading">Carico i pin…</div></div></details>` : ''}`);
  $('#pnBack').onclick = openPins;
  if (!p.s) return;
  const box = $('#pnParts'); let list;
  try {
    const d = await pinFile(`pin/${p.id}.json`), from = d.f || [p.id];
    list = PIN.parts(p.id, d, Object.fromEntries(await Promise.all(from.map(async k => [k, await pinFile(`admin1/${k}.json`)]))));
  } catch { box.innerHTML = PIN_ERR; return; }
  if (!box.isConnected) return;
  const seen = PIN.visitedParts(v, list), state = x => ({ src: flagSrc(p.id), b: p.k ? x.b : coverBox(x.b, 4 / 3) });
  list.sort((a, b) => seen.has(b.g) - seen.has(a.g) || a.n.localeCompare(b.n, 'it'));
  const far = x => x.f?.includes('.'); // la bandiera non è tra quelle dell'app: arriva da Wikimedia Commons
  box.innerHTML = `<div class="pins">${list.map(x => pinCell(x, seen.has(x.g) ? far(x) ? { b: x.b } : x.f ? { src: flagSrc(x.f), b: x.b } : state(x) : null)).join('')}</div>`;
  for (const x of list) if (seen.has(x.g) && far(x)) {
    const el = box.querySelector(`[data-part="${CSS.escape(x.g)}"] image`), put = f => flagAttrs(f).forEach(([k, val]) => el.setAttribute(k, val));
    const i = new Image(), src = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(x.f)}?width=500`;
    i.onload = () => put({ src, b: coverBox(x.b, i.naturalWidth / i.naturalHeight) });
    i.onerror = () => put(state(x));
    i.src = src;
  }
}
// la bandiera copre tutta la sagoma senza deformarsi più di 1,4 volte: quello che avanza esce dai bordi
function coverBox([x, y, w, h], r) {
  const K = 1.4, tall = h * r > w, W = tall ? Math.max(w, h * r / K) : w, H = tall ? h : Math.max(h, w / r / K);
  return [x + (w - W) / 2, y + (h - H) / 2, W, H];
}

// ---------- impostazioni (solo su questo dispositivo) ----------
const conf = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('viaggi.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('viaggi.' + k, JSON.stringify(v)); return true; } catch { toast('Il browser non permette di salvare dati'); return false; } },
};
const prefs = () => ({ ...PLAN.DEFAULTS, ...conf.get('preferenze', {}) });
const home = () => conf.get('casa', null);
const server = () => conf.get('server', { url: '', code: '' }); // per chi usa un invito anche nome, quando (ultima pianificazione) e dal (la prossima, se quella del mese è già usata)
const waiting = sv => sv.dal > Date.now();
const quotaText = sv => waiting(sv) ? `La prossima pianificazione è dal ${PLAN.longDate(sv.dal)}.` : 'Puoi fare una pianificazione al mese.';
// chiede al server chi è l’utente e se può pianificare
async function checkServer() {
  const { url, code } = server(), s = await PLAN.client({ url, code }).state();
  if (server().code === code) conf.set('server', { url, code, ...s.utente });
  return s;
}
const eur = v => new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0, useGrouping: 'always' }).format(v) + '\u00a0€';
const dec = (v, n = 1) => new Intl.NumberFormat('it-IT', { maximumFractionDigits: n }).format(v);
const cents = v => new Intl.NumberFormat('it-IT', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }).format(v) + '\u00a0€'; // 8 €, 14,50 €
const safeLink = u => /^https:\/\//i.test(u || '') ? u : '';
const linkText = (u, text) => safeLink(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : esc(text);
const linkHTML = (u, text) => safeLink(u) ? `<a class="ext" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : '';

// voli, treni e alloggi si cercano per città: da un luogo qualsiasi si risale alla sua città
const CITY = ['city', 'town', 'village', 'municipality', 'hamlet'];
async function cityOf(p) {
  if (CITY.includes(p.type)) return p;
  // un'isola è una meta a sé (Santorini, Tenerife); non gli isolotti di una città (Murano) né quelle troppo grandi (Sicilia)
  const size = POI.km2(mainBbox(p.geom)), itself = size < 13000 ? { ...p, wide: true } : null;
  if (itself && size > 4 && ['island', 'archipelago'].includes(p.type)) return itself;
  let res;
  if (p.city) res = await nominatim({ q: [p.city, p.country].filter(Boolean).join(', '), limit: 5 });
  else { // "Lussemburgo" stato, "Salerno" provincia, "Dubai" emirato: vale la città con lo stesso nome, se c'è
    const b = p.bbox;
    res = (await nominatim({ q: p.name, featureType: 'city', limit: 5, ...(b && { viewbox: `${b[0]},${b[3]},${b[2]},${b[1]}`, bounded: 1 }) })).filter(r => PLAN.fold(r.name) === PLAN.fold(p.name));
  }
  // Tokyo è una prefettura, ma OpenStreetMap la dà lo stesso come città
  return res.map(placeFrom).find(x => (CITY.includes(x.type) || x.key === p.key) && x.cc === p.cc) || (p.type === 'country' ? itself : null); // Malta, San Marino
}
const slimCity = c => ({ key: c.key, name: c.name, en: c.en || c.name, cc: c.cc, country: c.country, type: c.type, center: c.center, bbox: mainBbox(c.geom) || c.bbox, wide: !!c.wide });

// ricerca di una città: id 'home' = quella di residenza (nelle Preferenze e prima del primo viaggio), 'add' = la prossima tappa.
// pick(città, riquadro dei risultati) può restituire false: allora i risultati restano lì
const citySearchHTML = (id, text) => `<div class="stopSearch"><input class="in" id="${id}Q" placeholder="${text}" aria-label="${text}" enterkeyhint="search"><button type="button" class="ghost" id="${id}Go">Cerca</button></div><div id="${id}Res"></div>`;
function bindCitySearch(id, pick) {
  const go = async () => {
    const text = $(`#${id}Q`).value.trim(), out = $(`#${id}Res`); if (!text) return;
    out.innerHTML = '<div class="loading">Cerco…</div>';
    try {
      const res = await nominatim({ q: text, limit: 6 });
      const list = () => { out.innerHTML = res.map((r, i) => `<button type="button" class="res" data-${id}="${i}"><b>${esc(r.name || r.display_name.split(',')[0])}</b><small>${esc(typeLabel(r))} · ${esc(r.display_name)}</small></button>`).join('') || '<p class="empty">Nessun risultato.</p>'; };
      list();
      out.onclick = async e => {
        const b = e.target.closest(`[data-${id}]`); if (!b) return;
        out.innerHTML = '<div class="loading">Un attimo…</div>';
        const c = await cityOf(placeFrom(res[+b.dataset[id]])).catch(() => null);
        if (!c) { out.innerHTML = '<p class="empty">Serve una città: prova a cercarla col suo nome, senza via o quartiere.</p>'; return; }
        if (pick(c, out) === false) list();
      };
    } catch (err) { out.innerHTML = `<p class="empty">Ricerca non riuscita: ${esc(err.message)}</p>`; }
  };
  $(`#${id}Go`).onclick = go;
  $(`#${id}Q`).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
}
const homeSearchHTML = () => citySearchHTML('home', 'Cerca la tua città');
const bindHomeSearch = done => bindCitySearch('home', (c, out) => {
  if (!conf.set('casa', { ...slimCity(c), geom: c.geom })) return;
  askPersist(); renderHome(); toast(`Città di residenza: ${c.name}`);
  if (out.isConnected) done(); // nel frattempo la pagina può essere stata chiusa
});

// ---------- Preferenze dell'Utente ----------
const PREFS = [
  ['Orari', 'Valori iniziali di ogni nuovo viaggio: quando pianifichi puoi cambiarli.', [
    ['mode', 'Cosa conta di più', [[1, 'Partenza'], [2, 'Arrivo']]], ['timeDep', 'Non partire prima delle', 'time'], ['timeArr', 'Non arrivare dopo le', 'time'], ['timeDay', 'In giornata, non ripartire prima delle', 'time'],
    ['votEarly', 'Ogni ora di partenza anticipata', '€'], ['votLate', 'Ogni ora di arrivo in ritardo', '€']]],
  ['Valore del tempo', 'Quanto vale per te un’ora, a persona. Più è alto, più l’app preferisce le soluzioni veloci.', [
    ['votTravel', 'Un’ora in viaggio', '€'], ['votLayover', 'Un’ora di attesa a uno scalo', '€']]],
  ['Viaggi brevi', 'Sotto i 500 km in linea d’aria cerco gli aerei solo se gli altri mezzi mancano, o se il loro costo generalizzato supera questa cifra.', [
    ['airMax', 'Al massimo, a persona e a tratta', '€']]],
  ['Aeroporto', 'Costi e tempi a persona, uguali per tutti gli aeroporti. In un’andata e ritorno si contano 4 tragitti e 2 attese.', [
    ['aptKm', 'Aeroporti entro questa distanza', 'km'], ['aptCost', 'Costo di un tragitto', '€'], ['aptMin', 'Durata di un tragitto', 'min'], ['aptWait', 'Attesa prima del volo', 'min'], ['votApt', 'Un’ora di tragitto o attesa', '€']]],
  ['Alloggio', 'Quanto pesa ogni cosa per una notte: sono costi usati solo per confrontare, non entrano nel budget.', [
    ['hCentre', 'Ogni km dal centro', '€'], ['hTransit', 'Ogni km dai mezzi pubblici', '€'], ['hPoint', 'Ogni punto di voto sotto il 10', '€'], ['hLow', 'Ogni punto di voto sotto il 7', '€'],
    ['hFree', 'Solo con cancellazione gratuita', [[true, 'Sì'], [false, 'No']]]]],
  ['Budget', '', [['extra', 'Imprevisti', '%']]],
];
// Ordine di preferenza di mezzi e alloggi, dal primo all’ultimo: nel confronto ogni posto più in basso costa qualche euro in più.
// È provvisorio: lo sostituirà la calibrazione sulle scelte vere. [preferenza, valore di un posto, nomi, a cosa si riferisce il valore, voci]
const RANKS = () => [
  ['rankModes', 'stepMode', 'i mezzi', 'a persona', Object.entries(MODES)],
  ['rankHotels', 'stepHotel', 'gli alloggi', 'a notte', ['hotel', 'bb', 'appartamento', 'affittacamere', 'ostello', 'casa', 'campeggio', 'altro'].map(k => [k, PLAN.CATS.find(c => c[0] === k)[1]])],
];
const lastRank = {}; // togliendo la spunta per sbaglio l’ordine non si perde
function openPrefs(back) {
  const p = prefs(), h = home(), sv = server();
  const field = ([k, label, kind]) => `<div class="cat"><span id="lb-${k}">${esc(label)}</span>${Array.isArray(kind)
    ? `<span class="seg" role="group" aria-labelledby="lb-${k}">${kind.map(([v, t]) => `<button type="button" class="${p[k] === v ? 'on' : ''}" aria-pressed="${p[k] === v}" data-pref="${k}" data-val='${JSON.stringify(v)}'>${t}</button>`).join('')}</span>`
    : kind === 'time' ? `<input class="in short" type="time" data-pref="${k}" value="${esc(p[k])}" aria-labelledby="lb-${k}">`
      : `<span class="unit"><input class="in short" inputmode="decimal" data-pref="${k}" value="${esc(num(p[k]))}" aria-labelledby="lb-${k}"><i>${kind}</i></span>`}</div>`;
  openPage(`
    <div class="bar"><button class="iconBtn" id="pfClose">Indietro</button><span class="t">Preferenze dell’Utente</span><span style="width:60px"></span></div>
    <div class="card"><h4 class="cardH">Città di residenza</h4>
      <p class="homeRow">${h ? `<span class="dot home"></span><b>${esc(h.name)}</b> <small>${esc(h.country)}</small>` : 'È il punto di partenza dei viaggi e compare in rosso sulla mappa.'}</p>
      ${homeSearchHTML()}</div>
    <div class="card" id="pfRank"></div>
    ${PREFS.map(([t, note, list]) => `<div class="card"><h4 class="cardH">${t}</h4>${note ? `<p class="sub">${esc(note)}</p>` : ''}${list.map(field).join('')}</div>`).join('')}
    <button class="ghost wide" id="pfReset">Ripristina i valori iniziali</button>
    <div class="card" id="srvCard"><h4 class="cardH">Collegamento ai prezzi</h4>
      <p class="sub" id="srvSub"></p>
      <label class="f" for="srvUrl">Indirizzo del server o link d’invito</label><input class="in" id="srvUrl" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="viaggi.….workers.dev" value="${esc(sv.url)}">
      <label class="f" for="srvCode">Codice d’accesso</label><input class="in" id="srvCode" type="password" autocomplete="off" value="${esc(sv.code)}">
      <button class="ghost wide" id="srvTest" style="margin-top:12px">Prova il collegamento</button><div id="srvOut" aria-live="polite"></div>
      <button class="ghost wide" id="srvInv" style="margin-top:12px">Utenti invitati</button></div>
  `);
  const again = () => { const y = $('#page').scrollTop; openPrefs(back); $('#page').scrollTop = y; };
  $('#pfClose').onclick = back;
  bindHomeSearch(again);
  const save = (k, v) => { p[k] = v; return conf.set('preferenze', { ...conf.get('preferenze', {}), [k]: v }); };
  // le voci in ordine; un elenco salvato da una versione diversa si completa con quelle che mancano
  const order = ([k, , , , all]) => [...p[k].filter(id => all.some(a => a[0] === id)), ...all.map(a => a[0]).filter(id => !p[k].includes(id))];
  const costText = ([, step, , per], i) => i ? `+${dec(i * p[step], 2)}\u00a0€ ${per}` : 'nessun costo in più';
  const drawRank = () => {
    $('#pfRank').innerHTML = `<h4 class="cardH">Ordine di preferenza</h4><p class="sub">Metti in alto quello che preferisci: ogni posto più in basso aggiunge un costo, usato solo per confrontare. Non entra nel budget.</p>` + RANKS().map(r => {
      const [k, step, what, per, all] = r, on = Array.isArray(p[k]), names = Object.fromEntries(all);
      const move = (id, i, l, by) => `<button type="button" data-move="${k}" data-id="${id}" data-by="${by}" aria-label="${names[id]}, posto ${i + 1} di ${l.length}: sposta ${by < 0 ? 'su' : 'giù'}" ${l[i + by] ? '' : 'disabled'}>${by < 0 ? '↑' : '↓'}</button>`;
      return `<label class="check"><input type="checkbox" data-rank="${k}" ${on ? 'checked' : ''}><span>Ho un ordine di preferenza per ${what}</span></label>${!on ? ''
        : `<ol class="rank" data-list="${k}">${order(r).map((id, i, l) => `<li><b>${i + 1}</b><span>${names[id]}<small>${costText(r, i)}</small></span>${move(id, i, l, -1)}${move(id, i, l, 1)}</li>`).join('')}</ol>${field([step, `Ogni posto più in basso, ${per}`, '€'])}`}`;
    }).join('');
  };
  drawRank();
  $('#pageBody').onclick = e => {
    const b = e.target.closest('button[data-pref]'), m = e.target.closest('[data-move]');
    if (b && save(b.dataset.pref, JSON.parse(b.dataset.val))) again();
    if (m) {
      const { move: k, id, by } = m.dataset, l = order(RANKS().find(r => r[0] === k)), i = l.indexOf(id);
      l.splice(i, 1); l.splice(i + +by, 0, id); save(k, l); drawRank();
      const to = [by, -by].map(d => $(`[data-move="${k}"][data-id="${id}"][data-by="${d}"]`)).find(x => !x.disabled); to?.focus({ preventScroll: true }); // si può continuare a spostare la stessa voce
    }
  };
  $('#pageBody').onchange = e => {
    const k = e.target.dataset.pref, rk = e.target.dataset.rank;
    if (k) {
      const time = e.target.type === 'time', v = time ? e.target.value : parseFloat(e.target.value.trim().replace(',', '.'));
      if (time ? /^\d{2}:\d{2}$/.test(v) : v >= 0 && v < 1e5) { save(k, v); if (!time) e.target.value = num(v); }
      else { e.target.value = time ? p[k] : num(p[k]); toast('Scrivi un numero da 0 in su'); }
      const r = RANKS().find(x => x[1] === k);
      if (r) document.querySelectorAll(`[data-list="${r[0]}"] small`).forEach((x, i) => x.textContent = costText(r, i));
    } else if (rk) {
      if (p[rk]) lastRank[rk] = p[rk];
      save(rk, e.target.checked ? lastRank[rk] || RANKS().find(r => r[0] === rk)[4].map(a => a[0]) : null);
      drawRank(); $(`[data-rank="${rk}"]`).focus({ preventScroll: true });
    } else if (e.target.id === 'srvUrl' || e.target.id === 'srvCode') {
      $('#srvOut').textContent = '';
      if (saveServer()) testServer();
    }
  };
  $('#pfReset').onclick = async () => { if (await confirmDlg('Riportare tutte le preferenze ai valori iniziali? Città di residenza e server restano.', 'Ripristina')) { conf.set('preferenze', {}); for (const [k] of RANKS()) delete lastRank[k]; again(); } };
  const drawServer = () => {
    const s = server(); if (!$('#srvSub')) return;
    $('#srvSub').innerHTML = s.nome ? `Sei collegato come <b>${esc(s.nome)}</b>. ${quotaText(s)}` : 'Il server custodisce le chiavi dei servizi. Indirizzo e codice restano su questo dispositivo e non finiscono nel backup.';
    $('#srvInv').hidden = !PLAN.serverUrl(s.url) || !s.code || !!s.nome;
  };
  drawServer();
  const saveServer = () => {
    const inv = readInvite($('#srvUrl').value) || readInvite($('#srvCode').value), old = server(); // si può anche incollare un link d’invito
    if (inv) { $('#srvUrl').value = inv.url; $('#srvCode').value = inv.code; }
    const url = $('#srvUrl').value.trim(), code = $('#srvCode').value.trim();
    if (url !== old.url || code !== old.code) conf.set('server', { url, code });
    drawServer();
    return !!inv;
  };
  $('#srvInv').onclick = () => { const y = $('#page').scrollTop; openInvites(() => { openPrefs(back); $('#page').scrollTop = y; }); };
  const testServer = async () => {
    const out = $('#srvOut');
    out.innerHTML = '<div class="loading">Provo…</div>';
    try {
      const s = await checkServer();
      if (s.utente) { out.innerHTML = '<p class="srv ok">Il collegamento funziona.</p>'; drawServer(); return; }
      const line = (name, x, ok) => `<p class="srv ${x?.ok ? 'ok' : 'no'}"><b>${name}</b> ${x?.ok ? ok(x) : x?.motivo === 'manca' ? 'manca la chiave nel server' : 'la chiave non è valida'}</p>`;
      out.innerHTML = line('SerpApi', s.serpapi, x => `collegato${x.restano != null ? `, ${x.restano} ricerche rimaste questo mese` : ''}`) + line('Apify', s.apify, x => `collegato${x.usati != null ? `, usati ${dec(x.usati, 2)} $${x.massimo ? ` su ${dec(x.massimo, 2)} $` : ''} questo mese` : ''}`);
    } catch (e) { out.innerHTML = `<p class="srv no">${esc(e.message)}.</p>`; }
  };
  $('#srvTest').onclick = () => { saveServer(); testServer(); };
}

// ---------- utenti invitati ----------
// link personale: .../viaggi/#invito=<server>/<codice>. La parte dopo # resta nel browser: chi ospita la pagina non la riceve
const inviteLink = code => `${location.origin}${location.pathname}#invito=${new URL(PLAN.serverUrl(server().url)).host}/${code}`;
const readInvite = text => { const m = String(text).trim().match(/#invito=([\w.:-]+)\/(\w+)$/); return m && { url: m[1], code: m[2] }; };
async function sendLink(link) {
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ url: link }); return; }
    await navigator.clipboard.writeText(link); toast('Link copiato: incollalo in un messaggio');
  } catch (e) { if (e.name !== 'AbortError') window.prompt('Copia questo link e invialo:', link); }
}
// elenco per chi gestisce il server: crea i link, vede chi ha già pianificato, toglie un invito
function openInvites(back) {
  const api = PLAN.client(server()); let list = null;
  openPage(`
    <div class="bar"><button class="iconBtn" id="ivBack">Indietro</button><span class="t">Utenti invitati</span><span style="width:60px"></span></div>
    <p class="sub" style="margin-top:12px">Ogni persona riceve un link personale e può fare una pianificazione al mese. Le ricerche gratuite bastano per 15 persone al mese: le ultime 50 restano sempre a te.</p>
    <div class="stopSearch"><input class="in" id="ivName" maxlength="40" placeholder="Nome della persona" aria-label="Nome della persona" autocomplete="off" enterkeyhint="done"><button class="ghost" id="ivAdd">Crea invito</button></div>
    <div class="card" id="ivList"><div class="loading">Un attimo…</div></div>`);
  const state = u => !u.quando ? 'Non ha ancora pianificato' : `Ha pianificato il ${PLAN.longDate(u.quando)}, ${u.dal ? `può rifarlo dal ${PLAN.longDate(u.dal)}` : 'può pianificare di nuovo'}`;
  const draw = () => { if ($('#ivList')) $('#ivList').innerHTML = list.map((u, i) => `<div class="vrow col"><span><b>${esc(u.nome)}</b><small>${state(u)}</small></span><span class="two"><button class="ghost" data-send="${i}">Invia link</button><button class="ghost" data-drop="${i}">Togli</button></span></div>`).join('') || '<p class="empty">Ancora nessun invitato.</p>'; };
  $('#ivBack').onclick = back;
  const add = async () => {
    const nome = $('#ivName').value.trim(); if (!list) return;
    if (!nome) { toast('Scrivi il nome della persona'); $('#ivName').focus(); return; }
    $('#ivAdd').disabled = true;
    try { list.push(await api.invite(nome)); if ($('#ivName')) $('#ivName').value = ''; draw(); toast(`Invito creato: ora invia il link a ${nome}`); } catch (e) { toast(e.message); }
    if ($('#ivAdd')) $('#ivAdd').disabled = false;
  };
  $('#ivAdd').onclick = add;
  $('#ivName').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  $('#ivList').onclick = async e => {
    const { send, drop } = e.target.closest('button')?.dataset || {}, u = list?.[send ?? drop]; if (!u) return;
    if (send) { sendLink(inviteLink(u.codice)); return; }
    if (!await confirmDlg(`Togliere l’invito di ${u.nome}? Il suo link smetterà di funzionare.`, 'Togli')) return;
    try { await api.uninvite(u.codice); list = list.filter(x => x !== u); draw(); } catch (err) { toast(err.message); }
  };
  api.invites().then(l => { list = l; draw(); }, e => { if ($('#ivList')) $('#ivList').innerHTML = `<p class="srv no">${esc(e.message)}.</p>`; });
}
// apertura di un link d’invito
async function acceptInvite() {
  const inv = readInvite(location.hash); if (!inv) return;
  const old = server(), clear = () => history.replaceState(null, '', location.pathname + location.search);
  const show = (title, text, button, act) => {
    if (!$('#page').hidden) { toast(title); return; } // si sta facendo altro: basta un avviso
    openSheet(`<h2>${esc(title)}</h2><p class="sub">${esc(text)}</p><button class="btn plan wide" id="ivGo">${button}</button>`);
    $('#ivGo').onclick = act;
  };
  if (old.code && old.code !== inv.code && !await confirmDlg('Questo dispositivo usa già un altro codice d’accesso. Vuoi sostituirlo con quello dell’invito?', 'Sostituisci')) { clear(); return; }
  try {
    const { utente: u } = await PLAN.client(inv).state();
    clear();
    conf.set('server', { ...inv, ...u });
    show(u ? `Ciao ${u.nome}!` : 'Sei collegato', `Qui puoi stimare il budget di un viaggio: cerca una città e tocca “Pianifica trip”. ${u ? quotaText(u) : ''}`, 'Inizia', () => { closeSheet(); $('#q').focus(); });
  } catch (e) {
    if (!['invito', 'codice'].includes(e.code)) { show('Collegamento non riuscito', `${e.message}.`, 'Riprova', acceptInvite); return; }
    clear(); show('Invito non valido', `${e.message}.`, 'Chiudi', closeSheet);
  }
}

// ---------- pianificazione: dati del viaggio ----------
let pf = null;       // modulo in compilazione
let planRun = 0;     // ricerca in corso: se si apre altro, quella vecchia non disegna più nulla
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const defaultWant = () => { const p = prefs(); return { mode: p.mode, time: p.mode === 1 ? p.timeDep : p.timeArr }; };
// una voce di "Hai già prenotato?": on = non si cerca; spent = quanto ha speso, tipo (mezzo di andata e ritorno, o categoria dell’alloggio) e durata in minuti sono facoltativi
const noLeg = () => ({ mode: '', travel: null, wait: null }), box = (x = {}) => ({ on: false, spent: '', out: noLeg(), back: noLeg(), cat: '', ...x });
// una tappa del modulo: nights 0 = in giornata dalla tappa prima, nel giorno day; bed = alloggio già prenotato, move = spostamento per arrivarci già prenotato
const newStop = (city, nights) => ({ id: uid(), to: slimCity(city), geom: city.geom, nights, day: null, sights: [], bed: box(), move: box() });
async function startPlan(place) {
  const b = $('#planTrip'); b.disabled = true; b.textContent = 'Un attimo…';
  let city = null, err = false;
  try { city = await cityOf(place); } catch { err = true; }
  if (b.isConnected) { b.disabled = false; b.textContent = 'Pianifica trip'; }
  if (selected !== place || !b.isConnected || $('#sheet').hidden) return; // nel frattempo si è passati ad altro
  if (!city) { toast(err ? 'Ricerca non riuscita: riprova tra un attimo' : 'Per pianificare cerca una città, un’isola o un luogo preciso'); return; }
  renderPlanForm({ tripId: null, stops: [newStop(city, 1)], first: false, home: box(), last: box(), wrote: {}, start: '', end: '', adults: 1, kids: [], rooms: 1, out: defaultWant(), back: defaultWant(), tab: 0 });
}
// ricalcolo di un trip già salvato: stesse persone e preferenze, con le date attuali del trip
function formFrom(t) {
  const p = t.plan, start = t.start || p.start, end = t.end || p.end, filled = x => box(x && { on: !!x.had, spent: x.had ? spentText(x.cost) : '', out: { ...noLeg(), ...x.had?.out }, back: { ...noLeg(), ...x.had?.back }, cat: x.had?.cat || '' });
  const stops = p.stays.map((s, i) => ({ id: uid(), to: s.to, geom: t.stops.find(x => x.key === s.to.key)?.geom || null, nights: s.nights, day: s.base == null ? null : s.start, sights: s.sights.map(x => ({ ...x })), bed: filled(s), move: filled(p.legs.find(l => i && l.a >= 0 && l.b === i)) }));
  const more = PLAN.nights(start, end) - p.nights, bed = stops.findLast(s => s.nights > 0); // date cambiate nel trip: le notti in più o in meno vanno all’ultima tappa
  if (stops.length > 1 && more && bed) bed.nights = Math.max(1, bed.nights + more);
  const wrote = {}; for (const x of [...p.legs, ...p.stays]) if (!x.had && x.cost != null) wrote[costKey(p, x)] = x.cost;
  return { tripId: t.id, stops, first: p.first, home: filled(p.legs[0]), last: filled(p.legs.find(l => l.a > 0 && l.b === 0)), wrote, start, end, adults: p.adults, kids: [...p.kids], rooms: p.rooms, out: { ...p.out }, back: { ...p.back }, tab: 0 };
}
// dove l’utente ha scritto un prezzo che non avevo trovato: resta valido nella ricerca dopo, se ancora non si trova
const costKey = (p, x) => x.to ? 'letto ' + x.to.key : [x.a, x.b].map(i => PLAN.placeAt(p, i).key).join(' ');
const several = f => f.stops.length > 1;
const routeOf = f => TRIPS.route(f.start || '2000-01-01', several(f) ? f.stops : [{ nights: f.start && f.end ? Math.max(0, PLAN.nights(f.start, f.end)) : 1 }], several(f) && f.first);
const spentText = v => v == null ? '' : dec(v, 2);
const spentHTML = (id, note, text, label = 'Quanto hai speso') => `<div class="cat"><span id="ls-${id}">${label}<small>${note}</small></span><span class="unit euro"><input class="in short" inputmode="decimal" autocomplete="off" data-spent="${id}" value="${esc(text)}" aria-labelledby="ls-${id}"><i>€</i></span></div>`;
const badSpent = () => toast('Scrivi quanto hai speso in euro, oppure lascia vuoto');
// le voci di "Hai già prenotato?": ciò che è già prenotato non si cerca, e nel budget va la spesa che scrive l’utente, se la scrive.
// two = andata e ritorno, bed = un alloggio
function slots(f) {
  const ALL = 'Tutte le notti, per tutti.';
  if (!several(f)) return { trasporto: { box: f.home, label: 'Ho già prenotato un volo, un treno o un autobus', note: 'I biglietti di andata e ritorno, per tutti.', two: true }, alloggio: { box: f.stops[0].bed, label: 'Ho già prenotato un posto per dormire', note: ALL, bed: true } };
  const r = routeOf(f), name = i => f.stops[i].to.name, list = { trasporto: { box: f.home, label: 'Il viaggio da e per casa', note: 'I biglietti di andata e ritorno, per tutti.', two: true } };
  const bed = i => { if (f.stops[i].nights) list['bed-' + f.stops[i].id] = { box: f.stops[i].bed, label: `Dove dormire a ${name(i)}`, note: ALL, bed: true }; };
  bed(0);
  for (const l of r.legs.slice(1)) {
    const b = l.b ? f.stops[l.b].move : f.last, way = [l.a, l.b].map(i => f.stops[i].to.key).join(' ');
    if (b.way !== way) Object.assign(b, b.way ? box() : {}, { way }); // è cambiato l’ordine delle tappe: ciò che era prenotato riguardava un altro tragitto
    list[l.b ? 'move-' + f.stops[l.b].id : 'last'] = { box: b, label: `Da ${name(l.a)} a ${name(l.b)}${l.end ? ' e ritorno' : ''}`, note: 'I biglietti per tutti.', two: !!l.end };
    if (l.b) bed(l.b);
  }
  return list;
}
const HAD = { aereo: 'Aereo', av: 'Treno alta velocità', treno: 'Altro treno', bus: 'Autobus', nave: 'Traghetto', altro: 'Altro' }, BEDS = { hotel: 'Albergo', bb: 'Bed & breakfast', appartamento: 'Appartamento', affittacamere: 'Affittacamere', ostello: 'Ostello', casa: 'Casa o villa', campeggio: 'Campeggio', altro: 'Altro alloggio' };
const hadHTML = (id, { box: b, two, bed }) => {
  const list = (w, label, names, v) => `<div class="cat"><span id="lh-${id}-${w}">${label}</span><select class="in" data-had="${id}" data-w="${w}" aria-labelledby="lh-${id}-${w}"><option value="">Scegli</option>${Object.entries(names).map(([k, name]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${name}</option>`).join('')}</select></div>`;
  const time = (w, k, label, note, v) => `<div class="cat"><span>${label}<small>${note}</small></span><span class="hm" role="group" aria-label="${label}, ${note}">${[['h', 'ore', v == null ? '' : Math.floor(v / 60)], ['min', 'minuti', v == null ? '' : v % 60]].map(([u, name, x]) => `<input class="in" inputmode="numeric" autocomplete="off" maxlength="3" data-time="${id}" data-w="${w}" data-f="${k}" value="${x}" aria-label="${name}"><i>${u}</i>`).join('')}</span></div>`;
  const leg = (w, name) => `${name ? `<h5>${name}</h5>` : ''}${list(w, 'Mezzo', HAD, b[w].mode)}${time(w, 'travel', 'Durata', 'attese escluse', b[w].travel)}${time(w, 'wait', 'Scali o cambi', 'attesa totale', b[w].wait)}`;
  return `<div class="had">${bed ? list('cat', 'Tipo di alloggio', BEDS, b.cat) : two ? leg('out', 'Andata') + leg('back', 'Ritorno') : leg('out')}</div>`;
};
// ["Andata: Aereo, 2 h 30 min più 1 h di attesa", "Ritorno: …"]; con una sola direzione non serve dire quale
const hadLegs = (had, two = true) => [['Andata', had.out], ['Ritorno', two && had.back]].map(([name, l]) => l && legText(l) ? `${two ? name + ': ' : ''}${legText(l)}` : '').filter(Boolean);
const legText = l => [l.mode === 'altro' ? 'Altro mezzo' : HAD[l.mode], [l.travel ? duration(l.travel) : '', l.wait ? `${duration(l.wait)} di attesa` : ''].filter(Boolean).join(' più ')].filter(Boolean).join(', ');
const zoneOf = to => !to.wide && POI.km2(to.bbox) > 5000 ? mainBbox(circle(to.center, 10)) : to.bbox; // di una città enorme (la prefettura di Tokyo) bastano i dintorni del centro
// Cosa vorresti visitare? L’elenco dei luoghi è quello delle tappe, scaricato una volta sola per destinazione:
// { key: destinazione, st: 'load' | 'ok' | 'err' | 'big', at: quando non è riuscito, ix: indice, top: i più noti, more: gli altri scelti, q: testo, res: trovati }
let sg = null;
const tabText = s => esc(s.to.name) + (s.sights.length ? ` (${s.sights.length})` : '');
const sightsHTML = f => { // con più tappe si sceglie prima la tappa
  const { to } = f.stops[f.tab];
  return `<div class="card" id="plSights"><h4 class="cardH">Cosa vorresti visitare?</h4><p class="sub">Scegli attrazioni e monumenti: cerco il prezzo dei biglietti e lo conto nel budget.</p>
  ${several(f) ? `<div class="tabs" role="group" aria-label="Tappa">${f.stops.map((s, i) => `<button type="button" class="${i === f.tab ? 'on' : ''}" aria-pressed="${i === f.tab}" data-tab="${i}">${tabText(s)}</button>`).join('')}</div>` : ''}
  <input class="in" type="search" id="sgQ" placeholder="Cerca a ${esc(to.name)}" aria-label="Cerca un’attrazione a ${esc(to.name)}" enterkeyhint="search" autocomplete="off" autocorrect="off" spellcheck="false"><div id="sgOut"></div></div>`;
};
function bindSights(f, changed) { // f = una tappa del modulo: { to, sights }
  const { to } = f, has = id => f.sights.some(s => s.id === id);
  if (sg?.key !== to.key) sg = { key: to.key, st: '', top: [], more: [...f.sights], q: '', res: [] };
  const u = sg, input = $('#sgQ');
  const draw = () => {
    const out = $('#sgOut'), q = u.q.trim(), shown = [...u.more.filter(s => !u.top.some(t => t.id === s.id)), ...u.top]; if (!out || sg !== u) return;
    u.res = q.length > 1 && u.ix ? POI.search(u.ix, q, 6) : [];
    out.innerHTML = u.res.map((r, i) => `<button type="button" class="res" data-found="${i}"><b>${esc(r.n)}</b><small>${esc(r.d)}${r.alt ? ' · ' + esc(r.alt) : ''}${has(r.id) ? ' · già scelta' : ''}</small></button>`).join('')
      + (q.length > 1 && u.st !== 'load' && !u.res.some(r => PLAN.fold(r.n) === PLAN.fold(q)) ? `<button type="button" class="ghost wide" data-hand="1">Aggiungi “${esc(q)}”</button>` : '')
      + (u.st === 'load' ? `<p class="empty">Scarico i luoghi di ${esc(to.name)}…</p>` : u.st === 'ok' ? '' : `<p class="empty">${u.st === 'big' ? `${esc(to.name)} è troppo grande per i suggerimenti` : 'L’elenco dei luoghi non è raggiungibile adesso'}: scrivi un nome e aggiungilo.</p>`)
      + (shown.length ? `<div class="chips" role="group" aria-label="Attrazioni scelte e più note">${shown.map(s => `<button type="button" class="chip${has(s.id) ? ' on' : ''}" aria-pressed="${has(s.id)}" data-sight="${esc(s.id)}">${esc(s.n)}</button>`).join('')}</div>` : '');
  };
  const add = r => {
    if (f.sights.length >= SIGHTS.MAX) { toast(`Puoi scegliere al massimo ${SIGHTS.MAX} attrazioni`); return false; }
    f.sights.push({ id: r.id, n: r.n, a: (r.a || []).slice(0, 12), d: r.d || '', c: r.c || null, s: r.s || 0 }); changed();
    return true;
  };
  const load = async () => {
    if (['load', 'ok', 'big'].includes(u.st) || Date.now() - u.at < 6e4) return; // il servizio chiede di non insistere
    u.st = 'load'; draw();
    try {
      const items = await POI.load(zoneOf(to), to.cc);
      if (items) { u.ix = POI.buildIndex(items); u.top = SIGHTS.famous(items, to.center, to.wide ? 100 : 10, 8); }
      u.st = items ? 'ok' : 'big';
    } catch { u.st = 'err'; u.at = Date.now(); }
    draw();
  };
  input.value = u.q;
  input.oninput = () => { u.q = input.value; draw(); };
  input.onfocus = load;
  input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } }; // si chiude la tastiera e si vedono i risultati
  $('#sgOut').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const id = b.dataset.sight;
    if (id) { // il riquadro resta al suo posto: un altro tocco annulla
      const on = has(id);
      if (on) { f.sights = f.sights.filter(s => s.id !== id); changed(); } else if (!add([...u.more, ...u.top].find(s => s.id === id))) return;
      b.classList.toggle('on', !on); b.setAttribute('aria-pressed', !on);
      return;
    }
    const name = u.q.trim().slice(0, 80), r = b.dataset.hand ? { id: 'mano:' + PLAN.fold(name), n: name[0].toUpperCase() + name.slice(1) } : u.res[+b.dataset.found];
    if (!has(r.id) && !add(r)) return;
    if (![...u.more, ...u.top].some(s => s.id === r.id)) u.more.unshift(f.sights.at(-1));
    input.value = u.q = ''; draw(); if (matchMedia('(pointer: fine)').matches) input.focus(); // sul telefono si riaprirebbe la tastiera
  };
  draw(); load();
}
// ricerche di SerpApi che può richiedere il viaggio, [al minimo, al massimo]: le stesse regole di TRIPS.move
function searchCount(f) {
  const h = home(), r = routeOf(f), at = i => i < 0 ? h : f.stops[i].to, km = (a, b) => at(a) && at(b) ? PLAN.dist(at(a).center, at(b).center) : Infinity;
  let min = 0, max = 0; const add = (a, b) => { min += a; max += b; };
  for (const l of r.legs) {
    const ways = l.end ? 2 : 1;
    if (l.a < 0) { if (!f.home.on) for (const i of [l.b, l.c]) add(km(-1, i) < TRIPS.NO_AIR ? 0 : 1, 1); } // sotto i 500 km gli aerei si cercano solo se serve
    else if (!(l.b ? f.stops[l.b].move : f.last).on) add(ways, km(l.a, l.b) > PLAN.MAX_GROUND ? ways : 2 * ways); // Omio, e Google Voli se Omio non trova nulla
  }
  f.stops.forEach((s, i) => { add(1, 2); if (!s.bed.on && (!several(f) || r.stays[i].nights)) add(1, 4); });
  add(0, Math.min(SIGHTS.MAPS, f.stops.flatMap(s => s.sights).filter(s => s.src !== 'tuo').length));
  return [min, max];
}
// le tappe del viaggio: notti, ordine, giorno delle gite e da dove si torna a casa
function stopsHTML(f) {
  const r = routeOf(f), n = f.stops.length, beds = f.stops.filter(s => s.nights), name = i => esc(f.stops[i].to.name);
  const btn = (s, by, sign, text, off) => `<button type="button" data-mv="${s.id}" data-by="${by}" aria-label="${esc(s.to.name)}: ${text}" ${off ? 'disabled' : ''}>${sign}</button>`;
  const when = s => !f.start ? '' : s.start ? `<small>${esc(fmtDays(s.start, s.end))}</small>` : '';
  return `<div class="card" id="plStops"><h4 class="cardH">Tappe</h4><ol class="stops">${f.stops.map((s, i) => {
    const d = r.stays[i], day = d.base != null, days = d.days || [], can = i && f.stops.slice(0, i).some(x => x.nights); // la prima tappa ha almeno una notte: le gite partono da lì
    return `<li><div class="stopTop"><b>${i + 1}</b><span>${esc(s.to.name)}${when(d)}</span>${btn(s, -1, '↑', 'sposta prima', !i)}${btn(s, 1, '↓', 'sposta dopo', i === n - 1)}${btn(s, 0, '×', 'togli')}</div>
      <div class="cat"><span>Notti${day ? `<small>in giornata da ${name(d.base)}</small>` : ''}</span><span class="stepper"><button type="button" data-night="${s.id}" data-by="-1" aria-label="${esc(s.to.name)}: una notte in meno" ${s.nights <= (can ? 0 : 1) ? 'disabled' : ''}>−</button><b aria-live="polite">${s.nights}</b><button type="button" data-night="${s.id}" data-by="1" aria-label="${esc(s.to.name)}: una notte in più" ${s.nights >= 30 ? 'disabled' : ''}>+</button></span></div>
      ${!day ? '' : !days.length ? `<p class="miss">Per andarci in giornata serve una notte in più a ${name(d.base)}.</p>` : f.start ? `<div class="cat"><span id="ld-${s.id}">Giorno della gita</span><select class="in" data-day="${s.id}" aria-labelledby="ld-${s.id}">${days.map(x => `<option value="${x}" ${x === d.start ? 'selected' : ''}>${esc(fmtDays(x, x))}</option>`).join('')}</select></div>` : ''}</li>`;
  }).join('')}</ol>
    <p class="note">Con 0 notti ci vai in giornata dalla tappa prima.</p>
    ${beds.length > 1 ? `<div class="cat"><span id="lb-back">Torni a casa da</span><select class="in" id="plBack" aria-labelledby="lb-back"><option value="">${esc(beds.at(-1).to.name)}, l’ultima</option><option value="1" ${f.first ? 'selected' : ''}>${esc(beds[0].to.name)}, la prima</option></select></div>` : ''}
    ${n < TRIPS.MAX ? addHTML(f) : `<p class="note">Puoi mettere al massimo ${TRIPS.MAX} tappe.</p>`}</div>`;
}
const addHTML = f => f.adding ? `<div class="adding"><label class="f" for="addQ">Prossima tappa</label>${citySearchHTML('add', 'Cerca una città o un’isola')}</div>` : '<button type="button" class="ghost wide" id="plAdd">+ Aggiungi una tappa</button>';
const fmtDays = (a, b) => { const [x, y] = [a, b].map(s => s.split('-').map(Number)); return a === b ? `${x[2]} ${MONTHS[x[1] - 1]}` : x[1] === y[1] && x[0] === y[0] ? `${x[2]} – ${y[2]} ${MONTHS[y[1] - 1]}` : `${x[2]} ${MONTHS[x[1] - 1]} – ${y[2]} ${MONTHS[y[1] - 1]}`; }; // "14 – 17 lug"
const routeText = (names, arrow = ' → ') => names.join(arrow);
function renderPlanForm(state) {
  if (state) { pf = state; sg = null; }
  planRun++; closeSheet();
  const f = pf, h = home(), sv = server(), many = several(f), own = slots(f), r = routeOf(f);
  if (f.tab >= f.stops.length) f.tab = 0;
  const cost = () => { const [a, b] = searchCount(f); return `Usa da ${a} a ${b} delle ricerche gratuite del mese su SerpApi (250). Rifare la stessa ricerca entro un giorno non ne consuma altre.`; };
  const step = (k, label, v, min, max) => `<div class="cat"><span>${label}</span><span class="stepper"><button type="button" data-step="${k}" data-by="-1" aria-label="${label}: togli" ${v <= min ? 'disabled' : ''}>−</button><b aria-live="polite">${v}</b><button type="button" data-step="${k}" data-by="1" aria-label="${label}: aggiungi" ${v >= max ? 'disabled' : ''}>+</button></span></div>`;
  const want = (k, label) => `<div class="cat"><span>${label}: conta di più</span><span class="seg" role="group" aria-label="${label}: cosa conta di più">${[[1, 'Partenza'], [2, 'Arrivo']].map(([v, name]) => `<button type="button" class="${f[k].mode === v ? 'on' : ''}" aria-pressed="${f[k].mode === v}" data-want="${k}" data-val="${v}">${name}</button>`).join('')}</span></div>
    <div class="cat"><span id="lw-${k}">${f[k].mode === 1 ? 'Non partire prima delle' : 'Non arrivare dopo le'}</span><input class="in short" type="time" data-wantt="${k}" value="${esc(f[k].time)}" aria-labelledby="lw-${k}"></div>`;
  const y = $('#page').hidden ? 0 : $('#page').scrollTop, again = !!$('#planForm'), arrow = '<span class="arrow">→</span> ', purple = f.stops.map((s, i) => `<span>${i ? arrow : ''}<span class="dot plan"></span>${esc(s.to.name)}</span>`).join(' ');
  openPage(`
    <div class="bar"><button class="iconBtn" id="plCancel">Annulla</button><span class="t">Pianifica trip</span><span style="width:60px"></span></div>
    <div id="planForm">
    ${h ? `<h2 class="route"><span><span class="dot home"></span>${esc(h.name)}</span> ${arrow}${purple}</h2>
      <p class="sub">Si parte dalla città di residenza. <button type="button" class="linkBtn" id="plPrefs">Preferenze</button></p>`
    : `<h2 class="route">${many ? purple : esc(f.stops[0].to.name)}</h2><div class="card"><h4 class="cardH">Da dove parti?</h4><p class="sub">Indica la città in cui vivi: sarà il punto di partenza di tutti i viaggi e comparirà in rosso sulla mappa.</p>${homeSearchHTML()}</div>`}
    <div class="two">
      <div><label class="f" for="plStart">Partenza</label><input class="in" type="date" id="plStart" min="${today()}" value="${esc(f.start)}"></div>
      ${many ? `<div><label class="f" for="plEndText">Ritorno</label><output class="calc" id="plEndText">${f.start ? esc(fmtDate(r.end)) : 'dipende dalle notti'}</output></div>`
      : `<div><label class="f" for="plEnd">Ritorno</label><input class="in" type="date" id="plEnd" min="${esc(f.start || today())}" value="${esc(f.end)}"></div>`}
    </div>
    ${many ? stopsHTML(f) : sv.nome ? '' : `<div class="addOne">${addHTML(f)}</div>`}
    <div class="card"><h4 class="cardH">Hai già prenotato?</h4><p class="sub">Quello che spunti non lo cerco. Se scrivi quanto hai speso, lo conto nel budget. Tipo e durata sono facoltativi.</p>
      ${Object.entries(own).map(([id, s]) => `<label class="check"><input type="checkbox" data-own="${id}" ${s.box.on ? 'checked' : ''}><span>${esc(s.label)}</span></label>${s.box.on ? spentHTML(id, s.note, s.box.spent) + hadHTML(id, s) : ''}`).join('')}</div>
    <div class="card"><h4 class="cardH">Chi parte</h4>
      ${step('adults', 'Adulti (da 18 anni)', f.adults, 1, 9 - f.kids.length)}${step('kids', 'Bambini e ragazzi', f.kids.length, 0, 9 - f.adults)}
      ${f.kids.length ? `<div class="ages">${f.kids.map((a, i) => `<label>Età ${i + 1}<input class="in short" inputmode="numeric" data-age="${i}" value="${a ?? ''}" placeholder="0–17"></label>`).join('')}</div>` : ''}
      ${Object.values(own).every(s => !s.bed || s.box.on) ? '' : step('rooms', 'Camere', f.rooms, 1, f.adults)}</div>
    ${f.home.on ? '' : `<div class="card"><h4 class="cardH">Orari</h4>${many ? '<p class="sub">Per il viaggio da e per casa. Tra le tappe valgono quelli delle Preferenze.</p>' : ''}${want('out', 'Andata')}${want('back', 'Ritorno')}</div>`}
    ${sightsHTML(f)}
    ${PLAN.serverUrl(sv.url) && sv.code ? '' : `<div class="card warn"><p>Per cercare i prezzi serve il collegamento al server: apri il tuo link d’invito, oppure inserisci indirizzo e codice nelle Preferenze.</p><button type="button" class="ghost" id="plServer">Apri le Preferenze</button></div>`}
    ${sv.nome ? `<p class="miss">${!waiting(sv) ? 'Puoi fare una pianificazione al mese: prima di cercare controlla date e viaggiatori.' : `Hai già usato la pianificazione di questo mese: la prossima è dal ${PLAN.longDate(sv.dal)}.${sv.quando + 864e5 > Date.now() ? ' Per un giorno puoi ripetere lo stesso viaggio, se qualche ricerca non è riuscita.' : ''}`}</p>` : ''}
    <button class="btn plan wide" id="plGo">Cerca le soluzioni</button>
    ${sv.nome ? '' : `<p class="note" id="plCost">${cost()}</p>`}
    </div>`);
  if (again) $('#page').scrollTop = y;
  const count = () => { if ($('#plCost')) $('#plCost').textContent = cost(); };
  bindSights(f.stops[f.tab], () => { count(); const t = $(`[data-tab="${f.tab}"]`); if (t) t.innerHTML = tabText(f.stops[f.tab]); });
  $('#plCancel').onclick = () => { planRun++; closePage(); if (f.tripId) openViewer(f.tripId); else if (selected) renderPlaceSheet(); };
  const toPrefs = () => openPrefs(() => renderPlanForm());
  if (h) $('#plPrefs').onclick = toPrefs; else bindHomeSearch(() => renderPlanForm());
  if ($('#plServer')) $('#plServer').onclick = toPrefs;
  $('#plStart').onchange = e => { f.start = e.target.value; if (many) renderPlanForm(); else { $('#plEnd').min = f.start || today(); } };
  if (!many) $('#plEnd').onchange = e => { f.end = e.target.value; };
  if ($('#plAdd')) $('#plAdd').onclick = () => { f.adding = true; renderPlanForm(); $('#addQ').focus({ preventScroll: true }); };
  if ($('#addQ')) bindCitySearch('add', city => {
    const before = f.stops.at(-1);
    if (home()?.key === city.key) { toast('È la tua città di residenza: il ritorno è già compreso'); return false; }
    if (before.to.key === city.key) { toast(`${city.name} è già l’ultima tappa`); return false; }
    if (!many) before.nights = f.start && f.end ? Math.max(1, PLAN.nights(f.start, f.end)) : 2;
    f.stops.push(newStop(city, 2)); f.adding = false; renderPlanForm();
  });
  if ($('#plBack')) $('#plBack').onchange = e => { f.first = !!e.target.value; renderPlanForm(); };
  $('#pageBody').onclick = e => {
    const b = e.target.closest('[data-step],[data-want],[data-tab],[data-mv],[data-night]'); if (!b) return;
    const by = +b.dataset.by, k = b.dataset.step, w = f[b.dataset.want], p = prefs(), at = f.stops.findIndex(s => s.id === (b.dataset.mv || b.dataset.night)), s = f.stops[at];
    if (w) { w.mode = +b.dataset.val; w.time = w.mode === 1 ? p.timeDep : p.timeArr; }
    else if (b.dataset.tab) f.tab = +b.dataset.tab;
    else if (b.dataset.night) { s.nights += by; s.day = null; }
    else if (b.dataset.mv) {
      f.stops.splice(at, 1); if (by) f.stops.splice(at + by, 0, s);
      if (f.stops[0].nights < 1) f.stops[0].nights = 1; // alla prima tappa si dorme: le gite in giornata partono da lì
      if (f.stops.length < 2) { f.first = false; f.adding = false; if (f.start) f.end = TRIPS.plus(f.start, f.stops[0].nights); } else if (!by) f.tab = 0;
    }
    else if (k === 'kids') { if (by > 0) f.kids.push(null); else f.kids.pop(); } else f[k] += by;
    f.rooms = Math.min(f.rooms, f.adults); // almeno un adulto per camera
    renderPlanForm();
    if (s) { const same = `[data-${b.dataset.mv ? 'mv' : 'night'}="${s.id}"]`, to = [by, -by].map(d => $(`${same}[data-by="${d}"]`)).find(x => x && !x.disabled); to?.focus({ preventScroll: true }); } // si può continuare a toccare la stessa voce
  };
  $('#pageBody').onchange = e => {
    const d = e.target.dataset, s = own[d.own || d.spent || d.had || d.time]?.box;
    if (d.own) { s.on = e.target.checked; renderPlanForm(); $(`[data-own="${d.own}"]`).focus({ preventScroll: true }); }
    else if (d.spent) { s.spent = e.target.value; if (Number.isNaN(PLAN.amount(e.target.value))) badSpent(); }
    else if (d.had && d.w === 'cat') s.cat = e.target.value;
    else if (d.had) {
      s[d.w].mode = e.target.value; const back = $(`[data-had="${d.had}"][data-w="back"]`);
      if (d.w === 'out' && back && !s.back.mode) back.value = s.back.mode = e.target.value; // di solito si torna con lo stesso mezzo: si può cambiare
    }
    else if (d.time) {
      const both = [...document.querySelectorAll(`[data-time="${d.time}"][data-w="${d.w}"][data-f="${d.f}"]`)], v = PLAN.minutes(...both.map(x => x.value));
      if (Number.isNaN(v)) toast('Scrivi ore e minuti con numeri interi'); else s[d.w][d.f] = v;
      const m = s[d.w][d.f]; if (Number.isNaN(v) || v == null || both[1].value !== '') { both[0].value = m == null ? '' : Math.floor(m / 60); both[1].value = m == null ? '' : m % 60; } // 90 minuti diventano 1 h 30 min
    }
    else if (d.day) { f.stops.find(x => x.id === d.day).day = e.target.value; renderPlanForm(); }
    else if (d.wantt && e.target.value) f[d.wantt].time = e.target.value;
    else if (d.age) { const v = parseInt(e.target.value, 10); f.kids[+d.age] = v >= 0 && v <= 17 ? v : null; e.target.value = f.kids[+d.age] ?? ''; }
  };
  $('#plGo').onclick = () => {
    if (!home()) { toast('Prima indica la tua città di residenza'); $('#homeQ').focus(); return; }
    if (many && sv.nome) { toast('I viaggi con più tappe non sono ancora disponibili con un invito'); return; }
    if (f.stops.some(s => s.to.key === home().key)) { toast(many ? 'Una tappa è la tua città di residenza: toglila' : 'La destinazione è la tua città di residenza'); return; }
    f.start = $('#plStart').value; if (!many) f.end = $('#plEnd').value;
    if (!f.start || (!many && !f.end)) { toast(many ? 'Indica la data di partenza' : 'Indica le date di partenza e ritorno'); return; }
    if (f.start < today()) { toast('La data di partenza è già passata'); return; }
    if (!many && f.end < f.start) { toast('Il ritorno è prima della partenza'); return; }
    const twice = many && f.stops.findIndex((s, i) => i && s.to.key === f.stops[i - 1].to.key), lost = many ? routeOf(f).stays.findIndex(s => !s.start) : -1;
    if (twice > 0) { toast(`${f.stops[twice].to.name} compare due volte di seguito: togline una`); return; }
    if (lost >= 0) { toast(`Per andare in giornata a ${f.stops[lost].to.name} serve una notte in più nella tappa prima`); return; }
    if (f.kids.some(a => a == null)) { toast('Indica l’età di bambini e ragazzi'); return; }
    const wrong = Object.keys(own).find(k => own[k].box.on && Number.isNaN(PLAN.amount(own[k].box.spent))); if (wrong) { badSpent(); $(`[data-spent="${wrong}"]`).focus(); return; }
    if (!PLAN.serverUrl(server().url) || !server().code) { toast('Manca il collegamento al server'); $('#plServer')?.focus(); return; }
    runPlan();
  };
}

// ---------- pianificazione: ricerca dei prezzi ----------
const MODES = { aereo: 'Aereo', av: 'Treno alta velocità', treno: 'Altri treni', bus: 'Autobus', nave: 'Traghetto' };
// memoria dei prezzi sul dispositivo, separata da trip e foto: rifare la stessa ricerca non consuma richieste
const priceCache = (() => {
  let dbp;
  const db = () => dbp = dbp || new Promise((res, rej) => {
    const r = indexedDB.open('viaggi-prezzi', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('risposte', { keyPath: 'k' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const run = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('risposte', mode), r = fn(t.objectStore('risposte')); t.oncomplete = () => res(r?.result); t.onerror = t.onabort = () => rej(t.error); }); };
  return {
    async get(k) { try { const x = await run('readonly', s => s.get(k)); return x && x.until > Date.now() ? x.v : null; } catch { return null; } },
    async set(k, v, days) {
      try {
        await run('readwrite', s => s.put({ k, v, until: Date.now() + days * 864e5 }));
        await run('readwrite', s => { s.openCursor().onsuccess = e => { const c = e.target.result; if (c) { if (c.value.until < Date.now()) c.delete(); c.continue(); } }; }); // via le risposte scadute
      } catch { }
    },
  };
})();
let airports;
const loadAirports = () => airports = airports || fetch('data/aeroporti.json?v=2').then(r => { if (!r.ok) throw new Error(); return r.json(); }).catch(() => { airports = null; throw Object.assign(new Error('L’elenco degli aeroporti non si è caricato: riprova'), { kind: 'rete' }); });
const within = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('tempo scaduto')), ms))]);

async function runPlan() {
  const run = ++planRun, f = pf, p = prefs(), h = home(), from = slimHome(h), many = several(f), r = routeOf(f), party = PLAN.party(f.adults, f.kids);
  const at = i => i < 0 ? from : f.stops[i].to, name = i => at(i).name, who = { adults: f.adults, kids: f.kids, rooms: f.rooms, party }, between = { mode: p.mode, time: p.mode === 1 ? p.timeDep : p.timeArr };
  const booked = b => b.on ? PLAN.amount(b.spent) : undefined;
  // spostamenti da cercare. Se si torna a casa da un’altra tappa, andata e ritorno sono due viaggi, che possono avere mezzi diversi;
  // restano insieme se sono già prenotati o se sono così lunghi che conviene un biglietto unico
  const away = i => PLAN.dist(from.center, at(i).center), legs = TRIPS.split(r.legs, f.home.on || [0, r.legs[0].c].every(i => away(i) > TRIPS.LONG)).map(l => ({
    ...l, box: l.a < 0 || l.b < 0 ? f.home : l.b ? f.stops[l.b].move : f.last,
    out: l.a < 0 ? { ...f.out } : l.b < 0 ? { ...f.back } : between, back: !l.end ? null : l.a < 0 ? { ...f.back } : { mode: 1, time: p.timeDay }, // da una gita in giornata si riparte nel tardo pomeriggio
  }));
  const title = l => l.a < 0 && l.end && l.c !== l.b ? `${name(-1)} → ${name(l.b)}, ${name(l.c)} → ${name(-1)}` : `${name(l.a)} → ${name(l.b)}${many && l.end ? ' e ritorno' : ''}`;
  const night = i => !many || r.stays[i].nights > 0, sleeps = (s, i) => !s.bed.on && night(i), seen = f.stops.some(s => s.sights.length), near = away(0) < TRIPS.NO_AIR;
  // le ricerche, una riga per ognuna; i voli più corti di 500 km compaiono solo se servono
  const NAMES = { aereo: 'Voli', treni: 'Treni', bus: 'Autobus', nave: 'Traghetti' }, st = {};
  const steps = many ? [...legs.flatMap((l, i) => l.box.on ? [] : [['tratta' + i, title(l)]]), ...f.stops.flatMap((s, i) => [...(sleeps(s, i) ? [['letto' + i, `Alloggi a ${s.to.name}`]] : []), ['pasti' + i, `Ristoranti a ${s.to.name}`]])]
    : [...(f.home.on ? [] : Object.keys(NAMES).filter(k => k === 'aereo' ? !near : k !== 'nave' || away(0) <= TRIPS.MAX_SEA).map(k => [k, NAMES[k]])), ...(sleeps(f.stops[0], 0) ? [['letto0', 'Alloggi']] : []), ['pasti0', 'Ristoranti delle zone turistiche']];
  if (seen) steps.push(['biglietti', 'Biglietti delle attrazioni']);
  const far = legs.filter(l => l.a < 0 || l.b < 0).every(l => l.box.on || PLAN.dist(at(l.a).center, at(l.b).center) > PLAN.MAX_GROUND);
  openPage(`<div class="bar"><button class="iconBtn" id="rnBack">Indietro</button><span class="t">${esc(routeText([from.name, ...f.stops.map(s => s.to.name)]))}</span><span style="width:60px"></span></div>
    <div id="planHead" style="margin-top:14px"><h2>Cerco le soluzioni</h2><p class="sub">${esc(fmtRange(f.start, r.end))}.${far ? '' : ' I treni possono richiedere anche un minuto.'}</p></div><div id="planSteps" aria-live="polite"></div>`);
  $('#rnBack').onclick = () => renderPlanForm();
  const alive = () => run === planRun && $('#planSteps');
  const draw = () => { if (alive()) $('#planSteps').innerHTML = steps.map(([k, label]) => `<div class="step ${st[k] ? st[k].ok ? 'ok' : 'no' : 'run'}"><span class="mark"></span><span><b>${esc(label)}</b>${st[k]?.err ? `<small>${esc(st[k].err)}</small>` : ''}</span></div>`).join(''); };
  // segue una ricerca: se non riesce restituisce null, e il motivo resta in st
  const track = (k, work) => work.then(v => { st[k] = { ok: true }; return v; }, e => { if (!e.kind) console.error(k, e); st[k] = { err: e.kind ? e.message : 'Risposta inattesa dal servizio: riprova più tardi' }; return null; }).finally(draw);
  draw();
  let api; try { api = PLAN.client(server(), priceCache); } catch (e) { toast(e.message); renderPlanForm(); return; }
  const retry = () => {
    $('#planSteps').insertAdjacentHTML('afterend', '<div class="row" style="margin-top:18px"><button class="btn plan" id="rnRetry">Riprova</button><button class="ghost" id="rnPrefs">Preferenze</button></div>');
    $('#rnRetry').onclick = runPlan; $('#rnPrefs').onclick = () => openPrefs(() => renderPlanForm());
  };
  try { await api.begin([from.key, ...f.stops.map(s => s.to.key), f.start, r.end, f.adults, f.kids.join('-'), f.rooms].join('|').slice(0, 300)); }
  catch (e) {
    if (!alive()) return;
    if (e.kind !== 'rete') { // il server non fa partire la ricerca; senza rete, invece, si prova con i prezzi già in memoria
      if (e.dal) conf.set('server', { ...server(), dal: e.dal });
      $('#planHead').innerHTML = '<h2>Ricerca non disponibile</h2>'; $('#planSteps').innerHTML = `<p class="miss">${esc(e.message)}.</p>`;
      if (!e.dal) retry();
      return;
    }
  }
  if (!alive()) return;
  const jobs = {}, moving = i => jobs[i] = jobs[i] || (async () => {
    const l = legs[i]; if (l.box.on) return null;
    const t = { ...who, from: at(l.a), to: at(l.b), start: l.start, end: l.end, out: { ...l.out, date: l.start }, back: l.end ? { ...l.back, date: l.end } : null, home: l.a < 0 || l.b < 0, open: l.a < 0 && l.end && l.c !== l.b ? at(l.c) : null };
    const first = l.a < 0 && l.end ? legs.findIndex(x => x.a > 0 && x.b === 0) : -1; // si torna a casa dalla prima tappa: prima bisogna arrivarci
    if (first > 0) { const x = (await moving(first))?.modes[0]; if (x) t.back.after = new Date(PLAN.wall(x.out.arr) + 2 * 36e5).toISOString().slice(0, 16); }
    const note = many ? undefined : (k, work) => { if (!steps.some(s => s[0] === k)) { steps.unshift([k, NAMES[k]]); draw(); } track(k, work); return work; };
    const go = TRIPS.move(t, p, { api, cache: priceCache, airports: loadAirports, note });
    if (many) await track('tratta' + i, go.then(x => { if (!x.modes.length) throw PLAN.problem('Nessuna soluzione trovata: potrai scrivere tu il prezzo'); }));
    return go.catch(e => { console.error('spostamento', e); return null; });
  })();
  let places = Promise.resolve(); // i luoghi noti dicono dove sono i turisti: si scaricano una tappa alla volta
  const around = to => places = places.then(() => within(POI.load(zoneOf(to), to.cc), 30e3).catch(() => null));
  let sights = f.stops.map(s => s.sights.map(x => x.src === 'tuo' ? { ...x } : { ...x, price: null, src: '' })); // un prezzo scritto dall’utente non si cerca di nuovo
  const [moves, beds, meals] = await Promise.all([
    Promise.all(legs.map((l, i) => moving(i))),
    Promise.all(f.stops.map((s, i) => sleeps(s, i) ? track('letto' + i, PLAN.hotels(api, { ...who, to: s.to, start: r.stays[i].start, end: r.stays[i].end }, p)) : null)),
    Promise.all(f.stops.map((s, i) => track('pasti' + i, around(s.to).then(list => PLAN.food(api, { to: s.to }, p, list))))),
    seen && track('biglietti', (async () => {
      let ok = true; const share = { left: SIGHTS.MAPS }; // le ricerche su Google Maps sono poche: si dividono tra le tappe
      for (const [i, s] of f.stops.entries()) if (sights[i].length) { const x = await SIGHTS.prices(api, priceCache, s.to, sights[i], undefined, share); sights[i] = x.list; ok = ok && x.ok; }
      if (!ok) throw Object.assign(new Error('Le fonti dei prezzi non rispondono: puoi scriverli tu nel budget'), { kind: 'servizio' });
    })()),
  ]);
  if (server().nome) checkServer().catch(() => { }); // aggiorna la data della prossima pianificazione
  if (!alive()) return;
  // niente di utilizzabile: si resta qui, con i motivi. Chi ha già prenotato qualcosa va avanti se hanno risposto almeno i ristoranti; chi ha prenotato tutto, se c’è una cifra da contare
  const on = [...legs.map(l => l.box), ...f.stops.flatMap((s, i) => r.stays[i].nights ? [s.bed] : [])], found = moves.some(m => m?.modes.length) || beds.some(Boolean);
  const known = on.some(b => booked(b) > 0) || sights.flat().some(s => s.price > 0);
  if (!found && !([...on, f.stops[0].bed].some(b => b.on) && meals.some(Boolean)) && !(on.every(b => b.on) && known)) { retry(); return; }
  // nel budget vanno le soluzioni col costo generalizzato più basso; in un ricalcolo resta quella toccata dall’utente, se c’è ancora
  const old = f.tripId && trips.find(x => x.id === f.tripId), was = old?.plan, held = (id, best) => id && id !== best ? id : '', wereLeg = l => was?.legs.find(x => costKey(was, x) === [at(l.a).key, at(l.b).key].join(' ') && !x.end === !l.end), wereStay = s => was?.stays.find(x => x.to.key === s.to.key);
  const plan = {
    v: PLAN.VERSION, when: Date.now(), from, start: f.start, end: r.end, adults: f.adults, kids: [...f.kids], people: party.all, rooms: f.rooms, nights: PLAN.nights(f.start, r.end), out: { ...f.out }, back: { ...f.back }, first: many && f.first, extra: p.extra, free: p.hFree,
    prefs: p, // le preferenze usate: serviranno a calibrarle sulle scelte fatte
    legs: legs.map(({ box: b, ...l }, i) => {
      if (b.on) return { ...l, modes: [], why: {}, air: null, pick: '', had: { out: { ...b.out }, back: l.end ? { ...b.back } : null }, cost: booked(b) };
      const { modes = [], why = {}, air = null } = moves[i] || {}, w = wereLeg(l), pick = (modes.find(m => m.mode === held(w?.pick, w?.modes[0]?.mode)) || modes[0])?.mode || '';
      return { ...l, modes, why, air, pick, ...(!modes.length && { cost: f.wrote[[at(l.a).key, at(l.b).key].join(' ')] ?? null }) };
    }),
    stays: f.stops.map((s, i) => {
      const d = r.stays[i], w = wereStay(s), all = beds[i], x = { to: s.to, start: d.start, end: d.end, nights: d.nights, base: d.base, meals: TRIPS.meals(r.stays)[i], food: meals[i] || { price: null, src: '', why: st['pasti' + i].err }, sights: sights[i] };
      if (s.bed.on && night(i)) return { ...x, hotels: null, whyHotels: '', pick: '', had: { cat: s.bed.cat }, cost: booked(s.bed) };
      return { ...x, hotels: all, whyHotels: st['letto' + i]?.err || '', pick: (PLAN.hotelById(all, held(w?.pick, w?.hotels?.top[0]?.id)) || all?.top[0])?.id || '', ...(!all && d.nights && { cost: f.wrote['letto ' + s.to.key] ?? null }) };
    }),
  };
  const { to } = f.stops[0], place = { key: to.key, name: to.name, type: to.type, cc: to.cc, bbox: to.bbox, center: to.center }, auto = autoTitle(plan);
  // in un ricalcolo il nome segue le tappe, se è ancora quello dato dall’app, e così il luogo del trip, se non è più tra le tappe
  openPlanResult(old ? { ...old, title: old.title === autoTitle(was) ? auto : old.title, place: f.stops.some(s => s.to.key === old.place.key) ? old.place : place, start: f.start, end: r.end, plan } : { id: uid(), title: auto, place, start: f.start, end: r.end, stops: [], transports: [], created: Date.now(), plan }, true);
}
const autoTitle = p => listText([...new Set(p.stays.map(s => s.to.name))]); // "Helsinki e Tallinn"
const slimHome = h => ({ key: h.key, name: h.name, en: h.en, cc: h.cc, country: h.country, center: h.center });

// ---------- pianificazione: soluzioni e budget ----------
const peopleText = n => n === 1 ? '1 persona' : `${n} persone`;
const nightsText = n => n < 1 ? 'in giornata' : n === 1 ? '1 notte' : `${n} notti`;
const duration = m => { m = Math.round(m); const h = Math.floor(m / 60); return [h ? `${h} h` : '', m % 60 ? `${m % 60} min` : ''].filter(Boolean).join(' ') || '0 min'; };
// "Napoli → Helsinki"; con un biglietto unico e il ritorno da un’altra città, tutti e due i tragitti
const legName = (p, l) => { const n = i => PLAN.placeAt(p, i).name; return `${n(l.a)} → ${n(l.b)}${l.end && l.c > 0 && l.c !== l.b ? `, ${n(l.c)} → ${n(l.a)}` : ''}`; };
function legHTML(name, l) {
  const plus = PLAN.nights(l.dep.slice(0, 10), l.arr.slice(0, 10));
  const stop = !l.changes ? 'diretto' : l.via?.length ? `${l.changes === 1 ? 'scalo' : l.changes + ' scali'} a ${l.via.join(', ')}` : l.changes === 1 ? '1 cambio' : `${l.changes} cambi`;
  return `<div class="leg">${name ? `<i>${name}</i>` : ''}<span><b>${esc(l.dep.slice(11, 16))} – ${esc(l.arr.slice(11, 16))}${plus > 0 ? ` <sup>+${plus}</sup>` : ''}</b> · ${esc(duration(l.travel + l.wait))}, ${esc(stop)}<small>${esc(l.from)} → ${esc(l.to)}${l.by?.[0] ? ' · ' + esc(l.by.join(', ')) : ''}${l.code?.length ? ' ' + esc(l.code.join(' + ')) : ''}</small></span></div>`;
}
const kmText = v => v < 1 ? `${Math.round(v * 100) * 10}\u00a0m` : `${dec(v)}\u00a0km`;
// una soluzione che si può toccare per metterla nel budget: list = legs o stays, i = quale spostamento o quale tappa
const optionHTML = (list, i, id, on, name, best, info, price, each, more) => `<div class="opt ${on ? 'on' : ''}"><button type="button" class="optBtn" data-pick="${list === 'legs' ? 'mode' : 'hotel'}" data-list="${list}" data-i="${i}" data-id="${esc(id)}" aria-pressed="${on}"><span class="radio"></span><span class="optTop"><b>${esc(name)}</b>${best ? '<em>migliore</em>' : ''}${info.filter(Boolean).map(x => `<small>${esc(x)}</small>`).join('')}</span><span class="optPrice">${eur(price)}${each ? `<small>${each}</small>` : ''}</span></button>${more}</div>`;
function modeHTML(p, i, m) {
  const l = p.legs[i], cost = m.price + m.extra, row = (name, v) => v ? `<tr><td>${name}</td><td>${eur(v)}</td></tr>` : '';
  const time = [m.price, m.extra, m.extraTime, m.pref].reduce((a, x) => a - Math.round(x || 0), Math.round(m.gen)); // pareggia gli arrotondamenti: le voci danno il totale scritto
  return optionHTML('legs', i, m.mode, m.mode === l.pick, MODES[m.mode], l.modes.length > 1 && m === l.modes[0], [m.extra && `${eur(m.price)} di biglietti e ${eur(m.extra)} per gli aeroporti`], cost, p.people > 1 ? `${eur(cost / p.people)} a testa` : '',
    `<div class="legs">${legHTML(m.back && 'Andata', m.out)}${m.back ? legHTML('Ritorno', m.back) : ''}</div>
    <details><summary>Costo generalizzato ${eur(m.gen)}</summary><table>${row('Biglietti', m.price)}${row('Tragitti per gli aeroporti', m.extra)}${row('Tempo di viaggio e orari', time)}${row('Tempo per gli aeroporti', m.extraTime)}${row('Ordine di preferenza', m.pref)}</table></details>
    ${m.linkBack && m.linkBack !== m.link ? linkHTML(m.link, 'Vedi l’andata') + linkHTML(m.linkBack, 'Vedi il ritorno') : linkHTML(m.link, 'Vedi i biglietti')}`);
}
function hotelHTML(p, i, h) {
  const s = p.stays[i], info = [h.type, h.score ? `voto ${dec(h.score)}` : 'senza voto', h.centre != null ? `${kmText(h.centre)} dal centro` : '', h.transit != null ? `mezzi a ${kmText(h.transit)}` : '', h.free && !p.free ? 'cancellazione gratuita' : ''].filter(Boolean).join(' · ');
  return optionHTML('stays', i, h.id, h.id === s.pick, h.name, h === s.hotels.top[0], [info, `Costo generalizzato ${eur(h.gen)}${h.pref ? `, di cui ${eur(h.pref)} per l’ordine di preferenza` : ''}`], h.price, s.nights > 1 ? `${eur(h.price / s.nights)} a notte` : '', linkHTML(h.link, 'Vedi su Booking'));
}
const keepTrip = t => DB.putTrip(t).catch(() => toast('Il browser non permette di salvare dati'));
// alternative e scelte di un viaggio salvato restano sul dispositivo: serviranno a calibrare i valori delle Preferenze
const keepChoices = async p => {
  const among = [...p.legs.map(l => [l, l.modes.length > 1 && (() => PLAN.modeChoice(p, l))]), ...p.stays.map(s => [s, s.hotels && (() => PLAN.lodgingChoice(p, s))])];
  try {
    for (const [x, choice] of among) {
      const c = x.had ? PLAN.bookedChoice(p, x) : choice && choice();
      if (c) await DB.putChoice(c); else if (x.had) await DB.dropBooked(PLAN.choiceId(p, x));
    }
  } catch (e) { console.error('scelte', e); }
};
const SLICE = { trasporto: '#338ced', alloggio: '#e76624', pasti: '#00a888', attrazioni: '#9887ef', imprevisti: '#d28e05' };
function pieHTML(b) {
  const R = 84, C = 100, list = b.items.filter(i => i.val > 0), pct = i => b.total ? i.val / b.total * 100 : 0;
  const pt = (r, a) => `${(C + r * Math.cos(a)).toFixed(2)} ${(C + r * Math.sin(a)).toFixed(2)}`;
  let a = -Math.PI / 2;
  const slices = list.map(i => {
    const f = i.val / b.total, e = a + f * 2 * Math.PI, mid = (a + e) / 2, off = i.k === 'imprevisti' && list.length > 1 ? 9 : 0; // gli imprevisti sono la fetta staccata
    const d = f > .9999 ? `M${pt(R, 0)}A${R} ${R} 0 1 1 ${pt(R, Math.PI)}A${R} ${R} 0 1 1 ${pt(R, 0)}Z` : `M${C} ${C}L${pt(R, a)}A${R} ${R} 0 ${f > .5 ? 1 : 0} 1 ${pt(R, e)}Z`;
    a = e;
    return `<g data-slice="${i.k}" transform="translate(${(off * Math.cos(mid)).toFixed(2)} ${(off * Math.sin(mid)).toFixed(2)})"><path d="${d}" fill="${SLICE[i.k]}"/>${f >= .07 ? `<text x="${(C + R * .64 * Math.cos(mid)).toFixed(1)}" y="${(C + R * .64 * Math.sin(mid)).toFixed(1)}">${Math.round(f * 100)}%</text>` : ''}</g>`;
  }).join('');
  return `<div class="pie"><svg viewBox="-6 -6 212 212" role="img" aria-label="${esc(`Budget stimato ${eur(b.total)}: ` + list.map(i => `${i.label} ${eur(i.val)}`).join(', '))}">${slices}</svg>
    <table>${b.items.map(i => `<tr data-slice="${i.k}"><td><span class="sw" style="background:${SLICE[i.k]}"></span>${esc(i.label)}</td><td>${i.val == null ? '–' : eur(i.val)}</td><td>${i.val == null ? '' : dec(pct(i)) + '%'}</td></tr>`).join('')}</table></div>`;
}
function bindPie() {
  for (const box of document.querySelectorAll('.pie')) {
    let on = null;
    const mark = k => { on = k || null; box.classList.toggle('sel', !!on); for (const x of box.querySelectorAll('[data-slice]')) x.classList.toggle('on', x.dataset.slice === on); };
    const at = e => e.target.closest('[data-slice]')?.dataset.slice;
    // col mouse segue il puntatore; col dito si tocca una voce per evidenziarla e si ritocca per tornare
    box.onpointermove = e => { if (e.pointerType === 'mouse') mark(at(e)); };
    box.onpointerleave = e => { if (e.pointerType === 'mouse') mark(null); };
    box.onpointerup = e => { if (e.pointerType !== 'mouse') mark(at(e) === on ? null : at(e)); };
  }
}
const APPROX = '<p class="approx" role="note"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 3.6 22 20.4H2Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 10v4.6M12 17.2v.3" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg><span>Questo è un budget APPROSSIMATO. Non è accurato al 100%</span></p>';
const listText = l => l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l.at(-1)}`;
const noFoodHTML = places => `<p class="approx food" role="note"><span aria-hidden="true">🍝</span><span>Questo budget non tiene conto del costo dei pasti${places ? ` a ${esc(listText(places))}` : ''}, perché non è stato possibile trovare informazioni</span></p>`;
function budgetHTML(plan) {
  const b = PLAN.budget(plan), { missing, unpaid, unknown: no, noFood } = b, one = plan.stays.length < 2;
  const part = ([k, i]) => k === 'trasporto' ? one ? 'il trasporto' : `il viaggio ${legName(plan, plan.legs[i])}` : one ? 'l’alloggio' : `l’alloggio a ${plan.stays[i].to.name}`, parts = l => esc(listText(l.map(part))), many = l => l.length > 1;
  return `<p class="total"><span>Budget stimato</span><b>${eur(b.total)}</b><small>${plan.people > 1 ? `${eur(b.total / plan.people)} a persona` : ''}</small></p>${APPROX}${noFood.length ? noFoodHTML(noFood.length < plan.stays.length && noFood) : ''}${pieHTML(b)}
    ${missing.length ? `<p class="miss">${many(missing) ? 'Mancano' : 'Manca'} ${parts(missing)}: non ho trovato prezzi, quindi il totale è incompleto finché non ${many(missing) ? 'li' : 'lo'} scrivi tu.</p>` : ''}
    ${unpaid.length ? `<p class="miss">${many(unpaid) ? 'Non sono compresi' : 'Non è compreso'} nel totale ${parts(unpaid)}: già prenotat${many(unpaid) ? 'i' : 'o'}, ma non hai scritto quanto hai speso.</p>` : ''}
    ${no.length ? `<p class="miss">Non è compreso il biglietto di ${esc(listText(no))}: manca il prezzo.</p>` : ''}
    <p class="note">Prezzi del ${esc(fmtDate(new Date(plan.when).toISOString().slice(0, 10)))} per ${peopleText(plan.people)}, ${nightsText(plan.nights)}.${plan.stays.some(s => s.sights.length) ? '' : ' Le attrazioni non sono comprese.'}</p>`;
}
// attrazioni scelte, col prezzo del biglietto e la sua fonte
const sightsSum = (p, s) => { const l = s.sights.filter(x => x.price != null); return l.length ? PLAN.sum(l, x => x.price) * p.people : null; }, orDash = v => v == null ? '–' : eur(v);
// tutte le attrazioni di un piano, con la loro tappa; at = posizione della tappa e dell’attrazione
const seenIn = p => (p?.stays || []).flatMap((x, i) => x.sights.map((s, j) => ({ s, to: x.to, at: `${i}-${j}` })));
function sightSource(s) {
  if (s.src === 'tuo') return 'Prezzo scritto da te';
  if (s.src === 'solito') return 'Di solito gratis';
  if (s.src === 'compreso') return `Compreso nel biglietto di ${esc(s.who)}`;
  if (s.src === 'maps') return linkText(s.link, `Google Maps, ${s.who ? 'da ' + s.who : 'sito ufficiale'}`);
  if (s.src === 'wikivoyage') return linkText(s.link, `Wikivoyage, ${s.year || 'senza data'}`) + (s.year > new Date().getFullYear() - 3 ? '' : ': può essere cambiato');
  return 'Prezzo non trovato: se lo conosci scrivilo tu';
}
// attrazioni di un viaggio salvato: un tocco apre Google Maps
const placeText = (s, busy) => s.addr || (s.addr == null && busy ? 'Cerco l’indirizzo…' : 'Apri in Google Maps');
function placesHTML(t) {
  const list = seenIn(t.plan), many = t.plan.stays.length > 1;
  return `<h5>Cosa visitare${t.plan.people > 1 ? ' (biglietto a persona)' : ''}</h5><p class="sub">Indirizzi da OpenStreetMap: un tocco li apre in Google Maps.</p><div id="vwSights">${list.map(({ s, to, at }) => `${many && at.endsWith('-0') ? `<h5>${esc(to.name)}</h5>` : ''}<div class="vrow"><a class="go" href="${esc(SIGHTS.mapsLink(s, to))}" target="_blank" rel="noopener noreferrer" data-place="${at}"><b>${esc(s.n)}</b><small>${esc(placeText(s, true))}</small></a><span class="fee">${s.price == null ? '–' : s.price ? cents(s.price) : 'gratis'}</span></div>`).join('')}</div>
  <button class="ghost wide" id="planMap">Mostra sulla mappa</button>`;
}
function drawPlace(s, t) {
  const x = seenIn(t.plan).find(x => x.s === s), a = shown === t.id && x && document.querySelector(`#vwSights [data-place="${x.at}"]`); if (!a) return;
  a.href = SIGHTS.mapsLink(s, x.to); a.querySelector('small').textContent = placeText(s, seeking.has(t.id));
}
// un piano nell’ordine in cui si vive: ogni spostamento, poi la tappa dove porta. ['legs' | 'stays', posizione]
const sections = p => p.legs.flatMap((l, i) => [['legs', i], ...(l.b > 0 || !i ? [['stays', l.b]] : [])]);
// riquadro del budget dentro un trip salvato
function planCardHTML(t) {
  const p = t.plan, moved = t.start !== p.start || t.end !== p.end, one = p.stays.length < 2, MINE = 'già prenotato', WROTE = 'prezzo scritto da te';
  const row = (name, info, v) => `<div class="vrow"><span>${esc(name)}${info.filter(Boolean).map(x => `<small>${esc(x)}</small>`).join('')}</span><b>${orDash(v)}</b></div>`;
  const legRow = l => {
    const m = PLAN.modeOf(l), v = PLAN.legPrice(l), how = l.end && !(l.c > 0) ? ', andata e ritorno' : ''; if (!l.had && v == null) return '';
    const info = l.had ? [MINE, ...hadLegs(l.had, !!l.end)] : m ? [] : [WROTE];
    return one ? row(m && !l.had ? MODES[m.mode] : 'Trasporto', info.length ? info : [`da ${p.from.name}${how}`], v) : row(legName(p, l), [`${fmtDays(l.start, l.start)}${m && !l.had ? ': ' + MODES[m.mode] : ''}${how}`, ...info], v);
  };
  const bedRow = s => {
    const h = !s.had && PLAN.hotelOf(s), v = PLAN.bedPrice(s), where = one ? '' : `a ${s.to.name}, ${nightsText(s.nights)}`; if (!h && !s.had && (v == null || !s.nights)) return '';
    return h ? row(h.name, [h.type, where], v) : row(BEDS[s.had?.cat] || 'Alloggio', [where, s.had ? MINE : WROTE], v);
  };
  return `<div class="card">${budgetHTML(p)}
    ${moved ? `<p class="miss">Il budget è calcolato per ${esc(fmtRange(p.start, p.end))}: le date del trip sono cambiate, ricalcola i prezzi.</p>` : ''}
    ${sections(p).map(([k, i]) => k === 'legs' ? legRow(p.legs[i]) : bedRow(p.stays[i])).join('')}
    ${seenIn(p).length ? placesHTML(t) : ''}
    <div class="two btns"><button class="ghost" id="planOpen">Tutte le soluzioni</button><button class="ghost" id="planAgain">Ricalcola i prezzi</button></div></div>`;
}
// le tappe del piano diventano tappe del trip, già pronte da completare dopo il viaggio. In un ricalcolo quelle tolte dal piano spariscono solo se sono ancora vuote
const bare = s => !['restaurants', 'lodgings', 'shops', 'places'].some(k => s[k].length);
async function readyStops(t, stops) {
  const want = [];
  for (const { to, geom } of stops) if (!want.some(w => w.key === to.key)) {
    let g = geom; // manca nei viaggi pianificati prima che ci fossero le tappe pronte
    if (!g) try { const [r] = await nominatim({ osm_ids: to.key.replace(/^(.)[a-z]*:/, (m, c) => c.toUpperCase()) }, 'lookup'); g = r && areaGeom(r); } catch { }
    want.push({ key: to.key, name: to.name, type: to.type, cc: to.cc, center: to.center, geom: g });
  }
  const kept = t.stops.filter(s => !s.planned || !bare(s) || want.some(w => w.key === s.key || (w.geom && STOPS.same(s, w))));
  t.stops = [...kept, ...want.filter(w => w.geom && !kept.some(s => STOPS.same(s, w))).map(w => ({ id: uid(), ...w, restaurants: [], lodgings: [], shops: [], places: [], planned: true }))];
}
// fresh = appena calcolato, ancora da salvare; altrimenti ogni modifica si salva subito
function openPlanResult(t, fresh = false) {
  const p = t.plan, one = p.stays.length < 2, NOTE = { legs: 'I biglietti per tutti.', stays: 'Tutte le notti, per tutti.' };
  const card = (title, body) => `<div class="card"><h4 class="cardH">${title}</h4>${body}</div>`, part = (title, body) => `<h5>${title}</h5>${body}`;
  const spent = (list, i) => { const x = p[list][i]; return spentHTML(`${list}-${i}`, NOTE[list], spentText(x.cost), x.had ? undefined : 'Se conosci il prezzo'); };
  const mine = (list, i, text, info) => `<p class="sub">${text}. Se la spesa cambia, scrivila qui.</p>${info.filter(Boolean).map(x => `<p class="had1">${x}</p>`).join('')}${spent(list, i)}`;
  const legBody = i => {
    const l = p.legs[i], n = l.modes.length; if (l.had) return mine('legs', i, 'Hai già prenotato il viaggio', hadLegs(l.had, !!l.end));
    const off = new Map(); for (const [m, why] of Object.entries(l.why)) off.set(one ? m : why, [...(off.get(one ? m : why) || []), MODES[m]]); // con più tappe i mezzi che mancano per lo stesso motivo stanno insieme
    return `${n ? `<p class="sub">In ordine di costo generalizzato: prezzo più valore del tempo${p.prefs?.rankModes ? ' e il tuo ordine di preferenza' : ''}.${n > 1 ? ' Tocca un mezzo per usarlo nel budget.' : ''}</p>` : ''}${l.modes.map(m => modeHTML(p, i, m)).join('')}
      ${[...off].map(([k, names]) => `<div class="opt off"><b>${names.join(', ')}</b><small>${esc(one ? l.why[k] : k)}</small></div>`).join('')}${n ? '' : spent('legs', i)}`;
  };
  const bedBody = i => {
    const s = p.stays[i], h = s.hotels; if (s.had) return mine('stays', i, 'Hai già prenotato un posto per dormire', [BEDS[s.had.cat]]);
    if (!h) return `<p class="empty">${esc(s.whyHotels)}.</p>${s.nights ? spent('stays', i) : ''}`;
    const extra = h.rest?.find(x => x.id === s.pick); // scelto tra tutti gli alloggi con la versione 8
    return `<p class="sub">Prezzi per ${nightsText(s.nights)} e ${p.rooms === 1 ? '1 camera' : p.rooms + ' camere'}${p.free ? ', con cancellazione gratuita' : ''}. L’ordine tiene conto di prezzo, posizione, voto${p.prefs?.rankHotels ? ' e del tuo ordine di preferenza' : ''}. Tocca un alloggio per usarlo nel budget.</p>${h.top.map(x => hotelHTML(p, i, x)).join('')}${extra ? `<h5>La tua scelta</h5>${hotelHTML(p, i, extra)}` : ''}`;
  };
  const bedTitle = s => !s.had && s.hotels?.top.length >= 5 ? 'Dove dormire: le 5 soluzioni migliori' : 'Dove dormire', catsBody = i => (!p.stays[i].had && p.stays[i].hotels?.cats || []).map(c => `<h5>${esc(c.name)}</h5>${c.items.map(x => hotelHTML(p, i, x)).join('')}`).join('');
  const foodBody = s => s.food.src === 'maps' ? `<div class="vrow"><span>${s.meals} ${s.meals === 1 ? 'pasto' : 'pasti'} a testa per ${peopleText(p.people)}<small>${eur(s.food.price)} a pasto: prezzo mediano di ${s.food.n} ristoranti ${s.food.zone.length ? 'vicino a ' + esc(s.food.zone.join(', ')) : 'del centro'}</small></span><b>${eur(PLAN.mealPrice(s, p))}</b></div>`
    : `<p class="empty">Il costo dei pasti non è nel budget${s.food.why ? '. ' + esc(s.food.why) : ''}.</p>`;
  const sightsBody = i => `<p class="sub">Biglietto intero a persona, uguale per tutti. Se un prezzo non è giusto, correggilo qui; se un biglietto vale per più posti, metti 0 agli altri.</p>
      ${p.stays[i].sights.map((s, j) => `<div class="cat sight"><span><b id="lg-${i}-${j}">${esc(s.n)}</b><small>${sightSource(s)}</small></span><span class="unit euro"><input class="in short" inputmode="decimal" autocomplete="off" data-price="${i}-${j}" value="${esc(spentText(s.price))}" aria-labelledby="lg-${i}-${j}"><i>€</i></span></div>`).join('')}
      <div class="vrow"><span>Totale per ${peopleText(p.people)}</span><b data-sum="${i}"></b></div>`;
  // con più tappe ogni spostamento e ogni tappa ha il suo riquadro, chiuso, con la soluzione scelta e quanto costa
  const head = (k, i) => {
    if (k === 'legs') { const l = p.legs[i], m = PLAN.modeOf(l); return [legName(p, l), `${fmtDays(l.start, l.start)}${l.end ? l.end === l.start ? ', andata e ritorno in giornata' : `, ritorno il ${fmtDays(l.end, l.end)}` : ''}`, l.had ? 'Già prenotato' : m ? MODES[m.mode] : 'Nessun prezzo trovato', PLAN.legPrice(l)]; }
    const s = p.stays[i], bed = s.had || s.nights ? PLAN.bedPrice(s) : null, eat = PLAN.mealPrice(s, p), see = sightsSum(p, s), known = [bed, eat, see].filter(v => v != null), cost = v => v == null ? '' : ' ' + eur(v);
    const made = [s.had ? 'alloggio già prenotato' + cost(bed) : PLAN.hotelOf(s) ? PLAN.hotelOf(s).name + cost(bed) : bed != null ? 'alloggio' + cost(bed) : s.nights ? 'nessun alloggio trovato' : '', eat != null && 'pasti' + cost(eat), see != null && 'attrazioni' + cost(see)].filter(Boolean).join(', ');
    return [s.to.name, s.base != null ? `${fmtDays(s.start, s.end)}, in giornata da ${p.stays[s.base].to.name}` : `${fmtDays(s.start, s.end)}, ${nightsText(s.nights)}`, made.slice(0, 1).toUpperCase() + made.slice(1), known.length ? PLAN.sum(known) : null];
  };
  const headHTML = (k, i) => { const [name, when, what, v] = head(k, i); return `<span class="sumTop"><b>${esc(name)}</b><small>${esc(when)}</small>${what ? `<small>${esc(what)}</small>` : ''}</span><span class="sumPrice">${orDash(v)}</span><span class="chev">›</span>`; };
  const stayBody = i => { const s = p.stays[i], cats = catsBody(i); return `${s.nights || s.had ? part(bedTitle(s), bedBody(i)) + (cats ? part('Le migliori per categoria', cats) : '') : ''}${part('Mangiare', foodBody(s))}${s.sights.length ? part('Cosa visitare', sightsBody(i)) : ''}`; };
  let saving = false;
  const save = async () => {
    if (saving) return; saving = true;
    if (fresh) await readyStops(t, pf.stops);
    t.updated = Date.now();
    try { await DB.putTrip(t); } catch { toast('Il browser non permette di salvare dati'); saving = false; return; }
    keepChoices(p); askPersist(); await loadTrips(); toast('Viaggio salvato'); openViewer(t.id);
  };
  const [s0] = p.stays;
  openPage(`
    <div class="bar"><button class="iconBtn" id="prBack">${fresh ? 'Indietro' : 'Chiudi'}</button><span class="t">${esc(routeText([p.from.name, ...p.stays.map(s => s.to.name)]))}</span>${fresh ? '<button class="iconBtn" id="prSave">Salva</button>' : '<span style="width:60px"></span>'}</div>
    <div id="planRes"><p class="sub" style="margin-top:12px">${esc(fmtRange(p.start, p.end))} · ${nightsText(p.nights)} · ${peopleText(p.people)}</p>
    <div class="card" id="prBudget"></div>
    ${one ? `${card('Come arrivare', legBody(0))}
    ${card(bedTitle(s0), bedBody(0))}${catsBody(0) ? card('Le migliori per categoria', catsBody(0)) : ''}
    ${card('Mangiare', foodBody(s0))}
    ${s0.sights.length ? card('Cosa visitare', sightsBody(0)) : ''}`
    : `<p class="sub">Tocca un riquadro per vedere le alternative e cambiarle.</p>${sections(p).map(([k, i]) => `<details class="card fold${k === 'stays' ? ' stay' : ''}"><summary data-head="${k}-${i}"></summary><div>${k === 'legs' ? legBody(i) : stayBody(i)}</div></details>`).join('')}`}
    ${fresh ? '<button class="btn plan wide" id="prSave2">Salva nei miei trip</button>' : ''}</div>`);
  const draw = () => { // il resto della pagina resta com’è
    $('#prBudget').innerHTML = budgetHTML(p); bindPie();
    for (const el of document.querySelectorAll('[data-head]')) { const [k, i] = el.dataset.head.split('-'); el.innerHTML = headHTML(k, +i); }
    for (const el of document.querySelectorAll('[data-sum]')) el.textContent = orDash(sightsSum(p, p.stays[+el.dataset.sum]));
  };
  draw();
  $('#prBack').onclick = () => {
    if (!fresh) return openViewer(t.id);
    const g = formFrom(t); Object.assign(pf, { home: g.home, last: g.last, wrote: g.wrote }); // le cifre scritte qui restano nella prossima ricerca
    pf.stops.forEach((s, i) => { const { bed, move, sights } = g.stops[i]; Object.assign(s, { bed, move, sights }); });
    renderPlanForm();
  };
  if (fresh) $('#prSave').onclick = $('#prSave2').onclick = save;
  const edited = () => { if (!fresh) { keepTrip(t); keepChoices(p); } };
  $('#pageBody').onclick = e => { // si può toccare tutto il riquadro, tranne link e dettagli
    const b = !e.target.closest('a,summary,.opt details') && e.target.closest('.opt')?.querySelector('[data-pick]'), x = b && p[b.dataset.list][+b.dataset.i];
    if (!b || x.pick === b.dataset.id) return;
    x.pick = b.dataset.id;
    for (const o of document.querySelectorAll(`#planRes [data-list="${b.dataset.list}"][data-i="${b.dataset.i}"]`)) { const on = o === b; o.setAttribute('aria-pressed', on); o.parentElement.classList.toggle('on', on); }
    draw(); edited();
  };
  // spesa e biglietti si correggono senza rifare la ricerca: il grafico segue mentre si scrive
  for (const el of document.querySelectorAll('[data-spent]')) {
    const [list, i] = el.dataset.spent.split('-'), x = p[list][+i];
    el.oninput = () => { const v = PLAN.amount(el.value); if (!Number.isNaN(v)) { x.cost = v; draw(); } };
    el.onchange = () => { if (Number.isNaN(PLAN.amount(el.value))) badSpent(); el.value = spentText(x.cost); edited(); };
  }
  for (const el of document.querySelectorAll('[data-price]')) {
    const [i, j] = el.dataset.price.split('-'), s = p.stays[+i].sights[+j];
    el.oninput = () => {
      const v = PLAN.amount(el.value); if (Number.isNaN(v) || v === s.price) return;
      Object.assign(s, { price: v, src: v == null ? '' : 'tuo' }); el.closest('.sight').querySelector('small').innerHTML = sightSource(s); draw();
    };
    el.onchange = () => { if (Number.isNaN(PLAN.amount(el.value))) toast('Scrivi il prezzo in euro, 0 se è gratis'); el.value = spentText(s.price); if (!fresh) keepTrip(t); };
  }
}

// ---------- avvio ----------
async function loadTrips() {
  try { trips = (await DB.allTrips()).map(upgradeTrip); } catch { trips = []; toast('Il browser non permette di salvare dati'); }
  renderMapTrips(); drawSights();
}
loadTrips();
acceptInvite();
addEventListener('hashchange', acceptInvite);
}
