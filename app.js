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
async function nominatim(params) {
  const wait = 1100 - (Date.now() - lastQ);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastQ = Date.now();
  const u = new URL('https://nominatim.openstreetmap.org/search');
  const p = { format: 'jsonv2', addressdetails: 1, polygon_geojson: 1, polygon_threshold: 0.001, 'accept-language': 'it', limit: 8, ...params };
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

  // migliori ristoranti (stelline gialle) e miglior albergo (puntino arancione): solo a zoom da quartiere
  map.addImage('best-star', starImage(), { pixelRatio: 2 });
  map.addSource('pois', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'poi-hotel', type: 'circle', source: 'pois', minzoom: 14, filter: ['==', ['get', 'k'], 'lodgings'], paint: { 'circle-color': '#ff8c1a', 'circle-radius': 8, 'circle-stroke-color': '#2a1400', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'poi-rest', type: 'symbol', source: 'pois', minzoom: 14, filter: ['==', ['get', 'k'], 'restaurants'], layout: { 'icon-image': 'best-star', 'icon-allow-overlap': true, 'icon-size': 1 } });
  for (const id of ['stops-fill', 'stops-dot', 'stops-label', 'poi-rest', 'poi-hotel']) {
    map.on('mouseenter', id, () => map.getCanvas().style.cursor = 'pointer');
    map.on('mouseleave', id, () => map.getCanvas().style.cursor = '');
  }
  mapReady = true;
  renderMapTrips();
});

function starImage() {
  const c = document.createElement('canvas'); c.width = c.height = 52;
  const g = c.getContext('2d'); g.beginPath();
  for (let i = 0; i < 10; i++) { const r = i % 2 ? 10 : 23, a = -Math.PI / 2 + i * Math.PI / 5; g.lineTo(26 + r * Math.cos(a), 27 + r * Math.sin(a)); }
  g.closePath(); g.fillStyle = '#ffc93c'; g.fill(); g.lineWidth = 3; g.strokeStyle = '#3a2a00'; g.stroke();
  return g.getImageData(0, 0, 52, 52);
}
let popup;
map.on('click', e => {
  const poi = map.queryRenderedFeatures(e.point, { layers: ['poi-rest', 'poi-hotel'].filter(l => map.getLayer(l)) })[0];
  if (poi) {
    const p = poi.properties, box = document.createElement('div');
    const b = document.createElement('b'); b.textContent = p.name; box.append(b);
    const v = document.createElement('div'); v.className = 'pv';
    v.textContent = p.k === 'restaurants' ? `Ristorante · ${num(p.total)}/5 stelle` : `${p.kind} · ${p.total}/10`; box.append(v);
    if (p.address) { const a = document.createElement('small'); a.textContent = p.address; box.append(a); }
    popup?.remove(); popup = new maplibregl.Popup({ offset: 14, closeButton: false, maxWidth: '260px' }).setLngLat(poi.geometry.coordinates).setDOMContent(box).addTo(map);
    return;
  }
  const layers = map.getZoom() < 13 ? ['stops-label', 'stops-dot', 'stops-fill'] : ['stops-label'];
  const fs = map.queryRenderedFeatures(e.point, { layers: layers.filter(l => map.getLayer(l)) });
  if (!fs.length) { if (!$('#sheet').hidden && selected === null) closeSheet(); return; }
  const ids = new Set(); let name = '';
  for (const f of fs) { JSON.parse(f.properties.trips).forEach(i => ids.add(i)); name = name || f.properties.name; }
  openTripsFor([...ids], name);
});

function renderMapTrips() {
  if (!mapReady) return;
  const byKey = new Map();
  for (const t of trips) for (const s of t.stops) {
    if (!byKey.has(s.key)) byKey.set(s.key, { s, trips: [] });
    byKey.get(s.key).trips.push(t.id);
  }
  const polys = [], pts = [];
  for (const { s, trips: ids } of byKey.values()) {
    const props = { name: s.name, key: s.key, trips: JSON.stringify(ids) };
    polys.push({ type: 'Feature', geometry: s.geom, properties: props });
    pts.push({ type: 'Feature', geometry: { type: 'Point', coordinates: s.center }, properties: props });
  }
  map.getSource('stops').setData({ type: 'FeatureCollection', features: polys });
  map.getSource('pois').setData({ type: 'FeatureCollection', features: bestPois() });
  map.getSource('stopPts').setData({ type: 'FeatureCollection', features: pts });
}

