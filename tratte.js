// Viaggi con più tappe: date, spostamenti e prezzi tra una tappa e l'altra. Qui ci sono solo i calcoli e le richieste, niente interfaccia.
// Traghetti: Ferryhopper, gratis e senza chiave. Treni, autobus e aerei tra le tappe: Omio, attraverso il server (una ricerca di SerpApi per tratta).
// Da e per casa restano Google Voli, Trenitalia, Italo e FlixBus (vedi plan.js).
const TRIPS = (({ DEFAULTS, MAX_GROUND, sum, dist, fold, wall, nights, problem, airports: airportsOf, flights, trains, buses, groundOptions }) => {
  const MAX = 4;            // tappe per viaggio
  const NO_AIR = 500;       // km in linea d'aria sotto i quali l'aereo si cerca solo se gli altri mezzi mancano o costano troppo (preferenza airMax)
  const MAX_SEA = 2000;     // km oltre i quali i traghetti non si cercano
  const LONG = 3500;        // km da casa oltre i quali andata e ritorno da città diverse si cercano come un biglietto unico: due sole andate costerebbero molto di più
  const DAY = 864e5, HOUR = 36e5;

  // ---------- date e spostamenti ----------
  const plus = (date, n) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
  // stops: [{ nights, day }] nell'ordine di visita. nights 0 = ci si va in giornata dalla tappa prima dove si dorme, nel giorno day (se manca, il primo libero).
  // first = si torna a casa dalla prima tappa invece che dall'ultima. Con una tappa sola nights può essere 0: si torna la sera stessa.
  // stays: le date di ogni tappa; base = da dove si va in giornata, days = giorni liberi per la gita, start null = non c'è un giorno libero.
  // legs: gli spostamenti nell'ordine in cui si fanno; a e b sono le posizioni delle tappe, -1 è casa, c è la tappa da cui parte il ritorno a casa, end null = sola andata
  function route(start, stops, first = false) {
    const stays = [], beds = [], taken = []; let at = start;
    stops.forEach((s, i) => {
      if (s.nights > 0 || stops.length < 2) { stays.push({ start: at, end: at = plus(at, s.nights), nights: s.nights, base: null }); beds.push(i); return; }
      const base = beds.at(-1), b = stays[base], free = b ? Array.from({ length: Math.max(0, b.nights - 1) }, (_, k) => plus(b.start, k + 1)).filter(d => !taken.includes(d)) : [];
      const day = free.includes(s.day) ? s.day : free.find(d => !stops.some((o, j) => j > i && o.day === d)) || free[0] || null; // non si prende il giorno scelto per un'altra gita
      taken.push(day); stays.push({ start: day, end: day, nights: 0, base: base ?? null, days: free });
    });
    const last = beds.at(-1) ?? 0, legs = [{ a: -1, b: 0, c: first ? 0 : last, start, end: at }];
    beds.forEach((i, k) => {
      if (k) legs.push({ a: beds[k - 1], b: i, start: stays[i].start, end: null });
      legs.push(...stays.flatMap((s, j) => s.base === i ? [{ a: i, b: j, start: s.start, end: s.start }] : []).sort((x, y) => String(x.start).localeCompare(y.start)));
    });
    if (first && last) legs.push({ a: last, b: 0, start: at, end: null });
    return { stays, legs, end: at, last };
  }
  // se si torna a casa da un'altra città il viaggio si divide in due, di sola andata; resta intero (together) se è un biglietto unico o se è già prenotato
  const split = ([home, ...rest], together) => together || home.c === home.b ? [home, ...rest] : [{ ...home, c: home.b, end: null }, ...rest, { a: home.c, b: -1, c: -1, start: home.end, end: null }];
  // pasti di ogni tappa: due al giorno, meno uno in tutto il viaggio; in giornata se ne fa uno, tolto alla tappa dove si dorme
  function meals(stays) {
    if (stays.length < 2) return [Math.max(1, 2 * stays[0].nights - 1)];
    const last = stays.reduce((m, s, i) => s.base == null ? i : m, 0);
    return stays.map((s, i) => s.base != null ? 1 : Math.max(0, 2 * s.nights - (i === last) - stays.filter(x => x.base === i).length));
  }

  // ---------- traghetti ----------
  const FERRY = 'https://mcp.ferryhopper.com/mcp';
  // porti con un nome diverso da quello della città o dell'isola che servono (nomi inglesi)
  const SERVES = Object.fromEntries('civitavecchia:rome piraeus:athens rafina:athens lavrio:athens rodos:rhodes heraklio:crete valletta:malta casamicciola:ischia portoferraio:elba bastia:corsica ciutadella:menorca mahon:menorca blanca:lanzarote arrecife:lanzarote instanbul:istanbul positano:amalfi thira:santorini kefalonia:cephalonia mitilini:lesbos'.split(' ').map(x => x.split(':')));
  const COMMON = new Set('all ports port porto isola isole island islands isla ile saint san sant santa santo new nuova beach marina airport city citta town north south east west'.split(' '));
  const words = s => fold(s).split(/[^\p{L}]+/u).filter(w => w.length > 2 && !COMMON.has(w));
  function alike(a, b) { // "heraklio" e "heraklion" sì, "milna" e "milan" no
    let i = 0; while (i < a.length && a[i] === b[i]) i++;
    return a === b || (i >= Math.max(4, Math.min(a.length, b.length) - 2) && Math.abs(a.length - b.length) < 4);
  }
  // Ferryhopper cerca i porti anche per somiglianza e a volte sbaglia: per Milano propone Milna in Croazia, per Siracusa Syros in Grecia
  const servesPlace = (port, place) => { const to = [place.name, place.en].flatMap(words); return words(port).some(w => to.some(x => alike(w, x) || SERVES[w] === x)); };
  // i porti giusti si riconoscono anche dalla velocità: nessun traghetto fa più di 90 km/h (con 60 km di tolleranza, perché il porto può essere fuori città)
  const plausible = (km, min) => km <= 90 * min / 60 + 60;
  // Ferryhopper scrive l'ora locale di ogni porto: tra paesi con fusi diversi la durata va corretta
  const ZONES = { 'Europe/Rome': 'IT FR ES DE HR SI ME AL MT SE NO DK PL NL BE MC GI', 'Europe/Athens': 'GR FI AX EE LV LT CY BG RO UA', 'Europe/London': 'GB IE IM JE GG PT', 'Europe/Istanbul': 'TR', 'Africa/Casablanca': 'MA', 'Africa/Tunis': 'TN DZ', 'Africa/Cairo': 'EG', 'Asia/Amman': 'JO',
    'Asia/Singapore': 'SG MY PH HK MO CN TW', 'Asia/Bangkok': 'TH VN KH ID', 'Asia/Tokyo': 'JP KR' };
  function shift(cc, ms) { // ms di differenza dall'ora universale
    const zone = Object.keys(ZONES).find(z => ZONES[z].split(' ').includes(cc)); if (!zone) return null;
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(ms).map(x => [x.type, x.value]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 6e4) * 6e4;
  }
  const jetLag = (a, b, ms) => { if (a === b) return 0; const x = shift(a, ms), y = shift(b, ms); return x == null || y == null ? 0 : y - x; };
  const nice = s => String(s || '').length < 5 ? s : s.toLowerCase().replace(/(^|[^\p{L}'’])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/ (De|Di|Del|La|Las|Los) /g, x => x.toLowerCase()); // "TALLINK SILJA LINE" -> "Tallink Silja Line", ma GNV resta GNV
  const portName = (s, place) => { const t = nice(s), i = fold(t).indexOf(fold(place.en)); return i < 0 ? t : t.slice(0, i) + place.name + t.slice(i + place.en.length); }; // "Naples" -> "Napoli"
  // una ricerca di Ferryhopper -> corse { mode: 'nave', price: per tutti, link, leg }. I bambini contano come adulti, perché il prezzo dipende dalla compagnia
  function parseFerries(answer, { from, to, people }) {
    const km = dist(from.center, to.center), okPort = (place, ...names) => names.some(n => servesPlace(n, place));
    return (answer?.options || []).flatMap(o => {
      const s = o.segments || [], a = s[0], z = s.at(-1); if (!s.length || s.some(x => x.vehicleIsMandatory)) return []; // solo per chi viaggia con un veicolo
      // il posto più economico di ogni corsa: ponte o poltrona; la cabina solo se non c'è altro
      const fares = s.map(x => { const l = (x.accommodations || []).map(c => ({ v: c.expectedPrice?.totalPriceInCents / 100, cabin: c.classAnalysis?.category === 'CABIN' })).filter(c => c.v > 0), open = l.filter(c => !c.cabin); return Math.min(...(open.length ? open : l).map(c => c.v)); });
      const all = (wall(z.arrivalDateTime) - wall(a.departureDateTime) - jetLag(from.cc, to.cc, wall(a.departureDateTime))) / 6e4, wait = sum(s.slice(1).map((x, i) => Math.max(0, wall(x.departureDateTime) - wall(s[i].arrivalDateTime)) / 6e4));
      if (!Number.isFinite(sum(fares)) || !(all > 0) || !plausible(km, all) || !okPort(from, answer.departurePort?.name, a.departurePort.name) || !okPort(to, answer.arrivalPort?.name, z.arrivalPort.name)) return [];
      const time = x => x.slice(0, 16).replace('T', ' '), day = a.departureDateTime.slice(0, 10);
      return [{
        mode: 'nave', price: Math.round(sum(fares) * people * 100) / 100,
        link: `https://www.ferryhopper.com/en/booking/results?itinerary=${a.departurePort.code},${z.arrivalPort.code}&dates=${day.replace(/-/g, '')}&passengers=${people}&vehicles=0&pets=0`,
        leg: { dep: time(a.departureDateTime), arr: time(z.arrivalDateTime), from: portName(a.departurePort.name, from), to: portName(z.arrivalPort.name, to), travel: all - wait, wait, changes: s.length - 1, via: s.slice(1).map(x => nice(x.departurePort.name)), by: [...new Set(s.map(x => nice(x.marketingCompany?.name || x.ownerCompany?.name)))].filter(Boolean) },
      }];
    });
  }
  const pause = ms => new Promise(ok => setTimeout(ok, ms));
  let nextAsk = 0;
  // { list: corse del giorno, route: c'è una rotta tra i due luoghi, anche se quel giorno non parte nulla }
  async function ferries({ from, to, date, people }, cache, fetcher = (...a) => fetch(...a)) {
    const key = ['traghetti', from.key || from.en, to.key || to.en, date, people].join('|'), old = await cache?.get(key);
    if (old) return old;
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_ferry_trips', arguments: { legs: [{ departureLocation: from.en, arrivalLocation: to.en, departureDate: date }] } } });
    let r, x;
    try {
      for (let i = 0; i < 3; i++) { // il servizio accetta poche richieste al secondo
        const turn = nextAsk = Math.max(Date.now(), nextAsk + 250); await pause(turn - Date.now());
        r = await fetcher(FERRY, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' }, body, signal: AbortSignal.timeout?.(30e3) });
        if (r.status !== 429) break;
        await pause(1500);
      }
      const text = await r.text(), line = text.split('\n').filter(l => l.startsWith('data:')).at(-1); x = JSON.parse(line ? line.slice(5) : text).result;
    } catch { }
    const none = x?.isError && /NO_ROUTE_FOUND|PORT_NOT_FOUND/.test(x.content?.[0]?.text), answer = x?.structuredContent?.legs?.[0];
    if (!none && (x?.isError || !answer)) throw problem('Ferryhopper non risponde: riprova più tardi', 'servizio');
    const list = none ? [] : parseFerries(answer, { from, to, people }), names = answer && [answer.departurePort?.name, answer.arrivalPort?.name];
    const out = { list, route: !none && (!!list.length || (!answer.options?.length && servesPlace(names[0], from) && servesPlace(names[1], to))) };
    await cache?.set(key, out, 15 / 1440); // Ferryhopper consiglia di tenere in memoria i risultati al massimo 15 minuti
    return out;
  }

  // ---------- Omio ----------
  // codici dei luoghi: elenco pubblico di Omio su Google Fogli (colonne: B paese, C nome, D codice, G "POINT(lat lon)")
  const SHEET = 'https://docs.google.com/spreadsheets/d/1WHREajBiMC86_A3EwZPdpHZjSPtMK-4SVfGDrhl7Trw/gviz/tq';
  function around(lat, r) { // le prime cifre di tutte le latitudini tra lat - r e lat + r: "60.0", "60.1"…
    const out = [];
    for (let k = Math.floor((lat - r) * 10); k <= Math.floor((lat + r) * 10); k++) out.push(k < 0 ? '-' + (-(k + 1) / 10).toFixed(1) : (k / 10).toFixed(1));
    return [...new Set(out)];
  }
  // prima chi ha lo stesso nome, poi il più vicino. Un'isola vale solo per i luoghi che stanno sull'isola: per Procida non va bene Monte di Procida, che è sulla terraferma
  function pickCode(rows, to) {
    const me = [to.name, to.en].map(s => words(s).join(' ')).filter(Boolean), b = to.bbox, on = c => !b || (c[0] >= b[0] && c[0] <= b[2] && c[1] >= b[1] && c[1] <= b[3]);
    const near = rows.map(r => ({ ...r, km: dist(r.c, to.center) })).sort((x, y) => x.km - y.km);
    return (near.find(r => me.includes(words(r.n).join(' ')) && (to.wide ? on(r.c) : r.km <= 25)) || near.find(r => on(r.c) && (to.wide || r.km <= 8)))?.id || '';
  }
  const readCodes = text => [...text.matchAll(/^"((?:[^"]|"")*)","(\d+)","POINT\((-?[\d.]+) (-?[\d.]+)\)"/gm)].map(m => ({ n: m[1].replace(/""/g, '"'), id: m[2], c: [+m[4], +m[3]] }));
  async function placeCode(to, cache, fetcher = (...a) => fetch(...a)) {
    const key = 'omio|' + to.key, old = await cache?.get(key);
    if (old) return old.id;
    const b = to.wide && to.bbox, list = b ? around((b[1] + b[3]) / 2, Math.min(.6, (b[3] - b[1]) / 2)) : around(to.center[1], .2);
    const tq = `select C,D,G where B='${to.cc}' and (${list.map(x => `G starts with 'POINT(${x}'`).join(' or ')})`;
    let text; try { const r = await fetcher(`${SHEET}?${new URLSearchParams({ tqx: 'out:csv', sheet: 'City IDs', tq })}`, { signal: AbortSignal.timeout?.(20e3) }); text = r.ok ? await r.text() : null; } catch { }
    if (!text || !/^"/.test(text)) throw problem('L’elenco dei luoghi di Omio non risponde: riprova più tardi', 'servizio');
    const id = pickCode(readCodes(text), to);
    await cache?.set(key, { id }, 30);
    return id;
  }
  const FAST = /\b(ICE|TGV|INOUI|OUIGO|AVE|AVLO|IRYO|ITALO|FRECCIAROSSA|FRECCIARGENTO|FR|FA|EUROSTAR|THALYS|X ?2000|alta velocit\S*|high.?speed)\b/i;
  const KIND = { trains: 'treno', buses: 'bus', flights: 'aereo', ferries: 'nave' };
  // corse di una ricerca { mode, price: per tutti, link, leg }; total_duration comprende le attese
  const parseOmio = (j, date) => Object.keys(KIND).flatMap(k => (j?.[k] || []).filter(r => r.price > 0 && !r.alternative_route && !r.car_pooling && r.departure_station?.time?.startsWith(date) && r.arrival_station?.time).map(r => {
    const s = r.segments || [], lay = r.layovers || [], wait = sum(lay, l => l.duration), main = s.reduce((a, b) => b.duration > (a?.duration || 0) ? b : a, null), name = x => x.iata_code ? `${x.name} (${x.iata_code})` : x.name;
    return {
      mode: k === 'trains' && main && FAST.test(`${main.company} ${main.transport_id}`) ? 'av' : KIND[k], price: r.price, link: r.booking_link || '', // alta velocità: conta il treno su cui si sta di più
      leg: { dep: r.departure_station.time, arr: r.arrival_station.time, from: name(r.departure_station), to: name(r.arrival_station), travel: Math.max(0, r.total_duration - wait), wait, changes: Math.max(s.length - 1, lay.length), via: lay.map(l => l.name), by: [...new Set(s.map(x => x.company).concat(r.companies || r.company || []))].filter(Boolean) },
    };
  }));
  async function omio(api, t, { cache, fetcher }) {
    const ids = await Promise.all([t.from, t.to].map(x => placeCode(x, cache, fetcher))), lost = [t.from, t.to].find((x, i) => !ids[i]);
    if (lost) throw problem(`Omio non ha fermate a ${lost.name}`);
    if (ids[0] === ids[1]) throw problem('Per Omio sono lo stesso luogo');
    const ask = async ([a, b], date, want) => parseOmio(await api.search({ engine: 'omio', departure_id: a, arrival_id: b, outbound_date: date, outbound_time: want.mode === 1 ? want.time : '', adults: t.adults, youth_ages: t.kids.join(','), currency: 'EUR', hl: 'it' }, 1, true), date);
    const [out, back] = await Promise.all([ask(ids, t.start, t.out), t.end ? ask([ids[1], ids[0]], t.end, t.back) : []]);
    return { out, back };
  }

  // ---------- quali mezzi si cercano ----------
  // t: { from, to, start, end (null = sola andata), out, back: orari voluti, party, adults, kids, home: da o per casa, open: luogo da cui parte il ritorno, con un biglietto unico }
  // note(k, lavoro) segue le ricerche 'aereo', 'treni', 'bus', 'nave', 'omio'. Restituisce { modes: in ordine di costo generalizzato, why: { mezzo: perché manca }, air: aeroporti usati }
  async function move(t, p, { api, cache, fetcher, airports, note = (k, work) => work }) {
    const km = dist(t.from.center, t.to.center), far = km > MAX_GROUND, short = km < NO_AIR, each = t.party.all * (t.end ? 2 : 1), err = {}; let air = null;
    const run = (k, work) => note(k, work().catch(e => { if (!e.kind) console.error(k, e); err[k] = e.kind ? e.message : 'Risposta inattesa dal servizio: riprova più tardi'; throw Object.assign(new Error(err[k]), { kind: e.kind || 'servizio' }); })).catch(() => null);
    const fly = () => run('aereo', async () => {
      const list = await airports(), near = (a, b) => airportsOf(list, a.center, b.center, p.aptKm);
      air = near(t.from, t.to); return flights(api, { ...t, air, air2: t.open && near(t.open, t.from) }, p);
    });
    const farText = `Sono ${Math.ceil(km)} km in linea d’aria: oltre ${MAX_GROUND} km treni e autobus non si cercano`, tooFar = async () => { throw problem(farText, 'inutile'); };
    const people = t.party.all, sea = () => run('nave', async () => {
      const [a, b] = await Promise.all([ferries({ from: t.from, to: t.to, date: t.start, people }, cache, fetcher), t.end ? ferries({ from: t.to, to: t.from, date: t.end, people }, cache, fetcher) : null]);
      return { out: a.list, back: b ? b.list : [], route: a.route };
    });
    const skip = async () => null;
    const [rail, coach, mixed, ship, sky] = await Promise.all([
      !t.home || t.open ? skip() : run('treni', () => far ? tooFar() : trains(api, t)), !t.home || t.open ? skip() : run('bus', () => far ? tooFar() : buses(api, t)),
      t.home || far ? skip() : run('omio', () => omio(api, t, { cache, fetcher })), t.open || km > MAX_SEA ? skip() : sea(), t.home ? short ? skip() : fly() : far ? fly() : skip(),
    ]);
    const found = groundOptions([rail, coach, mixed, ship].filter(Boolean), t, p), land = found.filter(m => m.mode !== 'aereo'), cheapest = Math.min(...land.map(m => m.gen)) / each;
    const enough = short && cheapest <= p.airMax; // sotto i 500 km l'aereo serve solo se manca un'alternativa accettabile
    let modes = enough ? land : [...found, ...(sky || [])];
    // tra le tappe Google Voli si usa solo se Omio non ha trovato né aerei né un altro mezzo accettabile
    if (!enough && !modes.some(m => m.mode === 'aereo') && !sky && !err.aereo && (t.home || !(cheapest <= p.airMax))) modes = [...modes, ...(await fly() || [])];
    const both = t.end ? t.start === t.end ? ' che permetta di tornare in giornata' : ' sia all’andata sia al ritorno' : '', noRail = rail && !rail.out.length && !rail.back.length && 'Trenitalia, Italo e OUIGO Spagna non hanno treni tra queste città', land1 = err.omio || (far && (!t.home || t.open) && farText) || (!t.home && 'Nessuna corsa trovata' + both); // tra le tappe il motivo è lo stesso per tutti
    const why = {
      aereo: err.aereo || (enough ? `Sono ${Math.round(km)} km in linea d’aria: sotto i ${NO_AIR} km cerco gli aerei solo se gli altri mezzi superano ${String(p.airMax).replace('.', ',')} € a persona di costo generalizzato` : 'Nessun volo trovato'),
      av: land1 || err.treni || noRail || 'Nessun treno ad alta velocità' + both, treno: land1 || err.treni || noRail || 'Nessun altro treno' + both, bus: land1 || err.bus || 'Nessun autobus FlixBus' + both,
      ...((err.nave || ship?.route) && { nave: err.nave || (t.start === t.end && ship.out.length ? 'Nessun traghetto' + both : 'Nessun traghetto in quei giorni: gli orari potrebbero non essere ancora usciti') }), // se non c'è una rotta non serve dirlo
    };
    modes.sort((a, b) => a.gen - b.gen);
    for (const m of modes) delete why[m.mode];
    return { modes, why, air };
  }

  return { MAX, NO_AIR, MAX_SEA, LONG, plus, route, split, meals, servesPlace, parseFerries, ferries, around, pickCode, readCodes, placeCode, parseOmio, move };
})(typeof module === 'undefined' ? PLAN : require('./plan.js'));
if (typeof module !== 'undefined') module.exports = TRIPS;
