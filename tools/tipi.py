#!/usr/bin/env python3
"""Rigenera data/tipi.json: quali tipi di Wikidata entrano nella ricerca dei luoghi e con quale etichetta.
Uso: python3 tools/tipi.py [risposte.csv ...]
Fa poche richieste a Wikidata, a un minuto di distanza; le radici già presenti nei csv passati non si riscaricano."""
import csv, io, json, os, sys, time, urllib.error, urllib.parse, urllib.request

# etichetta -> radici (con tutte le sottoclassi). L'ordine conta: vince la prima etichetta.
VAI = [
    ('Museo', 'Q33506'), ('Nave museo', 'Q575727'), ('Galleria d’arte', 'Q1007870'),
    ('Cattedrale', 'Q2977'), ('Basilica', 'Q163687'), ('Monastero', 'Q44613'), ('Cappella', 'Q108325'), ('Chiesa', 'Q16970'),
    ('Moschea', 'Q32815'), ('Sinagoga', 'Q34627'), ('Tempio', 'Q44539'), ('Luogo di culto', 'Q1370598'),
    ('Castello', 'Q23413'), ('Porta storica', 'Q82117'), ('Fortezza', 'Q57821'), ('Palazzo', 'Q16560'), ('Villa', 'Q3950'),
    ('Teatro', 'Q24354'), ('Zoo', 'Q43501'), ('Acquario', 'Q2281788'), ('Orto botanico', 'Q167346'), ('Parco divertimenti', 'Q194195'),
    ('Cimitero', 'Q39614'), ('Sito archeologico', 'Q839954'), ('Rovine', 'Q109607'),
    ('Piazza', 'Q174782'), ('Ponte', 'Q12280'), ('Mercato', 'Q330284 Q132510'), ('Fontana', 'Q483453'),
    ('Obelisco', 'Q170980'), ('Arco di trionfo', 'Q143912'), ('Murale', 'Q219423'),
    ('Faro', 'Q39715'), ('Grattacielo', 'Q11303'), ('Torre', 'Q12518'), ('Mulino', 'Q44494'), ('Monumento', 'Q4989906'),
    ('Biblioteca', 'Q7075'), ('Stadio', 'Q483110'), ('Funicolare', 'Q142031'), ('Pub', 'Q212198'),
    ('Giardino', 'Q1107656'), ('Parco', 'Q22698'), ('Quartiere', 'Q123705 Q2983893'),
    ('Spiaggia', 'Q40080'), ('Cascata', 'Q34038'), ('Grotta', 'Q35509'), ('Vulcano', 'Q8072'), ('Lago', 'Q23397'), ('Canale', 'Q12284'),
    ('Isola', 'Q23442'), ('Montagna', 'Q8502'), ('Collina', 'Q54050'), ('Punto panoramico', 'Q6017969'), ('Area naturale', 'Q473972'),
]
# etichetta -> classi prese così come sono, senza l'albero delle sottoclassi (sarebbe enorme o troppo generico)
VAI_SECCHI = [('Statua', 'Q179700'), ('Scultura', 'Q860861'), ('Casa', 'Q3947'), ('Edificio', 'Q41176 Q811979 Q35112127 Q1497375'), ('Attrazione', 'Q570116'), ('Passaggio coperto', 'Q597052'), ('Località', 'Q486972 Q532 Q188509 Q3957')]
# entrano solo se turisticamente rilevanti (vedi relevant() in poi.js)
SOLO = {
    'stazione': ('Stazione', 'Q55488 Q719456 Q12819564 Q928830 Q953806 Q2175765 Q548662'),
    'linea': ('Linea di trasporto', 'Q728937 Q15079663 Q5503 Q15141321'),
    'strada': ('Strada', 'Q34442 Q79007 Q83620'),
    'scuola': ('Università o scuola', 'Q3914 Q2385804 Q3918 Q5341295'),
    'ospedale': ('Ospedale', 'Q16917 Q4260475'),
    'ufficio': ('Edificio pubblico', 'Q1021645 Q182060'),
    'azienda': ('Azienda', 'Q783794 Q4830453 Q6881511 Q1616075 Q11032 Q192283'),
    'locale': ('Locale', 'Q11707 Q30022 Q187456 Q27686 Q41253'),
}
# non sono luoghi da visitare: comuni e province (sono tappe), squadre, battaglie, quadri
MAI = 'Q56061 Q847017 Q476028 Q188055 Q178561 Q3305213'
# enti, radio, depositi, carceri, caserme dei pompieri e avvenimenti: prese così come sono
MAI_SECCHI = [103229495, 5, 41298, 1002697, 618779, 838718, 4688003, 2578692, 137290726, 79913,
    43229, 708676, 163740, 14350, 1139056, 3464665, 10283556, 16895517, 11483816, 15275719, 327333, 40357, 1195942,
    7994, 41520, 44854, 51404, 57305, 76574, 111161, 124757, 132241, 167170, 172754, 175331, 177716, 182832, 186431, 188317,
    201676, 220505, 270163, 273120, 288514, 324257, 464122, 464980, 467011, 478515, 483279, 625994, 639244, 657449, 667276, 732997,
    748643, 831663, 861911, 868557, 998672, 1123217, 1129398, 1138456, 1147475, 1153401, 1435951, 1482264, 1656682, 1751626, 1778788, 1792535,
    1800684, 1850936, 2441722, 2495862, 2634891, 2641292, 2761147, 2919327, 3001412, 3010369, 3062234, 3447591, 3588250, 4121415, 4191987, 4220917,
    4504495, 4931516, 5495352, 5759962, 7157511, 7209603, 7281191, 11783626, 12708896, 13406554, 13454063, 15631336, 16510064, 16986022, 17024704, 17049334,
    17315159, 18536594, 18608583, 19609158, 22672348, 26132862, 27020041, 27968043, 27968055, 29023906, 29102902, 29643002, 47345468, 47443726, 55336815, 55647935,
    56850939, 59658968, 59861107, 62018250, 63442071, 70107279, 80716240, 83710044, 94998068, 97940470, 98562826, 101246533, 107540719, 107581410, 110288240, 113162275,
    113880369, 114608872, 114609228, 116004037, 123421329, 124216082, 130192067, 135976384, 136384550, 140678780,]

