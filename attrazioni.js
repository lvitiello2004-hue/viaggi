// Attrazioni da visitare: quanto costa l'ingresso. Qui ci sono solo i calcoli e le richieste, niente interfaccia.
// 1. Wikivoyage in inglese: guide scritte dai viaggiatori, gratis e senza chiave (licenza CC BY-SA: la fonte va indicata).
// 2. Google Maps, attraverso il server: una ricerca di SerpApi per attrazione, solo per i prezzi che mancano o sono vecchi.
const SIGHTS = (({ dist, currencyOf, CODES }, { tokens }) => {
  const MAX = 12;                  // attrazioni per tappa
  const MAPS = 5;                  // ricerche su Google Maps per viaggio: è anche il limite del server per chi usa un invito
  const OLD = 3 * 365 * 864e5;     // un prezzo di Wikivoyage rivisto prima di così si ricontrolla su Google Maps
  const TOP = 500;                 // € a persona: oltre è un errore di lettura o una visita privata
  const WIKI = 'https://en.wikivoyage.org/';
  // si visitano dall'esterno: se Wikivoyage non indica un prezzo si contano gratis, senza spendere una ricerca
  const OPEN = /^(piazza|ponte|mercato|fontana|obelisco|monumento|porta storica|parco|quartiere|spiaggia|lago|canale|isola|montagna|collina|strada|passaggio coperto|località|stazione|locale|pub)$/i;
  // spesso gratis: si cercano, e se Google Maps conosce il posto ma non ha biglietti si contano gratis.
  // Per quelli del primo elenco contano solo i biglietti ufficiali: quelli dei rivenditori sono quasi sempre visite guidate
  const MAYBE = /^(cattedrale|basilica|monastero|cappella|chiesa|moschea|sinagoga|tempio|luogo di culto|giardino|arco di trionfo|edificio pubblico)$/i, VIEW = /^(cascata|area naturale|punto panoramico)$/i;
  // luoghi e opere famose che si visitano con lo stesso biglietto (codici di Wikidata, prima quello principale)
  const ONE = [
    'Q10285 Q180212 Q200642',                             // Colosseo, Foro Romano, Palatino
    'Q182955 Q2943 Q249449 Q774940 Q1439912 Q1452723 Q844675 Q567861 Q500242 Q465762 Q619135 Q667124', // Musei Vaticani: Cappella Sistina coi suoi affreschi, Stanze di Raffaello, Pinacoteca, Laocoonte…
    'Q333906 Q408623',                                    // Musei Capitolini, Lupa
    'Q10855544 Q179900',                                  // Galleria dell'Accademia di Firenze, David
    'Q29286 Q866498 Q3094628 Q3867884 Q3757738',          // Palazzo Pitti e i suoi musei
    'Q3699556 Q1140023 Q732511 Q1200696 Q684119',         // Firenze: Cupola del Brunelleschi, Campanile, Battistero, Museo dell'Opera, Santa Reparata
    'Q128910 Q55388576 Q244952',                          // Ultima Cena, Museo del Cenacolo, Santa Maria delle Grazie
    'Q23354 Q3867520 Q3905124 Q3867848 Q3928496 Q1878666', // Castello Sforzesco, i suoi musei, Pietà Rondanini
    'Q189883 Q1470912 Q52517',                            // Venezia: Palazzo Ducale, Museo Correr, Ponte dei Sospiri
    'Q637248 Q3523 Q374591 Q2555479 Q581804',             // Museo archeologico di Napoli: Gabinetto segreto, Ercole, Atlante e Toro Farnese
    'Q897839 Q3697674',                                   // Cappella Sansevero, Cristo velato
    'Q859732 Q3329345',                                   // Certosa e Museo di San Martino
    'Q19675 Q151952 Q216402',                             // Louvre, Venere di Milo, Nike di Samotracia
    'Q62378 Q918264 Q1528473',                            // Torre di Londra, Gioielli della Corona, Torre Bianca
    'Q193369 Q5949 Q1437065 Q1535529 Q3506740',           // Castello di Praga: San Vito, San Giorgio, Vicolo d'Oro, Daliborka
    'Q160236 Q1138030',                                   // Metropolitan Museum, The Cloisters
  ].map(g => g.split(' '));
  const kin = id => ONE.find(g => g.includes(id)) || [id];
  // non si propongono: tipi generici, servizi, zone, opere che stanno dentro i musei
  const DULL = /^(luogo di interesse|azienda|stadio|stazione|linea di|università|ospedale|edificio pubblico|locale|quartiere|località|canale|biblioteca|cimitero|statua|scultura|murale)/i;
  // i luoghi più noti della destinazione, da toccare senza scrivere (tra statue e affreschi solo i più famosi: Statua della Libertà, David, Ultima Cena)
  const famous = (items, centre, km, n) => items.filter(i => dist(i.c, centre) <= km && (!DULL.test(i.d) || (/^(statua|murale)/i.test(i.d) && i.s >= 80))).sort((a, b) => b.s - a.s).slice(0, n);

  // ---------- prezzo scritto in una guida ----------
  const NUM = String.raw`\d{1,3}(?:[., \u00a0\u202f]\d{3})+(?!\d)(?:[.,]\d{1,2}(?!\d))?|\d+(?:[.,]\d{1,2}(?!\d))?`;
  const SIGN = String.raw`€|£|¥|₺|₹|฿|₩|₪|₫|₱|₽|(?:US|CA|AU|NZ|HK|NT|MX|A|C|S|R)?\$|[A-Z]{3}(?!\p{L})|kr\.?|zł|K[čc]|Ft|TL|Rs\.?|Rp\.?|RM|euros?|yen|baht|rupees|pounds?|dollars?|dirhams?|lei|LE|Dh`;
  const MONEY = new RegExp(`(${SIGN})\\s?(${NUM})|(${NUM})(?:\\s?[-–]\\s?(${NUM}))?\\s?(${SIGN})(?![\\p{L}\\d])`, 'gu'); // "over 25 €5" sono 5 euro, non 25
  // tutte le cifre con una valuta; quelle attaccate a una parola o a un altro numero non contano ((?<!…) non c'è sugli iPhone meno recenti)
  function amounts(s) {
    const out = [], re = new RegExp(MONEY);
    for (let m; (m = re.exec(s));) if ((m[1] ? /[\p{L}\d]$/u : /[\p{L}\d.,]$/u).test(s.slice(0, m.index))) re.lastIndex = m.index + 1; else out.push(m);
    return out;
  }
  const UPTO = new RegExp(`^\\s?[-–]\\s?(?:${SIGN})?\\s?(${NUM})`, 'u');
  const value = s => { // "1,000" e "1.000" sono mille, "12,50" e "12.50" dodici e mezzo
    const m = s.match(/^(.*?)(?:[.,](\d{1,2}))?$/); return +(m[1].replace(/\D/g, '') + '.' + (m[2] || 0));
  };
  const DOLLAR = { CA: 'CAD', C: 'CAD', AU: 'AUD', A: 'AUD', NZ: 'NZD', HK: 'HKD', NT: 'TWD', S: 'SGD', R: 'BRL', MX: 'MXN', US: 'USD' };
  // sigla della valuta; un simbolo usato in più paesi ($, ¥, kr, Rs) vale la moneta del posto
  function currency(sign, local) {
    if (/^(€|euros?)$/.test(sign)) return 'EUR';
    if (/^£|^pound/.test(sign)) return ['EGP', 'LBP'].includes(local) ? local : 'GBP';
    if (/^[A-Z]{3}$/.test(sign)) return CODES.has(sign) ? sign : null;
    if (sign.endsWith('$') || /^dollar/.test(sign)) return DOLLAR[sign.slice(0, -1)] || (/^(CAD|AUD|NZD|HKD|TWD|SGD|JMD|NAD|FJD|MXN|ARS|CLP|COP|UYU|DOP)$/.test(local) ? local : 'USD');
    return local;
  }
  const FULL = /\b(adults?|full|general|standard|regular|normal|ordinary|basic|foreign\w*|non-resident\w*|over (?:1[4-9]|2\d))\b/i;
  const LESS = /child|kid\b|kids|under|below|reduc|\bconc|student|senior|retire|pension|discount|youth|young|junior|infant|teen|famil|group|\bEU\b|citizen|resident|local|indian|disab|\bage[sd]?\b|\d\+|\+\s?\d\d|6[05]/i;
  const ELSE = /\b(booking|book|reserv\w*|extra|additional|surcharge|supplement|plus|combi\w*|joint|card|pass|annual|yearly|temporary|special|audio\w*|guided?|tours?|camera|photo\w*|parking|night|evening|deposit)\b/i;
  const RENT = /^\s*(?:\/|per|an|a)\s*(?:h|hr|hour|half|day|night|week|month|minute)/i;
  const FREE = /\b(free|gratis|no (?:charge|entry fee|entrance fee|admission(?: fee| charge)?))\b/i;
  const ALL_FREE = /^\W*(?:(?:usually|always|generally|entry|entrance|admission|access|it)\s+(?:is\s+)?)*(?:free|gratis|no charge)\b/i; // "Free entry", non "Memorial: free; Museum: adult $36"
  const NOT_ALL = /child|kid|under|below|student|senior|over|aged?\b|years|member|resident|citizen|disab|first|last|\bsu\b|(?:sun|mon|tues|wednes|thurs|fri|satur)day|every|some (?:are|is|of|free)|often|sometimes|var(?:y|ies)|depend/i; // gratis solo per qualcuno o in certi giorni
  const UNLESS = /card|pass|\bif\b|\bon\b|with (?!.*donation)|\bfor (?!all\b|every|the public|visitors?$)|until|after|before|between/i;
  const BARE = new RegExp(`\\badults?\\W{0,3}(${NUM})|(?:^|[^\\p{L}\\d.,])(${NUM})\\s?(?:for |per |/)?adults?\\b`, 'iu'); // "Adults 300, children free"
  // prezzo intero di un adulto da un testo libero: "Adults €13, students €8, free on Sunday" -> { value: 13, currency: 'EUR' }; 0 = gratis; null = non si capisce
  function parsePrice(text, local) {
    const s = String(text || ''), pieces = s.split(/;|\(|\)|\n|,(?!\d{3}(?!\d)|\d{1,2}(?!\d))|\.\s|\sor\s|\sand\s(?=\D{0,12}\d)/), any = [], none = { value: 0, currency: 'EUR' }; let part = false;
    for (const piece of pieces) {
      const found = amounts(piece).map(m => ({ at: m.index, end: m.index + m[0].length, v: value(m[2] || m[3]), to: m[4] && value(m[4]), cur: currency(m[1] || m[5], local) })).filter(f => f.cur);
      for (const [i, f] of found.entries()) {
        const before = piece.slice(i ? found[i - 1].end : 0, f.at), rest = piece.slice(f.end), after = found[i + 1] ? '' : rest;
        if (RENT.test(rest)) continue;
        const to = f.to || value(rest.match(UPTO)?.[1] || '0'), x = { value: to > f.v ? (f.v + to) / 2 : f.v, currency: f.cur };
        if (FULL.test(before) || FULL.test(after) || (!LESS.test(before) && !LESS.test(after) && !ELSE.test(before))) return x;
        any.push(x);
      }
      if (!found.length && FREE.test(piece) && !NOT_ALL.test(piece) && !UNLESS.test(piece)) { if (ALL_FREE.test(piece)) return none; part = true; } // gratis solo in parte: conta il resto, se ha un prezzo
    }
    const n = !any.length && local && s.match(BARE);
    return part ? none : any[0] || (n ? { value: value(n[1] || n[2]), currency: local } : (ALL_FREE.test(s) || /:\s*free\W*$/i.test(s)) && !NOT_ALL.test(s) ? none : null);
  }

  // ---------- Wikivoyage ----------
  const plain = s => s.replace(/<!--[\s\S]*?-->|<ref[\s\S]*?(?:<\/ref>|\/>)/g, '').replace(/<[^>]*>/g, ' ').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[\w+:\S+\s?([^\]]*)\]/g, '$1')
    .replace(/\{\{([A-Z]{3})\|([^}|]*)[^}]*\}\}/g, '$1 $2').replace(/\{\{[^}]*\}\}/g, ' ').replace(/'{2,}/g, '').replace(/&euro;/g, '€').replace(/&pound;/g, '£').replace(/&\w+;/g, ' ').replace(/\s+/g, ' ').trim();
  // voci {{see | name=… | price=… | wikidata=Q… | lastedit=2024-03-18 | lat=… | long=… }} con un prezzo; i campi possono contenere altri {{…}} e [[…]]
  function listings(text, page) {
    const out = [], open = /\{\{\s*(?:see|do|listing)\s*\|/gi;
    for (let m; (m = open.exec(text));) {
      const p = {}; let i = open.lastIndex, from = i, braces = 0, links = 0;
      const field = () => { const a = text.slice(from, i), k = a.indexOf('='); if (k > 0) p[a.slice(0, k).trim().toLowerCase()] = plain(a.slice(k + 1)); from = i + 1; };
      for (; i < text.length; i++) {
        const two = text.substr(i, 2);
        if (two === '}}' && !braces) break;
        if (two === '{{') { braces++; i++; } else if (two === '}}') { braces--; i++; } else if (two === '[[') { links++; i++; } else if (two === ']]') { links--; i++; } else if (text[i] === '|' && !braces && links <= 0) field();
      }
      field(); open.lastIndex = i;
      if (p.name && p.price) out.push({ n: p.name, x: p.alt || '', w: p.wikidata || '', p: p.price, e: /^\d{4}-\d\d-\d\d$/.test(p.lastedit) ? p.lastedit : '', c: p.lat && p.long && !Number.isNaN(+p.lat) && !Number.isNaN(+p.long) ? [+p.long, +p.lat] : null, g: page });
    }
    return out;
  }
  // una sola richiesta: la pagina della città e quelle dei suoi quartieri, cioè tutte quelle entro 10 km
  async function guide([lon, lat], cache, fetcher = (...a) => fetch(...a)) {
    const key = `wikivoyage|${lat.toFixed(2)}|${lon.toFixed(2)}`, old = await cache?.get(key);
    if (old) return old;
    const q = { action: 'query', format: 'json', formatversion: 2, origin: '*', generator: 'geosearch', ggscoord: `${lat.toFixed(2)}|${lon.toFixed(2)}`, ggsradius: 10000, ggslimit: 50, prop: 'revisions', rvprop: 'content', rvslots: 'main' };
    let r;
    for (let i = 0; i < 3; i++) { // troppe richieste dalla stessa rete: si aspetta quanto chiede il servizio (a volte il rifiuto arriva come errore di rete)
      if (i) await new Promise(ok => setTimeout(ok, Math.min(25, Math.max(2, +r?.headers.get('retry-after') || 0)) * 1000));
      try { r = await fetcher(`${WIKI}w/api.php?${new URLSearchParams(q)}`, { signal: AbortSignal.timeout?.(25e3) }); } catch (e) { r = null; if (e.name === 'TimeoutError') break; }
      if (r && r.status !== 429) break;
    }
    const j = r?.ok ? await r.json() : null;
    if (!j || j.error) throw new Error('Wikivoyage ' + (r?.status || 'non risponde'));
    const list = (j.query?.pages || []).flatMap(p => listings(p.revisions?.[0]?.slots?.main?.content || '', p.title));
    await cache?.set(key, list, 30);
    return list;
  }
  // la voce della guida che parla dello stesso luogo: stesso codice Wikidata (o quello di un luogo con lo stesso biglietto), stesso nome, oppure nello stesso punto un nome in parte uguale
  // ("Palazzo del Bargello" e "Bargello"). Per piazze, strade, quartieri e chiese no: Piazza del Duomo non è il Duomo, e il suo biglietto non serve
  const CHURCH = /^(cattedrale|basilica|chiesa)$/i, bag = n => [...new Set(tokens(n))].sort();
  const same = (a, b) => a.length === b.length && a.every((w, i) => w === b[i]), inside = (a, b) => a.length && b.length && (a.every(w => b.includes(w)) || b.every(w => a.includes(w)));
  function match(s, list) {
    const far = l => s.c && l.c ? dist(s.c, l.c) : null, names = [s.n, ...(s.a || [])].map(bag);
    const by = test => list.filter(l => [l.n, l.x].filter(Boolean).some(n => names.some(m => test(m, bag(n)))));
    const one = kin(s.id), hit = [list.filter(l => l.w && one.includes(l.w)), by(same).filter(l => far(l) == null || far(l) < 1), OPEN.test(s.d) || CHURCH.test(s.d) ? [] : by(inside).filter(l => far(l) != null && far(l) < .2)].find(l => l.length) || [];
    return hit.sort((a, b) => b.e.localeCompare(a.e) || (b.w === s.id) - (a.w === s.id) || one.indexOf(a.w) - one.indexOf(b.w))[0]; // la più recente
  }

  // ---------- Google Maps ----------
  // place_results.admission: [{ title: chi vende, options: [{ title, link, price: "18 €", extracted_price: 18, official_site: true }] }]
  function ticket(place, local) {
    const all = (place?.admission || []).flatMap(a => (a.options || []).map(o => {
      const sign = String(o.price || '').match(new RegExp(SIGN, 'u'))?.[0], free = FREE.test(o.price);
      return { who: a.title || '', name: o.title || '', link: o.link || '', official: o.official_site === true, value: free ? 0 : o.extracted_price, currency: free ? 'EUR' : sign && currency(sign, local) };
    })).filter(o => o.value >= 0 && o.currency);
    const full = all.filter(o => !LESS.test(o.name)), list = full.length ? full : all, own = list.filter(o => o.official);
    return (own.length ? own : list).sort((a, b) => a.value - b.value)[0] || null;
  }
  // null = Google Maps non conosce il posto; { value: null } = lo conosce ma non indica biglietti
  async function maps(api, s, to, local, spend) {
    const [lon, lat] = s.c || to.center, q = { engine: 'google_maps', hl: 'it', gl: 'it' };
    const j = await api.search({ ...q, type: 'search', q: `${s.n}, ${to.name}`, ll: `@${lat.toFixed(5)},${lon.toFixed(5)},${s.c ? 17 : 13}z` }, 30, true);
    const read = p => p ? ticket(p, local) || { value: null } : null;
    if (j.place_results) return read(j.place_results);
    // più risultati: vale il primo che sta proprio in quel punto
    const r = (j.local_results || []).find(r => r.place_id && r.gps_coordinates && s.c && dist([r.gps_coordinates.longitude, r.gps_coordinates.latitude], s.c) < .3);
    return r && spend() ? read((await api.search({ ...q, place_id: r.place_id }, 30, true)).place_results) : null;
  }

  // ---------- indirizzo e posizione, da OpenStreetMap ----------
  const roadOf = a => [a?.road, a?.square, a?.pedestrian, a?.footway, a?.path].find(x => x && /\p{L}.*\p{L}/u.test(x)) || ''; // a volte la via è "-1", o un piano: "1F"
  function street(a = {}) {
    const road = roadOf(a), city = a.city || a.town || a.village || a.municipality || a.county || a.country || '';
    return [road ? [road.split(';')[0], (a.house_number || '').replace(/;/g, '/')].filter(Boolean).join(' ') : a.quarter || a.neighbourhood || a.suburb || '', [a.postcode, city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  }
  // ask(parametri, 'search' | 'reverse') interroga Nominatim. Il luogo si cerca per nome attorno al suo punto: vale quello con lo stesso codice Wikidata.
  // Quelli scritti a mano non hanno un punto: si cercano in città e, se non esce un luogo noto con quel nome, anche nei dintorni (Pompei da Napoli, Versailles da Parigi).
  // Senza una via (i parchi) si prende quella più vicina. Restituisce { addr, c }, con addr '' se il luogo non si trova
  async function locate(s, to, ask) {
    const near = ([lon, lat], d) => ask({ polygon_geojson: 0, extratags: 1, limit: 10, q: s.n, bounded: 1, viewbox: [lon - d, lat + d, lon + d, lat - d].map(x => x.toFixed(4)).join() });
    const pick = (list, score) => list.map(r => ({ r, v: score(r) })).filter(x => x.v >= 0).sort((a, b) => b.v - a.v)[0]?.r;
    const names = r => [r.name, ...Object.values(r.namedetails || {})].filter(Boolean).map(bag), me = bag(s.n), exact = r => names(r).some(n => same(me, n));
    const known = r => !/^(highway|railway|place|boundary|landuse)$/.test(r.category); // un luogo da visitare, non una strada, una fermata o un quartiere
    let hit;
    if (s.c) {
      const list = await near(s.c, .004); hit = pick(list, r => 2 * (r.extratags?.wikidata === s.id) + known(r) + .5 * !!roadOf(r.address));
      if (hit && !roadOf(hit.address)) hit = list.find(r => r.category !== 'railway' && roadOf(r.address)) || hit; // la Galleria è anche una via con quel nome
    } else {
      // conta quanto è noto, se il nome è proprio quello, se è un luogo da visitare e quanto è lontano
      const far = r => Math.hypot(r.lon - to.center[0], r.lat - to.center[1]);
      const score = r => names(r).some(n => inside(me, n)) ? 5 + 2 * (r.importance || 0) + .3 * exact(r) + .3 * known(r) - far(r) : -1;
      const list = await near(to.center, to.wide ? 1.5 : .15); hit = pick(list, score);
      if (!to.wide && !(hit && exact(hit) && hit.importance > .3)) hit = pick([...list, ...await near(to.center, 1)], score);
      if (!hit) return { addr: '', c: null };
    }
    const c = s.c || [+hit.lon, +hit.lat];
    return { addr: street(roadOf(hit?.address) ? hit.address : { ...hit?.address, ...(await ask({ lat: c[1], lon: c[0], zoom: 17 }, 'reverse')).address }), c };
  }
  // apre il luogo in Google Maps: sul telefono nell’app, se c’è. Per quelli scritti a mano decide Google dal nome
  const mapsLink = (s, to) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(`${s.n}, ${!s.id.startsWith('mano:') && s.addr || to.name}`);

  // ---------- tutte insieme ----------
  // sights: [{ id, n: nome, a: altri nomi, d: tipo, c: [lon, lat], s: notorietà }]; quelle con src 'tuo' hanno già il prezzo scritto dall'utente
  // restituisce { list: le stesse con price (€ a persona, null = non trovato), src, year, link, who; ok: ha risposto almeno una fonte }
  // src: wikivoyage, maps, solito = di solito gratis, compreso = nel biglietto di who
  // share.left = ricerche su Google Maps ancora disponibili: con più tappe si dividono tra tutte
  async function prices(api, cache, to, sights, fetcher, share = { left: MAPS }) {
    if (sights.every(s => s.src === 'tuo')) return { list: sights, ok: true };
    const local = currencyOf(to.cc), spots = [to.center]; let rates, ok = false;
    const euro = async (v, cur) => {
      if (v == null || !cur) return null;
      if (cur !== 'EUR' && v) { rates = rates || api.rates().then(l => Object.fromEntries(l.map(r => [r.quote, r.rate])), () => ({})); v /= (await rates)[cur]; }
      return v >= 0 && v <= TOP ? Math.round(v * 100) / 100 : null;
    };
    for (const s of sights) if (s.c && spots.length < 4 && spots.every(p => dist(p, s.c) > 10)) spots.push(s.c); // attrazioni fuori città
    const list = [];
    for (const p of spots) try { list.push(...await guide(p, cache, fetcher)); ok = true; } catch { }
    const out = await Promise.all(sights.map(async s => {
      if (s.src === 'tuo') return { ...s };
      const base = { id: s.id, n: s.n, a: s.a || [], d: s.d || '', c: s.c || null, s: s.s || 0, ...(s.addr != null && { addr: s.addr }) }, l = match(s, list), x = l && parsePrice(l.p, local), v = x && await euro(x.value, x.currency);
      return v == null ? { ...base, price: null, src: '' } : { ...base, price: v, src: 'wikivoyage', year: +l.e.slice(0, 4) || null, link: `${WIKI}wiki/${encodeURIComponent(l.g.replace(/ /g, '_'))}`, l, old: !l.e || Date.now() - Date.parse(l.e) > OLD };
    }));
    // prima quelle senza prezzo, dopo le altre quelle spesso gratis, poi quelle con un prezzo vecchio (un ingresso gratis di solito resta gratis); tra loro le più note
    const spend = () => share.left > 0 && share.left-- > 0, turn = x => x.price != null ? 2 : MAYBE.test(x.d) ? 1 : 0;
    const rank = x => kin(x.id).indexOf(x.id), main = l => out.filter(x => x.l === l).sort((a, b) => rank(a) - rank(b) || b.s - a.s)[0]; // tra luoghi con lo stesso biglietto, quello principale
    const ask = out.filter(x => x.src !== 'tuo' && (x.price == null ? !OPEN.test(x.d) : x.old && x.price > 0)).sort((a, b) => turn(a) - turn(b) || b.s - a.s)
      .filter(x => !x.l || x === main(x.l)); // lo stesso biglietto si ricontrolla una volta sola
    await Promise.all(ask.filter(spend).map(async x => {
      try {
        let t = await maps(api, x, to, local, spend); ok = true;
        if (t && MAYBE.test(x.d) && !t.official) t = { value: null };
        const v = t && await euro(t.value, t.currency);
        if (v != null) Object.assign(x, { price: v, src: 'maps', year: null, link: t.link, who: t.official ? '' : t.who });
        else if (t && x.price == null && (MAYBE.test(x.d) || VIEW.test(x.d))) Object.assign(x, { price: 0, src: 'solito' });
      } catch { }
    }));
    for (const x of out) if (x.price == null && OPEN.test(x.d)) Object.assign(x, { price: 0, src: 'solito' });
    // un biglietto che vale per più luoghi si conta una volta: quello scritto dall'utente, poi il più caro di Google Maps, poi quello di Wikivoyage
    const sure = x => ['tuo', 'maps'].indexOf(x.src) + 1 || 3;
    for (const x of [...out].sort((a, b) => sure(a) - sure(b) || b.price - a.price || rank(a) - rank(b) || b.s - a.s)) if (x.price > 0 && x.src !== 'compreso')
      for (const y of out) if (y !== x && y.src !== 'tuo' && y.src !== 'compreso' && (kin(x.id).includes(y.id) || (x.l && x.l === y.l))) Object.assign(y, { price: 0, src: 'compreso', who: x.n, year: null, link: '' });
    return { list: out.map(({ old, l, ...x }) => x), ok: ok || !ask.length };
  }
  return { MAX, MAPS, famous, parsePrice, listings, guide, match, ticket, street, locate, mapsLink, prices };
})(typeof module === 'undefined' ? PLAN : require('./plan.js'), typeof module === 'undefined' ? POI : require('./poi.js'));
if (typeof module !== 'undefined') module.exports = SIGHTS;
