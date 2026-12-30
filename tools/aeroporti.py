"""Crea data/aeroporti.json dagli elenchi pubblici di OurAirports (pubblico dominio), coi nomi italiani di Wikidata (CC0).
Uso: python3 tools/aeroporti.py airports.csv nomi.csv
  airports.csv  https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv
  nomi.csv      risposta in CSV di https://query.wikidata.org a questa domanda:
                SELECT ?iata ?it ?n WHERE { ?a wdt:P238 ?iata ; rdfs:label ?it ; wikibase:sitelinks ?n . FILTER(LANG(?it)='it') }
Tiene gli aeroporti medi e grandi con voli di linea e codice IATA: [IATA, nome, lon, lat, paese]."""
import csv, json, re, sys, pathlib

names = {}   # IATA -> nome italiano: fra più voci con lo stesso codice vale un aeroporto, poi la più conosciuta
for r in csv.DictReader(open(sys.argv[2], encoding='utf-8')):
    if re.match(r'aeroporto$|aeroporti\b', r['it'], re.I):   # etichette generiche, senza il nome
        continue
    rank = ('aeroporto' in r['it'].lower(), int(r['n']))
    if rank > names.get(r['iata'], ((False, -1), ''))[0]:
        names[r['iata']] = (rank, r['it'])

def short(name):
    """Aeroporto Internazionale di Londra-Stansted -> Londra-Stansted, Naples International Airport -> Naples"""
    s = re.sub(r'\s*\(.*?\)', '', name)
    s = re.sub(r"^(nuovo\s+)?aeroporto\s+((inter)?nazionale\s+)?((di|del|della|dello)\s+|dell['’])?", '', s, flags=re.I)
    s = re.sub(r'\b(international|regional|municipal|airport)\b', '', s, flags=re.I)
    s = re.sub(r'\s+', ' ', s).strip(' -–/,')
    return s[:1].upper() + s[1:] or name

out = []
for r in csv.DictReader(open(sys.argv[1], encoding='utf-8')):
    code = r['iata_code']
    if r['scheduled_service'] == 'yes' and r['type'] in ('large_airport', 'medium_airport') and len(code) == 3 and code.isalpha():
        name = names[code][1] if code in names else r['name']
        out.append([code, short(name), round(float(r['longitude_deg']), 4), round(float(r['latitude_deg']), 4), r['iso_country']])
out.sort()
pathlib.Path(__file__).parent.parent.joinpath('data/aeroporti.json').write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print(len(out), sum(a[0] in names for a in out))
