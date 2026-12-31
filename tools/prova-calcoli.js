// Prova dei calcoli di plan.js con numeri verificati a mano: node tools/prova-calcoli.js
const A = require('assert'), P = require('../plan.js'), AIR = require('../data/aeroporti.json');
let n = 0;
const eq = (a, b, m) => { n++; A.deepStrictEqual(a, b, m); }, near = (a, b, m = '') => { n++; A.ok(Math.abs(a - b) < 1e-6, `${m} ${a} invece di ${b}`); }, fails = async (p, re) => { n++; await A.rejects(p, re); };
const p = P.DEFAULTS;

// ---------- costo generalizzato di una tratta (stesso conto dello script Matlab, per persona) ----------
const by1 = { mode: 1, date: '2027-02-26', time: '08:00' }, by2 = { mode: 2, date: '2027-02-26', time: '10:00' };
const leg = { dep: '2027-02-26 06:30', arr: '2027-02-26 12:00', travel: 180, wait: 90 };
near(P.legCost(leg, by1, p, 1), 1.5 * 2 + 3 * 10 + 1.5 * 50);   // parte 1,5 ore prima
near(P.legCost(leg, by1, p, 3), 3 * (3 + 30 + 75));
near(P.legCost(leg, by2, p, 1), 2 * 5 + 30 + 75);               // arriva 2 ore dopo, anche con uno scalo
near(P.legCost({ dep: '2027-02-26 09:30', arr: '2027-02-26 10:30', travel: 60, wait: 0 }, by1, p, 1), 10);   // partire dopo non pesa
near(P.legCost({ dep: '2027-02-26 22:00', arr: '2027-02-27 01:00', travel: 180, wait: 0 }, by2, p, 1), 15 * 5 + 30);   // arriva il giorno dopo

// ---------- viaggiatori ----------
eq(P.party(2, [1, 8, 13, 16]), { all: 6, air: { adults: 4, children: 1, lap: 1, seat: 0 }, bus: { adults: 3, kids5: 1, kids14: 2 } });
eq(P.party(1, [0, 1]).air, { adults: 1, children: 0, lap: 1, seat: 1 });

// ---------- alloggi ----------
eq([10, 8, 7, 6, 5].map(v => P.scoreCost(v, p)), [0, 10, 15, 30, 45]);
for (const [text, km] of [['1,8 km dal centro', 1.8], ['A 1.8 km dal centro', 1.8], ['350 m dal centro', .35], ['1.200 metri dal centro', 1.2], ['Fermata metro Moyúa a meno di 150 metri', .15], ['1.8 miles from downtown', 1.8 * 1.609344],
  ['96th Street station is within 150 yards', .13716], ['Distanza dal centro: 0,5\u00a0km', .5], ['500 feet from subway', .1524]]) near(P.km(text), km, text);
eq(['5 min a piedi', '', undefined].map(P.km), [null, null, null]);
eq(['Hotel', 'Ostello', 'Hostel', 'Appartamento', 'Aparthotel', 'Bed and breakfast', 'B&B', 'Affittacamere', 'Guest house', 'Casa vacanze', 'Holiday home', 'Villa', 'Campeggio', 'Resort', 'Capsule hotel', '', 'Nave'].map(P.category),
  ['hotel', 'ostello', 'ostello', 'appartamento', 'appartamento', 'bb', 'bb', 'affittacamere', 'affittacamere', 'casa', 'casa', 'casa', 'campeggio', 'hotel', 'hotel', 'altro', 'altro']);
const list = P.parseHotels({ properties: [
  { property_id: 1, name: 'A', type: 'Hotel', extracted_price: 200, distance: '1 km dal centro', public_transport: 'Metro a 100 metri', rating: 8 },
  { property_id: 2, name: 'B', type: 'Hotel', extracted_price: 150, distance: '3 km dal centro', rating: 6, extracted_taxes_and_fees: 6 },
  { property_id: 3, name: 'C', type: 'Ostello', extracted_price: 90, gps_coordinates: { latitude: 43.263, longitude: -2.935 }, rating: 9 },
  { property_id: 3, name: 'C', type: 'Ostello', extracted_price: 90, distance: '0 km', rating: 9 }, { property_id: 4, name: 'senza prezzo', type: 'Hotel' }] }, [-2.935, 43.263]);
