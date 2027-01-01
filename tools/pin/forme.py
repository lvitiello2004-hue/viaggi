"""Forme dei pin di "I miei viaggi": da dove viene il contorno di ogni Paese e di ogni suddivisione, e come diventa un disegno di 100x100.
Lo usa dati.py, non si lancia da solo. Fonti (le scarica scarica.py):
  Natural Earth 10m (pubblico dominio) per i Paesi, data/admin1 per le suddivisioni;
  OpenStreetMap (ODbL) dove quei contorni hanno pochi vertici: i codici sono nella colonna "contorno" delle due tabelle;
  @geo-maps/countries-land-10m (MIT, dati OpenStreetMap) per Gibilterra, Singapore e Isola di Man."""
import csv, functools, json, math, os, re, sys, pathlib
import numpy as np, shapely
from shapely.geometry import shape, MultiPolygon, Polygon
from shapely.ops import unary_union

QUI = pathlib.Path(__file__).parent
DATI = QUI.parent.parent / 'data'
FONTI = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/fonti')

def tabella(nome):
    return list(csv.DictReader(open(QUI / nome, encoding='utf-8'), delimiter='\t', quoting=csv.QUOTE_NONE))
def U(*g): return unary_union([x.buffer(0) for x in g])
def pezzi(g): return [p for p in getattr(g, 'geoms', [g]) if p.geom_type == 'Polygon']
def solo_aree(g):
    g = shapely.make_valid(g)
    return U(*[p for p in getattr(g, 'geoms', [g]) if p.geom_type in ('Polygon', 'MultiPolygon')])

# ---------- contorni dei Paesi ----------
def leggi(f): return json.load(open(FONTI / f, encoding='utf-8'))['features']
def per(f, campo): return {x['properties'][campo]: shape(x['geometry']) for x in leggi(f)}

@functools.cache
def natural_earth():
    """i Paesi come li disegna Natural Earth, spostando i territori contesi e staccando quelli che qui sono pin a sé"""
    pol = leggi('ne/ne_10m_admin_0_countries.geojson')
    D = {x['properties']['ADM0_A3']: shape(x['geometry']) for x in pol}; a3 = {}
    for x in pol:
        if x['properties']['ISO_A2_EH'] != '-99': a3.setdefault(x['properties']['ISO_A2_EH'], x['properties']['ADM0_A3'])
    a3['XK'] = 'KOS'
    iso, S, B = per('ne/ne_10m_admin_0_countries_iso.geojson', 'ADM0_A3'), per('ne/ne_10m_admin_0_map_subunits.geojson', 'SU_A3'), per('ne/ne_10m_admin_0_disputed_areas.geojson', 'BRK_A3')
    via = lambda g, *b: g.difference(U(*b).buffer(.001))
    X = {
        'PS': lambda: U(iso['PSX'], iso['ISR'], *(B[k] for k in ('B98', 'B78', 'B79', 'B99'))),   # Gaza, Cisgiordania e Israele insieme (scelta di Luigi)
        'SY': lambda: U(D['SYR'], B['B16'], B['B49']),                                            # col Golan
        'UA': lambda: U(D['UKR'], B['B89']), 'RU': lambda: D['RUS'].difference(B['B89'].buffer(.01)),   # la Crimea sta con l'Ucraina
        'EH': lambda: U(D['SAH'], B['B19']), 'MA': lambda: via(D['MAR'], B['B19']),
        'SML': lambda: D['SOL'], 'NCY': lambda: D['CYN'], 'CY': lambda: U(D['CYP'], D['CNM'], D['ESB'], D['WSB']),
        'GE': lambda: via(D['GEO'], B['B35'], B['B37']), 'ABK': lambda: B['B35'], 'OSS': lambda: B['B37'],
        'MD': lambda: via(D['MDA'], B['B36']), 'TRN': lambda: B['B36'],
        'KZ': lambda: U(D['KAZ'], D['KAB']), 'CU': lambda: U(D['CUB'], D['USG']),
        'FR': lambda: U(S['FXX'], S['FXC']), 'NL': lambda: S['NLX'], 'NO': lambda: S['NOW'], 'SJ': lambda: U(S['NSV'], S['NJM']), 'BV': lambda: S['BVT'],
        'BQ': lambda: S['NLY'], 'CC': lambda: S['CCK'], 'CX': lambda: S['CXR'], 'TK': lambda: S['TKL'],
        'NZ': lambda: U(S['NZN'], S['NZS'], S['NZC'], S['NZK'], S['NZA']), 'AU': lambda: U(S['AUZ'], S['AUA']),
    }
    return {r['id']: X[r['id']]() if r['id'] in X else D[a3[r['id']]] for r in tabella('paesi.tsv')} | {'FR tutta': D['FRA']}

