// Prova dei calcoli di plan.js, tratte.js e attrazioni.js con numeri verificati a mano: node tools/prova-calcoli.js
const A = require('assert'), P = require('../plan.js'), T = require('../tratte.js'), S = require('../attrazioni.js'), AIR = require('../data/aeroporti.json');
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
eq([P.hotelById(P.pickHotels(many), 'b0').gen, P.hotelById({ top: many.slice(0, 5), cats: [], rest: many.slice(5) }, 'o2').gen, P.hotelById(P.pickHotels(many), 'o2'), P.hotelById(null, 'h1'), P.allHotels(null)], [60, 52, undefined, undefined, []]);   // rest c’è solo nei viaggi salvati con la versione 8

// ---------- ordine di preferenza: il primo posto non costa nulla, ogni posto più in basso aggiunge il valore scelto ----------
eq([['av', 'bus'], ['av', 'bus'], ['av', 'bus'], [], null, 'av'].map((o, i) => P.rankCost(o, 10, ['av', 'bus', 'aereo', 'av', 'av', 'av'][i])), [0, 10, 20, 0, 0, 0]);   // chi manca dall’elenco va in fondo
eq(p.rankModes, null); eq(P.rankHotels(list, 2, p).map(h => h.pref), [0, 0, 0]);   // senza un ordine non cambia nulla
const liked = P.rankHotels(list, 2, { ...p, rankHotels: ['hotel', 'bb', 'ostello'], stepHotel: 80 });
eq(liked.map(h => [h.name, h.pref]), [['A', 0], ['B', 0], ['C', 2 * 2 * 80]]); near(liked[2].gen, 120 + 320);   // due notti, terzo posto

// ---------- pasti ----------
eq([['10-20 €', 'EUR'], ['€20–30', 'GBP'], ['€100+', 'EUR'], ['£10–20', 'GBP'], ['¥1,000–2,000', 'JPY'], ['1.000–2.000\u00a0¥', 'JPY'], ['SEK 100–200', null], ['€€', 'EUR'], [undefined, 'EUR']].map(x => P.parsePrice(...x)),
  [[15, 'EUR'], [25, 'EUR'], [100, 'EUR'], [15, 'GBP'], [1500, 'JPY'], [1500, 'JPY'], [150, 'SEK'], null, null].map(x => x && { value: x[0], currency: x[1] }));
eq(['IT', 'GB', 'BG', 'ZZ', 'US'].map(P.currencyOf), ['EUR', 'GBP', 'EUR', null, 'USD']);
eq([0, 1, 2, 3].map(P.mealsFor), [1, 1, 3, 5]);
const sight = (s, n, d, c) => ({ s, n, d, c });
eq(P.touristZone([sight(99, 'Isolato', 'Museo', [-2.90, 43.263]), sight(90, 'Agenzia', 'Luogo di interesse', [-2.935, 43.267]), sight(50, 'A', 'Chiesa', [-2.934, 43.268]), sight(40, 'B', 'Piazza', [-2.935, 43.267]), sight(30, 'C', 'Ponte', [-2.936, 43.266]),
  sight(200, 'Lontano', 'Museo', [-2, 43.2])], [-2.935, 43.263]).names, ['A', 'B', 'C']);
eq(P.touristZone(null, [1, 2]), { at: [1, 2], names: [] });

// ---------- budget: base + imprevisti. I viaggi salvati fino alla versione 10 dell’app hanno una tappa sola: si aggiornano quando si aprono ----------
const budget = x => { const b = P.budget(P.upgrade(x)), names = l => l.map(e => e[0]); return { ...b, missing: names(b.missing), unpaid: names(b.unpaid), food: !b.noFood.length }; };
const plan = { modes: [{ mode: 'aereo', price: 300, extra: 120 }], hotels: { top: [{ id: 'x', price: 200 }], cats: [] }, food: { price: 30, src: 'maps' }, meals: 3, people: 3, extra: 20, nights: 2, pick: { mode: 'aereo', hotel: 'x' }, to: { name: 'X' } };
eq(budget(plan).items.map(i => Math.round(i.val)), [420, 200, 270, 178]); near(budget(plan).total, 890 * 1.2); eq(budget(plan).missing, []);
eq(budget({ ...plan, pick: {} }).missing, ['trasporto', 'alloggio']); eq(budget(plan).food, true);
// senza i prezzi dei ristoranti i pasti escono dal conto, anche nei viaggi salvati quando si usava un valore delle Preferenze
for (const food of [{ price: null, src: '', why: 'x' }, { price: 30, src: 'preferenze' }]) { const b = budget({ ...plan, food }); eq([b.items.map(i => i.k).join(), Math.round(b.total * 100) / 100, b.food, b.missing], ['trasporto,alloggio,imprevisti', 744, false, []]); }
 eq(budget({ ...plan, nights: 0, pick: { mode: 'aereo' } }).missing, []);
// già prenotato: conta la spesa scritta dall’utente, senza spesa resta fuori dal totale; 0 è una spesa (si dorme da amici)
const own = (booked, more) => { const b = budget({ ...plan, modes: [], hotels: null, pick: { mode: '', hotel: '' }, booked, ...more }); return [b.items.slice(0, 2).map(i => i.val), Math.round(b.total * 100) / 100, b.missing, b.unpaid]; };
eq(own({ trasporto: 240.5, alloggio: 0 }), [[240.5, 0], (240.5 + 270) * 1.2, [], []]); eq(own({ trasporto: null, alloggio: 300 }), [[null, 300], 570 * 1.2, [], ['trasporto']]);
eq(own({ trasporto: null }), [[null, null], 324, ['alloggio'], ['trasporto']]); eq(own({ alloggio: null }, { modes: plan.modes, pick: { mode: 'aereo' }, nights: 0 }), [[420, null], 828, [], ['alloggio']]);
eq(['1.250,50', '1250.5', '1250,5', '1.250', '120.50', '80 €', ' 0 ', '1.234.567', '', '  ', null, 'cento', '-5', '1,250.50', '12,5,3'].map(P.amount), [1250.5, 1250.5, 1250.5, 1250, 120.5, 80, 0, NaN, null, null, null, NaN, NaN, NaN, NaN]);
// attrazioni: biglietto per persone; quelle senza prezzo restano fuori e si dicono, senza attrazioni la voce non c’è
const seen = (...l) => { const b = budget({ ...plan, sights: l.map(([n, price]) => ({ n, price })) }); return [b.items.map(i => i.k).join(), b.items.find(i => i.k === 'attrazioni')?.val, Math.round(b.total * 100) / 100, b.missing, b.unknown]; }, all5 = 'trasporto,alloggio,pasti,attrazioni,imprevisti';
eq(seen(['Museo', 18], ['Ponte', 0], ['Torre', null]), [all5, 54, (890 + 54) * 1.2, [], ['Torre']]); eq(seen(['Torre', null]), [all5, null, 1068, [], ['Torre']]); eq(seen(['Ponte', 0])[1], 0); eq(seen()[0], 'trasporto,alloggio,pasti,imprevisti');

// ---------- biglietti: prezzo intero di un adulto da testi veri di Wikivoyage ----------
for (const [text, local, v, cur = local] of [['Adults €13 (on-line €12) , discount for students having student ID & 65+, free on the first Sunday each month', 'EUR', 13], ['€10; reduced €7.00, children until 6 - free ticket required', 'EUR', 10], ['10€ - 18€. Free every Sunday after 3:00 pm.', 'EUR', 14], ['5€', 'EUR', 5],
  ['High season (21 Feb-9 Nov; 21 Dec-9 Jan): adult €29 (or €23 for early morning tickets: 08:15 and 08:30), conc €6', 'EUR', 29], ['Under 25 years old €2, over 25 €5', 'EUR', 5], ['Free for Turkish citizens, 20€ for everyone else', 'TRY', 20, 'EUR'], ['Children £5, adults £10', 'GBP', 10], ['¥500 per child, ¥700 per adult', 'JPY', 700],
  ['Free entry, donations welcome', 'EUR', 0], ['For 2025 until major renovation works are complete: free', 'EUR', 0], ['Free, tour £6', 'GBP', 0, 'EUR'], ['Memorial: free; Museum: adult $36, senior $30', 'USD', 36], ['Church: free, monastery: variable', 'EUR', 0], ['Entry 420; free admission on the 2nd and 4th Saturdays of each month', 'JPY', null],
  ['Adult 1,000, student 500, child & senior free', 'JPY', 1000], ['Adults ¥2,400 to the main deck, additional ¥1,100 to the upper deck', 'JPY', 2400], ['Adults 390 Kč, students with ID 310 Kč', 'CZK', 390], ['kr 120, kr 95 for students', 'DKK', 120], ['US$55, under 3 free', 'TRY', 55, 'USD'], ['$15', 'CAD', 15], ['1200 TL', 'TRY', 1200],
  ['€5 per hour', 'EUR', null], ['By ticket', 'EUR', null], ['Entry fees vary by exhibition, some are free', 'JPY', null], ['Free for children', 'EUR', null], ['free on the first Sunday of the month', 'EUR', null], [undefined, 'EUR', null]]) eq(S.parsePrice(text, local), v === null ? null : { value: v, currency: cur }, text);