const ranked = P.rankHotels(list, 2, p);
eq(ranked.map(h => h.name), ['C', 'A', 'B']);
near(ranked[0].gen, 90 + 2 * (0 + 10 + 5)); near(ranked[1].gen, 200 + 2 * (15 + 1 + 10)); near(ranked[2].gen, 156 + 2 * (45 + 10 + 30));
const many = [...[...Array(8)].map((_, i) => ({ id: 'h' + i, cat: 'hotel', gen: i })), ...[...Array(3)].map((_, i) => ({ id: 'o' + i, cat: 'ostello', gen: 50 + i })), { id: 'b0', cat: 'bb', gen: 60 }];
eq(P.pickHotels(many).top.map(h => h.id), ['h0', 'h1', 'h2', 'h3', 'h4']);
eq(P.pickHotels(many).cats.map(c => [c.cat, c.items.map(h => h.id)]), [['ostello', ['o0', 'o1']], ['bb', ['b0']]]);   // le migliori 2, senza ripetere le prime 5
eq(P.pickHotels(many).rest.map(h => h.id), ['h5', 'h6', 'h7', 'o2']); eq(P.allHotels(P.pickHotels(many)).map(h => h.id).sort(), many.map(h => h.id).sort());   // si può scegliere tra tutti, ognuno una volta sola
eq([P.hotelById(P.pickHotels(many), 'o2').gen, P.hotelById({ top: many.slice(0, 5), cats: [] }, 'h1').gen, P.hotelById(null, 'h1'), P.allHotels(null)], [52, 1, undefined, []]);   // i viaggi salvati prima non hanno le altre

// ---------- pasti ----------
eq([['10-20 €', 'EUR'], ['€20–30', 'GBP'], ['€100+', 'EUR'], ['£10–20', 'GBP'], ['¥1,000–2,000', 'JPY'], ['1.000–2.000\u00a0¥', 'JPY'], ['SEK 100–200', null], ['€€', 'EUR'], [undefined, 'EUR']].map(x => P.parsePrice(...x)),
  [[15, 'EUR'], [25, 'EUR'], [100, 'EUR'], [15, 'GBP'], [1500, 'JPY'], [1500, 'JPY'], [150, 'SEK'], null, null].map(x => x && { value: x[0], currency: x[1] }));
eq(['IT', 'GB', 'BG', 'ZZ', 'US'].map(P.currencyOf), ['EUR', 'GBP', 'EUR', null, 'USD']);
eq([0, 1, 2, 3].map(P.mealsFor), [1, 1, 3, 5]);
const sight = (s, n, d, c) => ({ s, n, d, c });
eq(P.touristZone([sight(99, 'Isolato', 'Museo', [-2.90, 43.263]), sight(90, 'Agenzia', 'Luogo di interesse', [-2.935, 43.267]), sight(50, 'A', 'Chiesa', [-2.934, 43.268]), sight(40, 'B', 'Piazza', [-2.935, 43.267]), sight(30, 'C', 'Ponte', [-2.936, 43.266]),
  sight(200, 'Lontano', 'Museo', [-2, 43.2])], [-2.935, 43.263]).names, ['A', 'B', 'C']);
eq(P.touristZone(null, [1, 2]), { at: [1, 2], names: [] });

