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
  map.addLayer({ id: 'stops-fill', type: 'fill', source: 'stops', paint: { 'fill-color': '#3ddc84', 'fill-opacity': .33 } }, firstSym);
  map.addLayer({ id: 'stops-line', type: 'line', source: 'stops', paint: { 'line-color': '#3ddc84', 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1, 12, 2.5] } }, firstSym);
  map.addLayer({ id: 'stops-dot', type: 'circle', source: 'stopPts', paint: { 'circle-color': '#3ddc84', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 4, 8, 6], 'circle-stroke-color': '#06210f', 'circle-stroke-width': 1.5, 'circle-opacity': ['interpolate', ['linear'], ['zoom'], 9, 1, 12, 0], 'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 9, 1, 12, 0] } });
  map.addLayer({ id: 'stops-label', type: 'symbol', source: 'stopPts', layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': ['interpolate', ['linear'], ['zoom'], 2, 12, 10, 15], 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-allow-overlap': false }, paint: { 'text-color': '#7dffb5', 'text-halo-color': '#06140c', 'text-halo-width': 1.8 } });

  for (const id of ['stops-fill', 'stops-dot', 'stops-label']) {
    map.on('mouseenter', id, () => map.getCanvas().style.cursor = 'pointer');
    map.on('mouseleave', id, () => map.getCanvas().style.cursor = '');
  }
  mapReady = true;
  renderMapTrips();
});

