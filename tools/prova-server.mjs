// Prova di server/worker.js con servizi finti (nessuna ricerca vera): node tools/prova-server.mjs
import A from 'node:assert';
import worker from '../server/worker.js';
let n = 0; const eq = (a, b, m) => { n++; A.deepStrictEqual(a, b, m); };
const KEY = 'chiave-finta-0123456789', TOKEN = 'token-finto-987654', CODE = 'codice-di-prova-123', SITE = 'https://lvitiello2004-hue.github.io';
const ENV = { CODICE: CODE, SERPAPI_KEY: KEY, APIFY_TOKEN: TOKEN };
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
answer = () => new Response(`Invalid API key ${KEY}`, { status: 401 });
eq(await got(await go('/cerca?engine=booking&q=x')), [502, { errore: 'serpapi', stato: 401, messaggio: 'Invalid API key ***' }]);
eq(await got(await go('/cerca?engine=booking&q=x', { env: { ...ENV, SERPAPI_KEY: undefined } })), [503, { errore: 'manca_serpapi' }]);

// ---------- stato: solo numeri, mai chiavi o email ----------
answer = u => Response.json(u.includes('serpapi') ? { api_key: KEY, account_email: 'qualcuno@example.com', total_searches_left: 241 } : { data: { current: { monthlyUsageUsd: .37 }, limits: { maxMonthlyUsageUsd: 5 } } });
eq(await got(await go('/stato')), [200, { serpapi: { ok: true, restano: 241 }, apify: { ok: true, usati: .37, massimo: 5 } }]);
answer = () => new Response('{}', { status: 401 }); eq(await got(await go('/stato')), [200, { serpapi: { ok: false, motivo: 'chiave' }, apify: { ok: false, motivo: 'chiave' } }]);
eq(await got(await go('/stato', { env: { CODICE: CODE } })), [200, { serpapi: { ok: false, motivo: 'manca' }, apify: { ok: false, motivo: 'manca' } }]);

// ---------- treni e autobus ----------
const trip = { from: 'Naples', fromCc: 'IT', to: 'Milan', toCc: 'IT', date: '2027-02-26', returnDate: '2027-02-28', adults: 3 }, rows = [{ operator: 'Italo' }];
const run = (status, items = rows) => u => u.includes('/datasets/') ? Response.json(items) : Response.json({ data: { id: 'corsa12345', status, defaultDatasetId: 'dati999' } }, { status: 201 });
answer = run('SUCCEEDED');
eq(await got(await go('/treni', { method: 'POST', body: trip })), [200, rows]);
eq([sent.length, sent[0].url.pathname, sent[0].url.search, sent[0].headers.Authorization, sent[1].url.pathname], [2, '/v2/acts/polyglot-data~trenitalia-italo-train-prices/runs', '?waitForFinish=25&timeout=120&maxTotalChargeUsd=0.25', 'Bearer ' + TOKEN, '/v2/datasets/dati999/items']);
eq(JSON.parse(sent[0].body), { routes: [{ from: 'Naples', to: 'Milan', date: '2027-02-26' }, { from: 'Milan', to: 'Naples', date: '2027-02-28' }], adults: 3 });
await go('/autobus', { method: 'POST', body: { ...trip, adults: 2, kids5: 1, kids14: 1, altro: 9 } });
eq(JSON.parse(sent[0].body), { routes: ['Naples, IT -> Milan, IT'], dates: ['2027-02-26'], returnDate: '2027-02-28', adults: 2, children0to5: 1, children6to14: 1, currency: 'EUR', locale: 'en', availableOnly: true });
for (const bad of ['non json', 'null', '[]', { ...trip, from: '' }, { ...trip, from: '123' }, { ...trip, from: 'a'.repeat(81) }, { ...trip, to: '<b>x' }, { ...trip, fromCc: 'ITA' }, { ...trip, date: '26/02/2027' }, { ...trip, adults: 0 }, { ...trip, adults: 10 }, { ...trip, adults: '3' }, { ...trip, kids5: -1 }])
  eq([...await got(await go('/treni', { method: 'POST', body: bad })), sent.length], [400, { errore: 'dati' }, 0], JSON.stringify(bad));
for (const to of ['東京', 'Sant’Agata de’ Goti', "L'Aquila", 'Saint-Étienne']) eq((await go('/treni', { method: 'POST', body: { ...trip, to } })).status, 200, to);
// una ricerca lunga si segue a tappe; se viene interrotta valgono i risultati già trovati
answer = run('RUNNING'); eq(await got(await go('/treni', { method: 'POST', body: trip })), [200, { corsa: 'corsa12345' }]);
eq([...await got(await go('/corsa?id=corsa12345')), sent[0].url.pathname], [200, { corsa: 'corsa12345' }, '/v2/actor-runs/corsa12345']);
for (const [status, items, res] of [['SUCCEEDED', rows, [200, rows]], ['SUCCEEDED', [], [200, []]], ['TIMED-OUT', rows, [200, rows]], ['TIMED-OUT', [], [502, { errore: 'apify', stato: 408 }]], ['FAILED', [], [502, { errore: 'apify', stato: 500 }]]]) { answer = run(status, items); eq(await got(await go('/corsa?id=corsa12345')), res, status); }
for (const id of ['', '../acts', 'a/b', 'corsa12345%2F..%2F..%2Fusers%2Fme', 'x'.repeat(41)]) eq([(await go('/corsa?id=' + id)).status, sent.length], [400, 0], id);
answer = () => new Response('finito', { status: 402 }); eq(await got(await go('/treni', { method: 'POST', body: trip })), [502, { errore: 'apify', stato: 402, messaggio: 'finito' }]);

// ---------- il resto ----------
answer = () => { throw new TypeError('rete'); }; eq(await got(await go('/cambi')), [502, { errore: 'servizio' }]);
for (const [path, method] of [['/', 'GET'], ['/treni', 'GET'], ['/toString', 'POST'], ['/stato', 'POST'], ['/corsa', 'POST']]) eq([...await got(await go(path, { method, body: method === 'POST' ? trip : undefined })), sent.length], [404, { errore: 'non_trovato' }, 0], path);
console.log(`${n} controlli superati`);