// per ogni tappa (tutti i trip insieme): 5 ristoranti e 1 albergo col totale più alto, solo se "ci ritornerei?" > 0;
// a parità di voto vince il trip più recente
function bestPois() {
  const groups = new Map();
  for (const t of trips) for (const s of t.stops) for (const k of ['restaurants', 'lodgings']) for (const r of s[k]) {
    if (!r.loc || !(r.cats?.torno > 0)) continue;
    const g = s.key + '|' + k;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ r, k, total: total(k, r), when: t.end || t.start || '', upd: t.updated || 0 });
  }
  const out = [];
  for (const [g, list] of groups) {
    list.sort((a, b) => b.total - a.total || b.when.localeCompare(a.when) || b.upd - a.upd);
    for (const x of list.slice(0, x0(g))) out.push({ type: 'Feature', geometry: { type: 'Point', coordinates: x.r.loc }, properties: { k: x.k, name: x.r.name || 'Senza nome', total: x.total, kind: x.r.kind || '', address: x.r.address || '' } });
  }
  return out;
}
const x0 = g => g.endsWith('|restaurants') ? 5 : 1;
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
function tripsAtPlace(p) { return trips.filter(t => t.place.key === p.key || t.stops.some(s => s.key === p.key)); }
function tripItem(t) {
  return `<button class="tripItem" data-trip="${esc(t.id)}"><span><b>${esc(t.title)}</b><small>${esc(fmtRange(t.start, t.end))} · ${t.stops.length} ${t.stops.length === 1 ? 'tappa' : 'tappe'}</small></span><span class="dot"></span></button>`;
}
function renderPlaceSheet() {
  const p = selected, here = tripsAtPlace(p);
  openSheet(`<h2>${esc(p.name)}</h2><p class="sub">${esc(typeName(p.type, p.cc) || p.type || '')}${p.label ? ' · ' + esc(p.label) : ''}</p>
    <button class="btn wide" id="addTrip">+ Aggiungi trip</button>
    ${here.length ? `<h3>I tuoi trip qui</h3>${here.map(tripItem).join('')}` : ''}`);
  $('#addTrip').onclick = () => openEditor(null, p);
  $('#sheetBody').onclick = ev => { const b = ev.target.closest('[data-trip]'); if (b) openViewer(b.dataset.trip); };
}
function openTripsFor(ids, name) {
  const list = trips.filter(t => ids.includes(t.id)).sort((a, b) => (b.start || '').localeCompare(a.start || ''));
  if (list.length === 1) { openViewer(list[0].id); return; }
  selected = null;
  openSheet(`<h2>${esc(name)}</h2><p class="sub">Hai ${list.length} trip qui: quale vuoi vedere?</p>${list.map(tripItem).join('')}`);
  $('#sheetBody').onclick = ev => { const b = ev.target.closest('[data-trip]'); if (b) openViewer(b.dataset.trip); };
}

// ---------- pannelli ----------
function openSheet(html) { $('#sheetBody').innerHTML = html; $('#sheetBody').onclick = null; $('#sheet').hidden = false; $('#sheet').scrollTop = 0; }
function closeSheet() { $('#sheet').hidden = true; }
function openPage(html) { $('#pageBody').onclick = null; $('#pageBody').innerHTML = html; $('#page').hidden = false; $('#page').scrollTop = 0; }
function closePage() { $('#page').hidden = true; $('#pageBody').innerHTML = ''; }