map.on('click', e => {
  const fs = map.queryRenderedFeatures(e.point, { layers: ['stops-label', 'stops-dot', 'stops-fill'].filter(l => map.getLayer(l)) });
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
  map.getSource('stopPts').setData({ type: 'FeatureCollection', features: pts });
}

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

// ---------- stelle ----------
const STAR = (fill) => `<svg viewBox="0 0 24 24"><defs><linearGradient id="g${fill}"><stop offset="${fill}%" stop-color="#ffc93c"/><stop offset="${fill}%" stop-color="#3a4352"/></linearGradient></defs><path fill="url(#g${fill})" d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5l-5.9 3.1 1.2-6.5L2.5 9.5l6.6-.9z"/></svg>`;
function starsHTML(v, ro, path = '') {
  let h = `<span class="stars${ro ? ' ro' : ''}" ${path}>`;
  for (let i = 1; i <= 5; i++) { const f = v >= i ? 100 : v >= i - .5 ? 50 : 0; h += `<span class="s" data-n="${i}">${STAR(f)}</span>`; }
  return h + `</span><span class="starVal">${String(v).replace('.', ',')}/5</span>`;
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
  draft = t ? clone(t) : { id: uid(), title: place.name, place: { key: place.key, name: place.name, type: place.type, cc: place.cc, bbox: place.bbox, center: place.center }, start: '', end: '', stops: [], created: Date.now() };
  newPhotos = []; removedPhotos = [];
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
  <h3>Tappe</h3>
  <div class="stopSearch"><input class="in" id="stopQ" placeholder="Cerca una tappa in ${esc(d.place.name)}" enterkeyhint="search"><button class="ghost" id="stopGo">Cerca</button></div>
  <div id="stopRes"></div>
  ${d.stops.some(s => s.key === d.place.key) ? '' : `<button class="ghost wide" id="stopSelf" style="margin-top:8px">Aggiungi ${esc(d.place.name)} come tappa</button>`}
  <div id="stops">${d.stops.map((s, i) => stopEditorHTML(s, i)).join('') || '<p class="empty">Nessuna tappa ancora: cercane una qui sopra.</p>'}</div>
  ${draftOrig ? '<button class="danger wide" id="edDelete" style="margin-top:24px">Elimina trip</button>' : ''}
  `);
  fillPhotos($('#pageBody'));
}
function stopEditorHTML(s, i) {
  const sec = (k, title, addLabel, body) => `<div class="sec"><h4>${title}<button data-add="${k}" data-s="${i}">+ ${addLabel}</button></h4>${body || '<p class="empty">Nessuno</p>'}</div>`;
  const f = (k, j, field, val, ph) => `<input class="in" data-s="${i}" data-k="${k}" data-i="${j}" data-f="${field}" value="${esc(val)}" placeholder="${ph}">`;
  const x = (k, j) => `<button class="x" data-del="${k}" data-s="${i}" data-i="${j}" aria-label="Rimuovi">&times;</button>`;
  return `<details class="card" data-stop="${esc(s.id)}" ${openStops.has(s.id) ? 'open' : ''}>
  <summary><span class="dot"></span>${esc(s.name)}<span class="chev">›</span></summary>
  ${sec('restaurants', 'Ristoranti', 'Ristorante', s.restaurants.map((r, j) => `<div class="item">${x('restaurants', j)}${f('restaurants', j, 'name', r.name, 'Nome del ristorante')}${starsHTML(r.stars, false, `data-s="${i}" data-i="${j}"`)}</div>`).join(''))}
  ${sec('lodgings', 'Dove ho dormito', 'Alloggio', s.lodgings.map((r, j) => `<div class="item">${x('lodgings', j)}${f('lodgings', j, 'name', r.name, 'Nome della struttura')}
     <select class="in" data-s="${i}" data-k="lodgings" data-i="${j}" data-f="kind">${LODGING.map(o => `<option ${o === r.kind ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>
     <div class="score"><input type="range" min="0" max="10" step="1" value="${r.score}" data-s="${i}" data-k="lodgings" data-i="${j}" data-f="score" aria-label="Voto"><b>${r.score}/10</b></div></div>`).join(''))}
  ${sec('shops', 'Negozi interessanti', 'Negozio', s.shops.map((r, j) => `<div class="item">${x('shops', j)}${f('shops', j, 'name', r.name, 'Nome del negozio')}${f('shops', j, 'sells', r.sells, 'Cosa vende')}</div>`).join(''))}
  ${sec('places', 'Luoghi da visitare', 'Luogo', s.places.map((r, j) => `<div class="item">${x('places', j)}${f('places', j, 'name', r.name, 'Nome del luogo')}
     <div class="photos">${r.photos.map((ph, n) => `<div class="ph"><img data-ph="${esc(ph)}" alt=""><button class="x" data-delph="${n}" data-s="${i}" data-i="${j}" aria-label="Rimuovi foto">&times;</button></div>`).join('')}
     <label class="addPh">+ Foto<input type="file" accept="image/*" multiple data-s="${i}" data-i="${j}"></label></div></div>`).join(''))}
  <button class="ghost wide" data-delstop="${i}" style="margin-top:12px">Rimuovi tappa</button>
  </details>`;
}
// eventi dell'editor (delegati)
$('#pageBody').addEventListener('input', e => {
  if (!draft) return;
  const el = e.target;
  if (el.id === 'edTitle') draft.title = el.value;
  else if (el.id === 'edStart') draft.start = el.value;
  else if (el.id === 'edEnd') draft.end = el.value;
  else if (el.dataset.f) {
    const v = el.dataset.f === 'score' ? +el.value : el.value;
    draft.stops[+el.dataset.s][el.dataset.k][+el.dataset.i][el.dataset.f] = v;
    if (el.dataset.f === 'score') el.nextElementSibling.textContent = v + '/10';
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
  const el = e.target;
  // stelle (mezze stelle: metà sinistra = ,5)
  const star = el.closest('.stars:not(.ro) .s');
  if (star) {
    const box = star.closest('.stars'), r = star.getBoundingClientRect();
    const n = +star.dataset.n, v = (e.clientX - r.left) < r.width / 2 ? n - .5 : n;
    const item = draft.stops[+box.dataset.s].restaurants[+box.dataset.i];
    item.stars = item.stars === v ? 0 : v;
    box.nextElementSibling.remove(); box.insertAdjacentHTML('afterend', starsHTML(item.stars, false, `data-s="${box.dataset.s}" data-i="${box.dataset.i}"`)); box.remove();
    return;
  }
  const t = el.closest('button'); if (!t) return;
  if (t.id === 'edCancel') return cancelEditor();
  if (t.id === 'edSave') return saveEditor();
  if (t.id === 'edDelete') return deleteTrip(draft.id);
  if (t.id === 'stopGo') return searchStop();
  if (t.id === 'stopSelf') return addStopFromPlace();
  if (t.dataset.add) {
    const s = draft.stops[+t.dataset.s];
    const blank = { restaurants: { name: '', stars: 0 }, lodgings: { name: '', kind: LODGING[0], score: 7 }, shops: { name: '', sells: '' }, places: { name: '', photos: [] } }[t.dataset.add];
    s[t.dataset.add].push({ id: uid(), ...blank });
    renderEditorKeepScroll(); return;
  }
  if (t.dataset.del) { draft.stops[+t.dataset.s][t.dataset.del].splice(+t.dataset.i, 1); renderEditorKeepScroll(); return; }
  if (t.dataset.delph) {
    const pl = draft.stops[+t.dataset.s].places[+t.dataset.i];
    removedPhotos.push(...pl.photos.splice(+t.dataset.delph, 1)); renderEditorKeepScroll(); return;
  }
  if (t.dataset.delstop) {
    const s = draft.stops[+t.dataset.delstop];
    if (await confirmDlg(`Rimuovere la tappa “${s.name}” con tutte le sue valutazioni?`, 'Rimuovi')) {
      s.places.forEach(p => removedPhotos.push(...p.photos));
      draft.stops.splice(+t.dataset.delstop, 1); renderEditorKeepScroll();
    }
    return;
  }
  if (t.dataset.stopres) {
    const r = stopResults[+t.dataset.stopres];
    const s = blankStop(r);
    if (draft.stops.some(x => x.key === s.key)) { toast('Questa tappa c’è già'); return; }
    draft.stops.push(s); openStops.add(s.id);
    stopResults = []; renderEditorKeepScroll();
    toast(`Tappa aggiunta: ${s.name}`);
  }
});
$('#pageBody').addEventListener('keydown', e => { if (e.target.id === 'stopQ' && e.key === 'Enter') { e.preventDefault(); searchStop(); } });
function renderEditorKeepScroll() { const y = $('#page').scrollTop; renderEditor(); $('#page').scrollTop = y; }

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
    if (s.restaurants.length) parts.push(`<div class="sec"><h4>Ristoranti</h4>${s.restaurants.map(r => `<div class="vrow"><span>${esc(r.name || 'Senza nome')}</span><span>${starsHTML(r.stars, true)}</span></div>`).join('')}</div>`);
    if (s.lodgings.length) parts.push(`<div class="sec"><h4>Dove ho dormito</h4>${s.lodgings.map(r => `<div class="vrow"><span>${esc(r.name || 'Senza nome')}<small>${esc(r.kind)}</small></span><span class="badge">${r.score}/10</span></div>`).join('')}</div>`);
    if (s.shops.length) parts.push(`<div class="sec"><h4>Negozi interessanti</h4>${s.shops.map(r => `<div class="vrow"><span>${esc(r.name || 'Senza nome')}<small>${esc(r.sells)}</small></span></div>`).join('')}</div>`);
    if (s.places.length) parts.push(`<div class="sec"><h4>Luoghi da visitare</h4>${s.places.map(r => `<div style="margin:8px 0 14px"><b>${esc(r.name || 'Senza nome')}</b>${r.photos.length ? `<div class="photos big">${r.photos.map(ph => `<div class="ph"><img data-ph="${esc(ph)}" data-zoom alt=""></div>`).join('')}</div>` : ''}</div>`).join('')}</div>`);
    return `<details class="card" open><summary><span class="dot"></span>${esc(s.name)}<span class="chev">›</span></summary>
      ${parts.join('') || '<p class="empty">Nessuna valutazione per questa tappa.</p>'}
      <button class="ghost wide" data-fly="${esc(s.id)}" style="margin-top:10px">Mostra sulla mappa</button></details>`;
  };
  openPage(`
    <div class="bar"><button class="iconBtn" id="vwClose">Chiudi</button><span class="t">${esc(t.title)}</span><button class="iconBtn" id="vwEdit">Modifica</button></div>
    <h2 style="margin-top:14px">${esc(t.title)}</h2>
    <p class="sub">${esc(fmtRange(t.start, t.end))} · ${esc(t.place.name)}</p>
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
  try { trips = await DB.allTrips(); } catch { trips = []; toast('Il browser non permette di salvare dati'); }
  renderMapTrips();
}
loadTrips();
}
