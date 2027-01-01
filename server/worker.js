// Server intermedio dell'app viaggi (Cloudflare Workers).
// Custodisce le chiavi dei servizi e inoltra solo le ricerche previste. Le chiavi NON stanno qui:
// si inseriscono nel pannello di Cloudflare (Settings > Variables and Secrets, tipo Secret):
//   CODICE        codice d'accesso scelto dal proprietario (almeno 12 caratteri), da scrivere nelle Preferenze dell'app
//   SERPAPI_KEY   chiave di SerpApi: voli, alloggi, ristoranti, biglietti delle attrazioni, spostamenti tra le tappe (Omio)
//   APIFY_TOKEN   chiave di Apify: treni e autobus
// Chi conosce CODICE è il proprietario: non ha limiti e può invitare altri utenti. Ogni invitato ha un codice suo
// e può fare una pianificazione al mese, con una tappa sola: il conteggio sta qui, nel Registro, quindi dall'app non si può aggirare.
const ORIGINS = ['https://lvitiello2004-hue.github.io'];
const okOrigin = o => ORIGINS.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o || '');

// ricerche ammesse su SerpApi, con i soli parametri che servono all'app: tutto il resto viene ignorato
const ENGINES = {
  google_flights: ['hl', 'gl', 'currency', 'type', 'departure_id', 'arrival_id', 'outbound_date', 'return_date', 'adults', 'children', 'infants_on_lap', 'infants_in_seat', 'departure_token', 'multi_city_json'],
  omio: ['hl', 'currency', 'departure_id', 'arrival_id', 'outbound_date', 'outbound_time', 'adults', 'youth_ages'], // solo per il proprietario: vedi QUOTA
  booking: ['hl', 'currency', 'q', 'check_in_date', 'check_out_date', 'adults', 'children', 'children_ages', 'rooms', 'free_cancellation', 'property_types', 'limit'],
  google_maps: ['hl', 'gl', 'q', 'll', 'type', 'start', 'place_id'],
};

// servizi di Apify per treni e autobus; max = spesa massima in dollari per ogni ricerca,
// così un percorso molto trafficato non consuma da solo il credito del mese. Senza returnDate si cerca la sola andata
const ACTORS = {
  treni: {
    id: 'polyglot-data~trenitalia-italo-train-prices', max: 0.25,
    input: b => ({ routes: [{ from: b.from, to: b.to, date: b.date }, ...(b.returnDate ? [{ from: b.to, to: b.from, date: b.returnDate }] : [])], adults: b.adults }),
  },
  autobus: {
    id: 'om_kh~flixbus-scraper', max: 0.15,
    input: b => ({
      routes: [`${b.from}, ${b.fromCc} -> ${b.to}, ${b.toCc}`], dates: [b.date], ...(b.returnDate && { returnDate: b.returnDate }),
      adults: b.adults, children0to5: b.kids5, children6to14: b.kids14, currency: 'EUR', locale: 'en', availableOnly: true,
    }),
  },
};

const APIFY = 'https://api.apify.com/v2';
const LAST = 120; // secondi concessi a una ricerca di Apify
const WAIT = 25;  // secondi di attesa per ogni richiesta: se non basta, l'app richiama /corsa finché la ricerca non è finita

// ---------- utenti invitati ----------
// ricerche concesse a ogni pianificazione. Quelle di SerpApi sono al massimo 13: con 250 al mese, tolta la riserva, bastano per 15 persone.
// Google Maps: 2 per i ristoranti e 5 per i biglietti delle attrazioni. Treni e autobus ne hanno una in più, per riprovare se cade la connessione.
// Ciò che qui non compare (omio, per i viaggi con più tappe) agli invitati non è concesso
const QUOTA = { google_flights: 2, booking: 4, google_maps: 7, treni: 2, autobus: 2 };
const PIENO = QUOTA.google_flights + QUOTA.booking + QUOTA.google_maps;
const RISERVA = 50;       // ricerche di SerpApi e dollari di Apify che gli invitati lasciano sempre al proprietario
const RISERVA_APIFY = 1;
const ORA = 3600e3, GIORNO = 24 * ORA;
const INVITO = /^[a-hj-km-np-z2-9]{16}$/;

function newCode() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789', out = [];
  while (out.length < 16) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 248 && out.length < 16) out.push(abc[b % 31]);
  return out.join('');
}