def add(tree, text):
    rows = list(csv.reader(io.StringIO(text)))
    # se il servizio va fuori tempo la risposta si interrompe con un errore scritto in coda
    if rows[:1] != [['a', 'b']] or any(len(r) != 2 for r in rows): return False
    for a, b in rows[1:]:
        if b[:1] == 'Q': tree.setdefault(a, set()).add(int(b[1:]))
    return True

def run(tree, roots):
    q = 'SELECT DISTINCT (STRAFTER(STR(?r),"entity/") AS ?a) (STRAFTER(STR(?c),"entity/") AS ?b) WHERE { VALUES ?r {%s} ?c wdt:P279* ?r. }' % ' '.join('wd:' + r for r in roots)
    r = urllib.request.Request('https://query.wikidata.org/sparql?' + urllib.parse.urlencode({'query': q}), headers={'User-Agent': 'viaggi-tipi/1.0', 'Accept': 'text/csv'})
    for _ in range(4):
        wait = 66
        try:
            if add(tree, urllib.request.urlopen(r, timeout=70).read().decode()): return
            print('risposta incompleta, riprovo', flush=True)
        except urllib.error.HTTPError as e:
            print('errore', e.code, flush=True); wait = max(wait, int(e.headers.get('Retry-After') or 0) + 5)
        time.sleep(wait)
    sys.exit('Wikidata non risponde: riprovare più tardi')

def pack(ids):
    d, x, s = [], 0, '0123456789abcdefghijklmnopqrstuvwxyz'
    for i in sorted(ids):
        n, t = i - x, ''; x = i
        while n: n, r = divmod(n, 36); t = s[r] + t
        d.append(t or '0')
    return ' '.join(d)

def main():
    tree = {}
    for f in sys.argv[1:]: add(tree, open(f).read())
    roots = [r for v in [v for _, v in VAI] + [v for _, v in SOLO.values()] + [MAI] for r in v.split() if r not in tree]
    for n in range(0, len(roots), 16):
        if n: time.sleep(66)
        run(tree, roots[n:n + 16]); print(min(n + 16, len(roots)), 'di', len(roots), flush=True)
    get = lambda roots: set().union(*(tree.get(r, set()) for r in roots.split())) | {int(r[1:]) for r in roots.split()}
    seen, vai = set(), []
    for d, roots in VAI:
        ids = get(roots) - seen; seen |= ids; vai.append([d, pack(ids)])
    for d, roots in VAI_SECCHI:
        ids = {int(r[1:]) for r in roots.split()} - seen; seen |= ids; vai.append([d, pack(ids)])
    solo = {}
    # il gruppo più specifico viene prima: un caffè è un "locale" anche se è pure un'azienda
    for g in ('locale', 'stazione', 'linea', 'strada', 'scuola', 'ospedale', 'ufficio', 'azienda'):
        ids = get(SOLO[g][1]) - seen; seen |= ids; solo[g] = pack(ids)
    mai = (get(MAI) | set(MAI_SECCHI)) - seen
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'tipi.json')
    with open(out, 'w') as f: json.dump({'vai': vai, 'solo': solo, 'nomi': {g: v[0] for g, v in SOLO.items()}, 'mai': pack(mai)}, f, ensure_ascii=False, separators=(',', ':'))
    print(len(seen) + len(mai), 'tipi,', os.path.getsize(out) // 1024, 'KB')

if __name__ == '__main__': main()