// ---------- stelle (solo visualizzazione) ----------
const STAR = (fill) => `<svg viewBox="0 0 24 24"><defs><linearGradient id="g${fill}"><stop offset="${fill}%" stop-color="#ffc93c"/><stop offset="${fill}%" stop-color="#3a4352"/></linearGradient></defs><path fill="url(#g${fill})" d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5l-5.9 3.1 1.2-6.5L2.5 9.5l6.6-.9z"/></svg>`;
const num = v => String(v).replace('.', ',');
function starsHTML(v) {
  let h = '<span class="stars ro">';
  for (let i = 1; i <= 5; i++) { const f = v >= i ? 100 : v >= i - .5 ? 50 : 0; h += `<span class="s">${STAR(f)}</span>`; }
  return h + `</span><span class="starVal">${num(v)}/5</span>`;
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
  return { id: uid(), key: p.key, name: p.name, type: p.type, center: p.center, geom: p.geom, restaurants: [], lodgings: [], shops: [], places: [] };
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
  <div class="stopSearch"><input class="in" id="stopQ" placeholder="Cerca una tappa in ${esc(d.place.name)}" enterkeyhint="search"><button class="ghost" id="stopGo">Cerca</button></div>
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
    const items = await POI.load(mainBbox(s.geom), draft.place.cc);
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
    if (draft.stops.some(x => x.key === s.key)) { toast('Questa tappa c’è già'); return; }
    draft.stops.push(s); openStops.add(s.id);
    stopResults = []; renderEditorKeepScroll();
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

let stopResults = [];
async function searchStop() {
  const text = $('#stopQ').value.trim(); if (!text) return;
  const out = $('#stopRes'); out.innerHTML = '<div class="loading">Cerco…</div>';
  const b = draft.place.bbox;
  try {
    const params = { q: text, limit: 6 };
    if (b) { params.viewbox = `${b[0]},${b[3]},${b[2]},${b[1]}`; params.bounded = 1; }
    stopResults = await nominatim(params);
    out.innerHTML = stopResults.length
      ? stopResults.map((r, i) => `<button class="res" data-stopres="${i}"><b>${esc(r.name || r.display_name.split(',')[0])}</b><small>${esc(typeLabel(r))} · ${esc(r.display_name)}</small></button>`).join('')
      : `<p class="empty">Nessun risultato dentro ${esc(draft.place.name)}.</p>`;
  } catch (err) { out.innerHTML = `<p class="empty">Ricerca non riuscita: ${esc(err.message)}</p>`; }
}
async function addStopFromPlace() {
  // la tappa coincide con il luogo del trip: ricarico la sua forma
  const p = selected && selected.key === draft.place.key ? selected : null;
  let s;
  if (p) s = { id: uid(), key: p.key, name: p.name, type: p.type, center: p.center, geom: p.geom, restaurants: [], lodgings: [], shops: [], places: [] };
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
    <p class="sub">${esc(fmtRange(t.start, t.end))} · ${esc(t.place.name)}</p>
    ${t.transports.length ? `<div class="card"><h4 class="cardH">Trasporti</h4>${t.transports.map(tr => `<div class="vrow"><span>${esc(tr.type || 'Trasporto')}<small>${esc(tr.note)}</small></span><span class="badge">${tr.score ? tr.score + '/5' : '–'}</span></div>`).join('')}</div>` : ''}
    ${t.stops.map(stop).join('') || '<p class="empty">Nessuna tappa. Tocca Modifica per aggiungerne.</p>'}
  `);
  fillPhotos($('#pageBody'));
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
    <h3>Backup</h3>
    <p class="sub">Trip e foto sono salvati solo su questo dispositivo. Esporta un backup ogni tanto: se cancelli i dati del browser o cambi telefono, lo reimporti da qui.</p>
    <div class="row"><button class="ghost" id="exp">Esporta backup</button><label class="ghost" style="display:inline-grid;place-items:center;border-radius:14px;min-height:46px;padding:0 18px;font-weight:600;cursor:pointer">Importa backup<input type="file" id="imp" accept="application/json,.json" hidden></label></div>
  `);
  $('#mnClose').onclick = closePage;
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
  const data = { app: 'viaggi', version: 1, exported: new Date().toISOString(), trips: await DB.allTrips(), photos: [] };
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
    await loadTrips(); openMenu(); toast(`Importati ${data.trips.length} trip`);
  } catch { toast('Questo file non è un backup valido'); }
}

// ---------- avvio ----------
async function loadTrips() {
  try { trips = (await DB.allTrips()).map(upgradeTrip); } catch { trips = []; toast('Il browser non permette di salvare dati'); }
  renderMapTrips();
}
loadTrips();
}
