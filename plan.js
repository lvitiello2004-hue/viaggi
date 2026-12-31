// Pianificazione dei viaggi: confronto tra i mezzi, alloggi, pasti e budget.
// Qui ci sono solo i calcoli e le richieste al server (server/worker.js), niente interfaccia.
// Costo generalizzato = prezzo vero + valore in euro del tempo e delle scomodità: serve solo a scegliere,
// nel budget entrano soltanto i prezzi veri.
const PLAN = (() => {
  const VERSION = 1;

  // ---------- parametri modificabili in Impostazioni > Preferenze dell'Utente ----------
  const DEFAULTS = {
    mode: 1, timeDep: '08:00', timeArr: '10:00',            // 1 = conta l'ora di partenza, 2 = conta l'ora di arrivo
    votEarly: 2, votLate: 5, votTravel: 10, votLayover: 50, // €/h a persona
    aptKm: 60, aptCost: 10, aptMin: 60, aptWait: 120, votApt: 10, // aeroporti entro questi km dal centro; € e minuti per ogni tragitto, minuti prima del volo, €/h
    hCentre: 15, hTransit: 10,                              // €/km a notte: dal centro, dai mezzi pubblici
    hPoint: 5, hLow: 15, hFree: true,                       // € a notte per ogni punto sotto il 10 e sotto il 7; solo cancellazione gratuita
    extra: 20,                                              // % di imprevisti
    rankModes: null, stepMode: 10,                          // mezzi dal preferito all’ultimo (null = nessun ordine); € a persona per ogni posto più in basso
    rankHotels: null, stepHotel: 5,                         // lo stesso per le categorie di alloggi, € a notte
  };
  const LOW = 7;            // sotto questo voto ogni punto pesa hLow invece di hPoint
  const NO_TRANSIT = 1;     // km dai mezzi pubblici se Booking non li indica (li mostra solo quando sono vicini)
  const MAX_GROUND = 1000;  // km in linea d'aria oltre i quali treni e autobus non si cercano, per risparmiare il credito di Apify
  const FEW = 5;            // con meno alloggi di così in una categoria si fa una ricerca apposta
  const DAY = 864e5, HOUR = 36e5;

  // ---------- utilità ----------
  const sum = (a, f = x => x) => a.reduce((t, x) => t + (f(x) || 0), 0);
  function median(a) {
    const s = a.filter(x => x != null && !Number.isNaN(x)).sort((x, y) => x - y), n = s.length;
    return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null;
  }
  const rad = Math.PI / 180;
  function dist([x1, y1], [x2, y2]) { // km in linea d'aria tra due punti [lon, lat]
    const h = Math.sin((y2 - y1) * rad / 2) ** 2 + Math.cos(y1 * rad) * Math.cos(y2 * rad) * Math.sin((x2 - x1) * rad / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(h));
  }
  const fold = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  const wall = s => Date.parse(String(s).slice(0, 16).replace(' ', 'T') + 'Z'); // ora dell'orologio nel posto, senza fuso
  const nights = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
  const best = (list, cost) => list.reduce((m, x) => { const c = cost(x); return !m || c < m.c || (c === m.c && x.price < m.x.price) ? { x, c } : m; }, null);
  // valore in euro dell’ordine di preferenza: il primo posto non costa nulla, ogni posto più in basso aggiunge step
  const rankCost = (order, step, id) => Array.isArray(order) && order.length ? (order.includes(id) ? order.indexOf(id) : order.length) * step : 0;
  const problem = (text, kind = 'vuoto') => Object.assign(new Error(text), { kind });

  // viaggiatori: per gli aerei è adulto chi ha almeno 12 anni, per FlixBus chi ne ha almeno 15
  function party(adults, kids = []) {
    const n = (a, b) => kids.filter(k => k >= a && k <= b).length;
    const babies = n(0, 1), lap = Math.min(babies, adults); // in braccio un neonato per adulto, gli altri vogliono un posto
    return { all: adults + kids.length, air: { adults: adults + n(12, 17), children: n(2, 11), lap, seat: babies - lap }, bus: { adults: adults + n(15, 17), kids5: n(0, 5), kids14: n(6, 14) } };
  }

  // ---------- costo generalizzato di una tratta ----------
  // leg: { dep, arr: ora locale, travel, wait: minuti in viaggio e di attesa tra una corsa e l'altra }
  // want: { mode, date, time }. Con mode 1 pesa partire prima dell'ora scelta, con mode 2 arrivare dopo.
  function legHours(leg, want) {
    const target = wall(want.date + ' ' + want.time);
    return {
      early: want.mode === 1 ? Math.max(0, (target - wall(leg.dep)) / HOUR) : 0,
      late: want.mode === 2 ? Math.max(0, (wall(leg.arr) - target) / HOUR) : 0, travel: leg.travel / 60, wait: leg.wait / 60,
    };
  }
  function legCost(leg, want, p, people) {
    const h = legHours(leg, want);
    return people * (h.early * p.votEarly + h.late * p.votLate + h.travel * p.votTravel + h.wait * p.votLayover);
  }

  // ---------- aereo ----------
  // aeroporti: [IATA, nome, lon, lat, paese]
  const SCHENGEN = 'AT BE BG CH CZ DE DK EE ES FI FR GR HR HU IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK'.split(' ');
  // gli aeroporti di una città: il più vicino c'è sempre, gli altri entro max km (al massimo 7, il limite di Google Voli)
  // e senza una frontiera da passare: Vienna va bene per Bratislava, Johor in Malesia non va bene per Singapore
  function nearAirports(list, at, max) {
    const l = list.map(a => ({ id: a[0], name: a[1], cc: a[4], km: dist(at, [a[2], a[3]]) })).sort((a, b) => a.km - b.km), first = l[0];
    const open = a => a.cc === first.cc || (SCHENGEN.includes(a.cc) && SCHENGEN.includes(first.cc));
    return l.filter(a => a === first || (a.km <= max && open(a))).slice(0, 7);
  }
  // un aeroporto vicino a entrambe le città resta a quella che ce l'ha più vicino
  function airports(list, from, to, max) {
    const a = nearAirports(list, from, max), b = nearAirports(list, to, max);
    const own = (l, other) => l.filter((x, i) => !i || !other.some((y, j) => y.id === x.id && (!j || y.km <= x.km)));
    return { from: own(a, b), to: own(b, a) };
  }
  function parseFlights(j) {
    return [...(j?.best_flights || []), ...(j?.other_flights || [])].filter(f => f.price > 0 && f.flights?.length).map(f => {
      const a = f.flights[0].departure_airport, z = f.flights.at(-1).arrival_airport, lay = f.layovers || [];
      return {
        price: f.price, token: f.departure_token || '',
        leg: {
          dep: a.time, arr: z.time, from: a.id, to: z.id, travel: sum(f.flights, s => s.duration), wait: sum(lay, l => l.duration),
          changes: f.flights.length - 1, via: lay.map(l => l.id || l.name), by: [...new Set(f.flights.map(s => s.airline))],
        },
      };
    });
  }
  // soldi e tempo per gli aeroporti: 4 tragitti (casa-aeroporto e aeroporto-città, andata e ritorno) e 2 attese prima del volo
  const airportHours = p => (4 * p.aptMin + 2 * p.aptWait) / 60; // a testa
  const airportExtra = (p, people) => ({ money: people * 4 * p.aptCost, time: people * airportHours(p) * p.votApt });
  async function flights(api, t, p) {
    const { from, to } = t.air, ids = (l, sep) => l.map(a => a.id).join(sep);
    if (from[0].id === to[0].id) throw problem(`Partenza e destinazione hanno lo stesso aeroporto (${from[0].id})`);
    const n = t.party.all, q = { // più aeroporti separati da virgole contano come una sola ricerca
      engine: 'google_flights', type: 1, departure_id: ids(from, ','), arrival_id: ids(to, ','), outbound_date: t.start, return_date: t.end,
      adults: t.party.air.adults, children: t.party.air.children, infants_on_lap: t.party.air.lap, infants_in_seat: t.party.air.seat, currency: 'EUR', hl: 'it', gl: 'it',
    };
    const none = `Nessun volo trovato da ${ids(from, ', ')} a ${ids(to, ', ')} in queste date`;
    const go = await api.search(q);
    const out = best(parseFlights(go).filter(f => f.token), f => f.price + legCost(f.leg, t.out, p, n));
    if (!out) throw problem(none);
    // il prezzo che arriva col ritorno è già quello di andata e ritorno insieme
    const back = best(parseFlights(await api.search({ ...q, departure_token: out.x.token })), f => f.price + legCost(f.leg, t.back, p, n));
    if (!back) throw problem(none);
    const x = airportExtra(p, n), link = go.search_metadata?.google_flights_url, leg = out.x.leg;
    const name = id => { const a = [...from, ...to].find(a => a.id === id); return a ? `${a.name} (${id})` : id; }, named = l => ({ ...l, from: name(l.from), to: name(l.to) });
    return [option('aereo', back.x.price, named(leg), named(back.x.leg), t, p, { extra: x.money, extraTime: x.time, link: /^https:\/\/www\.google\./.test(link || '') ? link : `https://www.google.com/travel/flights?hl=it&curr=EUR&q=${encodeURIComponent(`Flights from ${leg.from} to ${leg.to} on ${t.start} through ${t.end}`)}` })];
  }
  // un mezzo con la sua andata e il suo ritorno: price = biglietti, extra = altri soldi veri, pref = ordine di preferenza, gen = costo generalizzato
  function option(mode, price, out, back, t, p, more = {}) {
    const n = t.party.all, time = legCost(out, t.out, p, n) + legCost(back, t.back, p, n), o = { mode, price, extra: 0, extraTime: 0, link: '', ...more, out, back, time, pref: n * rankCost(p.rankModes, p.stepMode, mode) };
    o.gen = o.price + o.extra + o.time + o.extraTime + o.pref;
    return o;
  }

  // ---------- treni e autobus ----------
  function parseTrains(rows, t) {
    const out = [], back = [];
    for (const r of rows || []) {
      if (r.error || !(r.priceTotal > 0) || !r.departure || !r.arrival) continue;
      const x = {
        price: r.priceTotal, mode: r.isHighSpeed === true ? 'av' : 'treno', link: r.bookingUrl || '',
        leg: { dep: r.departure, arr: r.arrival, from: r.fromStation, to: r.toStation, travel: r.durationMinutes ?? (wall(r.arrival) - wall(r.departure)) / 6e4, wait: 0, changes: r.changes || 0, by: [r.operator], code: r.trains || [] },
      };
      if (r.date === t.start && fold(r.from) === fold(t.from.en)) out.push(x);
      else if (r.date === t.end && fold(r.from) === fold(t.to.en)) back.push(x);
    }
    return { out, back };
  }
  function parseBuses(rows, t) {
    const ok = (rows || []).filter(r => r.departure && r.arrival && (r.priceWithFee ?? r.price) > 0 && (r.rideStatus || 'available') === 'available');
    const out = [], back = [];
    for (const r of ok) {
      const legs = r.legs || [], gaps = legs.slice(1).map((l, i) => (Date.parse(l.departure) - Date.parse(legs[i].arrival)) / 6e4).filter(g => g > 0);
      const wait = sum(gaps), all = r.durationMinutes ?? (Date.parse(r.arrival) - Date.parse(r.departure)) / 6e4;
      const means = r.meansOfTransport || [];
      const x = {
        price: r.priceWithFee ?? r.price, mode: means.length && means.every(m => m === 'train') ? 'treno' : 'bus', link: r.bookingUrl || '',
        leg: { dep: r.departure.slice(0, 16), arr: r.arrival.slice(0, 16), from: r.fromStation || r.fromCity, to: r.toStation || r.toCity, travel: Math.max(0, all - wait), wait, changes: r.transfers || 0, by: [r.provider || 'FlixBus'] },
      };
      // andata e ritorno nello stesso giorno si distinguono dal percorso: il primo è sempre l'andata
      const go = t.start === t.end ? r.route === ok[0].route : r.date === t.start;
      (go ? out : back).push(x);
    }
    return { out, back };
  }
  // per ogni mezzo la migliore andata e il miglior ritorno; se manca una delle due direzioni il mezzo non si può usare
  function groundOptions(lists, t, p) {
    const n = t.party.all, res = [];
    for (const mode of ['av', 'treno', 'bus']) {
      const of = side => best(lists.flatMap(l => l[side]).filter(x => x.mode === mode), x => x.price + legCost(x.leg, t[side], p, n));
      const o = of('out'), b = of('back');
      if (o && b) res.push(option(mode, o.x.price + b.x.price, o.x.leg, b.x.leg, t, p, { link: o.x.link, linkBack: b.x.link }));
    }
    return res;
  }
  // Trenitalia, Italo e OUIGO Spagna: i bambini contano come adulti, perché il servizio non conosce le loro tariffe
  async function trains(api, t) {
    const rows = await api.ground('treni', { ...route(t), adults: t.party.all }), l = parseTrains(rows, t);
    if (!l.out.length && !l.back.length && rows.some(r => r.error === 'OPERATOR_ERROR')) throw problem('Trenitalia e Italo non rispondono: riprova più tardi', 'servizio');
    return l;
  }
  const buses = async (api, t) => parseBuses(await api.ground('autobus', { ...route(t), ...t.party.bus }), t);
  const route = t => ({ from: t.from.en, fromCc: t.from.cc, to: t.to.en, toCc: t.to.cc, date: t.start, returnDate: t.end });

  // ---------- alloggi ----------
  // [sigla, nome, codice di Booking per la ricerca apposta, parole che la riconoscono]
  const CATS = [
    ['ostello', 'Ostelli', 203, /ostell|hostel/],
    ['bb', 'Bed & breakfast', 208, /bed\s*(and|&|e)\s*breakfast|b&b/],
    ['appartamento', 'Appartamenti', 201, /appart|apart|condo|residence/],
    ['affittacamere', 'Affittacamere', 0, /affittacamere|guest\s*house|pension/],
    ['casa', 'Case e ville', 0, /casa|case|villa|ville|chalet|cottage|holiday home|vacation home|homestay|agriturism|farm|country house/],
    ['campeggio', 'Campeggi', 0, /campeg|camp|tent|glamping/],
    ['hotel', 'Alberghi', 0, /hotel|alberg|motel|resort|inn|locand|lodge|riad|ryokan/],
    ['altro', 'Altri alloggi', 0, /./],
  ];
  const category = type => (CATS.find(c => c[3].test(fold(type))) || CATS.at(-1))[0];
  // "1,8 km dal centro", "150 metri", "within 150 yards" -> km (l'ultima misura scritta nel testo)
  function km(text) {
    const m = [...String(text || '').matchAll(/(\d[\d.,]*)\s*(km|chilometr[oi]|kilomet(?:er|re)s?|m|metr[oi]|met(?:er|re)s?|mi|miles?|migli[oa]|yd|yards?|iard[ae]|ft|feet|foot|pied[ei])(?![\p{L}])/giu)].at(-1);
    if (!m) return null;
    const u = m[2].toLowerCase(), big = /^(km|chilo|kilo|mi$|mile|migli)/.test(u);
    // "1.200 metri" sono mille e duecento, "1.2 miles" è uno virgola due
    const v = !big && /^\d{1,3}([.,]\d{3})+$/.test(m[1]) ? +m[1].replace(/[.,]/g, '') : parseFloat(m[1].replace(',', '.'));
    return v * (/^(km|chilo|kilo)/.test(u) ? 1 : big ? 1.609344 : /^(yd|yard|iard)/.test(u) ? .0009144 : /^(ft|feet|foot|pied)/.test(u) ? .0003048 : .001);
  }
  function parseHotels(j, centre, cat) {
    return (j?.properties || []).filter(h => h.extracted_price > 0 && h.name).map(h => {
      const g = h.gps_coordinates;
      return {
        id: String(h.property_id || h.link || h.name), name: h.name, cat: cat || category(h.type), type: h.type || '',
        price: h.extracted_price + (h.extracted_taxes_and_fees || 0), // le tasse sono indicate a parte solo quando non sono comprese
        centre: km(h.distance) ?? (g && centre ? dist([g.longitude, g.latitude], centre) : null), transit: km(h.public_transport),
        score: h.rating > 0 ? h.rating : null, reviews: h.reviews || 0, free: h.free_cancellation === true, link: h.link || '',
      };
    });
  }
  // € a notte: hPoint per ogni punto dal 10 fino al 7, hLow per ogni punto sotto il 7
  const scoreCost = (v, p) => Math.min(10 - v, 10 - LOW) * p.hPoint + Math.max(0, LOW - v) * p.hLow;
  function rankHotels(list, n, p) {
    // chi non ha voto o distanza prende il valore di mezzo degli altri: non deve vincere né perdere per un dato mancante
    const c0 = median(list.map(h => h.centre)) ?? 0, s0 = median(list.map(h => h.score)) ?? 8, seen = new Set();
    return list.map(h => {
      const pref = n * rankCost(p.rankHotels, p.stepHotel, h.cat);
      return { ...h, pref, gen: h.price + n * ((h.centre ?? c0) * p.hCentre + (h.transit ?? NO_TRANSIT) * p.hTransit + scoreCost(h.score ?? s0, p)) + pref };
    })
      .sort((a, b) => a.gen - b.gen || a.price - b.price).filter(h => !seen.has(h.id) && seen.add(h.id));
  }
  // le migliori 5 in generale e le migliori 2 di ogni categoria (quelle già tra le prime 5 non si ripetono)
  function pickHotels(ranked) {
    const top = ranked.slice(0, 5), ids = new Set(top.map(h => h.id));
    return { top, cats: CATS.map(([cat, name]) => ({ cat, name, items: ranked.filter(h => h.cat === cat).slice(0, 2).filter(h => !ids.has(h.id)) })).filter(c => c.items.length) };
  }
  async function hotels(api, t, p) {
    const n = nights(t.start, t.end);
    if (n < 1) throw problem('Si torna in giornata: nessuna notte da prenotare', 'inutile');
    const q = {
      engine: 'booking', q: [...new Set([t.to.name, t.to.country])].filter(Boolean).join(', '), check_in_date: t.start, check_out_date: t.end, adults: t.adults,
      children: t.kids.length, children_ages: t.kids.join(','), rooms: t.rooms, free_cancellation: p.hFree ? 'true' : '', currency: 'EUR', hl: 'it', limit: 100,
    };
    const centre = t.to.wide ? null : t.to.center, all = parseHotels(await api.search(q), centre);
    const few = CATS.filter(c => c[2] && all.filter(h => h.cat === c[0]).length < FEW);
    // se una di queste ricerche in più non riesce, restano validi gli alloggi già trovati
    const more = await Promise.all(few.map(c => api.search({ ...q, property_types: c[2], limit: 25 }).then(j => parseHotels(j, centre, c[0]), () => [])));
    const ranked = rankHotels([...more.flat(), ...all], n, p);
    if (!ranked.length) throw problem(`Nessun alloggio trovato a ${t.to.name} in queste date${p.hFree ? ' con cancellazione gratuita' : ''}`);
    return pickHotels(ranked);
  }

  // ---------- pasti ----------
  // zona turistica = dove si concentrano i luoghi più noti (notorietà s, vedi poi.js) entro pochi km dal centro
  // non dicono dove vanno i turisti: tipi generici, servizi, luoghi grandi come una zona, opere dentro i musei
  const NO_SIGHT = /^(luogo di interesse|azienda|stadio|stazione|linea di|università|ospedale|edificio pubblico|locale|quartiere|località|isola|montagna|collina|vulcano|lago|canale|area naturale|statua|scultura|grattacielo|cimitero)/i;
  function touristZone(items, centre, within = 5) {
    const top = (items || []).filter(i => !NO_SIGHT.test(i.d) && dist(i.c, centre) <= within).sort((a, b) => b.s - a.s).slice(0, 12);
    if (top.length < 3) return { at: centre, names: [] };
    const near = top.map(i => top.filter(o => dist(o.c, i.c) <= 1)).reduce((a, b) => b.length > a.length ? b : a);
    return { at: [sum(near, i => i.c[0]) / near.length, sum(near, i => i.c[1]) / near.length], names: near.slice(0, 3).map(i => i.n) };
  }
  const EURO = 'AT BE BG HR CY EE FI FR DE GR IE IT LV LT LU MT NL PT SK SI ES AD MC SM VA ME XK GP MQ GF RE YT PM BL MF AX'.split(' ');
  const MONEY = Object.fromEntries(('AE AED,AL ALL,AM AMD,AR ARS,AU AUD,AZ AZN,BA BAM,BD BDT,BH BHD,BO BOB,BR BRL,BY BYN,CA CAD,CH CHF,LI CHF,CL CLP,CN CNY,CO COP,CR CRC,CV CVE,CZ CZK,DK DKK,FO DKK,GL DKK,'
    + 'DO DOP,DZ DZD,EC USD,EG EGP,ET ETB,FJ FJD,GB GBP,GG GBP,JE GBP,IM GBP,GE GEL,GH GHS,GT GTQ,HK HKD,HU HUF,ID IDR,IL ILS,IN INR,IS ISK,JM JMD,JO JOD,JP JPY,KE KES,KG KGS,KH KHR,KR KRW,KW KWD,KZ KZT,LA LAK,LB LBP,'
    + 'LK LKR,MA MAD,MD MDL,MG MGA,MK MKD,MN MNT,MO MOP,MU MUR,MV MVR,MX MXN,MY MYR,NA NAD,NG NGN,NO NOK,SJ NOK,NP NPR,NZ NZD,OM OMR,PA USD,PE PEN,PH PHP,PK PKR,PL PLN,PR USD,PY PYG,QA QAR,RO RON,RS RSD,RU RUB,'
    + 'SA SAR,SC SCR,SE SEK,SG SGD,SN XOF,SV USD,TH THB,TN TND,TR TRY,TW TWD,TZ TZS,UA UAH,UG UGX,US USD,UY UYU,UZ UZS,VN VND,ZA ZAR').split(',').map(x => x.split(' ')));
  const CODES = new Set(['EUR', ...Object.values(MONEY)]);
  const currencyOf = cc => EURO.includes(cc) ? 'EUR' : MONEY[cc] || null;
  // "10-20 €", "€100+", "1.000–2.000 ¥" -> prezzo di mezzo e valuta; "€€" non dice quanto si spende
  function parsePrice(text, local) {
    const s = String(text || ''), n = (s.match(/\d[\d.,\u00a0\u202f]*/g) || []).map(x => +x.replace(/\D/g, '')).filter(x => x > 0);
    if (!n.length) return null;
    return { value: n.length > 1 ? (n[0] + n[1]) / 2 : n[0], currency: s.includes('€') ? 'EUR' : s.match(/(?:^|[^A-Z])([A-Z]{3})(?![A-Z])/)?.[1] || local };
  }
  async function food(api, t, p, places) {
    const zone = touristZone(places, t.to.center, t.to.wide ? 100 : 5), local = currencyOf(t.to.cc); // wide = un'isola intera, dove il punto centrale non dice nulla
    const q = { engine: 'google_maps', type: 'search', q: 'ristoranti', ll: `@${zone.at[1].toFixed(4)},${zone.at[0].toFixed(4)},15z`, hl: 'it' };
    let list = (await api.search(q, 90)).local_results || [], found = list.map(r => parsePrice(r.price, local)).filter(Boolean);
    if (found.length < 5 && list.length >= 20) found = found.concat(((await api.search({ ...q, start: 20 }, 90)).local_results || []).map(r => parsePrice(r.price, local)).filter(Boolean));
    let rates = { EUR: 1 };
    if (found.some(f => f.currency !== 'EUR')) for (const r of await api.rates().catch(() => [])) rates[r.quote] = r.rate; // senza cambi restano i prezzi già in euro
    const eur = found.filter(f => rates[f.currency] > 0).map(f => f.value / rates[f.currency]);
    if (!eur.length) throw problem('Google Maps non indica i prezzi dei ristoranti di questa zona');
    return { price: median(eur), n: eur.length, zone: zone.names, src: 'maps' };
  }
  // due pasti al giorno meno uno
  const mealsFor = n => Math.max(1, 2 * n - 1);

  // ---------- budget ----------
  const allHotels = h => h ? [...h.top, ...h.cats.flatMap(c => c.items), ...(h.rest || [])] : []; // rest: tutti gli altri, nei viaggi salvati con la versione 8
  const hotelById = (h, id) => allHotels(h).find(x => x.id === id);
  // plan.booked = ciò che l’utente ha già prenotato: { trasporto: euro spesi, alloggio: euro spesi }, null se non l’ha scritto
  // plan.sights = attrazioni scelte, con price = biglietto intero a persona, null se non si conosce (vedi attrazioni.js)
  function budget(plan) {
    const food = plan.food.src === 'maps', own = plan.booked || {}, seen = plan.sights || [], priced = seen.filter(s => s.price != null), m = plan.modes.find(x => x.mode === plan.pick.mode), h = hotelById(plan.hotels, plan.pick.hotel);
    const items = [ // val null = costo che non si conosce, fuori dal totale
      { k: 'trasporto', label: 'Trasporto', val: 'trasporto' in own ? own.trasporto : m ? m.price + m.extra : null },
      { k: 'alloggio', label: 'Alloggio', val: 'alloggio' in own ? own.alloggio : h ? h.price : plan.nights < 1 ? 0 : null },
      ...(food ? [{ k: 'pasti', label: 'Pasti', val: plan.food.price * plan.meals * plan.people }] : []), // senza i prezzi dei ristoranti i pasti restano fuori dal conto
      ...(seen.length ? [{ k: 'attrazioni', label: 'Attrazioni', val: priced.length ? sum(priced, s => s.price) * plan.people : null }] : []),
    ];
    const base = sum(items, i => i.val), empty = items.filter(i => i.val == null).map(i => i.k);
    items.push({ k: 'imprevisti', label: `Imprevisti (${String(plan.extra).replace('.', ',')}%)`, val: base * plan.extra / 100 });
    return { items, total: base * (1 + plan.extra / 100), food, missing: empty.filter(k => !(k in own) && k !== 'attrazioni'), unpaid: empty.filter(k => k in own), unknown: seen.filter(s => s.price == null).map(s => s.n) };
  }
  // spesa scritta dall’utente: "1.250,50", "1250.5", "80 €" -> euro; null se è vuota, NaN se non è una cifra
  function amount(text) {
    const s = String(text ?? '').replace(/[\s€]/g, ''); if (!s) return null;
    const v = (/^\d{1,3}(\.\d{3})+(,\d*)?$/.test(s) ? s.replace(/\./g, '') : s).replace(',', '.');
    return /^\d+(\.\d*)?$/.test(v) && +v < 1e6 ? Math.round(v * 100) / 100 : NaN;
  }
  // durata scritta dall’utente in ore e minuti -> minuti; null se è vuota, NaN se non sono numeri interi
  function minutes(h, m) {
    const [a, b] = [h, m].map(x => String(x ?? '').trim()); if (!a && !b) return null;
    return [a, b].every(x => /^\d{0,3}$/.test(x)) ? a * 60 + +b : NaN;
  }

  // ---------- scelte da conservare sul dispositivo ----------
  // una riga per ogni alternativa, nell’ordine in cui è stata proposta: scelto = quella nel budget, proposto = quella che l’app mette da sola.
  // Dalle scelte vere si potranno ricavare i valori delle Preferenze. Rifare la stessa ricerca nello stesso giorno, o cambiare idea dopo, aggiorna la scelta già salvata
  const round = (v, n) => v == null ? null : Math.round(v * n) / n;
  const situation = (plan, cosa) => ({
    id: [plan.from.key, plan.to.key, plan.start, plan.end, plan.adults, plan.kids.join('-'), plan.rooms, new Date(plan.when).toISOString().slice(0, 10), ...(cosa === 'alloggio' ? [] : [cosa])].join('|'), cosa, data: new Date().toISOString(),
    viaggio: { da: plan.from.name, a: plan.to.name, paese: plan.to.cc, partenza: plan.start, ritorno: plan.end, notti: plan.nights, persone: plan.people, adulti: plan.adults, eta: [...plan.kids], camere: plan.rooms },
    preferenze: { ...plan.prefs },
  });
  const choiceId = (plan, cosa) => situation(plan, cosa).id;
  function lodgingChoice(plan) {
    const { top, cats, rest = [] } = plan.hotels;
    const row = gruppo => h => ({
      tipo: h.type, categoria: h.cat, prezzoNotte: round(h.price / plan.nights, 100), kmCentro: round(h.centre, 1000), kmMezzi: round(h.transit, 1000), voto: h.score, recensioni: h.reviews,
      cancellazioneGratuita: h.free || plan.free === true, gruppo, scelto: h.id === plan.pick.hotel, proposto: h === top[0],
    });
    return { ...situation(plan, 'alloggio'), alternative: [...top.map(row('migliori')), ...cats.flatMap(c => c.items).map(row('categoria')), ...rest.map(row('altri'))] };
  }
  // ciò che l’utente aveva già prenotato: plan.had = { out, back: { mode, travel, wait: minuti }, cat: categoria dell’alloggio }.
  // Serve alla calibrazione solo se è completo: spesa, tipo e, per il viaggio, durata di andata e ritorno (senza scali scritti è diretto). Altrimenti null
  function bookedChoice(plan, cosa) {
    const cost = plan.booked?.[cosa], { out, back, cat } = plan.had || {}, ore = m => round((m || 0) / 60, 1000); if (cost == null) return null;
    const s = { ...situation(plan, cosa), giaPrenotato: true };
    if (cosa === 'alloggio') return cat && plan.nights > 0 ? { ...s, alternative: [{ categoria: cat, prezzoNotte: round(cost / plan.nights, 100), scelto: true }] } : null;
    if (![out, back].every(l => l?.mode && l.travel > 0)) return null;
    s.viaggio.km = Math.round(dist(plan.from.center, plan.to.center));
    return { ...s, alternative: [{ mezzoAndata: out.mode, mezzoRitorno: back.mode, prezzoBiglietti: cost, oreViaggioAndata: ore(out.travel), oreScaloAndata: ore(out.wait), oreViaggioRitorno: ore(back.travel), oreScaloRitorno: ore(back.wait), scelto: true }] };
  }
  // prezzi per tutto il gruppo; ore a testa, andata più ritorno: sono le voci del costo generalizzato, senza il loro valore in euro
  function modeChoice(plan) {
    const s = situation(plan, 'trasporto'), conta = w => w.mode === 1 ? 'partenza' : 'arrivo', time = x => String(x).slice(0, 16).replace('T', ' ');
    Object.assign(s.viaggio, { km: Math.round(dist(plan.from.center, plan.to.center)), contaAndata: conta(plan.out), oraAndata: plan.out.time, contaRitorno: conta(plan.back), oraRitorno: plan.back.time });
    return { ...s, alternative: plan.modes.map(m => {
      const h = [legHours(m.out, { ...plan.out, date: plan.start }), legHours(m.back, { ...plan.back, date: plan.end })], tot = k => round(h[0][k] + h[1][k], 1000);
      return {
        mezzo: m.mode, prezzoBiglietti: round(m.price, 100), costoAeroporti: round(m.extra, 100), oreViaggio: tot('travel'), oreScalo: tot('wait'), oreAnticipo: tot('early'), oreRitardo: tot('late'),
        oreAeroporti: m.mode === 'aereo' ? round(airportHours({ ...DEFAULTS, ...plan.prefs }), 1000) : 0, cambi: m.out.changes + m.back.changes,
        partenzaAndata: time(m.out.dep), arrivoAndata: time(m.out.arr), partenzaRitorno: time(m.back.dep), arrivoRitorno: time(m.back.arr), scelto: m.mode === plan.pick.mode, proposto: m === plan.modes[0],
      };
    }) };
  }

  // ---------- richieste al server ----------
  function serverUrl(text) {
    const s = String(text || '').trim(); if (!s) return null;
    try {
      const u = new URL(/^[a-z]+:\/\//i.test(s) ? s : 'https://' + s);
      return u.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(u.hostname) ? u.origin : null;
    } catch { return null; }
  }
  const longDate = ms => new Date(ms).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
  const SAYS = {
    codice: 'Il codice d’accesso non è quello del server',
    invito: 'Questo invito non è più valido: chiedine uno nuovo',
    riservato: 'Solo chi gestisce il server può invitare altre persone',
    limite: 'Hai già usato la pianificazione di questo mese',
    riserva: 'Le ricerche gratuite di questo mese sono finite: riprova più avanti',
    riserva_apify: 'Il credito gratuito per treni e autobus di questo mese è finito',
    ripetuta: 'Le ricerche di questa pianificazione sono finite: per rivedere i prezzi rimetti le preferenze di prima',
    non_iniziata: 'La ricerca è scaduta: torna indietro e riprova',
    manca_codice: 'Nel server manca CODICE, oppure ha meno di 12 caratteri',
    manca_serpapi: 'Nel server manca la chiave di SerpApi (SERPAPI_KEY)',
    manca_apify: 'Nel server manca la chiave di Apify (APIFY_TOKEN)',
  };
  function explain(e = {}) {
    if (e.errore === 'limite' && e.dal) return `${SAYS.limite}: la prossima è dal ${longDate(e.dal)}`;
    if (SAYS[e.errore]) return SAYS[e.errore];
    if (e.errore === 'serpapi') {
      if (e.stato === 401) return 'SerpApi non accetta la chiave messa nel server';
      if (e.stato === 429) return /run out/i.test(e.messaggio) ? 'Le ricerche di SerpApi per questo mese sono finite' : 'Troppe ricerche in poco tempo: riprova tra un’ora';
    }
    if (e.errore === 'apify') {
      if (e.stato === 401) return 'Apify non accetta la chiave messa nel server';
      if (e.stato === 402) return 'Il credito di Apify per questo mese è finito';
      if (e.stato === 408) return 'La ricerca ha richiesto troppo tempo: riprova';
    }
    return 'Il servizio non risponde: riprova più tardi';
  }
  // cache: { get(chiave), set(chiave, valore, giorni) }: i prezzi valgono un giorno, i ristoranti tre mesi
  function client({ url, code }, cache, fetcher = (...a) => fetch(...a)) {
    const base = serverUrl(url);
    if (!base || !code) throw problem('Manca il collegamento al server', 'server');
    // keep: quali risposte vale la pena conservare (non quelle vuote o con errori, che tra poco potrebbero riuscire)
    async function call(path, { body, method = body ? 'POST' : 'GET', days = 0, keep = () => true } = {}) {
      const old = days && await cache?.get(path);
      if (old) return old;
      let r;
      try {
        r = await fetcher(base + path, { method, headers: { 'X-Codice': code, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout?.(60e3) });
      } catch (e) { throw problem(e.name === 'TimeoutError' ? 'La ricerca ha richiesto troppo tempo: riprova' : 'Il server non risponde: controlla la connessione e l’indirizzo nelle Preferenze', 'rete'); }
      const j = await r.json().catch(() => null);
      if (!r.ok || j === null) throw Object.assign(problem(explain(j || {}), 'servizio'), { code: j?.errore, dal: j?.dal });
      if (days && keep(j)) await cache?.set(path, j, days);
      return j;
    }
    return {
      state: () => call('/stato'),
      // prima di cercare: a chi usa un invito il server concede una pianificazione al mese
      begin: viaggio => call('/pianifica', { body: { viaggio } }),
      invites: () => call('/inviti'),
      invite: nome => call('/inviti', { body: { nome } }),
      uninvite: codice => call('/inviti?codice=' + encodeURIComponent(codice), { method: 'DELETE' }),
      // empty: conserva anche la risposta "nessun risultato" (per ciò che non cambia da un giorno all'altro)
      async search(params, days = 1, empty = false) {
        const u = new URLSearchParams();
        for (const k of Object.keys(params).sort()) if (params[k] !== '' && params[k] != null && params[k] !== 0) u.set(k, params[k]);
        const none = x => /any results/i.test(x.error), j = await call('/cerca?' + u, { days, keep: x => !x.error || (empty && none(x)) });
        if (j.error && !none(j)) throw problem('La ricerca non è riuscita: riprova più tardi', 'servizio');
        return j;
      },
      // treni e autobus: una ricerca lunga si segue a tappe, finché il server restituisce i risultati
      async ground(kind, body) {
        const key = '/' + kind + JSON.stringify(body), old = await cache?.get(key);
        if (old) return old;
        let j = await call('/' + kind, { body });
        for (let i = 0; j.corsa && i < 10; i++) {
          try { j = await call('/corsa?id=' + encodeURIComponent(j.corsa)); }
          catch (e) { if (e.kind !== 'rete' || i > 7) throw e; await new Promise(r => setTimeout(r, 2000)); } // connessione caduta un attimo (es. schermo bloccato)
        }
        if (!Array.isArray(j)) throw problem(explain({ errore: 'apify', stato: 408 }), 'servizio');
        if (j.length && !j.some(r => r.error === 'OPERATOR_ERROR')) await cache?.set(key, j, 1);
        return j;
      },
      rates: () => call('/cambi', { days: 1, keep: Array.isArray }),
    };
  }

  return { VERSION, DEFAULTS, CATS, MAX_GROUND, NO_TRANSIT, sum, median, dist, fold, nights, party, legCost, nearAirports, airports, parseFlights, airportHours, airportExtra, flights, option, parseTrains, parseBuses, groundOptions, trains, buses, category, km, parseHotels, scoreCost, rankCost, rankHotels, pickHotels, hotels, touristZone, CODES, currencyOf, parsePrice, food, mealsFor, allHotels, hotelById, budget, amount, minutes, choiceId, lodgingChoice, modeChoice, bookedChoice, serverUrl, longDate, explain, client };
})();
if (typeof module !== 'undefined') module.exports = PLAN;
