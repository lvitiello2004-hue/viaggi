"""Scrive data/bandiere/crediti.html: da dove vengono le forme e le bandiere dei pin, con autore e licenza di ognuna. La apre la sezione "I miei viaggi", dalla riga delle fonti.
Uso: python3 tools/pin/crediti.py [cartella delle fonti]     (dopo scarica.py e bandiere.js)"""
import collections, csv, html, json, pathlib, sys, urllib.parse

QUI = pathlib.Path(__file__).parent
FONTI = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/fonti')
def tabella(nome): return list(csv.DictReader(open(QUI / nome, encoding='utf-8'), delimiter='\t', quoting=csv.QUOTE_NONE))
E = html.escape
PAESI = {r['id']: r['nome'] for r in tabella('paesi.tsv')}
LIC = json.load(open(FONTI / 'licenze.json', encoding='utf-8'))
HATA = {x['code'].lower(): x for x in json.load(open(FONTI / 'npm/hata/dist/manifest.json', encoding='utf-8'))['flags']}
PD = {'public domain': 'pubblico dominio', 'pd': 'pubblico dominio', 'copyrighted free use': 'uso libero', 'attribution': 'uso libero citando l’autore'}
def link(testo, url): return f'<a href="{E(url)}">{E(testo)}</a>'
def pagina(f): return 'https://commons.wikimedia.org/wiki/File:' + urllib.parse.quote(f.replace(' ', '_'))
def corto(a): return a if len(a) < 90 else a[:88].rsplit(' ', 1)[0] + '…'
def voce(nomi, file, autore, lic, url):
    lic = PD.get((lic or '').lower(), lic or '')
    fine = [E(corto(autore))] if autore and lic != 'pubblico dominio' else []
    if lic: fine.append(link(lic, url.replace('http:', 'https:')) if url else E(lic))
    return f'{E(", ".join(nomi))}: {link("file", pagina(file))}{", " + ", ".join(fine) if fine else ""}'

righe = collections.defaultdict(lambda: collections.defaultdict(list))   # Paese -> bandiera -> chi la usa
for r in tabella('suddivisioni.tsv'):
    if r['bandiera']: righe[r['pin']][r['bandiera']].append(r['nome'])
blocchi = []
for c in sorted(righe, key=lambda c: PAESI[c]):
    v = []
    for b, nomi in righe[c].items():
        if b.startswith('hata:'):
            x = HATA[b[5:]]; v.append(voce(nomi, x['file'], x['author'], x['licence']['name'], x['licence']['url']) if x['source'] == 'commons' else E(', '.join(nomi)) + ': disegnata per Hata, MIT')
        else: m = LIC.get(b, {}); v.append(voce(nomi, b, m.get('Artist'), m.get('LicenseShortName'), m.get('LicenseUrl')))
    blocchi.append(f'<p><b>{E(PAESI[c])}</b> · ' + ' · '.join(v) + '</p>')
speciali = ' · '.join(voce([r['nome']], r['bandiera'], *(LIC.get(r['bandiera'], {}).get(k) for k in ('Artist', 'LicenseShortName', 'LicenseUrl'))) for r in tabella('paesi.tsv') if r['bandiera'])
MIT = (FONTI / 'npm/flag-icons/LICENSE').read_text(encoding='utf-8').split('\n\n', 2)[2].strip()
T = f'''<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fonti di forme e bandiere</title>
<style>body{{background:#0e1116;color:#c9d1d9;font:14px/1.5 system-ui,sans-serif;max-width:760px;margin:0 auto;padding:20px 16px 40px}}h1{{font-size:20px;color:#fff}}h2{{font-size:16px;color:#fff;margin-top:28px}}a{{color:#8ab4f8}}b{{color:#fff}}.m p{{font-size:12.5px}}pre{{white-space:pre-wrap;font-size:11.5px;color:#8b949e}}</style>
<h1>Fonti di forme e bandiere</h1>
<h2>Forme</h2>
<p>Paesi e suddivisioni: {link('Natural Earth', 'https://www.naturalearthdata.com')}, pubblico dominio, e {link('© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright')}, con licenza {link('ODbL', 'https://opendatacommons.org/licenses/odbl/1-0/')}: i file data/paesi.json, data/confini.json e data/pin/ ne sono ricavati e si possono riusare con la stessa licenza. Gibilterra, Isola di Man e Singapore da {link('geo-maps', 'https://github.com/simonepri/geo-maps')} (© 2017 Simone Primarosa, MIT, dati OpenStreetMap). Le forme sono semplificate.</p>
<h2>Bandiere dei Paesi</h2>
<p>{link('flag-icons', 'https://github.com/lipis/flag-icons')}, © 2013 Panayiotis Lipiridis, licenza MIT. Da Wikimedia Commons: {speciali}.</p>
<h2>Bandiere delle suddivisioni</h2>
<p>Da Wikimedia Commons, in parte attraverso {link('Hata', 'https://www.npmjs.com/package/@johnmorrisdotca/hata')} (© 2026 John Morris, licenza MIT). Sono rimpicciolite, a volte allungate, e ritagliate nella forma del pin; quelle con licenza CC BY-SA restano con la stessa licenza. Di ognuna trovi la pagina del file e, se non è di pubblico dominio, autore e licenza.</p>
<div class="m">
{chr(10).join(blocchi)}
</div>
<h2>Licenza MIT</h2>
<pre>{E(MIT)}</pre>
</html>
'''
f = QUI.parent.parent / 'data/bandiere/crediti.html'; f.write_text(T, encoding='utf-8'); print(f.name, len(T.encode()) // 1024, 'KB')
