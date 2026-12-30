// Server intermedio dell'app viaggi (Cloudflare Workers).
// Custodisce le chiavi dei servizi e inoltra solo le ricerche previste. Le chiavi NON stanno qui:
// si inseriscono nel pannello di Cloudflare (Settings > Variables and Secrets, tipo Secret):
//   CODICE        codice d'accesso scelto dal proprietario (almeno 12 caratteri), da scrivere nelle Preferenze dell'app
//   SERPAPI_KEY   chiave di SerpApi: voli, alloggi, ristoranti
//   APIFY_TOKEN   chiave di Apify: treni e autobus
const ORIGINS = ['https://lvitiello2004-hue.github.io'];
const okOrigin = o => ORIGINS.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o || '');

// ricerche ammesse su SerpApi, con i soli parametri che servono all'app: tutto il resto viene ignorato
const ENGINES = {
  google_flights: ['hl', 'gl', 'currency', 'type', 'departure_id', 'arrival_id', 'outbound_date', 'return_date', 'adults', 'children', 'infants_on_lap', 'infants_in_seat', 'departure_token'],
  booking: ['hl', 'currency', 'q', 'check_in_date', 'check_out_date', 'adults', 'children', 'children_ages', 'rooms', 'free_cancellation', 'property_types', 'limit'],
  google_maps: ['hl', 'q', 'll', 'type', 'start'],
};

// servizi di Apify per treni e autobus; max = spesa massima in dollari per ogni ricerca,
// così un percorso molto trafficato non consuma da solo il credito del mese
const ACTORS = {
  treni: {
    id: 'polyglot-data~trenitalia-italo-train-prices', max: 0.25,
    input: b => ({ routes: [{ from: b.from, to: b.to, date: b.date }, { from: b.to, to: b.from, date: b.returnDate }], adults: b.adults }),
  },
  autobus: {
    id: 'om_kh~flixbus-scraper', max: 0.15,
    input: b => ({
      routes: [`${b.from}, ${b.fromCc} -> ${b.to}, ${b.toCc}`], dates: [b.date], returnDate: b.returnDate,
      adults: b.adults, children0to5: b.kids5, children6to14: b.kids14, currency: 'EUR', locale: 'en', availableOnly: true,
    }),
  },
};

const APIFY = 'https://api.apify.com/v2';
const LAST = 120; // secondi concessi a una ricerca di Apify
const WAIT = 25;  // secondi di attesa per ogni richiesta: se non basta, l'app richiama /corsa finché la ricerca non è finita

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const city = v => typeof v === 'string' && v.length <= 80 && /\p{L}/u.test(v) && !/[<>\n\r]/.test(v);
const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
function readTrip(b) {
  const t = { from: b?.from, to: b?.to, fromCc: b?.fromCc, toCc: b?.toCc, date: b?.date, returnDate: b?.returnDate, adults: b?.adults, kids5: b?.kids5 ?? 0, kids14: b?.kids14 ?? 0 };
  const ok = city(t.from) && city(t.to) && /^[A-Z]{2}$/.test(t.fromCc) && /^[A-Z]{2}$/.test(t.toCc) && DATE.test(t.date) && DATE.test(t.returnDate)
    && int(t.adults, 1, 9) && int(t.kids5, 0, 9) && int(t.kids14, 0, 9);
  return ok ? t : null;
}