@functools.cache
def geo_maps():
    return {x['properties']['A3']: shape(x['geometry']).buffer(0) for x in json.loads((FONTI / 'npm/geo-maps.geojson').read_text()) ['features']}

@functools.cache
def osm(codice):
    """r63064 = relazione, w123 = linea chiusa, GIB = Paese di geo-maps"""
    if codice.isalpha(): return geo_maps()[codice]
    return solo_aree(shape(json.load(open(FONTI / f'osm/{codice}.json'))))

def contorno(regola):
    """r1+r2 insieme, r1-r2 il primo senza il secondo, r1&r2 la parte in comune; col ! davanti conta solo il pezzo più grande"""
    t = re.split(r'([+&-])', regola.strip('!')); g = osm(t[0])
    for op, c in zip(t[1::2], t[2::2]): g = U(g, osm(c)) if op == '+' else g.intersection(osm(c)) if op == '&' else g.difference(osm(c)).buffer(-2e-4).buffer(2e-4)   # senza le striscioline lungo il bordo tolto
    return max(pezzi(g), key=lambda p: p.area) if regola[0] == '!' else g

@functools.cache
def paese(c):
    r = next(r for r in tabella('paesi.tsv') if r['id'] == c)
    return contorno(r['contorno']) if r['contorno'] else natural_earth()[c]

def ritaglia(g, riquadro):
    """riquadro = ovest sud est nord (* = senza limite): restano i pezzi che hanno lì il centro. Serve a lasciare fuori le isole lontane, che rimpicciolirebbero tutto"""
    if not riquadro: return g
    o, s, e, n = (None if v == '*' else float(v) for v in riquadro.split())
    c = [p for p in pezzi(g) for x, y in [p.representative_point().coords[0]] if (o is None or x >= o) and (s is None or y >= s) and (e is None or x <= e) and (n is None or y <= n)]
    assert c, riquadro
    return MultiPolygon(c)

# ---------- contorni delle suddivisioni ----------
@functools.cache
def admin1():
    return {x['properties']['g']: shape(x['geometry']) for p in sorted((DATI / 'admin1').glob('*.json')) for x in json.load(open(p, encoding='utf-8'))['features']}

def sulla_mappa(r): return U(*[admin1()[g] for g in [r['g'], *r['unita a'].split()]])
@functools.cache
def terre(): p = [x for g in natural_earth().values() for x in pezzi(g)]; return p, shapely.STRtree(p)
def suddivisione(r):
    """il contorno vero, tenendo solo la terraferma: su OpenStreetMap spesso comprende il mare"""
    if not r['contorno']: return sulla_mappa(r)
    o = contorno(r['contorno']); m = sulla_mappa(r).area
    if m > .05: p, albero = terre(); terra = U(*[p[i] for i in albero.query(o, 'intersects')])   # da 500 km2 in su le coste di Natural Earth bastano, e al confine con un altro Paese non si taglia nulla
    elif o.area > m * 1.15: terra = paese(r['pin'])
    else: return o
    t = solo_aree(o.intersection(terra.buffer(.0015)))
    return t if not t.is_empty and t.area < o.area * .985 else o

# ---------- proiezione: azimutale equivalente di Lambert centrata sul Paese, così le forme restano vere anche per quelli enormi o vicini ai poli ----------
def centro(g):
    """centro del riquadro, in gradi; i Paesi a cavallo dei 180° si guardano dall'altra parte"""
    b = [p.bounds for p in pezzi(g)]; best = None
    for taglio in (-180, 0):
        if any((x[0] - taglio) % 360 > (x[2] - taglio - 1e-9) % 360 for x in b): continue   # un pezzo sta a cavallo del taglio
        w = min((x[0] - taglio) % 360 for x in b); e = max((x[2] - taglio - 1e-9) % 360 for x in b)
        if best is None or e - w < best[0] - 1e-6: best = (e - w, (w + e) / 2 + taglio)
    return (((best or (360, 0))[1] + 540) % 360 - 180, (min(x[1] for x in b) + max(x[3] for x in b)) / 2)
