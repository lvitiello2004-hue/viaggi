// Prova di server/worker.js con servizi finti (nessuna ricerca vera): node tools/prova-server.mjs
import A from 'node:assert';
import worker, { Registro } from '../server/worker.js';
let n = 0; const eq = (a, b, m) => { n++; A.deepStrictEqual(a, b, m); };
const KEY = 'chiave-finta-0123456789', TOKEN = 'token-finto-987654', CODE = 'codice-di-prova-123', SITE = 'https://lvitiello2004-hue.github.io';
const ENV = { CODICE: CODE, SERPAPI_KEY: KEY, APIFY_TOKEN: TOKEN };
// il Registro vero, con una memoria finta al posto di quella di Cloudflare
const registry = env => {
  const m = new Map(), copy = x => x === undefined ? x : structuredClone(x);
  const storage = { get: async k => copy(m.get(k)), put: async (k, v) => { m.set(k, copy(v)); }, delete: async k => m.delete(k), list: async ({ prefix }) => new Map([...m].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, copy(v)])) };
  const o = new Registro({ storage }, env);
  return { idFromName: x => x, get: () => ({ fetch: (u, i) => o.fetch(new Request(u, i)) }) };
};
let sent = [], answer;   // richieste partite verso i servizi, e come rispondono
globalThis.fetch = async (url, o = {}) => { sent.push({ url: new URL(url), ...o }); return answer(String(url)); };
const go = (path, { method = 'GET', code = CODE, origin = SITE, body, env = ENV } = {}) => {
  sent = [];
  return worker.fetch(new Request('https://viaggi.x.workers.dev' + path, { method, headers: { ...(origin && { Origin: origin }), ...(code && { 'X-Codice': code }) }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), env);
};
const got = async r => [r.status, await r.json()];

// ---------- chi può usarlo ----------
for (const [origin, ok] of [[SITE, true], ['http://localhost:8000', true], ['http://127.0.0.1', true], [SITE + '.evil.com', false], ['https://evil.com', false], ['http://localhost.evil.com', false], ['null', false], ['', false]]) {
  const r = await go('/cerca', { method: 'OPTIONS', code: '', origin }); eq([r.status, r.headers.get('Access-Control-Allow-Origin')], [204, ok ? origin : null], origin);
}
for (const CODICE of [undefined, 'corto']) eq([...await got(await go('/stato', { env: { ...ENV, CODICE }, code: 'corto' })), sent.length], [503, { errore: 'manca_codice' }, 0]);
for (const code of ['', 'sbagliato', CODE + ' x', CODE.slice(0, -1)]) eq([...await got(await go('/cerca?engine=booking&q=x', { code })), sent.length], [401, { errore: 'codice' }, 0], code);

// ---------- ricerche: solo quelle previste, con la chiave del server ----------
for (const q of ['engine=google', 'engine=__proto__', 'engine=constructor', '']) eq([(await go('/cerca?' + q)).status, sent.length], [400, 0], q);
answer = () => Response.json({ best_flights: [] });
eq(await got(await go('/cerca?engine=google_flights&departure_id=NAP&arrival_id=BIO&adults=3&api_key=altra&no_cache=true')), [200, { best_flights: [] }]);
eq([sent[0].url.origin, ...[...sent[0].url.searchParams].map(x => x.join('=')).sort()], ['https://serpapi.com', 'adults=3', 'api_key=' + KEY, 'arrival_id=BIO', 'departure_id=NAP', 'engine=google_flights']);
for (const [q, passa] of [['q=Uffizi&ll=@43.7,11.2,17z&type=search&hl=it&gl=it&data=x', ['engine=google_maps', 'gl=it', 'hl=it', 'll=@43.7,11.2,17z', 'q=Uffizi', 'type=search']], ['place_id=ChIJ123&hl=it&gl=it&data_id=x', ['engine=google_maps', 'gl=it', 'hl=it', 'place_id=ChIJ123']]]) {
  await go('/cerca?engine=google_maps&' + q); eq([...sent[0].url.searchParams].filter(([k]) => k !== 'api_key').map(x => x.join('=')).sort(), passa);
}
// più tappe: Omio, e i voli con il ritorno da un'altra città
for (const [q, passa] of [['omio&departure_id=378980&arrival_id=378268&outbound_date=2027-07-17&outbound_time=08:00&adults=2&youth_ages=5&currency=EUR&hl=it&return_date=2027-07-19&api_key=altra', ['adults=2', 'arrival_id=378268', 'currency=EUR', 'departure_id=378980', 'engine=omio', 'hl=it', 'outbound_date=2027-07-17', 'outbound_time=08:00', 'youth_ages=5']],
  ['google_flights&type=3&multi_city_json=%5B%7B%22date%22%3A%222027-07-14%22%7D%5D&show_hidden=true', ['engine=google_flights', 'multi_city_json=[{"date":"2027-07-14"}]', 'type=3']]]) { await go('/cerca?engine=' + q); eq([...sent[0].url.searchParams].filter(([k]) => k !== 'api_key').map(x => x.join('=')).sort(), passa); }
answer = () => new Response(`Invalid API key ${KEY}`, { status: 401 });
eq(await got(await go('/cerca?engine=booking&q=x')), [502, { errore: 'serpapi', stato: 401, messaggio: 'Invalid API key ***' }]);
eq(await got(await go('/cerca?engine=booking&q=x', { env: { ...ENV, SERPAPI_KEY: undefined } })), [503, { errore: 'manca_serpapi' }]);

// ---------- stato: solo numeri, mai chiavi o email ----------
answer = u => Response.json(u.includes('serpapi') ? { api_key: KEY, account_email: 'qualcuno@example.com', total_searches_left: 241 } : { data: { current: { monthlyUsageUsd: .37 }, limits: { maxMonthlyUsageUsd: 5 } } });
eq(await got(await go('/stato')), [200, { proprietario: true, serpapi: { ok: true, restano: 241 }, apify: { ok: true, usati: .37, massimo: 5 } }]);
answer = () => new Response('{}', { status: 401 }); eq(await got(await go('/stato')), [200, { proprietario: true, serpapi: { ok: false, motivo: 'chiave' }, apify: { ok: false, motivo: 'chiave' } }]);
eq(await got(await go('/stato', { env: { CODICE: CODE } })), [200, { proprietario: true, serpapi: { ok: false, motivo: 'manca' }, apify: { ok: false, motivo: 'manca' } }]);

// ---------- treni e autobus ----------
const trip = { from: 'Naples', fromCc: 'IT', to: 'Milan', toCc: 'IT', date: '2027-02-26', returnDate: '2027-02-28', adults: 3 }, rows = [{ operator: 'Italo' }];
const run = (status, items = rows) => u => u.includes('/datasets/') ? Response.json(items) : Response.json({ data: { id: 'corsa12345', status, defaultDatasetId: 'dati999' } }, { status: 201 });
answer = run('SUCCEEDED');
eq(await got(await go('/treni', { method: 'POST', body: trip })), [200, rows]);
eq([sent.length, sent[0].url.pathname, sent[0].url.search, sent[0].headers.Authorization, sent[1].url.pathname], [2, '/v2/acts/polyglot-data~trenitalia-italo-train-prices/runs', '?waitForFinish=25&timeout=120&maxTotalChargeUsd=0.25', 'Bearer ' + TOKEN, '/v2/datasets/dati999/items']);
eq(JSON.parse(sent[0].body), { routes: [{ from: 'Naples', to: 'Milan', date: '2027-02-26' }, { from: 'Milan', to: 'Naples', date: '2027-02-28' }], adults: 3 });
await go('/autobus', { method: 'POST', body: { ...trip, adults: 2, kids5: 1, kids14: 1, altro: 9 } });
eq(JSON.parse(sent[0].body), { routes: ['Naples, IT -> Milan, IT'], dates: ['2027-02-26'], returnDate: '2027-02-28', adults: 2, children0to5: 1, children6to14: 1, currency: 'EUR', locale: 'en', availableOnly: true });
const { returnDate, ...single } = trip;   // sola andata, tra due tappe o verso la prima
await go('/treni', { method: 'POST', body: single }); eq(JSON.parse(sent[0].body), { routes: [{ from: 'Naples', to: 'Milan', date: '2027-02-26' }], adults: 3 });
await go('/autobus', { method: 'POST', body: { ...single, adults: 2 } }); eq(JSON.parse(sent[0].body), { routes: ['Naples, IT -> Milan, IT'], dates: ['2027-02-26'], adults: 2, children0to5: 0, children6to14: 0, currency: 'EUR', locale: 'en', availableOnly: true });
for (const bad of ['non json', 'null', '[]', { ...trip, returnDate: '28/02/2027' }, { ...trip, returnDate: 5 }, { ...trip, from: '' }, { ...trip, from: '123' }, { ...trip, from: 'a'.repeat(81) }, { ...trip, to: '<b>x' }, { ...trip, fromCc: 'ITA' }, { ...trip, date: '26/02/2027' }, { ...trip, adults: 0 }, { ...trip, adults: 10 }, { ...trip, adults: '3' }, { ...trip, kids5: -1 }])
  eq([...await got(await go('/treni', { method: 'POST', body: bad })), sent.length], [400, { errore: 'dati' }, 0], JSON.stringify(bad));
for (const to of ['東京', 'Sant’Agata de’ Goti', "L'Aquila", 'Saint-Étienne']) eq((await go('/treni', { method: 'POST', body: { ...trip, to } })).status, 200, to);
// una ricerca lunga si segue a tappe; se viene interrotta valgono i risultati già trovati
answer = run('RUNNING'); eq(await got(await go('/treni', { method: 'POST', body: trip })), [200, { corsa: 'corsa12345' }]);
eq([...await got(await go('/corsa?id=corsa12345')), sent[0].url.pathname], [200, { corsa: 'corsa12345' }, '/v2/actor-runs/corsa12345']);
for (const [status, items, res] of [['SUCCEEDED', rows, [200, rows]], ['SUCCEEDED', [], [200, []]], ['TIMED-OUT', rows, [200, rows]], ['TIMED-OUT', [], [502, { errore: 'apify', stato: 408 }]], ['FAILED', [], [502, { errore: 'apify', stato: 500 }]]]) { answer = run(status, items); eq(await got(await go('/corsa?id=corsa12345')), res, status); }
for (const id of ['', '../acts', 'a/b', 'corsa12345%2F..%2F..%2Fusers%2Fme', 'x'.repeat(41)]) eq([(await go('/corsa?id=' + id)).status, sent.length], [400, 0], id);
answer = () => new Response('finito', { status: 402 }); eq(await got(await go('/treni', { method: 'POST', body: trip })), [502, { errore: 'apify', stato: 402, messaggio: 'finito' }]);

// ---------- utenti invitati: una pianificazione al mese a testa ----------
eq(['2026-12-30T21:00Z', '2027-01-31T08:00Z', '2027-01-30T08:00Z', '2028-02-29T08:00Z', '2027-02-28T23:59Z'].map(x => new Date(Registro.monthAfter(Date.parse(x))).toISOString().slice(0, 16)),
  ['2027-01-30T00:00', '2027-02-28T00:00', '2027-02-28T00:00', '2028-03-29T00:00', '2027-03-28T00:00']);
let left = 250, used = 0, now = Date.parse('2026-12-31T10:00Z'); const clock = Date.now; Date.now = () => now;
const services = u => u.includes('account.json') ? Response.json({ total_searches_left: left }) : u.includes('/me/limits') ? Response.json({ data: { current: { monthlyUsageUsd: used }, limits: { maxMonthlyUsageUsd: 5 } } })
  : u.includes('serpapi') ? Response.json({ best_flights: [] }) : run('SUCCEEDED')(u);
const env = { ...ENV }; env.REGISTRO = registry(env); answer = services;
const as = (code, path, method = 'GET', body) => go(path, { method, body, code, env }).then(got), begin = (code, viaggio) => as(code, '/pianifica', 'POST', { viaggio });
const find = (engine, q = 1) => `/cerca?engine=${engine}&q=${q}&departure_id=N${q}`, no = errore => [403, { errore }];
eq(await begin(CODE, 'Napoli|Bilbao'), [200, { ok: true }]); eq(await begin(CODE, 'Napoli|Londra'), [200, { ok: true }]);   // il proprietario non ha limiti
for (const nome of [undefined, '', '   ', 5, 'x'.repeat(41)]) eq(await as(CODE, '/inviti', 'POST', { nome }), [400, { errore: 'dati' }], String(nome));
const [anna, marco] = [(await as(CODE, '/inviti', 'POST', { nome: ' Anna ' }))[1], (await as(CODE, '/inviti', 'POST', { nome: 'Marco' }))[1]].map(x => { eq(/^[a-z2-9]{16}$/.test(x.codice), true); return x.codice; });
const list = async () => (await as(CODE, '/inviti'))[1].map(x => [x.nome, x.quando, x.dal]);
eq(await list(), [['Anna', null, null], ['Marco', null, null]]);
for (const [path, method, body] of [['/inviti'], ['/inviti', 'POST', { nome: 'Altri' }], ['/inviti?codice=' + marco, 'DELETE']]) eq(await as(anna, path, method, body), no('riservato'), method);
eq([...await as(anna, '/stato'), sent.length], [200, { utente: { nome: 'Anna', quando: null, dal: null } }, 0]);   // niente numeri del proprietario
eq(await as('abcdefgh23456789', '/stato'), [401, { errore: 'invito' }]); eq(await go('/stato', { code: anna }).then(got), [502, { errore: 'servizio' }]);
eq([...await as(anna, find('google_flights')), sent.length], [...no('non_iniziata'), 0]);   // senza iniziare una pianificazione non si cerca nulla
for (const v of [undefined, '', 7, 'x'.repeat(301)]) eq(await begin(anna, v), [400, { errore: 'dati' }]);
eq(await begin(anna, 'Napoli|Bilbao'), [200, { ok: true }]);
answer = () => new Response('guasto', { status: 500 }); eq((await as(anna, find('google_flights')))[0], 502); answer = () => { throw new TypeError('rete'); }; eq(await as(anna, find('google_flights')), [502, { errore: 'servizio' }]); answer = services;
eq(await begin(anna, 'Napoli|Londra'), [200, { ok: true }]);   // finché nessuna ricerca riesce, la pianificazione non è consumata
const start = now, dal = Date.parse('2027-01-31T00:00Z'); eq((await as(anna, find('google_flights')))[0], 200);
eq(await begin(anna, 'Napoli|Bilbao'), [403, { errore: 'limite', dal }]); eq(await begin(anna, 'Napoli|Londra'), [200, { ok: true }]);   // lo stesso viaggio si può ripetere
eq([await as(anna, '/stato'), await list()], [[200, { utente: { nome: 'Anna', quando: now, dal } }], [['Anna', now, dal], ['Marco', null, null]]]);
eq([...await as(anna, find('omio')), sent.length], [...no('non_concessa'), 0]);   // i viaggi con più tappe per ora sono solo del proprietario
eq((await as(anna, find('google_flights')))[0], 200); eq((await as(anna, find('google_flights', 2)))[0], 200); eq((await as(anna, find('google_flights', 2)))[0], 200);   // identiche entro un'ora: gratuite
answer = () => new Response('guasto', { status: 500 }); eq((await as(anna, find('google_flights', 2)))[0], 502); answer = services; eq(await as(anna, find('google_flights', 3)), no('ripetuta'));   // se fallisce una ripetizione non si restituisce nulla
const many = async (engine, n) => (await Promise.all([...Array(n)].map((_, i) => as(anna, find(engine, i))))).filter(x => x[0] === 200).length;
eq([await many('booking', 10), await many('google_maps', 10)], [4, 7]);   // con i 2 voli fanno 13, anche se partono tutte insieme
for (const p of ['/treni', '/autobus']) eq([(await as(anna, p, 'POST', trip))[0], (await as(anna, p, 'POST', trip))[0], await as(anna, p, 'POST', trip)], [200, 200, no('ripetuta')]);
eq((await as(anna, '/corsa?id=corsa12345'))[0], 200);
now = start + 3600e3; eq(await as(anna, find('google_flights')), no('ripetuta'));   // dopo un'ora SerpApi la farebbe pagare di nuovo
now = start + 864e5 - 1; eq(await begin(anna, 'Napoli|Londra'), [200, { ok: true }]); now++; eq(await begin(anna, 'Napoli|Londra'), [403, { errore: 'limite', dal }]);
now = start + 2 * 864e5; eq(await as(anna, find('booking', 99)), no('non_iniziata')); now = dal - 1; eq((await begin(anna, 'Napoli|Londra'))[0], 403);
now = dal; eq([(await as(anna, '/stato'))[1].utente.dal, (await list())[0]], [null, ['Anna', start, null]]); eq([await begin(anna, 'Napoli|Bilbao'), await as(anna, find('google_flights'))], [[200, { ok: true }], [200, { best_flights: [] }]]);
left = 62; eq(await begin(marco, 'Roma|Parigi'), no('riserva')); eq(await begin(CODE, 'Roma|Parigi'), [200, { ok: true }]);   // le ultime 50 ricerche restano al proprietario
left = 63; used = 4.2; eq(await begin(marco, 'Roma|Parigi'), [200, { ok: true }]); eq([(await as(marco, find('booking')))[0], await as(marco, '/treni', 'POST', trip), await as(marco, '/autobus', 'POST', trip)], [200, no('riserva_apify'), no('riserva_apify')]);
eq([await as(CODE, '/inviti?codice=' + marco, 'DELETE'), await as(marco, '/stato'), (await list()).length, await as(CODE, '/inviti?codice=' + marco, 'DELETE')], [[200, { ok: true }], [401, { errore: 'invito' }], 1, [200, { ok: false }]]);
// 15 persone usano al massimo 195 ricerche: la numero 16 non parte
left = 250; let ok = 0; answer = u => { if (u.includes('search.json')) left--; return services(u); };
for (let i = 0; i < 17; i++) {
  const { codice } = (await as(CODE, '/inviti', 'POST', { nome: 'P' + i }))[1]; if ((await begin(codice, 'x|' + i))[0] === 200) ok++;
  for (const [e, n] of [['google_flights', 5], ['booking', 9], ['google_maps', 9]]) for (let j = 0; j < n; j++) await as(codice, find(e, i + '-' + j));
}
eq([ok, left], [15, 55]); answer = services;
Date.now = clock;

// ---------- il resto ----------
answer = () => { throw new TypeError('rete'); }; eq(await got(await go('/cambi')), [502, { errore: 'servizio' }]);
for (const [path, method] of [['/', 'GET'], ['/treni', 'GET'], ['/toString', 'POST'], ['/stato', 'POST'], ['/corsa', 'POST']]) eq([...await got(await go(path, { method, body: method === 'POST' ? trip : undefined })), sent.length], [404, { errore: 'non_trovato' }, 0], path);
console.log(`${n} controlli superati`);