// ---------- budget: base + imprevisti ----------
const plan = { modes: [{ mode: 'aereo', price: 300, extra: 120 }], hotels: { top: [{ id: 'x', price: 200 }], cats: [] }, food: { price: 30 }, meals: 3, people: 3, extra: 20, nights: 2, pick: { mode: 'aereo', hotel: 'x' } };
eq(P.budget(plan).items.map(i => Math.round(i.val)), [420, 200, 270, 178]); near(P.budget(plan).total, 890 * 1.2); eq(P.budget(plan).missing, []);
eq(P.budget({ ...plan, pick: {} }).missing, ['trasporto', 'alloggio']); eq(P.budget({ ...plan, nights: 0, pick: { mode: 'aereo' } }).missing, []);
// già prenotato: conta la spesa scritta dall’utente, senza spesa resta fuori dal totale; 0 è una spesa (si dorme da amici)
const own = (booked, more) => { const b = P.budget({ ...plan, modes: [], hotels: null, pick: { mode: '', hotel: '' }, booked, ...more }); return [b.items.slice(0, 2).map(i => i.val), Math.round(b.total * 100) / 100, b.missing, b.unpaid]; };
eq(own({ trasporto: 240.5, alloggio: 0 }), [[240.5, 0], (240.5 + 270) * 1.2, [], []]); eq(own({ trasporto: null, alloggio: 300 }), [[null, 300], 570 * 1.2, [], ['trasporto']]);
eq(own({ trasporto: null }), [[null, null], 324, ['alloggio'], ['trasporto']]); eq(own({ alloggio: null }, { modes: plan.modes, pick: { mode: 'aereo' }, nights: 0 }), [[420, null], 828, [], ['alloggio']]);
eq(['1.250,50', '1250.5', '1250,5', '1.250', '120.50', '80 €', ' 0 ', '1.234.567', '', '  ', null, 'cento', '-5', '1,250.50', '12,5,3'].map(P.amount), [1250.5, 1250.5, 1250.5, 1250, 120.5, 80, 0, NaN, null, null, null, NaN, NaN, NaN, NaN]);

// ---------- scelta dell’alloggio conservata sul dispositivo ----------
const h3 = { type: 'Hotel', cat: 'hotel', centre: 1.23456, transit: null, score: 8.4, reviews: 12, free: false }, picked = { ...plan, from: { key: 'a', name: 'Napoli' }, to: { key: 'b', name: 'Bilbao', cc: 'ES' }, start: '2027-02-26', end: '2027-03-01', nights: 3, adults: 2, kids: [4], rooms: 1, free: true, when: Date.UTC(2026, 11, 31, 15), prefs: { hCentre: 15 },
  hotels: { top: [{ ...h3, id: 'x', price: 200 }], cats: [{ cat: 'ostello', items: [{ ...h3, id: 'y', price: 100 }] }], rest: [{ ...h3, id: 'z', price: 301 }] }, pick: { mode: 'aereo', hotel: 'z', before: 'y' } }, c1 = P.lodgingChoice(picked);
eq(c1.id, 'a|b|2027-02-26|2027-03-01|2|4|1|2026-12-31'); eq(c1.viaggio, { da: 'Napoli', a: 'Bilbao', paese: 'ES', partenza: '2027-02-26', ritorno: '2027-03-01', notti: 3, persone: 3, adulti: 2, eta: [4], camere: 1 }); eq(c1.preferenze, { hCentre: 15 });
eq(c1.alternative.map(x => [x.prezzoNotte, x.gruppo, x.scelto, x.sceltoPrima]), [[66.67, 'migliori', false, false], [33.33, 'categoria', false, true], [100.33, 'altri', true, false]]);
eq(c1.alternative[2], { tipo: 'Hotel', categoria: 'hotel', prezzoNotte: 100.33, kmCentro: 1.235, kmMezzi: null, voto: 8.4, recensioni: 12, cancellazioneGratuita: true, gruppo: 'altri', scelto: true, sceltoPrima: false });

// ---------- scelta del mezzo conservata sul dispositivo: dalle ore salvate si deve poter rifare il costo generalizzato ----------
near(P.airportHours(p), 8); near(P.airportExtra(p, 3).time, 3 * 8 * 10);   // 4 tragitti da un'ora e 2 attese da due ore
const by3 = { mode: 2, date: '2027-03-01', time: '20:00' }, t3 = { out: by1, back: by3, party: { all: 3 } }, air3 = P.airportExtra(p, 3), modes = [
  P.option('aereo', 300, { ...leg, changes: 1 }, { dep: '2027-03-01T18:00', arr: '2027-03-01T21:30', travel: 210, wait: 0, changes: 0 }, t3, p, { extra: air3.money, extraTime: air3.time }),
  P.option('bus', 99.99, { dep: '2027-02-26 09:00', arr: '2027-02-27 08:30', travel: 1350, wait: 60, changes: 2 }, { dep: '2027-02-28 18:00', arr: '2027-03-01 17:00', travel: 1320, wait: 60, changes: 1 }, t3, p)];