def cuci(g):
    """ricuce gli spezzoni ai due lati dei 180° (Russia, Figi)"""
    b = g.bounds
    if b[0] > -179.9 or b[2] < 179.9: return g
    return shapely.transform(g, lambda a: np.column_stack([np.where(a[:, 0] < 0, a[:, 0] + 360, a[:, 0]), a[:, 1]])).buffer(1e-5)
def proietta(g):
    lon, lat = centro(g); s0, c0 = math.sin(math.radians(lat)), math.cos(math.radians(lat))
    def f(a):
        l = np.radians((a[:, 0] - lon + 540) % 360 - 180); p = np.radians(a[:, 1]); s, c = np.sin(p), np.cos(p)
        k = np.sqrt(2 / np.maximum(1e-9, 1 + s0 * s + c0 * c * np.cos(l)))
        return np.column_stack([k * c * np.sin(l) * 6371, -k * (c0 * s - s0 * c * np.cos(l)) * 6371])
    return shapely.transform(g, f).buffer(0)

# ---------- dal contorno al disegno ----------
def adatta(q, lato=100, bordo=3):
    b = q.bounds; s = (lato - 2 * bordo) / max(b[2] - b[0], b[3] - b[1]); x, y = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
    return shapely.transform(q, lambda a: np.column_stack([(a[:, 0] - x) * s + lato / 2, (a[:, 1] - y) * s + lato / 2]))
def ingrossa(q):
    """nel riquadro 100x100; le isolette di un arcipelago sparso si ingrossano quanto basta perché si vedano, con la bandiera dentro"""
    f = adatta(q); A = f.area
    if A >= 400 or len(pezzi(f)) < 2 or (A > 60 and max(p.area for p in pezzi(f)) > A * .8): return f
    r = 3 * (1 - A / 400)
    while True:
        g = unary_union([p.buffer(r, quad_segs=5) for p in pezzi(adatta(q, bordo=3 + r))])
        if g.area <= 700 or r < 1.2: return g
        r *= .85

def num(v):
    s = f'{v:.1f}'; s = s[:-2] if s.endswith('.0') else s
    return '0' if s in ('-0', '0') else s.replace('0.', '.', 1) if s.startswith(('0.', '-0.')) else s
def anello(r):
    pts = []
    for x, y in r:
        q = (round(x, 1), round(y, 1))
        if not pts or q != pts[-1]: pts.append(q)
    if len(pts) > 1 and pts[0] == pts[-1]: pts.pop()
    if len(pts) < 3: x, y = pts[0]; pts = [(x, y), (x + .1, y), (x, y + .1)]
    px, py = pts[0]; o = 'M' + num(px) + (' ' if py >= 0 else '') + num(py) + 'l'; primo = True
    for x, y in pts[1:]:
        a, b = num(round(x - px, 1)), num(round(y - py, 1)); o += ('' if primo or a[0] == '-' else ' ') + a + ('' if b[0] == '-' else ' ') + b; primo = False; px, py = x, y
    return o + 'z'
def tracciato(q, tol, minimo):
    ps = sorted(pezzi(q), key=lambda p: -p.area); puntini = sum(p.area for p in ps) < 60; o = ''   # arcipelaghi sparsi: restano tutte le isole, anche se sono solo puntini
    for i, p in enumerate(ps):
        if i >= 6 and p.area < minimo and not puntini: continue
        s = p.simplify(min(tol, math.sqrt(p.area) / 6), preserve_topology=True)
        o += anello(s.exterior.coords) + ''.join(anello(h.coords) for h in s.interiors if Polygon(h).area > .05)
    return o
def corto(q, massimo, tol, minimo, piu_tol, piu_minimo, limite):
    """semplifica quanto serve perché il tracciato non superi un certo numero di caratteri"""
    while True:
        d = tracciato(q, tol, minimo)
        if len(d) <= massimo or tol > limite: return d
        tol *= piu_tol; minimo *= piu_minimo

def disegna_paese(r):
    q = proietta(cuci(ritaglia(paese(r['id']), r['riquadro'])))
    if r['contorno']: q = MultiPolygon([Polygon(p.exterior) for p in pezzi(q)]).buffer(0)
    if r['id'] == 'GI': q = q.buffer(-.045).buffer(.045)   # senza i moli del porto
    return corto(ingrossa(q), 6000, .15, .02, 1.2, 1.6, .6)
def disegna_suddivisione(r):
    return corto(ingrossa(proietta(cuci(ritaglia(suddivisione(r), r['riquadro'])))), 1500, .3, .05, 1.25, 1.8, 1.2)
