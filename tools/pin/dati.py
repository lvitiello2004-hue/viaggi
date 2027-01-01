"""Scrive data/paesi.json (i pin dei Paesi), data/confini.json (i confini in gradi) e data/pin/XX.json (le suddivisioni di ogni Paese).
Uso: python3 tools/pin/dati.py [cartella delle fonti]     (servono shapely e numpy; prima scarica.py e bandiere.js)

paesi.json    [{ id, n nome, d disegno nel riquadro 100x100, b [x, y, larghezza, altezza] di dove va la bandiera, k: 1 se la bandiera si può stirare, cc altri codici con cui OpenStreetMap ne chiama i posti, s nome delle suddivisioni }…]
confini.json  { id: [[anello, buchi…]…] }, ogni anello è [x, y, dx, dy, dx, dy…] in millesimi di grado
pin/XX.json   { f file di data/admin1 se non c'è solo il suo, s: [{ g, n, d, b, u altre forme della mappa da unire, f bandiera (senza punto = data/bandiere, col punto = file di Wikimedia Commons), o contorno vero in decimillesimi di grado, mare compreso, se è diverso da quello della mappa }…] }"""
import collections, hashlib, json, math, os, re
from multiprocessing import Pool
from shapely import STRtree
from shapely.geometry import box
from forme import *

