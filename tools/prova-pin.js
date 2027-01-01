// Prova di pin.js (Paese e suddivisione di ogni tappa, conti dei pin) e dei dati in data/paesi.json, data/confini.json, data/pin: node tools/prova-pin.js
// prova-pin.json: luoghi veri di Nominatim con la forma semplificata, il pin e la suddivisione giusti
const A = require('assert'), fs = require('fs'), path = require('path'), P = require('../pin.js');
const D = path.join(__dirname, '../data/'), J = f => JSON.parse(fs.readFileSync(f, 'utf8'));
let n = 0;
const eq = (a, b, m) => { n++; A.deepStrictEqual(a, b, m); };
const paesi = J(D + 'paesi.json'), confini = J(D + 'confini.json'), atlas = P.atlas(paesi);
atlas.setBorders(confini);
const cache = {}, parts = id => cache[id] = cache[id] || (() => { const d = J(`${D}pin/${id}.json`); return P.parts(id, d, Object.fromEntries((d.f || [id]).map(c => [c, J(`${D}admin1/${c}.json`)]))); })();
const KM = { city: 3, town: 3, municipality: 3, village: 1.2, suburb: 1.2, quarter: 1.2, island: 1.2 }; // come radiusFor in app.js
const circle = ([x, y], km) => ({ type: 'Polygon', coordinates: [[...Array(49)].map((_, i) => { const t = i / 48 * 2 * Math.PI; return [x + km / (111.32 * Math.cos(y * Math.PI / 180)) * Math.cos(t), y + km / 110.57 * Math.sin(t)]; })] });
let k = 0;
const stop = x => ({ id: 's' + ++k, key: 'x:' + x.q, name: x.name, type: x.type, cc: x.cc, center: x.c, geom: x.g || circle(x.c, KM[x.type] || .35) });
const trip = (start, end, stops, cc = '') => ({ id: 't' + ++k, start, end, place: { cc }, stops });

// ---------- luoghi veri ----------
const LUOGHI = J(path.join(__dirname, 'prova-pin.json')), by = Object.fromEntries(LUOGHI.map(x => [x.q, x]));
for (const x of LUOGHI) {
  const s = stop(x), id = atlas.country(s, trip('', '', [s])); eq(id, x.pin, `${x.q}: Paese`);
  const d = id && atlas.get(id).s, v = d && atlas.visited([trip('', '', [s])], '2027-01-01').get(id);
  eq(d ? [...P.visitedParts(v, parts(id))].map(g => parts(id).find(y => y.g === g).n)[0] || '' : '', x.sub || '', `${x.q}: suddivisione`);
}