const place = (x, center) => ({ ...x, center }), moved = { ...picked, from: place(picked.from, [14.249, 40.836]), to: place(picked.to, [-2.935, 43.263]), out: { mode: 1, time: '08:00' }, back: { mode: 2, time: '20:00' }, modes, prefs: p, pick: { mode: 'bus', beforeMode: 'aereo' } }, c2 = P.modeChoice(moved);
eq([c1.cosa, c2.cosa, c2.id], ['alloggio', 'trasporto', c1.id + '|trasporto']); eq(c2.viaggio, { ...c1.viaggio, km: Math.round(P.dist(moved.from.center, moved.to.center)), contaAndata: 'partenza', oraAndata: '08:00', contaRitorno: 'arrivo', oraRitorno: '20:00' });
eq(c2.alternative[0], { mezzo: 'aereo', prezzoBiglietti: 300, costoAeroporti: 120, oreViaggio: 6.5, oreScalo: 1.5, oreAnticipo: 1.5, oreRitardo: 1.5, oreAeroporti: 8, cambi: 1,
  partenzaAndata: '2027-02-26 06:30', arrivoAndata: '2027-02-26 12:00', partenzaRitorno: '2027-03-01 18:00', arrivoRitorno: '2027-03-01 21:30', scelto: false, sceltoPrima: true });
eq(c2.alternative.map(a => [a.mezzo, a.oreViaggio, a.oreScalo, a.oreAnticipo, a.oreRitardo, a.oreAeroporti, a.cambi, a.scelto, a.sceltoPrima])[1], ['bus', 44.5, 2, 0, 0, 0, 3, true, false]);
modes.forEach((m, i) => { const a = c2.alternative[i]; near(a.prezzoBiglietti + a.costoAeroporti + 3 * (a.oreViaggio * p.votTravel + a.oreScalo * p.votLayover + a.oreAnticipo * p.votEarly + a.oreRitardo * p.votLate + a.oreAeroporti * p.votApt), m.gen, m.mode); });

// ---------- aeroporti: il più vicino sempre, gli altri entro la distanza scelta e senza frontiere da passare ----------
const near2 = (c, km = 60) => P.nearAirports(AIR, c, km).map(a => a.id), at = { napoli: [14.249, 40.836], salerno: [14.766, 40.678], bilbao: [-2.935, 43.263], londra: [-.128, 51.507] };
eq([at.napoli, [2.17, 41.38], [12.483, 41.893], [9.19, 45.464], at.londra].map(c => near2(c)), [['NAP'], ['BCN'], ['CIA', 'FCO'], ['LIN', 'MXP', 'BGY'], ['LCY', 'LHR', 'LGW', 'LTN', 'STN', 'SEN']]);
eq([[103.852, 1.29], [114.163, 22.279], [17.107, 48.148]].map(c => near2(c)), [['XSP', 'SIN'], ['HKG'], ['BTS', 'VIE']]);   // Johor e Shenzhen sono oltre frontiera, Vienna no
eq([near2(at.londra, 0), near2(at.londra, 500).length, near2([14.766, 40.678])], [['LCY'], 7, ['QSR', 'NAP']]);
const pair = (a, b) => { const x = P.airports(AIR, a, b, 60); return [x.from, x.to].map(l => l.map(a => a.id)); };
eq([pair(at.napoli, at.salerno), pair(at.salerno, at.napoli), pair(at.napoli, at.londra)[1].length], [[['NAP'], ['QSR']], [['QSR'], ['NAP']], 6]);   // un aeroporto in comune resta alla città più vicina
eq(['viaggi.x.workers.dev', 'https://viaggi.x.workers.dev/', 'http://viaggi.x.workers.dev', 'http://localhost:9000/a', '', 'non un indirizzo'].map(P.serverUrl), ['https://viaggi.x.workers.dev', 'https://viaggi.x.workers.dev', null, 'http://localhost:9000', null, null]);