// ---------- voci di Wikivoyage: campi annidati, collegamenti, voci senza prezzo o di altro tipo ----------
const wiki = `Testo {{see
| name=[[Guggenheim Museum Bilbao]] | alt=Museo Guggenheim <!-- nota --> | url=http://x.org | lat=43.2687 | long=-2.934 | wikidata=Q179199 | lastedit=2023-07-04
| price=Adults {{EUR|18}}; free with [[Bilbao#Card|Bilbao Card]] | content=Un {{convert|10|m}} | alto
}} * {{see | name=Senza prezzo | price= }} {{eat | name=Bar | price=€9}} {{do|name=Funicular|price=&euro;4.30<ref>x</ref>|lat=|long=}}`;
eq(S.listings(wiki, 'Bilbao'), [{ n: 'Guggenheim Museum Bilbao', x: 'Museo Guggenheim', w: 'Q179199', p: 'Adults EUR 18; free with Bilbao Card', e: '2023-07-04', c: [-2.934, 43.2687], g: 'Bilbao' }, { n: 'Funicular', x: '', w: '', p: '€4.30', e: '', c: null, g: 'Bilbao' }]);
const L = (n, w, c, e = '', x = '') => ({ n, x, w, c, e, p: '€1', g: 'G' }), here = [2, 41], up = m => [2, 41 + m / 111195], found = (s, ...l) => S.match(s, l)?.e;
eq(found({ id: 'Q1', n: 'A' }, L('Z', 'Q1', null, '2020-01-01'), L('Z', 'Q1', null, '2024-01-01'), L('A', 'Q2', null, '2026-01-01')), '2024-01-01');   // vale il codice, la più recente
eq(found({ id: 'Q1', n: 'Museo del Louvre', a: ['Louvre Museum'], c: here }, L('Museum of the Louvre', '', up(900), '1')), '1'); eq(found({ id: 'Q1', n: 'Louvre Museum', c: here }, L('Louvre Museum', '', up(1100), '1')), undefined);   // stesso nome, ma altrove
eq([found({ id: 'Q1', n: 'Louvre', c: here }, L('Louvre Museum', '', up(150), '1')), found({ id: 'Q1', n: 'Louvre', c: here }, L('Louvre Museum', '', up(250), '1')), found({ id: 'mano:louvre', n: 'Louvre' }, L('Louvre Museum', '', here, '1'))], ['1', undefined, undefined]);   // nome solo in parte uguale: vale se è proprio lì
eq(['Piazza', 'Chiesa', 'Palazzo', ''].map(d => found({ id: 'Q1', n: 'Piazza del Duomo', d, c: here }, L('Duomo', 'Q9', up(50), '1'))), [undefined, undefined, '1', '1']);   // la piazza non è il Duomo
eq([found({ id: 'Q200642', n: 'Palatino' }, L('Colosseum', 'Q10285', null, '2019-01-01'), L('Forum', 'Q180212', null, '2024-01-01')), S.match({ id: 'Q1470912', n: 'Correr' }, [L('Palazzo', 'Q189883', null), L('Museo', 'Q1470912', null)]).n, S.match({ id: 'Q52517', n: 'Sospiri' }, [L('Museo', 'Q1470912', null), L('Palazzo', 'Q189883', null)]).n], ['2024-01-01', 'Museo', 'Palazzo']);   // stesso biglietto: la voce più recente, poi la propria, poi la principale

// ---------- Google Maps: biglietto ufficiale più economico, altrimenti il rivenditore più economico; niente ridotti ----------
const offer = (title, ...o) => ({ title, options: o.map(([title, price, extracted_price, official_site]) => ({ title, price, extracted_price, official_site, link: 'https://x/' + title })) }), pay = (local, ...admission) => { const t = S.ticket({ admission }, local); return t && [t.value, t.currency, t.official, t.who]; };
eq(pay('EUR', offer('Trip.com', ['Ingresso', '15 €', 15]), offer('Sito', ['Ridotto under 18', '9 €', 9, true], ['Intero', '18 €', 18, true], ['Con audioguida', '25 €', 25, true])), [18, 'EUR', true, 'Sito']);
eq([pay('EUR', offer('A', ['Tour', '$30.50', 30.5]), offer('B', ['Entry', '$17.41', 17.41])), pay('EUR', offer('C', ['Ingresso', 'Gratis', null, true])), pay('EUR'), S.ticket(null, 'EUR')], [[17.41, 'USD', false, 'B'], [0, 'EUR', true, 'C'], null, null]);
eq(S.famous([sight(50, 'Lontano', 'Museo', [3, 41]), sight(20, 'M', 'Museo', here), sight(90, 'Agenzia', 'Luogo di interesse', here), sight(82, 'David', 'Statua', here), sight(54, 'Nike', 'Statua', here), sight(170, 'Libertà', 'Statua', here), sight(30, 'P', 'Ponte', here)], here, 10, 4).map(x => x.n), ['Libertà', 'David', 'P', 'M']);

// ---------- scelta dell’alloggio conservata sul dispositivo ----------
const h3 = { type: 'Hotel', cat: 'hotel', centre: 1.23456, transit: null, score: 8.4, reviews: 12, free: false }, picked = { ...plan, from: { key: 'a', name: 'Napoli' }, to: { key: 'b', name: 'Bilbao', cc: 'ES' }, start: '2027-02-26', end: '2027-03-01', nights: 3, adults: 2, kids: [4], rooms: 1, free: true, when: Date.UTC(2026, 11, 31, 15), prefs: { hCentre: 15 },
  hotels: { top: [{ ...h3, id: 'x', price: 200 }], cats: [{ cat: 'ostello', items: [{ ...h3, id: 'y', price: 100 }] }], rest: [{ ...h3, id: 'z', price: 301 }] }, pick: { mode: 'aereo', hotel: 'z' } }, lodging = x => { const u = P.upgrade(x); return P.lodgingChoice(u, u.stays[0]); }, means = x => { const u = P.upgrade(x); return P.modeChoice(u, u.legs[0]); }, c1 = lodging(picked);
eq(c1.id, 'a|b|2027-02-26|2027-03-01|2|4|1|2026-12-31'); eq(c1.viaggio, { da: 'Napoli', a: 'Bilbao', paese: 'ES', partenza: '2027-02-26', ritorno: '2027-03-01', notti: 3, persone: 3, adulti: 2, eta: [4], camere: 1 }); eq(c1.preferenze, { hCentre: 15 });
eq(c1.alternative.map(x => [x.prezzoNotte, x.gruppo, x.scelto, x.proposto]), [[66.67, 'migliori', false, true], [33.33, 'categoria', false, false], [100.33, 'altri', true, false]]);   // proposto = messo nel budget dall’app
eq(c1.alternative[2], { tipo: 'Hotel', categoria: 'hotel', prezzoNotte: 100.33, kmCentro: 1.235, kmMezzi: null, voto: 8.4, recensioni: 12, cancellazioneGratuita: true, gruppo: 'altri', scelto: true, proposto: false });

// ---------- scelta del mezzo conservata sul dispositivo: dalle ore salvate si deve poter rifare il costo generalizzato ----------
near(P.airportHours(p), 8); near(P.airportExtra(p, 3).time, 3 * 8 * 10);   // 4 tragitti da un'ora e 2 attese da due ore
const by3 = { mode: 2, date: '2027-03-01', time: '20:00' }, t3 = { out: by1, back: by3, party: { all: 3 } }, air3 = P.airportExtra(p, 3), modes = [
  P.option('aereo', 300, { ...leg, changes: 1 }, { dep: '2027-03-01T18:00', arr: '2027-03-01T21:30', travel: 210, wait: 0, changes: 0 }, t3, p, { extra: air3.money, extraTime: air3.time }),
  P.option('bus', 99.99, { dep: '2027-02-26 09:00', arr: '2027-02-27 08:30', travel: 1350, wait: 60, changes: 2 }, { dep: '2027-02-28 18:00', arr: '2027-03-01 17:00', travel: 1320, wait: 60, changes: 1 }, t3, p)];
const place = (x, center) => ({ ...x, center }), moved = { ...picked, from: place(picked.from, [14.249, 40.836]), to: place(picked.to, [-2.935, 43.263]), out: { mode: 1, time: '08:00' }, back: { mode: 2, time: '20:00' }, modes, prefs: p, pick: { mode: 'bus' } }, c2 = means(moved);
eq([c1.cosa, c2.cosa, c2.id], ['alloggio', 'trasporto', c1.id + '|trasporto']); eq(c2.viaggio, { ...c1.viaggio, km: Math.round(P.dist(moved.from.center, moved.to.center)), contaAndata: 'partenza', oraAndata: '08:00', contaRitorno: 'arrivo', oraRitorno: '20:00' });
eq(c2.alternative[0], { mezzo: 'aereo', prezzoBiglietti: 300, costoAeroporti: 120, oreViaggio: 6.5, oreScalo: 1.5, oreAnticipo: 1.5, oreRitardo: 1.5, oreAeroporti: 8, cambi: 1,
  partenzaAndata: '2027-02-26 06:30', arrivoAndata: '2027-02-26 12:00', partenzaRitorno: '2027-03-01 18:00', arrivoRitorno: '2027-03-01 21:30', scelto: false, proposto: true });
