// Prova di tappe.js (stessa tappa in più trip, voci unite, voto medio): node tools/prova-tappe.js
const A = require('assert'), S = require('../tappe.js');
let n = 0;
const eq = (a, b, m) => { n++; A.deepStrictEqual(a, b, m); };
const box = (w, s, e, n) => ({ type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
const cats = (...v) => Object.fromEntries(['pos', 'menu', 'amb', 'conto', 'torno'].map((c, i) => [c, v[i]]));
const rest = (name, v, loc = null, address = '') => ({ id: name + Math.random(), name, cats: cats(...v), loc, address });
const stop = (key, name, geom, x = {}) => ({ id: key, key, name, geom, restaurants: [], lodgings: [], shops: [], places: [], ...x });
const trip = (id, end, ...stops) => ({ id, title: id, start: end, end, stops });
const names = l => l.map(x => x.name), PALMA = box(2.56, 39.12, 2.98, 39.66);

// ---------- quali sono la stessa tappa ----------
const palma = stop('relation:341321', 'Palma', PALMA);
eq(S.same(palma, stop('relation:2174951', 'Palma', PALMA)), true);                                  // città e comune: stessa area
eq(S.same(palma, stop('relation:341321', 'Palma di Maiorca', box(0, 0, 1, 1))), true);              // stesso codice
eq(S.same(palma, stop('relation:9', 'Maiorca', PALMA)), false);
eq(S.same(stop('a', 'Strasburgo', box(7.688, 48.492, 7.836, 48.646)), stop('b', 'Strasburgo', box(7.538, 48.434, 7.896, 48.702))), false); // la città e il suo circondario
eq(S.same(stop('a', 'Friburgo', box(7.66, 47.9, 7.93, 48.07)), stop('b', 'Friburgo', box(7.13, 46.78, 7.18, 46.82))), false);              // Germania e Svizzera
eq(S.same(palma, stop('m', 'Palma', { type: 'MultiPolygon', coordinates: [PALMA.coordinates, box(2.9, 39.13, 2.95, 39.17).coordinates] })), true);

// ---------- voci unite ----------
const at = [2.65, 39.57], far = [2.70, 39.57]; // 4 km più in là
const crociera = trip('Crociera', '2025-07-19', stop('relation:341321', 'Palma', PALMA, {
  restaurants: [rest('Celler Sa Premsa', [1, 1, 1, 1, .5], at, 'Plaça del Bisbe'), rest('Bar Bosch', [1, .5, .5, 1, 1])],
  shops: [{ id: 's1', name: 'Rialto Living', sells: '', address: '', loc: null }],
  places: [{ id: 'p1', name: 'La Seu', address: '', loc: null, photos: ['f1'] }] }), stop('b', 'Barcellona', box(2.05, 41.3, 2.23, 41.47), { restaurants: [rest('Bar Bosch', [0, 0, 0, 0, .5])] }));
const weekend = trip('Weekend', '2026-05-03', stop('relation:2174951', 'Palma', PALMA, {
  restaurants: [rest('celler  sa prèmsa', [1, 1, 1, .5, .5]), rest('Ca’n Joan', [1, 1, 1, 1, 1]), rest('', [1, 1, 1, 1, 1]), rest('', [0, 0, 0, 0, 0])],
  shops: [{ id: 's2', name: 'Rialto Living', sells: 'Arredamento', address: '', loc: null }, { id: 's3', name: 'Arte Artesanía', sells: 'Gioielli', address: '', loc: null }],
  places: [{ id: 'p2', name: 'Seu', address: '', loc: at, photos: ['f2', 'f3'] }] }));
const gs = S.groups([crociera, weekend]), [p, b] = gs;
eq(gs.map(g => [g.key, g.s.name, g.all.map(x => x.t.id)]), [['relation:341321', 'Palma', ['Crociera', 'Weekend']], ['b', 'Barcellona', ['Crociera']]]);
const r = S.items(p, 'restaurants');
eq(names(r), ['Ca’n Joan', '', 'celler  sa prèmsa', 'Bar Bosch', '']);      // dal voto più alto; chi non ha nome resta separato
eq([r[2].cats, r[2].loc, r[2].address], [cats(1, 1, 1, .75, .5), at, 'Plaça del Bisbe']);           // media 4,25; posizione e indirizzo dall'altro trip
eq(r[2].all.map(o => o.t.id), ['Weekend', 'Crociera']);
eq(S.items(b, 'restaurants').map(x => x.all.length), [1]);                                          // il Bar Bosch di Barcellona non è quello di Palma
eq(S.items(p, 'shops').map(x => [x.name, x.sells, x.all.length]), [['Arte Artesanía', 'Gioielli', 1], ['Rialto Living', 'Arredamento', 2]]);
eq(S.items(p, 'places').map(x => [x.photos, x.loc]), [[['f2', 'f3', 'f1'], at]]);
eq(S.items(p, 'lodgings'), []);

const two = (a, b) => S.items(S.groups([trip('A', '2025-01-01', stop('k', 'X', PALMA, { restaurants: [a] })), trip('B', '2026-01-01', stop('k', 'X', PALMA, { restaurants: [b] }))])[0], 'restaurants');
eq(two(rest('Burger', [1, 1, 1, 1, 1], at), rest('Burger', [0, 1, 0, 0, 0], far)).length, 2);       // due locali della stessa catena
eq(two(rest('Burger', [1, 1, 1, 1, 1], at), rest('Burger', [0, 0, 0, 0, 0], at))[0].cats, cats(.5, .5, .5, .5, .5)); // i voti lasciati a zero contano: 5 e 0 fanno 2,5
eq(two(rest('Burger', [0, 0, 0, 0, 0]), rest('Burger', [0, 0, 0, 0, 0]))[0].cats, cats(0, 0, 0, 0, 0));
eq(names(two(rest('Uno', [1, 1, 1, 1, 0]), rest('Due', [0, 1, 1, 1, 1]))), ['Due', 'Uno']);         // a parità di voto il trip più recente
eq(crociera.stops[0].restaurants[0].cats, cats(1, 1, 1, 1, .5));                                    // i trip salvati non cambiano
console.log(`${n} controlli superati`);