(async () => {
  const trip = { start: '2027-02-26', end: '2027-02-28', from: { en: 'Naples', cc: 'IT' }, to: { en: 'Rome', cc: 'IT', name: 'Roma', center: [12.48, 41.89] }, adults: 2, kids: [], party: P.party(2), rooms: 1, out: by1, back: { ...by1, date: '2027-02-28' }, air: { from: [{ id: 'NAP', name: 'Napoli-Capodichino' }], to: [{ id: 'BIO', name: 'Bilbao' }, { id: 'VIT', name: 'Vitoria' }] } };

  // ---------- aereo: si sceglie l'andata, poi il ritorno legato a quell'andata ----------
  const air = (id, time) => ({ id, time }), fl = (price, dep, arr, min, lay, departure_token) => ({ price, departure_token, layovers: lay ? [{ duration: lay, id: 'MAD' }] : undefined,
    flights: lay ? [{ departure_airport: air('NAP', dep), arrival_airport: air('MAD', dep), duration: min / 2 }, { departure_airport: air('MAD', arr), arrival_airport: air('BIO', arr), duration: min / 2 }] : [{ departure_airport: air('NAP', dep), arrival_airport: air('BIO', arr), duration: min }] });
  const asked = [], flights = { search: async q => { asked.push(q); return q.departure_token ? { other_flights: [fl(520, '2027-02-28 05:00', '2027-02-28 07:30', 150), fl(500, '2027-02-28 18:00', '2027-02-28 23:30', 150, 180)] }
    : { best_flights: [fl(400, '2027-02-26 07:00', '2027-02-26 13:00', 160, 120, 't1')], other_flights: [fl(480, '2027-02-26 09:00', '2027-02-26 11:30', 150, 0, 't2')] }; } };
  const [f] = await P.flights(flights, trip, p);
  eq(asked.map(q => [q.departure_id, q.arrival_id]), [['NAP', 'BIO,VIT'], ['NAP', 'BIO,VIT']]);   // tutti gli aeroporti nella stessa ricerca
  eq([f.out.from, f.out.to], ['Napoli-Capodichino (NAP)', 'Bilbao (BIO)']); A.match(decodeURIComponent(f.link), /from NAP to BIO on/); n++;
  eq(asked[1].departure_token, 't2');                            // 480 + 2·25 = 530 batte 400 + 2·(2 + 26,67 + 100) = 657
  eq([f.price, f.back.dep], [520, '2027-02-28 05:00']);         // 520 + 2·(6 + 25) = 582 batte 500 + 2·(25 + 150) = 850
  near(f.extra, 2 * 4 * 10); near(f.extraTime, 2 * 8 * 10); near(f.gen, 520 + 80 + 50 + 62 + 160);
  await fails(P.flights({ search: async () => ({ error: "Google Flights hasn't returned any results for this query." }) }, trip, p), /Nessun volo trovato da NAP a BIO, VIT/);
  await fails(P.flights(flights, { ...trip, air: { from: [{ id: 'NAP' }], to: [{ id: 'NAP' }, { id: 'QSR' }] } }, p), /stesso aeroporto/);

  // ---------- treni e autobus ----------
  const tr = (from, date, h, hs, price) => ({ operator: 'Trenitalia', from, date, departure: `${date}T${h}`, arrival: `${date}T23:00`, durationMinutes: hs ? 70 : 150, changes: 0, isHighSpeed: hs, priceTotal: price });
  const trains = P.parseTrains([tr('Naples', trip.start, '08:10', true, 60), tr('Naples', trip.start, '06:00', true, 50), tr('Naples', trip.start, '09:00', false, 28), tr('Rome', trip.end, '18:00', true, 70), tr('Rome', trip.end, '19:00', false, 28), { error: 'OPERATOR_ERROR' }, tr('Naples', trip.start, '10:00', true, null)], trip);
  const ground = P.groundOptions([trains], trip, p);
  eq(ground.map(o => [o.mode, o.price]), [['av', 50 + 70], ['treno', 28 + 28]]);   // 50 + 2·(4 + 11,67) = 81,3 batte 60 + 23,3 = 83,3
  near(ground[0].time, 2 * (4 + 70 / 6) + 2 * 70 / 6);
  const t = (d, h) => `2027-02-${d}T${h}:00+01:00`, bus = { route: 'Naples -> Rome', date: trip.start, departure: t(26, '09:00'), arrival: t(26, '13:00'), durationMinutes: 240, price: 20, priceWithFee: 22, transfers: 1, meansOfTransport: ['bus'],
    legs: [{ departure: t(26, '09:00'), arrival: t(26, '10:00') }, { departure: t(26, '10:30'), arrival: t(26, '13:00') }] }, home = { ...bus, route: 'Rome -> Naples', date: trip.end, transfers: 0, legs: [{}], priceWithFee: null };
  const buses = P.parseBuses([bus, { ...bus, rideStatus: 'full' }, home], trip);
  eq([buses.out.length, buses.back.length], [1, 1]); eq([buses.out[0].leg.travel, buses.out[0].leg.wait, buses.out[0].price, buses.back[0].price], [210, 30, 22, 20]);
  eq(P.parseBuses([{ ...bus, meansOfTransport: ['train'] }], trip).out[0].mode, 'treno');                    // FlixTrain
  const day = P.parseBuses([bus, { ...home, date: trip.start }], { ...trip, end: trip.start }); eq([day.out.length, day.back.length], [1, 1]);   // andata e ritorno in giornata
  eq(P.groundOptions([{ out: buses.out, back: [] }], trip, p), []);                                          // senza ritorno il mezzo non si propone

  // ---------- alloggi e ristoranti: quali ricerche partono ----------
  const kinds = [], hotels = await P.hotels({ search: async q => { kinds.push(q.property_types || 0); if (q.property_types === 203) return { properties: [{ property_id: 90, name: 'Ostello apposta', type: 'Hostel', extracted_price: 40, rating: 8 }] }; if (q.property_types) throw new Error('non riuscita');
    return { properties: [...Array(6)].map((_, i) => ({ property_id: i, name: 'H' + i, type: i < 5 ? 'Hotel' : 'Ostello', extracted_price: 100 + i, rating: 8 })) }; } }, trip, p);
  eq(kinds.sort(), [0, 201, 203, 208]); eq(hotels.top[0].name, 'Ostello apposta');
  await fails(P.hotels({}, { ...trip, end: trip.start }, p), /in giornata/);
  const pages = [], food = await P.food({ search: async q => { pages.push(q); return { local_results: [...Array(20)].map((_, i) => ({ price: ['10-20 €', '€20–30', '€30–40'][i] || '€€' })) }; } }, trip, p, null);
  eq([food.price, food.n, pages.length, pages[0].ll, pages[1].start], [25, 6, 2, '@41.8900,12.4800,15z', 20]);
  near((await P.food({ search: async () => ({ local_results: [{ price: '£10–20' }, { price: '£20–30' }, { price: '£20–30' }] }), rates: async () => [{ quote: 'GBP', rate: .8 }] }, { ...trip, to: { ...trip.to, cc: 'GB' } }, p, null)).price, 31.25);
  await fails(P.food({ search: async () => ({ local_results: [{ price: '€€' }] }) }, trip, p, null), /non indica i prezzi/);

  // ---------- richieste al server: memoria, errori, ricerche lunghe ----------
  const mem = new Map(), hits = [], R = (b, status = 200) => new Response(JSON.stringify(b), { status }); let next;
  const c = P.client({ url: 'viaggi.x.workers.dev', code: 'segreto-lungo' }, { get: async k => mem.get(k), set: async (k, v) => mem.set(k, v) }, async (u, o) => { hits.push([u.replace('https://viaggi.x.workers.dev', ''), o]); return next(); });
  next = () => R({ local_results: [] }); await c.search({ engine: 'google_maps', q: 'a b', children: 0, x: '' }); await c.search({ q: 'a b', engine: 'google_maps' });
  eq([hits.length, hits[0][0], hits[0][1].headers['X-Codice']], [1, '/cerca?engine=google_maps&q=a+b', 'segreto-lungo']);
  next = () => R({ error: "Google hasn't returned any results for this query." }); await c.search({ engine: 'z' }); await c.search({ engine: 'z' }); eq(hits.length, 3);   // le risposte vuote non si conservano
  for (const [b, s, re] of [[{ error: 'altro' }, 200, /non è riuscita/], [{ errore: 'codice' }, 401, /codice d’accesso/], [{ errore: 'manca_serpapi' }, 503, /SERPAPI_KEY/], [{ errore: 'serpapi', stato: 429, messaggio: 'Your account has run out of searches.' }, 502, /sono finite/],
    [{ errore: 'serpapi', stato: 429, messaggio: 'throughput' }, 502, /un’ora/], [{ errore: 'apify', stato: 402 }, 502, /credito di Apify/], [{ errore: 'apify', stato: 500 }, 502, /non risponde/]]) { next = () => R(b, s); await fails(c.search({ engine: 'x' + s + re }), re); }
  next = () => { throw new TypeError('rete'); }; await fails(c.state(), /connessione/);
  hits.length = 0; const steps = [() => R({ corsa: 'abc12345' }), () => R({ corsa: 'abc12345' }), () => { throw new TypeError('rete'); }, () => R([{ operator: 'Italo' }])]; next = () => steps.shift()();
  eq(await c.ground('treni', { a: 1 }), [{ operator: 'Italo' }]); eq(hits.map(h => h[0]), ['/treni', '/corsa?id=abc12345', '/corsa?id=abc12345', '/corsa?id=abc12345']); await c.ground('treni', { a: 1 }); eq(hits.length, 4);
  next = () => R({ corsa: 'abc12345' }); await fails(c.ground('treni', { a: 2 }), /troppo tempo/);
  next = () => R([{ error: 'OPERATOR_ERROR' }]); await fails(P.trains(c, trip), /Trenitalia e Italo/);
  A.throws(() => P.client({ url: '', code: '' }), /collegamento/);

  // treni e autobus: Milano-Bilbao sì, Napoli-Bilbao no
  const [napoli, milano, bilbao] = [[14.2488, 40.8359], [9.1896, 45.4642], [-2.9350, 43.2630]]; eq([[milano, bilbao], [napoli, milano], [napoli, bilbao]].map(([a, b]) => P.dist(a, b) <= P.MAX_GROUND), [true, true, false]);

  // ---------- utenti invitati ----------
  hits.length = 0; next = () => R({ ok: true }); await c.begin('a|b'); await c.invites(); await c.invite('Anna'); await c.uninvite('abc');
  eq(hits.map(([u, o]) => [o.method, u, o.body]), [['POST', '/pianifica', '{"viaggio":"a|b"}'], ['GET', '/inviti', undefined], ['POST', '/inviti', '{"nome":"Anna"}'], ['DELETE', '/inviti?codice=abc', undefined]]);
  const dal = Date.parse('2027-01-30T00:00Z'); next = () => R({ errore: 'limite', dal }, 403);
  await c.begin('a|b').then(() => A.fail(), e => eq([e.kind, e.code, e.dal, e.message], ['servizio', 'limite', dal, 'Hai già usato la pianificazione di questo mese: la prossima è dal 30 gennaio 2027']));
  for (const [x, re] of [['invito', /non è più valido/], ['riserva', /sono finite/], ['riserva_apify', /treni e autobus/], ['ripetuta', /preferenze di prima/], ['non_iniziata', /scaduta/], ['riservato', /gestisce il server/]]) { next = () => R({ errore: x }, 403); await fails(c.state(), re); }
  console.log(`${n} controlli superati`);
})().catch(e => { console.error(e); process.exit(1); });