// punti di posizione nota: [luogo, codice, lon, lat, suddivisione]. Dove la mappa è imprecisa decide il contorno vero
for (const [q, cc, x, y, sub] of [
  ['Concattedrale di San Giovanni', 'MT', 14.5126, 35.8977, 'La Valletta'], ['Cattedrale di Mdina', 'MT', 14.4036, 35.8864, 'Mdina'], ['Ġgantija', 'MT', 14.2692, 36.0472, 'Xagħra'], ['Rotonda di Mosta', 'MT', 14.4258, 35.91, 'Musta'],
  ['Castello di Bled', 'SI', 14.1006, 46.3698, 'Bled'], ['Terme Olimia', 'SI', 15.6063, 46.1519, 'Podčetrtek'], ['Portorose', 'SI', 13.5928, 45.5143, 'Pirano'], ['Grotte di Postumia', 'SI', 14.2035, 45.7827, 'Postumia'],
  ['Victoria Peak', 'HK', 114.1455, 22.2759, 'Centrale e Occidentale'], ['Tsim Sha Tsui', 'HK', 114.1722, 22.2988, 'Yau Tsim Mong'], ['Torre Guaita', 'SM', 12.4503, 43.9345, 'Città di San Marino'], ['Castello di Vaduz', 'LI', 9.5243, 47.1396, 'Vaduz'],
  ['Vecchio Bazar di Skopje', 'MK', 21.4361, 42.0011, 'Čair'], ['Anse Source d’Argent', 'SC', 55.827, -4.3717, 'La Digue'], ['Resort Kuramathi', 'MV', 72.981, 4.261, 'Alif Alif'], ['Ponte di Prizren', 'XK', 20.7397, 42.2094, 'Prizren'],
  ['Schönbrunn', 'AT', 16.3122, 48.1845, 'Vienna'], ['Castello di Praga', 'CZ', 14.4009, 50.09, 'Praga'], ['Museo Guggenheim', 'ES', -2.934, 43.2687, 'Paesi Baschi'], ['Casa Bianca', 'US', -77.0365, 38.8977, 'Washington, D.C.'],
  ['Valle dei Re', 'EG', 32.6014, 25.7402, 'Luxor'], ['Angkor Wat', 'KH', 103.867, 13.4125, 'Siem Reap'], ['Machu Picchu', 'PE', -72.545, -13.1631, 'Cusco'], ['Bora Bora', 'PF', -151.7415, -16.5004, 'Isole Sopravento Settentrionali'],
  ['Laghi di Plitvice', 'HR', 15.6119, 44.8805, 'Lika e Segna'], ['Fortezza di Knin', 'HR', 16.1916, 44.0378, 'Sebenico e Tenin'], ['Göreme', 'TR', 34.8298, 38.6431, 'Nevşehir'], ['Abu Simbel', 'EG', 31.6256, 22.3369, 'Assuan'],
  ['Hurghada', 'EG', 33.8116, 27.2579, 'Mar Rosso'], ['Höfn', 'IS', -15.2021, 64.2539, 'Suðurland'], ['Laguna di Aitutaki', 'CK', -159.7853, -18.8618, 'Aitutaki'],
]) { const s = stop({ q, name: q, type: 'tourism', cc, c: [x, y] }), id = atlas.country(s, trip('', '', [s])); eq([id, P.part(s, parts(id))?.n], [cc, sub], q); }

// ---------- quando un pin si colora e che cosa conta ----------
const box4 = (q, o, s, e, n) => ({ q, name: q, type: 'continent', cc: '', c: [(o + e) / 2, (s + n) / 2], g: { type: 'Polygon', coordinates: [[[o, s], [e, s], [e, n], [o, n], [o, s]]] } });
Object.assign(by, { Europa: box4('Europa', -11, 36, 45, 71), Antartide: box4('Antartide', -180, -90, 180, -65) });
const s = q => stop(by[q]), T = '2027-01-01';
const got = trips => [...atlas.visited(trips, T)].map(([id, v]) => [id, v.total, v.different, v.last]);
eq(got([trip('2027-01-02', '2027-01-09', [s('Roma')])]), []);                                                  // non ancora iniziato
eq(got([trip('2027-01-01', '2027-01-09', [s('Roma')])]), [['IT', 1, 1, '2027-01-09']]);                         // inizia oggi
eq(got([trip('', '', [s('Roma')])]), [['IT', 1, 1, '']]);                                                       // senza date = fatto
eq(got([trip('', '2026-05-03', [s('Roma')]), trip('2027-02-01', '', [s('Milano')])]), [['IT', 1, 1, '2026-05-03']]);
// Parigi due volte e la Corsica una: 3 tappe, 2 diverse; la data è la fine del trip più recente
eq(got([trip('2024-04-01', '2024-04-05', [s('Parigi')]), trip('2026-08-01', '2026-08-20', [s('Corsica'), s('Parigi')])]), [['FR', 3, 2, '2026-08-20']]);
eq(got([trip('2025-01-01', '2025-01-03', [s('Tel Aviv'), s('Gaza'), s('Porto Rico'), s('New York')])]).map(x => x[0]), ['PS', 'PR', 'US']);
eq(got([trip('', '', [s('Europa'), s('Antartide')])]), []);                                                     // nessun Paese ne contiene almeno metà
// le tappe salvate prima delle tappe sparse non hanno il codice: vale quello del luogo del trip, e se il trip è un continente decide la posizione
const old = (q, cc) => { const x = s(q); delete x.cc; x.key += cc; return trip('2024-01-01', '2024-01-02', [x], cc); };
eq([old('Roma', 'IT'), old('Parigi', ''), old('Tel Aviv', ''), old('San Juan, Porto Rico', 'US')].map(t => got([t])[0][0]), ['IT', 'FR', 'PS', 'PR']);
// i confini servono solo se il codice non basta
const B = P.atlas(paesi);
eq([['Roma'], ['Roma', 'New York'], ['Tel Aviv'], ['Betlemme'], ['Europa']].map(l => B.needsBorders([trip('', '', l.map(s))], T)), [false, true, true, false, true]);