// archivio degli invitati (un Durable Object): una sola copia, aggiornata una richiesta alla volta, quindi il conteggio è esatto
// per ognuno: { nome, creato, quando, viaggio, fatte: [{ tipo, cosa, quando }], terra: treni e autobus permessi }
export class Registro {
  constructor(ctx, env) { this.db = ctx.storage; this.env = env; }
  async fetch(req) {
    const { op, codice, ...d } = await req.json();
    return Response.json(await this[op](codice ? 'u:' + codice : '', d) ?? null);
  }
  // stesso giorno del mese dopo, da mezzanotte; dal 31 gennaio si passa all'ultimo giorno di febbraio
  static monthAfter(ms) {
    const d = new Date(ms), day = d.getUTCDate();
    d.setUTCHours(0, 0, 0, 0); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1);
    d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
    return d.getTime();
  }
  // da quando può fare un'altra pianificazione (0 = da subito); una pianificazione conta solo se almeno una ricerca è riuscita
  next(u) { const end = u.fatte.length ? Registro.monthAfter(u.quando) : 0; return end > Date.now() ? end : 0; }
  view(k, u) { return { codice: k.slice(2), nome: u.nome, creato: u.creato, quando: u.fatte.length ? u.quando : null, dal: this.next(u) || null }; }

  async chi(k) { const u = await this.db.get(k); return u && this.view(k, u); }
  async elenco() { return [...await this.db.list({ prefix: 'u:' })].map(([k, u]) => this.view(k, u)).sort((a, b) => a.creato - b.creato); }
  async crea(_, { nome }) {
    const k = 'u:' + newCode(), u = { nome, creato: Date.now(), quando: 0, viaggio: '', fatte: [], terra: true };
    await this.db.put(k, u);
    return this.view(k, u);
  }
  async togli(k) { return { ok: await this.db.delete(k) }; }

  // inizio di una pianificazione. Lo stesso viaggio si può ripetere per un giorno, finché i prezzi restano nella memoria dell'app:
  // serve a riprovare le ricerche non riuscite e a ritoccare le preferenze. Per un viaggio diverso si aspetta un mese
  async apri(k, { viaggio }) {
    let u = await this.db.get(k);
    if (!u) return { errore: 'invito' };
    const dal = this.next(u);
    if (dal) return u.viaggio === viaggio && Date.now() < u.quando + GIORNO ? { ok: true } : { errore: 'limite', dal };
    const [s, a] = await Promise.all([serpapiState(this.env.SERPAPI_KEY), apifyState(this.env.APIFY_TOKEN)].map(p => p.catch(() => ({}))));
    if (s.restano != null && s.restano < RISERVA + PIENO) return { errore: 'riserva' };
    u = await this.db.get(k);
    if (!u) return { errore: 'invito' };
    await this.db.put(k, { ...u, viaggio, quando: Date.now(), fatte: [], terra: !(a.massimo - a.usati < RISERVA_APIFY) });
    return { ok: true };
  }
  // una ricerca della pianificazione in corso
  async usa(k, { tipo, cosa }) {
    const u = await this.db.get(k), now = Date.now(), terra = Object.hasOwn(ACTORS, tipo);
    if (!u) return { errore: 'invito' };
    if (!Object.hasOwn(QUOTA, tipo)) return { errore: 'non_concessa' };
    if (now > u.quando + GIORNO + ORA) return { errore: 'non_iniziata' };
    if (terra && !u.terra) return { errore: 'riserva_apify' };
    const fatte = u.fatte.filter(f => f.tipo === tipo);
    if (!terra && fatte.some(f => f.cosa === cosa && now - f.quando < ORA)) return { ok: true, gratis: true }; // per SerpApi una ricerca identica entro un'ora è gratuita
    if (fatte.length >= QUOTA[tipo]) return { errore: 'ripetuta' };
    await this.db.put(k, { ...u, fatte: [...u.fatte, { tipo, cosa, quando: now }] });
    return { ok: true };
  }
  // la ricerca non è riuscita: non si conta
  async rendi(k, { tipo, cosa }) {
    const u = await this.db.get(k), i = u ? u.fatte.findLastIndex(f => f.tipo === tipo && f.cosa === cosa) : -1;
    if (i >= 0) await this.db.put(k, { ...u, fatte: u.fatte.toSpliced(i, 1) });
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const city = v => typeof v === 'string' && v.length <= 80 && /\p{L}/u.test(v) && !/[<>\n\r]/.test(v);
const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
function readTrip(b) {
  const t = { from: b?.from, to: b?.to, fromCc: b?.fromCc, toCc: b?.toCc, date: b?.date, returnDate: b?.returnDate ?? '', adults: b?.adults, kids5: b?.kids5 ?? 0, kids14: b?.kids14 ?? 0 };
  const ok = city(t.from) && city(t.to) && /^[A-Z]{2}$/.test(t.fromCc) && /^[A-Z]{2}$/.test(t.toCc) && DATE.test(t.date) && (t.returnDate === '' || DATE.test(t.returnDate))
    && int(t.adults, 1, 9) && int(t.kids5, 0, 9) && int(t.kids14, 0, 9);
  return ok ? t : null;
}

const hash = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const digest = async s => [...await hash(s)].map(b => b.toString(16).padStart(2, '0')).join('');
// confronto a tempo costante: il tempo di risposta non rivela quanti caratteri del codice sono giusti
async function same(a, b) {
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
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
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
    const url = new URL(req.url), path = url.pathname.slice(1);
    try {
      const code = req.headers.get('X-Codice') || '', owner = await same(code, env.CODICE);
      const ask = async (op, d) => (await env.REGISTRO.get(env.REGISTRO.idFromName('registro')).fetch('https://registro/', { method: 'POST', body: JSON.stringify({ op, ...d }) })).json();
      const user = !owner && INVITO.test(code) ? await ask('chi', { codice: code }) : null;
      if (!owner && !user) return json({ errore: INVITO.test(code) ? 'invito' : 'codice' }, 401);
      // una ricerca a pagamento: a un invitato si conta, e se non riesce gli si restituisce
      const spend = async (tipo, cosa, work) => {
        if (owner) return work();
        const d = { codice: code, tipo, cosa: await digest(cosa) }, x = await ask('usa', d); // si conserva solo un'impronta
        if (x.errore) return json(x, 403);
        const r = await work().catch(() => json({ errore: 'servizio' }, 502));
        if (!r.ok && !x.gratis) await ask('rendi', d);
        return r;
      };

      if (path === 'stato' && req.method === 'GET') {
        if (user) return json({ utente: { nome: user.nome, quando: user.quando, dal: user.dal } });
        const [serpapi, apify] = await Promise.all([serpapiState(env.SERPAPI_KEY), apifyState(env.APIFY_TOKEN)]);
        return json({ proprietario: true, serpapi, apify });
      }

      // prima di cercare i prezzi di un viaggio: chi è invitato può farlo una volta al mese
      if (path === 'pianifica' && req.method === 'POST') {
        const viaggio = (await req.json().catch(() => null))?.viaggio;
        if (typeof viaggio !== 'string' || !viaggio || viaggio.length > 300) return json({ errore: 'dati' }, 400);
        const x = owner ? { ok: true } : await ask('apri', { codice: code, viaggio: await digest(viaggio) });
        return json(x, x.errore ? 403 : 200);
      }

      if (path === 'inviti') {
        if (!owner) return json({ errore: 'riservato' }, 403);
        if (req.method === 'GET') return json(await ask('elenco'));
        if (req.method === 'DELETE') return json(await ask('togli', { codice: url.searchParams.get('codice') || '-' }));
        if (req.method === 'POST') {
          const v = (await req.json().catch(() => null))?.nome, nome = typeof v === 'string' ? v.trim() : '';
          return nome && nome.length <= 40 ? json(await ask('crea', { nome })) : json({ errore: 'dati' }, 400);
        }
      }

      if (path === 'cerca' && req.method === 'GET') {
        const engine = url.searchParams.get('engine');
        if (!Object.hasOwn(ENGINES, engine)) return json({ errore: 'non_ammessa' }, 400);
        if (!env.SERPAPI_KEY) return json({ errore: 'manca_serpapi' }, 503);
        const u = new URL('https://serpapi.com/search.json');
        u.searchParams.set('engine', engine);
        for (const k of ENGINES[engine]) { const v = url.searchParams.get(k); if (v) u.searchParams.set(k, v); }
        const cosa = u.search;
        u.searchParams.set('api_key', env.SERPAPI_KEY);
        return spend(engine, cosa, async () => relay(await fetch(u), 'serpapi', env.SERPAPI_KEY));
      }

      if (Object.hasOwn(ACTORS, path) && req.method === 'POST') {
        if (!env.APIFY_TOKEN) return json({ errore: 'manca_apify' }, 503);
        const trip = readTrip(await req.json().catch(() => null));
        if (!trip) return json({ errore: 'dati' }, 400);
        const a = ACTORS[path];
        return spend(path, JSON.stringify(trip), () => apify(`/acts/${a.id}/runs?waitForFinish=${WAIT}&timeout=${LAST}&maxTotalChargeUsd=${a.max}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a.input(trip)) }));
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