eq(c2.alternative.map(a => [a.mezzo, a.oreViaggio, a.oreScalo, a.oreAnticipo, a.oreRitardo, a.oreAeroporti, a.cambi, a.scelto, a.proposto])[1], ['bus', 44.5, 2, 0, 0, 0, 3, true, false]);
modes.forEach((m, i) => { const a = c2.alternative[i]; near(a.prezzoBiglietti + a.costoAeroporti + 3 * (a.oreViaggio * p.votTravel + a.oreScalo * p.votLayover + a.oreAnticipo * p.votEarly + a.oreRitardo * p.votLate + a.oreAeroporti * p.votApt), m.gen, m.mode); });
const ranked2 = P.option('bus', 99.99, modes[1].out, modes[1].back, t3, { ...p, rankModes: ['av', 'treno', 'aereo', 'bus'], stepMode: 10 }); eq(ranked2.pref, 3 * 3 * 10); near(ranked2.gen, modes[1].gen + 90);   // tre persone, quarto posto

// ---------- già prenotato: durate scritte a mano, e nella calibrazione solo dati completi ----------
eq([['', ''], [' ', undefined], ['2', ''], ['', '45'], ['1', '30'], ['0', '90'], ['0', '0']].map(x => P.minutes(...x)), [null, null, 120, 45, 90, 90, 0]);
eq([['-1', '0'], ['1.5', ''], ['', 'x'], ['1e2', '']].map(x => P.minutes(...x)), [NaN, NaN, NaN, NaN]);
const going = { mode: 'aereo', travel: 80, wait: null }, coming = { mode: 'altro', travel: 600, wait: 45 }, had = (booked, h, more) => ({ ...moved, booked: { trasporto: null, alloggio: null, ...booked }, had: h, ...more });
const paid = (x, k) => { const u = P.upgrade(x); return P.bookedChoice(u, k === 'alloggio' ? u.stays[0] : u.legs[0]); };
const b1 = paid(had({ trasporto: 120 }, { out: going, back: coming, cat: '' }), 'trasporto'), b2 = paid(had({ alloggio: 300 }, { out: null, back: null, cat: 'ostello' }), 'alloggio');
eq([b1.id, b1.cosa, b1.giaPrenotato, b1.viaggio.km], [c2.id, 'trasporto', true, c2.viaggio.km]); eq(b1.alternative, [{ mezzoAndata: 'aereo', mezzoRitorno: 'altro', prezzoBiglietti: 120, oreViaggioAndata: 1.333, oreScaloAndata: 0, oreViaggioRitorno: 10, oreScaloRitorno: .75, scelto: true }]);
eq([b2.id, b2.cosa, b2.giaPrenotato, b2.alternative], [c1.id, 'alloggio', true, [{ categoria: 'ostello', prezzoNotte: 300 / moved.nights, scelto: true }]]);
eq([had({}, { out: going, back: coming }), had({ trasporto: 120 }, { out: going, back: null }), had({ trasporto: 120 }, { out: { ...going, mode: '' }, back: coming }), had({ trasporto: 120 }, { out: going, back: { ...coming, travel: null } }), had({ trasporto: 120 }), had({ trasporto: 0 }, { out: { ...going, travel: 0 }, back: coming })].map(x => paid(x, 'trasporto')), Array(6).fill(null));
eq([had({ alloggio: null }, { cat: 'hotel' }), had({ alloggio: 300 }, { cat: '' }), had({ alloggio: 300 }), had({ alloggio: 0 }, { cat: 'hotel' }, { nights: 0 })].map(x => paid(x, 'alloggio')), Array(4).fill(null));
eq(paid(had({ trasporto: 0 }, { out: going, back: coming }), 'trasporto').alternative[0].prezzoBiglietti, 0);   // un viaggio regalato è un dato completo

// ---------- aeroporti: il più vicino sempre, gli altri entro la distanza scelta e senza frontiere da passare ----------
const near2 = (c, km = 60) => P.nearAirports(AIR, c, km).map(a => a.id), at = { napoli: [14.249, 40.836], salerno: [14.766, 40.678], bilbao: [-2.935, 43.263], londra: [-.128, 51.507] };
eq([at.napoli, [2.17, 41.38], [12.483, 41.893], [9.19, 45.464], at.londra].map(c => near2(c)), [['NAP'], ['BCN'], ['CIA', 'FCO'], ['LIN', 'MXP', 'BGY'], ['LCY', 'LHR', 'LGW', 'LTN', 'STN', 'SEN']]);
eq([[103.852, 1.29], [114.163, 22.279], [17.107, 48.148]].map(c => near2(c)), [['XSP', 'SIN'], ['HKG'], ['BTS', 'VIE']]);   // Johor e Shenzhen sono oltre frontiera, Vienna no
eq([near2(at.londra, 0), near2(at.londra, 500).length, near2([14.766, 40.678])], [['LCY'], 7, ['QSR', 'NAP']]);
const pair = (a, b) => { const x = P.airports(AIR, a, b, 60); return [x.from, x.to].map(l => l.map(a => a.id)); };
eq([pair(at.napoli, at.salerno), pair(at.salerno, at.napoli), pair(at.napoli, at.londra)[1].length], [[['NAP'], ['QSR']], [['QSR'], ['NAP']], 6]);   // un aeroporto in comune resta alla città più vicina
eq(['viaggi.x.workers.dev', 'https://viaggi.x.workers.dev/', 'http://viaggi.x.workers.dev', 'http://localhost:9000/a', '', 'non un indirizzo'].map(P.serverUrl), ['https://viaggi.x.workers.dev', 'https://viaggi.x.workers.dev', null, 'http://localhost:9000', null, null]);

// ---------- più tappe: date, spostamenti e pasti ----------
const way = l => [l.a, l.b, l.start.slice(5), l.end ? l.end.slice(5) : null].join(' '), stay = s => [s.start?.slice(5), s.end?.slice(5), s.nights, s.base].join(' ');
const r0 = T.route('2027-07-14', [{ nights: 5 }]), r2 = T.route('2027-07-14', [{ nights: 3 }, { nights: 2 }]);
eq([r0.stays.map(stay), r0.legs.map(way), r0.end], [['07-14 07-19 5 '], ['-1 0 07-14 07-19'], '2027-07-19']); eq(T.route('2027-07-14', [{ nights: 0 }]).legs.map(way), ['-1 0 07-14 07-14']);
eq([r2.stays.map(stay), r2.legs.map(way), r2.legs[0].c, r2.end], [['07-14 07-17 3 ', '07-17 07-19 2 '], ['-1 0 07-14 07-19', '0 1 07-17 '], 1, '2027-07-19']);   // si torna dall’ultima tappa
eq([T.split(r2.legs, false).map(way), T.split(r2.legs, true).map(way), T.split(r0.legs, false).map(way)], [['-1 0 07-14 ', '0 1 07-17 ', '1 -1 07-19 '], ['-1 0 07-14 07-19', '0 1 07-17 '], ['-1 0 07-14 07-19']]);
const rf = T.route('2027-07-14', [{ nights: 3 }, { nights: 2 }], true); eq([rf.legs.map(way), rf.legs[0].c, T.split(rf.legs, false).length], [['-1 0 07-14 07-19', '0 1 07-17 ', '1 0 07-19 '], 0, 3]);   // oppure dalla prima, dopo esserci tornati
const gita = T.route('2027-07-14', [{ nights: 3 }, { nights: 0 }, { nights: 2 }, { nights: 0 }]);   // le gite partono dalla tappa dove si dorme, in un giorno libero
eq([gita.stays.map(stay), gita.legs.map(way), gita.legs[0].c], [['07-14 07-17 3 ', '07-15 07-15 0 0', '07-17 07-19 2 ', '07-18 07-18 0 2'], ['-1 0 07-14 07-19', '0 1 07-15 07-15', '0 2 07-17 ', '2 3 07-18 07-18'], 2]);
const two = T.route('2027-07-14', [{ nights: 3 }, { nights: 0 }, { nights: 0, day: '2027-07-15' }]); eq([two.stays.map(stay), two.stays[1].days, two.legs.map(way)], [['07-14 07-17 3 ', '07-16 07-16 0 0', '07-15 07-15 0 0'], ['2027-07-15', '2027-07-16'], ['-1 0 07-14 07-17', '0 2 07-15 07-15', '0 1 07-16 07-16']]);   // il giorno scelto per una gita non si tocca
eq([T.route('2027-07-14', [{ nights: 1 }, { nights: 0 }]).stays[1].start, T.route('2027-07-14', [{ nights: 2 }, { nights: 0 }, { nights: 0 }]).stays[2].start], [null, null]);   // senza un giorno intero libero la gita non si può fare
eq([[r0, [9]], [r2, [6, 3]], [gita, [5, 1, 2, 1]], [T.route('2027-07-14', [{ nights: 0 }]), [1]]].map(([r, want]) => [T.meals(r.stays), P.sum(T.meals(r.stays)) === P.mealsFor(P.sum(r.stays, s => s.nights)), want]).filter(x => !x[1] || x[0].join() !== x[2].join()), []);   // in tutto sempre due al giorno meno uno