// confronto a tempo costante: il tempo di risposta non rivela quanti caratteri del codice sono giusti
async function same(a, b) {
  const hash = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

// stato dei due servizi, senza consumare ricerche; delle risposte si restituiscono solo i numeri che servono
async function serpapiState(key) {
  if (!key) return { ok: false, motivo: 'manca' };
  const r = await fetch('https://serpapi.com/account.json?api_key=' + encodeURIComponent(key));
  if (!r.ok) return { ok: false, motivo: 'chiave' };
  const a = await r.json();
  return { ok: true, restano: a.total_searches_left ?? a.plan_searches_left ?? null };
}
async function apifyState(token) {
  if (!token) return { ok: false, motivo: 'manca' };
  const r = await fetch(APIFY + '/users/me/limits', { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) return { ok: false, motivo: 'chiave' };
  const { data } = await r.json();
  return { ok: true, usati: data?.current?.monthlyUsageUsd ?? null, massimo: data?.limits?.maxMonthlyUsageUsd ?? null };
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin');
    const head = { Vary: 'Origin', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (okOrigin(origin)) Object.assign(head, {
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Codice', 'Access-Control-Max-Age': '86400',
    });
    const JSONTYPE = 'application/json; charset=utf-8';
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...head, 'Content-Type': JSONTYPE } });
    // la risposta del servizio passa così com'è; un suo errore diventa un 502 con il motivo, senza mai mostrare le chiavi
    const relay = async (r, who, secret) => {
      if (r.ok) return new Response(r.body, { headers: { ...head, 'Content-Type': JSONTYPE } });
      return json({ errore: who, stato: r.status, messaggio: (await r.text()).slice(0, 600).replaceAll(secret, '***') }, 502);
    };
    // ricerca su Apify: se è finita ne restituisce i risultati, altrimenti { corsa } per chiederli di nuovo tra poco.
    // Così una ricerca lunga non dipende da un'unica connessione, che il telefono o la rete potrebbero chiudere
    const apify = async (path, init = {}) => {
      const auth = { Authorization: 'Bearer ' + env.APIFY_TOKEN }, r = await fetch(APIFY + path, { ...init, headers: { ...init.headers, ...auth } });
      if (!r.ok) return relay(r, 'apify', env.APIFY_TOKEN);
      const { data } = await r.json();
      if (['READY', 'RUNNING', 'TIMING-OUT', 'ABORTING'].includes(data.status)) return json({ corsa: data.id });
      const items = await fetch(`${APIFY}/datasets/${data.defaultDatasetId}/items?format=json&clean=true`, { headers: auth });
      if (data.status === 'SUCCEEDED' || !items.ok) return relay(items, 'apify', env.APIFY_TOKEN);
      // interrotta prima della fine: i risultati già trovati valgono lo stesso
      const list = await items.json();
      return list.length ? json(list) : json({ errore: 'apify', stato: data.status === 'TIMED-OUT' ? 408 : 500 }, 502);
    };

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: head });
    if (!env.CODICE || env.CODICE.length < 12) return json({ errore: 'manca_codice' }, 503);
    if (!await same(req.headers.get('X-Codice') || '', env.CODICE)) return json({ errore: 'codice' }, 401);

    const url = new URL(req.url), path = url.pathname.slice(1);
    try {
      if (path === 'stato' && req.method === 'GET') {
        const [serpapi, apify] = await Promise.all([serpapiState(env.SERPAPI_KEY), apifyState(env.APIFY_TOKEN)]);
        return json({ serpapi, apify });
      }

      if (path === 'cerca' && req.method === 'GET') {
        const engine = url.searchParams.get('engine');
        if (!Object.hasOwn(ENGINES, engine)) return json({ errore: 'non_ammessa' }, 400);
        if (!env.SERPAPI_KEY) return json({ errore: 'manca_serpapi' }, 503);
        const u = new URL('https://serpapi.com/search.json');
        u.searchParams.set('engine', engine);
        for (const k of ENGINES[engine]) { const v = url.searchParams.get(k); if (v) u.searchParams.set(k, v); }
        u.searchParams.set('api_key', env.SERPAPI_KEY);
        return relay(await fetch(u), 'serpapi', env.SERPAPI_KEY);
      }

      if (Object.hasOwn(ACTORS, path) && req.method === 'POST') {
        if (!env.APIFY_TOKEN) return json({ errore: 'manca_apify' }, 503);
        const trip = readTrip(await req.json().catch(() => null));
        if (!trip) return json({ errore: 'dati' }, 400);
        const a = ACTORS[path];
        return apify(`/acts/${a.id}/runs?waitForFinish=${WAIT}&timeout=${LAST}&maxTotalChargeUsd=${a.max}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a.input(trip)) });
      }

      if (path === 'corsa' && req.method === 'GET') {
        const id = url.searchParams.get('id') || '';
        if (!/^[A-Za-z0-9]{8,40}$/.test(id)) return json({ errore: 'dati' }, 400);
        if (!env.APIFY_TOKEN) return json({ errore: 'manca_apify' }, 503);
        return apify(`/actor-runs/${id}?waitForFinish=${WAIT}`);
      }

      // cambi del giorno: servono per i prezzi dei ristoranti nei paesi senza euro
      if (path === 'cambi' && req.method === 'GET') return relay(await fetch('https://api.frankfurter.dev/v2/rates?base=EUR'), 'cambi', env.CODICE);

      return json({ errore: 'non_trovato' }, 404);
    } catch {
      return json({ errore: 'servizio' }, 502);
    }
  },
};