PAESI, SUDD = tabella('paesi.tsv'), tabella('suddivisioni.tsv')
BAND = json.load(open(FONTI / 'bandiere.json'))   # larghezza, altezza e se è a strisce: lo scrive bandiere.js
CROCI = set('GB NO SE FI DK IS FO AX SJ BV CL'.split())   # croci e simili restano riconoscibili anche se si stirano fino ai bordi
CENTRO = {'JP': (66, 60)}                                 # il disco rosso va su Honshu
ISOLA = {'GG', 'VI'}                                      # bandiere quasi tutte bianche: vanno sull'isola più grande, col disegno al centro
def n1(v): v = round(v, 1); return int(v) if v == int(v) else v
def scrivi(f, t): (DATI / f).parent.mkdir(exist_ok=True); (DATI / f).write_text(t, encoding='utf-8'); print(f, len(t.encode()) // 1024, 'KB')
def J(x): return json.dumps(x, ensure_ascii=False, separators=(',', ':'))

# ---------- dove va la bandiera ----------
def riquadri(d):
    NUM = r'-?(?:\d+\.\d+|\d+|\.\d+)'
    for m in re.finditer(r'M([^Mz]*)l([^z]*)z', d):
        x, y = map(float, re.findall(NUM, m[1])); r = [float(v) for v in re.findall(NUM, m[2])]; X, Y = [x], [y]
        for a, b in zip(r[::2], r[1::2]): x += a; y += b; X.append(x); Y.append(y)
        yield min(X), min(Y), max(X), max(Y)
def riquadro(d, isola=False):
    R = list(riquadri(d))
    if isola: return max(R, key=lambda b: (b[2] - b[0]) * (b[3] - b[1]))
    return min(b[0] for b in R), min(b[1] for b in R), max(b[2] for b in R), max(b[3] for b in R)
def copri(b, f, stira=False, centro=None):
    """la bandiera copre tutta la sagoma; quelle a strisce e a croce si stirano, le altre si deformano al massimo di 1,4"""
    x0, y0, x1, y1 = b; w, h = x1 - x0, y1 - y0; r = f['w'] / f['h']
    if stira or f['s']: W, H = w, h
    elif h * r > w: W, H = max(w, h * r / 1.4), h
    else: W, H = w, max(h, w / r / 1.4)
    cx, cy = centro or ((x0 + x1) / 2, (y0 + y1) / 2)
    return [n1(v) for v in (cx - W / 2 - .5, cy - H / 2 - .5, W + 1, H + 1)]

# ---------- suddivisioni ----------
def interi(r, scala):
    """un anello in numeri interi, ogni punto come differenza dal precedente"""
    o = []
    for x, y in r.coords:
        q = (round(x * scala), round(y * scala))
        if not o or q != o[-1]: o.append(q)
    if o[0] == o[-1]: o.pop()
    return [*o[0], *[v for (a, b), (x, y) in zip(o, o[1:]) for v in (x - a, y - b)]] if len(o) > 2 else None
def vero(r):
    """il contorno di OpenStreetMap, mare compreso, se non è quasi uguale a quello della mappa: serve a capire dove cade una tappa"""
    if not r['contorno']: return None
    a, b = suddivisione(r), sulla_mappa(r)
    if a.intersection(b).area > .97 * a.union(b).area: return None
    g = contorno(r['contorno'].strip('!')); ps = pezzi(g); tutta = sum(p.area for p in ps); out = []
    for p in ps:
        if p.area < tutta * 2e-3 and len(ps) > 1: continue
        p = p.simplify(max(.0002, min(.008, math.sqrt(p.area) / 50)), preserve_topology=True); q = [interi(x, 1e4) for x in (p.exterior, *[h for h in p.interiors if Polygon(h).area > tutta * 2e-3])]
        if q[0]: out.append([x for x in q if x])
    return out
def bandiera(r):
    b = r['bandiera']
    return b[5:] if b.startswith('hata:') else 'c' + hashlib.md5(b.encode()).hexdigest()[:8] if b else ''
def riga(r):
    d = disegna_suddivisione(r); k, g = r['g'].split('|', 1); o = {'g': g if k == r['pin'] else r['g'], 'n': r['nome'], 'd': d}
    if r['unita a']: o['u'] = [x.split('|', 1)[1] for x in r['unita a'].split()]
    f = BAND['suddivisioni'].get(bandiera(r)); b = riquadro(d)
    if f: o['f'] = bandiera(r)
    elif r['bandiera']: o['f'] = r['bandiera']
    o['b'] = copri(b, f) if f else [n1(v) for v in (b[0], b[1], b[2] - b[0], b[3] - b[1])]
    c = vero(r)
    if c: o['o'] = c
    return r['g'], o

# ---------- confini dei Paesi ----------
def confini():
    def intero(r):
        c = r['id']
        if c == 'FR': return natural_earth()['FR tutta']
        if not r['contorno'] or c == 'SG': return paese(c)
        return U(paese(c), *[p for p in pezzi(natural_earth()[c]) if not p.intersects(paese(c).buffer(.02))])
    G = {r['id']: intero(r) for r in PAESI}
    # la linea verde di Natural Earth passa qualche centinaio di metri troppo a sud: a Nicosia serve quella di OpenStreetMap
    isola = U(G['CY'], G['NCY']).buffer(.004); G['NCY'] = osm('r2514541').intersection(isola).buffer(0); G['CY'] = isola.difference(G['NCY']).buffer(-.0005).buffer(.0005)
    P = [(c, p) for c in G for p in pezzi(G[c])]; T = STRtree([p for _, p in P]); out = {}
    fini = {'PS', 'SY'} | {r['id'] for r in PAESI if r['altri codici']} | {r['altri codici'].split()[0] for r in PAESI if r['altri codici']}   # dove il codice non basta i confini contano di più
    for c, g in G.items():
        b = g.bounds; lato = max(min(b[2] - b[0], 60), b[3] - b[1]); tol = max(.0005, min(.03, lato / 300)); ps = sorted(pezzi(g), key=lambda p: -p.area); tutta = sum(p.area for p in ps); out[c] = []
        if c in fini and lato < 12: tol = min(tol, .004)
        for i, p in enumerate(ps):
            if i >= 20 and p.area < max(2e-4, tutta * 1e-5): continue
            fine = q = p.simplify(min(tol, math.sqrt(p.area) / 8), preserve_topology=True)
            if lato > 4 and len(fine.exterior.coords) > 60:   # le coste bastano grossolane, i confini con un altro Paese no
                x0, y0, x1, y1 = p.bounds; vicini = [P[j][1].intersection(box(x0 - .2, y0 - .2, x1 + .2, y1 + .2)) for j in T.query(p, 'dwithin', distance=.02) if P[j][0] != c]
                if vicini:
                    linea = U(*vicini).boundary.intersection(p.buffer(.03)).simplify(.02).buffer(.15)
                    q = U(p.simplify(tol * 3).buffer(0).difference(linea), fine.buffer(0).intersection(linea)).buffer(1e-4).simplify(.002)
                else: q = p.simplify(tol * 3)
            for z in pezzi(q):
                if z.area < p.area * 1e-4: continue
                R = [x for x in (interi(r, 1000) for r in (z.exterior, *[h for h in z.interiors if Polygon(h).area > .0004])) if x]
                if R: out[c].append(R)
    return out

if __name__ == '__main__':
    with Pool(4) as pool:
        D = dict(zip([r['id'] for r in PAESI], pool.map(disegna_paese, PAESI, chunksize=4)))
        S = dict(pool.imap_unordered(riga, SUDD, chunksize=40))
    per_pin = collections.defaultdict(list)
    for r in SUDD: per_pin[r['pin']].append(r)
    P = []
    for r in PAESI:
        c = r['id']; f = BAND['paesi'][c]; stira = c in CROCI; o = {'id': c, 'n': r['nome'], 'd': D[c], 'b': copri(riquadro(D[c], c in ISOLA), f, stira, CENTRO.get(c))}
        if r['altri codici']: o['cc'] = r['altri codici'].split()
        if stira or f['s']: o['k'] = 1
        if len(per_pin[c]) > 1: o['s'] = r['nome delle suddivisioni']
        P.append(o)
    scrivi('paesi.json', J(P))
    for f in (DATI / 'pin').glob('*.json'): f.unlink()
    tot = 0
    for c, l in per_pin.items():
        if len(l) < 2: continue
        file = sorted({r['g'].split('|')[0] for r in l}, key=lambda k: k != c); t = J(({'f': file} if file != [c] else {}) | {'s': [S[r['g']] for r in l]}).replace('},{"g"', '},\n{"g"')
        (DATI / 'pin').mkdir(exist_ok=True); (DATI / f'pin/{c}.json').write_text(t, encoding='utf-8'); tot += len(t.encode())
    print('pin/', tot // 1024, 'KB')
    scrivi('confini.json', '{' + ',\n'.join(J(k) + ':' + J(v) for k, v in confini().items()) + '}')
