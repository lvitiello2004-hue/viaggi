"""Scarica in una cartella fuori dal progetto le fonti dei pin di "I miei viaggi". Quello che c'è già non si riscarica: se si ferma, basta rilanciarlo.
Uso: python3 tools/pin/scarica.py [cartella delle fonti] [natura npm osm licenze bandiere]     (senza le ultime parole fa tutto; servono npm e curl)
  natura    Natural Earth 10m, versione 5.1.2 (pubblico dominio)
  npm       flag-icons (MIT), Hata (MIT), geo-maps (MIT, dati OpenStreetMap) e sharp, che serve a bandiere.js
  osm       i contorni della colonna "contorno" delle due tabelle, da Nominatim: 40 per richiesta, una richiesta ogni 2 secondi (ODbL)
  licenze   autore e licenza delle bandiere di Wikimedia Commons
  bandiere  le bandiere di Commons, una alla volta: il sito fa aspettare spesso, e quelle che mancano l'app le carica quando servono. Si può fermare quando si vuole"""
import csv, hashlib, html, json, pathlib, re, subprocess, sys, tarfile, time, urllib.error, urllib.parse, urllib.request

QUI = pathlib.Path(__file__).parent
FONTI = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/fonti')
COSA = set(sys.argv[2:]) or {'natura', 'npm', 'osm', 'licenze', 'bandiere'}
CHI = {'User-Agent': 'travel-map-tests/1.0'}
def tabella(nome): return list(csv.DictReader(open(QUI / nome, encoding='utf-8'), delimiter='\t', quoting=csv.QUOTE_NONE))
def chiedi(url, dati=None, prove=8):
    """una richiesta, rispettando le attese che il sito chiede"""
    for k in range(prove):
        try: return urllib.request.urlopen(urllib.request.Request(url, data=dati and urllib.parse.urlencode(dati).encode(), headers=CHI), timeout=90).read()
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            pausa = int(e.headers.get('retry-after') or 0) or 15 * (k + 1)
        except OSError: pausa = 10
        time.sleep(min(pausa + 1, 90))
    print('non risponde:', url[:90], flush=True)
def salva(f, b): f.parent.mkdir(parents=True, exist_ok=True); f.write_bytes(b)

def natura():
    for n in ('countries', 'countries_iso', 'map_subunits', 'disputed_areas'):
        f = FONTI / f'ne/ne_10m_admin_0_{n}.geojson'
        if not f.exists(): salva(f, chiedi(f'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/{f.name}'))

def npm():
    for nome, pacco in (('flag-icons', 'flag-icons@7.10.0'), ('hata', '@johnmorrisdotca/hata@1.40.0'), ('geo-maps', '@geo-maps/countries-land-10m@0.6.0')):
        d = FONTI / 'npm' / nome
        if d.exists() or (FONTI / f'npm/{nome}.geojson').exists(): continue
        d.mkdir(parents=True); tgz = subprocess.run(['npm', 'pack', '--silent', pacco], cwd=d, capture_output=True, text=True, check=True).stdout.strip()
        with tarfile.open(d / tgz) as t: t.extractall(d, members=[x for x in t if x.isfile()], filter='data')
        for f in (d / 'package').iterdir(): f.rename(d / f.name)
        (d / tgz).unlink()
    grande = FONTI / 'npm/geo-maps/map.geo.json'   # 170 MB: bastano tre Paesi
    if grande.exists():
        tre = [x for x in json.loads(grande.read_text())['features'] if x['properties']['A3'] in ('GIB', 'SGP', 'IMN')]
        (FONTI / 'npm/geo-maps.geojson').write_text(json.dumps({'type': 'FeatureCollection', 'features': tre})); grande.unlink()
    if not (FONTI / 'node_modules/sharp').exists(): subprocess.run(['npm', 'install', '--silent', '--no-save', 'sharp@0.35'], cwd=FONTI, check=True)

def osm():
    for tab, fine in (('paesi.tsv', .00005), ('suddivisioni.tsv', .0004)):   # i Paesi piccoli chiedono contorni più precisi
        ids = {c for r in tabella(tab) for c in re.findall(r'[rw]\d+', r['contorno'])} | ({'r2514541'} if tab == 'paesi.tsv' else set())   # Cipro del Nord, per la linea verde
        ids = sorted(c for c in ids if not (FONTI / f'osm/{c}.json').exists()); print(tab, len(ids), 'contorni da chiedere', flush=True)
        for i in range(0, len(ids), 40):
            q = dict(format='jsonv2', polygon_geojson=1, polygon_threshold=fine, osm_ids=','.join(c.upper() for c in ids[i:i + 40]))
            for x in json.loads(chiedi('https://nominatim.openstreetmap.org/lookup?' + urllib.parse.urlencode(q)) or '[]'):
                if 'Polygon' in x['geojson']['type']: salva(FONTI / f"osm/{x['osm_type'][0]}{x['osm_id']}.json", json.dumps(x['geojson'], separators=(',', ':')).encode())
            time.sleep(2)

def di_commons():
    return sorted({r['bandiera'] for t in ('paesi.tsv', 'suddivisioni.tsv') for r in tabella(t) if r['bandiera'] and not r['bandiera'].startswith('hata:')})
def licenze():
    f = FONTI / 'licenze.json'; o = json.loads(f.read_text()) if f.exists() else {}; t = [x for x in di_commons() if x not in o]; print(len(t), 'licenze da chiedere', flush=True)
    pulito = lambda s: re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', s or ''))).strip()
    for i in range(0, len(t), 40):
        r = json.loads(chiedi('https://commons.wikimedia.org/w/api.php', dict(action='query', format='json', prop='imageinfo', iiprop='extmetadata', iiextmetadatafilter='LicenseShortName|Artist|LicenseUrl', titles='|'.join('File:' + x for x in t[i:i + 40])), 40) or '{"query":{"pages":{}}}')
        nomi = {x['to']: x['from'] for x in r['query'].get('normalized', [])}
        for x in r['query']['pages'].values():
            m = (x.get('imageinfo') or [{}])[0].get('extmetadata', {}); o[nomi.get(x['title'], x['title'])[5:]] = {k: pulito(v.get('value')) for k, v in m.items()}
        f.write_text(json.dumps(o, ensure_ascii=False)); time.sleep(6)
def bandiere():
    for t in di_commons():
        f = FONTI / 'commons' / hashlib.md5(t.encode()).hexdigest()
        if f.exists(): continue
        n = t.replace(' ', '_'); n = n[0].upper() + n[1:]; h = hashlib.md5(n.encode()).hexdigest(); q = urllib.parse.quote(n)
        b = chiedi(f"https://upload.wikimedia.org/wikipedia/commons/thumb/{h[0]}/{h[:2]}/{q}/500px-{q}{'.png' if n.lower().endswith('.svg') else ''}") or chiedi(f'https://upload.wikimedia.org/wikipedia/commons/{h[0]}/{h[:2]}/{q}')   # 500px non c'è se l'originale è più piccolo
        if b: salva(f, b)
        time.sleep(1)

for passo in (natura, npm, osm, licenze, bandiere):
    if passo.__name__ in COSA: print('—', passo.__name__, flush=True); passo()