// ---------- traghetti: risposte di Ferryhopper ----------
const spot = (name, en, cc, center, more) => ({ key: en, name, en, cc, center, country: cc, ...more }), HEL = spot('Helsinki', 'Helsinki', 'FI', [24.943, 60.167]), TLL = spot('Tallinn', 'Tallinn', 'EE', [24.745, 59.437]), NAP = spot('Napoli', 'Naples', 'IT', [14.249, 40.836]), PAL = spot('Palermo', 'Palermo', 'IT', [13.356, 38.112]), BAR = spot('Bari', 'Bari', 'IT', [16.869, 41.126]), PAT = spot('Patrasso', 'Patras', 'GR', [21.734, 38.246]), MIL = spot('Milano', 'Milan', 'IT', [9.19, 45.464]), SPL = spot('Spalato', 'Split', 'HR', [16.44, 43.508]);
const acc = (category, cents) => ({ type: 'X', expectedPrice: { totalPriceInCents: cents }, classAnalysis: { capacity: 1, category } }), port = (name, code) => ({ name, code });
const sail = (a, dep, b, arr, accommodations, more) => ({ departurePort: a, arrivalPort: b, departureDateTime: dep + ':00Z', arrivalDateTime: arr + ':00Z', ownerCompany: { name: 'TALLINK SILJA LINE' }, marketingCompany: { name: 'GNV' }, vehicleIsMandatory: false, accommodations, ...more });
const ans = (a, b, ...options) => ({ departurePort: a, arrivalPort: b, options: options.map((segments, id) => ({ id, segments })) }), hel = port('HELSINKI (ALL PORTS)', 'HEL00'), tal = port('TALLINN', 'TAL'), HE = port('HELSINKI', 'HEL');
const [s1, s2] = T.parseFerries(ans(hel, tal, [sail(HE, '2027-07-14T07:30', tal, '2027-07-14T09:30', [acc('CABIN', 8890), acc('SEAT', 3890), acc('DECK', 4990)])], [sail(HE, '2027-07-14T10:00', tal, '2027-07-14T12:00', [acc('CABIN', 8890)], { marketingCompany: null })], [sail(HE, '2027-07-14T11:00', tal, '2027-07-14T13:00', [acc('DECK', 100)], { vehicleIsMandatory: true })]), { from: HEL, to: TLL, people: 3 });
eq([s1.mode, s1.price, s1.leg, s1.link], ['nave', 116.7, { dep: '2027-07-14 07:30', arr: '2027-07-14 09:30', from: 'Helsinki', to: 'Tallinn', travel: 120, wait: 0, changes: 0, via: [], by: ['GNV'] }, 'https://www.ferryhopper.com/en/booking/results?itinerary=HEL,TAL&dates=20270714&passengers=3&vehicles=0&pets=0']);
eq([s2.price, s2.leg.by], [266.7, ['Tallink Silja Line']]);   // la cabina solo se non c’è altro; la corsa per soli veicoli non c’è
const ba = port('BARI', 'BAR'), pa = port('PATRA', 'GRA'), ig = port('IGOUMENITSA', 'IGO'), over = (from, to, ...l) => T.parseFerries(ans(l[0].departurePort, l.at(-1).arrivalPort, l), { from, to, people: 1 }), deck = [acc('DECK', 7420)];
eq(over(BAR, PAT, sail(ba, '2027-06-15T19:00', pa, '2027-06-16T12:30', deck)).map(x => x.leg.travel), [990]);   // 17 ore e mezza sull’orologio, ma in Grecia è un’ora avanti
eq(over(BAR, PAT, sail(ba, '2027-06-15T19:00', ig, '2027-06-16T05:00', deck), sail(ig, '2027-06-16T07:00', pa, '2027-06-16T12:30', deck)).map(x => [x.price, x.leg.travel, x.leg.wait, x.leg.changes, x.leg.via]), [[148.4, 870, 120, 1, ['Igoumenitsa']]]);
eq([over(MIL, SPL, sail(port('MILNA', 'MIL'), '2027-06-15T12:50', port('SPLIT', 'SPA'), '2027-06-15T13:25', deck)), over(NAP, PAL, sail(port('NAPLES', 'NAP'), '2027-06-15T12:50', port('PALERMO', 'PLE'), '2027-06-15T13:25', deck)), T.parseFerries(null, { from: NAP, to: PAL, people: 1 })], [[], [], []]);   // Milna non è Milano; e da Napoli a Palermo in mezz’ora non si va
const serves = (p, en, name = en) => T.servesPlace(p, { name, en });
eq([['HERAKLIO', 'Heraklion'], ['PATRA', 'Patras'], ['TANGER MED', 'Tangier'], ['CIVITAVECCHIA', 'Rome', 'Roma'], ['ATHENS (ALL PORTS)', 'Athens', 'Atene'], ['PIRAEUS', 'Athens', 'Atene'], ['RODOS', 'Rhodes', 'Rodi'], ['THIRA (SANTORINI)', 'Santorini'], ['CASAMICCIOLA', 'Ischia'], ['LAS PALMAS GC', 'Las Palmas de Gran Canaria'], ['BEVERELLO (NAPLES)', 'Naples'], ['EMINONU / SIRKECI (INSTANBUL)', 'Istanbul'], ['KOS', 'Kos', 'Coo'], ['DURRES', 'Durrës', 'Durazzo']].filter(x => !serves(...x)), []);
eq([['MILNA', 'Milan', 'Milano'], ['SYROS', 'Syracuse', 'Siracusa'], ['THIRASIA', 'Riga'], ['ISLA FLOREANA', 'Florence', 'Firenze'], ['TURKEY (ALL PORTS)', 'Turin', 'Torino'], ['ITHAKI (PISAETOS)', 'Pisa'], ['PARADISE COVE', 'Paris', 'Parigi'], ['FUNCHAL', 'Madrid'], ['BURSA', 'Busan'], ['VALENCIA', 'Vancouver'], ['POLAND (ALL PORTS)', 'Portland'], ['PORTO SANTO', 'Porto'], ['LONE PINE', 'Lyon', 'Lione'], ['DUNWICH', 'Munich', 'Monaco di Baviera']].filter(x => serves(...x)), []);   // somiglianze vere, e sbagliate, di Ferryhopper

// ---------- Omio: codici dei luoghi e corse ----------
eq([T.around(60.167, .1), T.around(-33.87, .1), T.around(.02, .1)], [['60.0', '60.1', '60.2'], ['-33.9', '-33.8', '-33.7'], ['-0.0', '0.0', '0.1']]);
const sheet = '"location_name","position_id","ST_AsText"\n"Kesklinna","1","POINT(59.4372 24.7454)"\n"Tallinn","378268","POINT(59.43696 24.75353)"\n"Bad ""X"", Y","3","POINT(-1.5 2)"\n'; eq(T.readCodes(sheet), [{ n: 'Kesklinna', id: '1', c: [24.7454, 59.4372] }, { n: 'Tallinn', id: '378268', c: [24.75353, 59.43696] }, { n: 'Bad "X", Y', id: '3', c: [2, -1.5] }]);
const island = spot('Procida', 'Procida', 'IT', [14.017, 40.76], { wide: true, bbox: [13.99, 40.74, 14.04, 40.775] }), code = (to, ...l) => T.pickCode(l.map(([n, lon, lat], i) => ({ n, id: String(i + 1), c: [lon, lat] })), to);
eq([code(TLL, ['Kesklinna', 24.7451, 59.4371], ['Tallinn', 24.7535, 59.437]), code(island, ['Monte di Procida', 14.053, 40.8]), code({ ...island, name: 'Santorini', en: 'Santorini' }, ['Messaria', 14.02, 40.76], ['Altrove', 14.5, 40.7]), code(TLL, ['Lontano', 24.745, 59.55]), code(TLL, ['Vicino', 24.745, 59.47]), code(TLL)], ['2', '', '1', '', '1', '']);   // prima lo stesso nome; un’isola non vale per la terraferma di fronte
const st = (name, time, iata_code) => ({ name, time, iata_code }), ride = (dep, arr, total_duration, price, segments, more) => ({ departure_station: st('A', dep), arrival_station: st('B', arr), total_duration, price, segments, booking_link: 'https://o/', ...more }), D = '2027-07-17 ', sg = (company, transport_id, duration) => ({ company, transport_id, duration });
const om = T.parseOmio({ trains: [ride(D + '08:12', D + '12:06', 234, 39.13, [sg('Deutsche Bahn', 'ICE 901', 163), sg('Deutsche Bahn', 'RE 7', 65)], { layovers: [{ name: 'Norimberga', duration: 6 }] }), ride(D + '09:00', D + '16:00', 420, 20, [sg('Deutsche Bahn', 'RE 7', 300), sg('Trenitalia', 'Frecciarossa 9515', 60)]), ride('2027-07-18 09:00', '2027-07-18 16:00', 420, 20, []), ride(D + '09:00', D + '16:00', 420, null, [])],
  buses: [ride(D + '07:00', D + '17:35', 635, 37, [sg('FlixBus', 'FlixBus', 635)]), ride(D + '07:00', D + '17:35', 635, 5, [], { car_pooling: true }), ride(D + '07:00', D + '17:35', 635, 5, [], { alternative_route: true })], flights: [{ ...ride(D + '09:55', D + '11:05', 70, 133.07, [sg('Lufthansa', 'LH1949', 70)]), departure_station: st('Brandenburg', D + '09:55', 'BER') }] }, '2027-07-17');
