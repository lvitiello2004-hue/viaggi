"""Crea data/aeroporti.json dagli elenchi pubblici di OurAirports (pubblico dominio).
Uso: python3 tools/aeroporti.py airports.csv
Tiene gli aeroporti medi e grandi con voli di linea e codice IATA: [IATA, nome, città, lon, lat]."""
import csv, json, sys, pathlib
out = []
for r in csv.DictReader(open(sys.argv[1], encoding='utf-8')):
    if r['scheduled_service'] == 'yes' and r['type'] in ('large_airport', 'medium_airport') and len(r['iata_code']) == 3 and r['iata_code'].isalpha():
        out.append([r['iata_code'], r['name'], r['municipality'], round(float(r['longitude_deg']), 4), round(float(r['latitude_deg']), 4)])
out.sort()
pathlib.Path(__file__).parent.parent.joinpath('data/aeroporti.json').write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print(len(out))