// ---------- i dati ----------
const ONU = 'AF AL DZ AD AO AG SA AR AM AU AT AZ BS BH BD BB BE BZ BJ BT BY BO BA BW BR BN BG BF BI KH CM CA CV TD CL CN CY CO KM KP KR CI CR HR CU DK DM EC EG SV AE ER EE SZ ET FJ PH FI FR GA GM GE DE GH JM JP DJ JO GR GD GT GN GW GQ GY HT HN IN ID IR IQ IE IS MH SB IT KZ KE KG KI KW LA LS LV LB LR LY LI LT LU MK MG MW MY MV ML MT MA MR MU MX FM MD MC MN ME MZ MM NA NR NP NI NE NG NO NZ OM NL PK PW PA PG PY PE PL PT QA GB CZ CF CG CD DO RO RW RU KN LC VC WS SM ST SN RS SC SL SG SY SK SI SO ES LK US ZA SD SS SR SE CH TJ TZ TH TL TG TO TT TN TR TM TV UA UG HU UY UZ VU VE VN YE ZM ZW'.split(' '); // senza Israele
const ALTRI = 'PS TW SML VA XK EH NCY TRN ABK OSS CK NU'.split(' '), ids = paesi.map(p => p.id);
eq([ONU.length, [...ONU, ...ALTRI].filter(c => !ids.includes(c)), ids.includes('IL')], [192, [], false]);
eq([new Set(ids).size, new Set(paesi.map(p => p.n)).size], [paesi.length, paesi.length]);
const LINE = /^(M-?[\d.]+[ -][\d.]+l[\d. -]+z)+$/, flag = f => fs.existsSync(`${D}bandiere/${f.toLowerCase()}.webp`);
const box = b => b.length === 4 && b.every(Number.isFinite) && b[2] > 0 && b[3] > 0;
eq(paesi.filter(p => !LINE.test(p.d) || !box(p.b) || !flag(p.id) || !confini[p.id]?.length).map(p => p.id), []);
const used = new Map();
for (const p of paesi) {
  const f = `${D}pin/${p.id}.json`; eq(fs.existsSync(f), !!p.s, p.n); if (!p.s) continue;
  const d = J(f), list = parts(p.id), from = d.f || [p.id];
  eq([d.s.length > 1, new Set(d.s.map(x => x.n)).size], [true, d.s.length], p.n + ': nomi doppi');
  eq(d.s.filter((x, i) => !LINE.test(x.d) || !box(x.b) || !list[i].sh.length || !list[i].map.length || (x.f && !x.f.includes('.') && !flag(x.f))).map(x => x.n), [], p.n);
  for (const x of d.s) for (const g of [x.g, ...(x.u || [])]) { const id = g.includes('|') ? g : from[0] + '|' + g; eq(used.has(id), false, id); used.set(id, p.id); }
}
// ogni suddivisione della mappa sta in un pin, tranne quelle dei Paesi che ne hanno una sola, quelle israeliane, l'Antartide e pezzetti che non sono suddivisioni
const FUORI = ['AE|ARE-344', 'AE|ARE-347', 'AU|ATC+00?', 'CN|PFA+00?', 'GE|GEO-3015', 'KI|KIR+99?', 'NO|BVT+00?', 'NO|NOR-901'], left = {};
for (const f of fs.readdirSync(D + 'admin1')) for (const { properties: { g } } of J(D + 'admin1/' + f).features) if (!used.has(g) && !FUORI.includes(g)) (left[f.slice(0, 2)] = left[f.slice(0, 2)] || new Set()).add(g);
eq(Object.entries(left).filter(([c, v]) => !['IL', 'AQ'].includes(c) && v.size > 1), []);
console.log(`Tutto a posto: ${n} controlli.`);