eq(om.map(x => [x.mode, x.price, x.leg.travel, x.leg.wait, x.leg.changes, x.leg.from, x.leg.by.join()]), [['av', 39.13, 228, 6, 1, 'A', 'Deutsche Bahn'], ['treno', 20, 420, 0, 1, 'A', 'Deutsche Bahn,Trenitalia'], ['bus', 37, 635, 0, 0, 'A', 'FlixBus'], ['aereo', 133.07, 70, 0, 0, 'Brandenburg (BER)', 'Lufthansa']]);   // conta il treno su cui si sta di più

// ---------- più tappe: budget e scelte ----------
const fare = (mode, price, extra = 0) => ({ mode, price, extra, gen: price, out: { dep: '2027-07-14 08:00', arr: '2027-07-14 12:00', travel: 180, wait: 60, changes: 1 }, back: null }), bed = (id, price) => ({ top: [{ id, price, name: id }], cats: [] }), cook = price => ({ price, src: 'maps', n: 9, zone: [] });
const tour = { v: 2, when: Date.UTC(2027, 0, 1), from: NAP, start: '2027-07-14', end: '2027-07-19', adults: 2, kids: [], people: 2, rooms: 1, nights: 5, extra: 10, free: true, prefs: p, out: { mode: 1, time: '08:00' }, back: { mode: 1, time: '08:00' }, first: false,
  legs: [{ a: -1, b: 0, c: 0, start: '2027-07-14', end: null, out: { mode: 1, time: '08:00' }, back: null, modes: [fare('aereo', 200, 40)], why: {}, pick: 'aereo' }, { a: 0, b: 1, start: '2027-07-17', end: null, out: { mode: 1, time: '08:00' }, back: null, modes: [fare('nave', 50), fare('bus', 60)], why: {}, pick: 'nave' }, { a: 1, b: -1, c: -1, start: '2027-07-19', end: null, out: { mode: 1, time: '08:00' }, back: null, modes: [], why: {}, pick: '', cost: null }],
  stays: [{ to: HEL, start: '2027-07-14', end: '2027-07-17', nights: 3, base: null, meals: 6, hotels: bed('h', 300), food: cook(20), sights: [{ n: 'Museo', price: 10 }], pick: 'h' }, { to: TLL, start: '2027-07-17', end: '2027-07-19', nights: 2, base: null, meals: 3, hotels: null, food: { price: null, src: '' }, sights: [], pick: '', had: { cat: 'hotel' }, cost: 150 }] };
const bt = P.budget(tour); eq(bt.items.map(i => [i.k, Math.round(i.val * 100) / 100]), [['trasporto', 290], ['alloggio', 450], ['pasti', 240], ['attrazioni', 20], ['imprevisti', 100]]); near(bt.total, 1100);
eq([bt.missing, bt.unpaid, bt.noFood, bt.unknown], [[['trasporto', 2]], [], ['Tallinn'], []]);   // manca il ritorno, e i pasti di Tallinn restano fuori dal conto
const t2 = structuredClone(tour); t2.legs[2].cost = 180; t2.stays[1].cost = null; t2.legs[1].pick = 'bus'; eq([P.budget(t2).items.slice(0, 2).map(i => i.val), P.budget(t2).missing, P.budget(t2).unpaid], [[480, 300], [], [['alloggio', 1]]]);   // il prezzo scritto dall’utente conta
eq([P.upgrade(tour) === tour, P.upgrade(undefined), P.upgrade({ ...plan, start: 'a', end: 'b', booked: { alloggio: 7 }, had: { cat: 'bb' } }).stays[0].had], [true, undefined, { cat: 'bb' }]);
const c3 = P.modeChoice(tour, tour.legs[1]), c4 = P.lodgingChoice(tour, tour.stays[0]), c5 = P.bookedChoice(tour, tour.stays[1]);
eq([c3.id, c3.viaggio.da, c3.viaggio.a, c3.viaggio.ritorno, c3.viaggio.notti, c3.viaggio.contaRitorno, c3.viaggio.oraRitorno], ['Helsinki|Tallinn|2027-07-17||2||1|2027-01-01|trasporto', 'Helsinki', 'Tallinn', null, null, null, null]);
eq([c3.alternative[0].mezzo, c3.alternative[0].oreViaggio, c3.alternative[0].cambi, c3.alternative[0].partenzaRitorno, c3.alternative.map(x => x.scelto)], ['nave', 3, 1, null, [true, false]]); eq([P.airportHours(p, 1), P.airportExtra(p, 2, 1)], [4, { money: 40, time: 80 }]);   // sola andata: la metà
eq([c4.id, c4.alternative[0].prezzoNotte, c5.id, c5.alternative], ['Naples|Helsinki|2027-07-14|2027-07-17|2||1|2027-01-01', 100, 'Naples|Tallinn|2027-07-17|2027-07-19|2||1|2027-01-01', [{ categoria: 'hotel', prezzoNotte: 75, scelto: true }]]);
const jaw = P.choiceId(tour, { a: -1, b: 0, c: 1, start: '2027-07-14', end: '2027-07-19' }); eq(jaw, 'Naples|Helsinki|2027-07-14|2027-07-19|2||1|2027-01-01|trasporto');
const one = { had: { out: { mode: 'nave', travel: 120, wait: null }, back: null }, cost: 40, a: 0, b: 1, start: '2027-07-17', end: null }; eq(P.bookedChoice(tour, one).alternative, [{ mezzoAndata: 'nave', mezzoRitorno: null, prezzoBiglietti: 40, oreViaggioAndata: 2, oreScaloAndata: 0, oreViaggioRitorno: null, oreScaloRitorno: null, scelto: true }]);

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

  // ---------- biglietti: prima Wikivoyage, poi Google Maps per i prezzi che mancano o sono vecchi ----------
  const page = `{{see|name=Nuovo|wikidata=Q1|price=€18|lastedit=${new Date().toISOString().slice(0, 10)}}}{{see|name=Vecchio|wikidata=Q2|price=€12|lastedit=2015-01-01}}{{see|name=Vecchio gratis|wikidata=Q3|price=Free|lastedit=2015-01-01}}{{see|name=In sterline|wikidata=Q4|price=£8|lastedit=${new Date().toISOString().slice(0, 10)}}}`;
  const web = [], wikiOk = async u => { web.push(u); return new Response(JSON.stringify({ query: { pages: [{ title: 'Bilbao/Old Town', revisions: [{ slots: { main: { content: page } } }] }] } })); };
  const shop = (value, official_site) => ({ place_results: { admission: [{ title: 'Trip.com', options: [{ title: 'Ingresso', price: value + ' €', extracted_price: value, official_site, link: 'https://t/' }] }] } }), city = { name: 'Bilbao', cc: 'ES', center: [-2.935, 43.263] };
  const V = (id, d = 'Museo', s = 1, c = [-2.935, 43.263]) => ({ id, n: 'N' + id, a: [], d, s, c }), run = async (sights, answer, web = wikiOk, to = city) => { const asked = [], r = await S.prices({ search: async q => { asked.push(q.place_id || q.q); return answer(q); }, rates: async () => [{ quote: 'GBP', rate: .8 }] }, null, to, sights, web); return [r.list.map(x => [x.id, x.price, x.src]), asked, r.ok, r.list]; };
  const r1 = await run([V('Q1'), V('Q2'), V('Q3'), V('Q4'), V('Q5', 'Piazza'), V('Q6', 'Chiesa'), V('Q7', 'Museo', 9), V('Q8')], q => q.q === 'NQ2, Bilbao' ? shop(16, true) : q.q === 'NQ7, Bilbao' ? shop(21) : q.q === 'NQ6, Bilbao' ? shop(40) : { error: 'niente' });
  eq(r1.slice(0, 3), [[['Q1', 18, 'wikivoyage'], ['Q2', 16, 'maps'], ['Q3', 0, 'wikivoyage'], ['Q4', 10, 'wikivoyage'], ['Q5', 0, 'solito'], ['Q6', 0, 'solito'], ['Q7', 21, 'maps'], ['Q8', null, '']], ['NQ7, Bilbao', 'NQ8, Bilbao', 'NQ6, Bilbao', 'NQ2, Bilbao'], true]);   // una chiesa con le sole visite guidate dei rivenditori si conta gratis
  eq([r1[3][0].year, r1[3][0].link, r1[3][1].who, r1[3][6].who, 'old' in r1[3][0]], [new Date().getFullYear(), 'https://en.wikivoyage.org/wiki/Bilbao%2FOld_Town', '', 'Trip.com', false]);
  eq((await run([V('Q2')], () => { throw new Error('ricerche finite'); }))[0], [['Q2', 12, 'wikivoyage']]);   // se la ricerca non riesce resta il prezzo vecchio
  const down = async () => new Response('', { status: 503 }); eq((await run([V('Q1')], () => { throw new Error('x'); }, down)).slice(0, 3), [[['Q1', null, '']], ['NQ1, Bilbao'], false]);
  const lots = [...Array(9)].map((_, i) => V('Z' + i, 'Museo', i)), r2 = await run(lots, () => ({ error: 'niente' })); eq(r2[1], ['NZ8, Bilbao', 'NZ7, Bilbao', 'NZ6, Bilbao', 'NZ5, Bilbao', 'NZ4, Bilbao']);   // al massimo 5, le più note
  const several = q => q.place_id ? shop(7, true) : { local_results: [{ place_id: 'lontano', gps_coordinates: { latitude: 43.3, longitude: -2.9 } }, { place_id: 'giusto', gps_coordinates: { latitude: 43.2631, longitude: -2.935 } }] };
  eq([(await run([V('Z')], several)).slice(0, 2), (await run([{ ...V('mano:x'), c: null }], several)).slice(0, 2)], [[[['Z', 7, 'maps']], ['NZ, Bilbao', 'giusto']], [[['mano:x', null, '']], ['Nmano:x, Bilbao']]]);   // tra più risultati vale quello in quel punto
  web.length = 0; await run([V('Q1', 'Museo', 1, [-2.935, 43.5]), V('Q2', 'Museo', 1, [-2.93, 43.51]), V('Q3')], () => ({})); eq(web.map(u => new URL(u).searchParams.get('ggscoord')), ['43.26|-2.94', '43.50|-2.94']);   // un’attrazione fuori città ha la sua guida
  web.length = 0; eq(await S.prices({}, null, city, [], wikiOk), { list: [], ok: true }); eq(web.length, 0);
  // un biglietto che vale per più luoghi si conta una volta sola
  const today = new Date().toISOString().slice(0, 10), roma = `{{see|name=Colosseum|wikidata=Q10285|price=€12|lastedit=2015-01-01}}{{see|name=Forum|wikidata=Q180212|price=€18|lastedit=${today}}}{{see|name=Accademia|wikidata=Q10855544|price=€16|lastedit=2015-01-01}}{{see|name=Santa Croce|wikidata=Q51177|price=€8|lastedit=${today}|lat=43.263|long=-2.935}}`;
  const guida = async () => new Response(JSON.stringify({ query: { pages: [{ title: 'Rome', revisions: [{ slots: { main: { content: roma } } }] }] } })), shared = async (sights, answer = () => ({ error: 'niente' })) => { const r = await run(sights, answer, guida); return [r[3].map(x => [x.price, x.src, x.who]), r[1]]; };
  eq(await shared([V('Q10285', 'Museo', 9), V('Q180212', 'Museo', 5), V('Q200642')]), [[[18, 'wikivoyage', undefined], [0, 'compreso', 'NQ10285'], [0, 'compreso', 'NQ10285']], []]);
  eq(await shared([V('Q200642'), V('Q179900', 'Statua')], () => shop(20, true)), [[[18, 'wikivoyage', undefined], [20, 'maps', '']], ['NQ179900, Bilbao']]);   // da soli valgono il biglietto del luogo che li contiene
  eq(await shared([V('Q10855544'), V('Q179900', 'Statua', 9)], () => shop(20, true)), [[[20, 'maps', ''], [0, 'compreso', 'NQ10855544']], ['NQ10855544, Bilbao']]);   // lo stesso prezzo vecchio si ricontrolla una volta
  eq(await shared([V('Q179900', 'Statua', 9), V('Q10855544')], () => shop(11, true)), [[[0, 'compreso', 'NQ10855544'], [11, 'maps', '']], ['NQ10855544, Bilbao']]);   // vale il prezzo nuovo, anche se è più basso
  eq(await shared([V('Q51177', 'Museo', 9), { ...V('Q99', 'Cappella'), a: ['Pazzi Chapel, Santa Croce'] }, { ...V('Q98', 'Piazza'), n: 'Piazza Santa Croce' }]), [[[8, 'wikivoyage', undefined], [0, 'compreso', 'NQ51177'], [0, 'solito', undefined]], []]);
  eq(await shared([V('Q193369', 'Castello', 9), V('Q5949', 'Cattedrale', 8), V('Q1535529', 'Strada')], q => /Q193369/.test(q.q) ? shop(18) : { place_results: {} }), [[[18, 'maps', 'Trip.com'], [0, 'compreso', 'NQ193369'], [0, 'compreso', 'NQ193369']], ['NQ193369, Bilbao', 'NQ5949, Bilbao']]);
  eq(await shared([{ ...V('Q10285'), price: 24, src: 'tuo' }, V('Q180212'), { ...V('Q200642'), price: 5, src: 'tuo' }]), [[[24, 'tuo', undefined], [0, 'compreso', 'NQ10285'], [5, 'tuo', undefined]], []]);   // i prezzi scritti dall’utente non si toccano
  web.length = 0; eq([(await run([{ ...V('Q1'), price: 3, src: 'tuo' }], () => { throw new Error('non serve'); })).slice(0, 3), web.length], [[[['Q1', 3, 'tuo']], [], true], 0]);
  // un’opera dentro un museo non si dice gratis; un belvedere senza biglietti sì, con un biglietto qualsiasi costa
  eq(await shared([V('A', 'Statua', 3), V('B', 'Punto panoramico', 2), V('C', 'Punto panoramico', 1)], q => /NC/.test(q.q) ? shop(40) : { place_results: {} }), [[[null, '', undefined], [0, 'solito', undefined], [40, 'maps', 'Trip.com']], ['NA, Bilbao', 'NB, Bilbao', 'NC, Bilbao']]);

  let busy = 2; const slow = async u => { if (--busy === 1) throw new TypeError('rete'); return busy === 0 ? new Response('', { status: 429, headers: { 'retry-after': '0' } }) : wikiOk(u); }, kept = new Map(), box = { get: async k => kept.get(k), set: async (k, v) => kept.set(k, v) };
  eq((await S.guide(city.center, box, slow)).length, 4); await S.guide(city.center, box, down); eq(kept.size, 1);   // si aspetta e si riprova; poi resta in memoria

  // ---------- indirizzi delle attrazioni e collegamento a Google Maps ----------
  eq([S.street({ road: 'Via Brera', house_number: '28;30', postcode: '20121', city: 'Milano' }), S.street({ road: '-1', pedestrian: 'Piazza del Duomo', town: 'Milano' }), S.street({ quarter: 'Posillipo', suburb: 'Municipalità 1', city: 'Napoli' }), S.street({ postcode: '00120', country: 'Città del Vaticano' }), S.street()],
    ['Via Brera 28/30, 20121 Milano', 'Piazza del Duomo, Milano', 'Posillipo, Napoli', '00120 Città del Vaticano', '']);
  const mi = { name: 'Milano', center: [9.19, 45.464] }, place = (name, lon, lat, category, importance, address = { road: 'Via ' + name, city: 'X' }, more) => ({ name, lon: String(lon), lat: String(lat), category, importance, address, ...more });
  const find = async (s, answers, to = mi) => { const asked = []; const r = await S.locate(s, to, async (p, what = 'search') => { asked.push(what === 'reverse' ? [what, p.lon, p.lat] : [p.q, p.viewbox]); return answers.shift(); }); return [r.addr, r.c, asked]; };
  // col punto di Wikidata: vale il luogo con lo stesso codice, poi uno con una via; il punto non cambia
  eq(await find({ id: 'Q1', n: 'Duomo', c: [9.19, 45.46] }, [[place('Fermata', 9, 45, 'railway', .9), place('Duomo', 9, 45, 'tourism', .1, undefined, { extratags: { wikidata: 'Q1' } })]]), ['Via Duomo, X', [9.19, 45.46], [['Duomo', '9.1860,45.4640,9.1940,45.4560']]]);
  eq((await find({ id: 'Q1', n: 'Galleria', c: [9.19, 45.46] }, [[place('Galleria', 9, 45, 'tourism', .9, { road: '-1', city: 'X' }), place('B', 9, 45, 'amenity', .1, { road: '1F' }), place('Fermata', 9, 45, 'railway', .1), place('C', 9, 45, 'highway', .1)]]))[0], 'Via C, X');
  // senza il codice vale il luogo, non la fermata con lo stesso nome, e la via è quella più vicina
  eq((await find({ id: 'Q1', n: 'Torre', c: [9.19, 45.46] }, [[place('Fermata Torre', 9, 45, 'railway', .1, { road: 'Banchina 1' }), place('Torre', 9, 45, 'tourism', .1, { city: 'X' })], { address: { road: 'Via della Torre;Via B', city: 'X' } }]))[0], 'Via della Torre, X');
  // senza una via (i parchi), o senza risultati, la strada più vicina
  eq(await find({ id: 'Q1', n: 'Parco', c: [9.19, 45.46] }, [[place('Parco', 9, 45, 'leisure', .3, { suburb: 'S', city: 'X' })], place('', 0, 0, '', 0, { road: 'Via Vicina', postcode: '1', city: 'X' })]), ['Via Vicina, 1 X', [9.19, 45.46], [['Parco', '9.1860,45.4640,9.1940,45.4560'], ['reverse', 9.19, 45.46]]]);
  eq((await find({ id: 'Q1', n: 'Parco', c: [9.19, 45.46] }, [[], { error: 'Unable to geocode' }]))[0], '');
  // scritti a mano: prima in città, poi nei dintorni; nome diverso = non trovato
  const byHand = (n, answers, to) => find({ id: 'mano:' + n, n }, answers, to), names = { namedetails: { 'name:it': 'Reggia di Caserta' } };
  eq(await byHand('Acquario civico', [[place('Acquario Civico', 9.18, 45.47, 'tourism', .4)]]), ['Via Acquario Civico, X', [9.18, 45.47], [['Acquario civico', '9.0400,45.6140,9.3400,45.3140']]]);
  eq(await byHand('Reggia di Caserta', [[place('Bar Reggia', 9.19, 45.464, 'amenity', 0)], [place('Svincolo Caserta', 9.3, 45.5, 'highway', .2), place('Palace', 9.43, 45.5, 'historic', .54, undefined, names)]]), ['Via Palace, X', [9.43, 45.5], [['Reggia di Caserta', '9.0400,45.6140,9.3400,45.3140'], ['Reggia di Caserta', '8.1900,46.4640,10.1900,44.4640']]]);
  eq((await byHand('Duomo', [[place('Duomo', 9.1886, 45.4641, 'railway', .25)], [place('Duomo', 9.698, 45.05, 'amenity', .384)]]))[1], [9.1886, 45.4641]);   // la fermata in centro, non il duomo di un’altra città
  eq((await byHand('Capri', [[place('Hotel Capri', 9.19, 45.464, 'tourism', 0)], [place('Capri', 9.4, 45.3, 'place', .6)]]))[1], [9.4, 45.3]);
  eq(await byHand('Niente', [[place('Altro', 9, 45, 'tourism', .9)], []]), ['', null, [['Niente', '9.0400,45.6140,9.3400,45.3140'], ['Niente', '8.1900,46.4640,10.1900,44.4640']]]);
  eq((await byHand('Trulli', [[]], { ...mi, wide: true }))[2], [['Trulli', '7.6900,46.9640,10.6900,43.9640']]);   // una regione si cerca una volta sola, in grande
  await fails(S.locate({ id: 'Q1', n: 'A', c: [1, 2] }, mi, async () => { throw new Error('giù'); }), /giù/);   // un servizio fermo non diventa "non trovato"
  eq([S.mapsLink({ id: 'Q1', n: "Sant'Ambrogio & Co", addr: 'Piazza 1, 20123 Milano' }, mi), S.mapsLink({ id: 'Q1', n: 'A', addr: '' }, mi), S.mapsLink({ id: 'mano:a', n: 'A', addr: 'Via B' }, mi)].map(u => new URL(u)).map(u => [u.origin + u.pathname, u.searchParams.get('api'), u.searchParams.get('query')]),
    [["Sant'Ambrogio & Co, Piazza 1, 20123 Milano"], ['A, Milano'], ['A, Milano']].map(q => ['https://www.google.com/maps/search/', '1', ...q]));

  // ---------- più tappe: sola andata, biglietto unico con ritorno da un’altra città, andata e ritorno in giornata ----------
  {
  asked.length = 0; const single = { ...trip, end: null, back: null }, [f1] = await P.flights(flights, single, p);
  eq([asked.length, asked[0].type, asked[0].return_date, f1.price, f1.back, f1.extra, f1.extraTime], [1, 2, '', 480, null, 40, 80]); A.match(decodeURIComponent(f1.link), / one way$/); n++;
  near(f1.gen, 480 + 40 + 2 * 25 + 80);   // la metà dei costi per gli aeroporti
  asked.length = 0; const jaw2 = { ...trip, air2: { from: [{ id: 'VIT', name: 'Vitoria' }], to: [{ id: 'NAP', name: 'Napoli-Capodichino' }] } }, [f2] = await P.flights(flights, jaw2, p);
  eq([asked.length, asked[0].type, JSON.parse(asked[0].multi_city_json), 'departure_id' in asked[0], asked[1].departure_token, f2.price], [2, 3, [{ departure_id: 'NAP', arrival_id: 'BIO,VIT', date: trip.start }, { departure_id: 'VIT', arrival_id: 'NAP', date: trip.end }], false, 't2', 520]);
  eq((await P.flights(flights, { ...trip, back: { ...trip.back, after: '2027-02-28 12:00' } }, p))[0].back.dep, '2027-02-28 18:00');   // prima si deve tornare nella città da cui parte il volo
  const at = (h1, h2, price = 10) => ({ mode: 'nave', price, link: '', leg: { dep: '2027-02-26 ' + h1, arr: '2027-02-26 ' + h2, travel: 120, wait: 0, changes: 0, by: [] } }), daily = { ...trip, end: trip.start, back: { mode: 1, date: trip.start, time: '17:00' } }, both = (outs, backs) => P.groundOptions([{ out: outs, back: backs }], daily, p).map(o => [o.out.dep.slice(11), o.back.dep.slice(11)]);
  eq(both([at('08:00', '10:00'), at('12:00', '14:00', 1)], [at('15:00', '17:00'), at('18:00', '20:00')]), [['08:00', '18:00']]);   // 5 ore sul posto, e ripartire prima delle 17 costa
  eq([both([at('12:00', '14:00')], [at('15:00', '17:00'), at('17:00', '19:00')]), both([at('12:00', '14:00')], [at('15:00', '17:00')])], [[['12:00', '17:00']], []]);   // se non si può, almeno 2
  eq(P.groundOptions([{ out: [at('08:00', '10:00')], back: [] }], single, p).map(o => [o.mode, o.price, o.back]), [['nave', 10, null]]);

  // ---------- traghetti: richieste a Ferryhopper ----------
  const box = () => { const m = {}; return { m, get: async k => m[k], set: async (k, v, days) => { m[k] = v; m.days = days; } }; }, sse = (x, status = 200) => new Response('event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id: 1, result: x }) + '\n\n', { status });
  const legsOf = l => ({ structuredContent: { legs: [l] } }), no = text => ({ isError: true, content: [{ type: 'text', text }] }), calls = [], say = (...l) => async (u, o) => { calls.push([u, JSON.parse(o.body).params, o.headers.Accept]); const x = l.length > 1 ? l.shift() : l[0]; if (x instanceof Error) throw x; return x(); };
  const good = ans(hel, tal, [sail(HE, '2027-07-17T07:30', tal, '2027-07-17T09:30', [acc('DECK', 3890)])]), want = { from: HEL, to: TLL, date: '2027-07-17', people: 2 }, mem = box();
  eq((await T.ferries(want, mem, say(() => sse(legsOf(good))))).list.map(x => x.price), [77.8]); eq(calls, [['https://mcp.ferryhopper.com/mcp', { name: 'search_ferry_trips', arguments: { legs: [{ departureLocation: 'Helsinki', arrivalLocation: 'Tallinn', departureDate: '2027-07-17' }] } }, 'application/json, text/event-stream']]);
  eq([(await T.ferries(want, mem, say(new Error('non serve')))).list.length, mem.m.days], [1, 15 / 1440]);   // un quarto d’ora al massimo
  eq(await T.ferries(want, null, say(() => sse(no('NO_ROUTE_FOUND: No itineraries')))), { list: [], route: false }); eq(await T.ferries(want, null, say(() => sse(legsOf(ans(hel, tal))))), { list: [], route: true });   // la rotta c’è, ma non quel giorno
  eq(await T.ferries({ ...want, from: MIL, to: SPL }, null, say(() => sse(legsOf(ans(port('MILNA', 'MIL'), port('SPLIT', 'SPA')))))), { list: [], route: false });
  calls.length = 0; eq((await T.ferries(want, null, say(() => new Response('', { status: 429 }), () => sse(legsOf(good))))).list.length, 1); eq(calls.length, 2);
  await fails(T.ferries(want, null, say(() => sse(no('INTERNAL')))), /Ferryhopper non risponde/); await fails(T.ferries(want, null, say(new TypeError('rete'))), /Ferryhopper non risponde/); await fails(T.ferries(want, null, say(() => new Response('<html>'))), /Ferryhopper non risponde/);

  // ---------- Omio: il codice dei luoghi dall’elenco pubblico ----------
  const urls = [], list = async u => { urls.push(new URL(u)); return new Response(sheet); }, codes = box(); eq([await T.placeCode(TLL, codes, list), await T.placeCode(TLL, codes, list), urls.length, codes.m.days], ['378268', '378268', 1, 30]);
  eq([urls[0].host + urls[0].pathname, urls[0].searchParams.get('sheet'), urls[0].searchParams.get('tq')], ['docs.google.com/spreadsheets/d/1WHREajBiMC86_A3EwZPdpHZjSPtMK-4SVfGDrhl7Trw/gviz/tq', 'City IDs', "select C,D,G where B='EE' and (G starts with 'POINT(59.2' or G starts with 'POINT(59.3' or G starts with 'POINT(59.4' or G starts with 'POINT(59.5' or G starts with 'POINT(59.6')"]);
  await fails(T.placeCode(HEL, null, async () => new Response('<html>accesso negato')), /elenco dei luoghi di Omio/); await fails(T.placeCode(HEL, null, async () => { throw new TypeError('rete'); }), /elenco dei luoghi di Omio/);

  // ---------- quali mezzi si cercano: la regola dei 500 km ----------
  const ROM = spot('Roma', 'Rome', 'IT', [12.483, 41.893]), PAR = spot('Parigi', 'Paris', 'FR', [2.352, 48.857]), STO = spot('Stoccolma', 'Stockholm', 'SE', [18.071, 59.325]), BRU = spot('Bruxelles', 'Brussels', 'BE', [4.352, 50.847]), NYC = spot('New York', 'New York', 'US', [-74.006, 40.713]);
  const gf = (price, from, to, h1 = '09:00', h2 = '10:00') => q => { const d = q.type === 3 && q.departure_token ? JSON.parse(q.multi_city_json)[1].date : q.departure_token ? q.return_date : q.type === 3 ? JSON.parse(q.multi_city_json)[0].date : q.outbound_date; return { best_flights: [{ price, departure_token: 'tk', flights: [{ departure_airport: { id: from, time: `${d} ${h1}` }, arrival_airport: { id: to, time: `${d} ${h2}` }, duration: 60, airline: 'AY' }] }] }; };
  async function go(t, { prefs, omio, fly, rail = [], coach = [], ship = () => sse(no('NO_ROUTE_FOUND')) } = {}) { // quali servizi si sono chiamati e che cosa ne è uscito
    const log = [], api = { search: async q => { log.push(q.engine === 'omio' ? `omio ${q.departure_id}>${q.arrival_id} ${q.outbound_date.slice(5)} ${q.outbound_time || '-'}` : `voli ${q.type}${q.departure_token ? ' ritorno' : ''}`); const x = (q.engine === 'omio' ? omio : fly) || {}; return typeof x === 'function' ? x(q) : x; }, ground: async (k, b) => { log.push(`${k} ${b.returnDate ? 'andata e ritorno' : 'sola andata'}`); return k === 'treni' ? rail : coach; } };
    const fetcher = async (u, o) => { if (!/ferryhopper/.test(u)) return new Response(`"location_name","position_id","ST_AsText"\n"${/'EE'/.test(decodeURIComponent(u).replace(/\+/g, ' ')) ? `Tallinn","1","POINT(59.437 24.7535)"` : `Helsinki","2","POINT(60.167 24.943)"`}\n`); const l = JSON.parse(o.body).params.arguments.legs[0]; log.push(`traghetti ${l.departureDate.slice(5)}`); return ship(l); };
    const day = { mode: 1, time: '08:00' }, full = { end: null, adults: 2, kids: [], party: P.party(2), home: false, open: null, ...t }, r = await T.move({ ...full, out: { ...day, date: t.start }, back: full.end && { ...day, date: full.end, ...t.back } }, { ...p, ...prefs }, { api, cache: null, fetcher, airports: async () => AIR });
    return { ...r, log: log.sort(), modes: r.modes.map(m => [m.mode, m.price]) };
  }
  const boat = l => sse(legsOf(ans(hel, tal, [sail(HE, l.departureDate + 'T08:30', tal, l.departureDate + 'T10:30', [acc('DECK', 2500)])]))), trainsTo = { trains: [ride(D + '09:00', D + '13:00', 240, 60, [sg('X', 'Y', 240)])] };
  const hop = { from: HEL, to: TLL, start: '2027-07-17' }, m1 = await go(hop, { ship: boat, omio: trainsTo });
  eq([m1.modes, m1.log, Object.keys(m1.why), m1.air], [[['nave', 50], ['treno', 60]], ['omio 2>1 07-17 08:00', 'traghetti 07-17'], ['aereo', 'av', 'bus'], null]); A.match(m1.why.aereo, /82 km.*sotto i 500 km.*150 €/); n++;   // (50 + 2·20) / 2 = 45 € a persona: gli aerei non si cercano
  const m2 = await go(hop, { ship: boat, omio: trainsTo, prefs: { airMax: 30 }, fly: gf(180, 'HEL', 'TLL') }); eq([m2.modes, m2.log, 'aereo' in m2.why], [[['nave', 50], ['treno', 60], ['aereo', 180]], ['omio 2>1 07-17 08:00', 'traghetti 07-17', 'voli 2'], false]);   // soglia più bassa: allora si cercano, di sola andata
  const withAir = { ...trainsTo, flights: [ride(D + '09:00', D + '09:40', 40, 90, [sg('Finnair', 'AY', 40)])] }; eq([(await go(hop, { ship: boat, omio: withAir })).modes.map(m => m[0]), (await go(hop, { ship: boat, omio: withAir, prefs: { airMax: 30 } })).log.includes('voli 2')], [['nave', 'treno'], false]);   // se l’aereo è già tra le risposte di Omio non serve un’altra ricerca
  const m3 = await go(hop, { omio: {}, fly: gf(180, 'HEL', 'TLL') }); eq([m3.modes, 'nave' in m3.why], [[['aereo', 180]], false]);   // nessun altro mezzo: resta l’aereo, e una rotta che non esiste non si nomina
  const m4 = await go({ ...hop, end: '2027-07-17', back: { time: '17:00' } }, { ship: boat, omio: {}, fly: {} }); eq([m4.modes, m4.log], [[], ['omio 1>2 07-17 17:00', 'omio 2>1 07-17 08:00', 'traghetti 07-17', 'traghetti 07-17', 'voli 1']]); A.match(m4.why.nave, /tornare in giornata/); n++;   // in giornata servono due ricerche per servizio, e qui il traghetto di ritorno manca
  const near2 = { from: NAP, to: ROM, start: '2027-07-14', end: '2027-07-19', home: true }, rails = [['Naples', '2027-07-14'], ['Rome', '2027-07-19']].map(([from, date]) => ({ operator: 'Italo', from, date, departure: `${date}T09:00`, arrival: `${date}T10:10`, durationMinutes: 70, changes: 0, isHighSpeed: true, priceTotal: 50 }));
  const m5 = await go(near2, { rail: rails }); eq([m5.modes, m5.log, Object.keys(m5.why)], [[['av', 100]], ['autobus andata e ritorno', 'traghetti 07-14', 'traghetti 07-19', 'treni andata e ritorno'], ['aereo', 'treno', 'bus']]);   // la regola vale anche da casa
  eq((await go(near2, { fly: gf(90, 'NAP', 'FCO') })).log.filter(x => /voli/.test(x)), ['voli 1', 'voli 1 ritorno']); eq((await go(near2, { rail: rails, prefs: { airMax: 20 }, fly: gf(90, 'NAP', 'FCO') })).modes.map(m => m[0]), ['av', 'aereo']);   // (100 + 2·2·11,67) / 4 = 36,7 € a persona e a tratta
  eq((await go({ ...near2, to: PAR }, { fly: gf(200, 'NAP', 'ORY') })).log, ['traghetti 07-14', 'traghetti 07-19', 'voli 1', 'voli 1 ritorno']);   // oltre i 1000 km treni e autobus da casa non si cercano
  const m6 = await go({ from: HEL, to: BRU, start: '2027-07-17' }, { fly: gf(200, 'HEL', 'BRU') }); eq([m6.modes, m6.log], [[['aereo', 200]], ['traghetti 07-17', 'voli 2']]); A.match(m6.why.treno, /oltre 1000 km/); n++;   // tra due tappe lontane nemmeno con Omio
  eq((await go({ ...near2, to: NYC, open: PAR }, { fly: gf(900, 'NAP', 'JFK') })).log, ['voli 3', 'voli 3 ritorno']);   // biglietto unico: si va a New York e si torna da Parigi
  const broken = await go(hop, { omio: () => { throw Object.assign(new Error('Ricerche finite'), { kind: 'servizio' }); }, ship: () => new Response('<html>'), fly: () => { throw Object.assign(new Error('Voli fermi'), { kind: 'servizio' }); } }); eq([broken.modes, broken.why], [[], { aereo: 'Voli fermi', av: 'Ricerche finite', treno: 'Ricerche finite', bus: 'Ricerche finite', nave: 'Ferryhopper non risponde: riprova più tardi' }]);
  const shares = { left: 5 }, twice = []; for (const q of ['a', 'b']) twice.push((await S.prices({ search: async x => ({ error: 'niente' }), rates: async () => [] }, null, city, [...Array(4)].map((_, i) => V(q + i, 'Museo', i)), down, shares)).list.length); eq([twice, shares.left], [[4, 4], 0]);   // le 5 ricerche dei biglietti si dividono tra le tappe
  }

  // ---------- richieste al server: memoria, errori, ricerche lunghe ----------
  const mem = new Map(), hits = [], R = (b, status = 200) => new Response(JSON.stringify(b), { status }); let next;
  const c = P.client({ url: 'viaggi.x.workers.dev', code: 'segreto-lungo' }, { get: async k => mem.get(k), set: async (k, v) => mem.set(k, v) }, async (u, o) => { hits.push([u.replace('https://viaggi.x.workers.dev', ''), o]); return next(); });
  next = () => R({ local_results: [] }); await c.search({ engine: 'google_maps', q: 'a b', children: 0, x: '' }); await c.search({ q: 'a b', engine: 'google_maps' });
  eq([hits.length, hits[0][0], hits[0][1].headers['X-Codice']], [1, '/cerca?engine=google_maps&q=a+b', 'segreto-lungo']);
  next = () => R({ error: "Google hasn't returned any results for this query." }); await c.search({ engine: 'z' }); await c.search({ engine: 'z' }); eq(hits.length, 3);   // le risposte vuote non si conservano
  await c.search({ engine: 'm' }, 30, true); eq((await c.search({ engine: 'm' }, 30, true)).error.length > 9, true); eq(hits.length, 4); next = () => R({ error: 'Internal error' }); for (let i = 0; i < 2; i++) await fails(c.search({ engine: 'n' }, 30, true), /non è riuscita/); eq(hits.length, 6);   // salvo quelle delle attrazioni, mai gli errori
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
