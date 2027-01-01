# I pin di "I miei viaggi"

Forme, bandiere e confini della sezione stanno in `data/` e si rigenerano con gli script di questa cartella. L'app li legge solo quando si apre la sezione.

## Come si rigenerano

```
pip install shapely numpy
python3 tools/pin/scarica.py  /tmp/fonti    # le fonti, fuori dal progetto; riprende da dove era rimasto
node    tools/pin/bandiere.js /tmp/fonti    # data/bandiere/*.webp
python3 tools/pin/dati.py     /tmp/fonti    # data/paesi.json, data/confini.json, data/pin/*.json
python3 tools/pin/crediti.py  /tmp/fonti    # data/bandiere/crediti.html
node    tools/prova-pin.js                  # controlla dati e calcoli
```

Dopo aver cambiato i dati va alzato `DATA_V` in `app.js`, altrimenti il telefono tiene quelli vecchi.

## Le due tabelle

Sono l'unico posto da toccare per correggere un nome, una bandiera o una forma. Le colonne sono separate da tabulazioni.

`paesi.tsv`, un pin per riga:

- `altri codici`: i codici con cui OpenStreetMap chiama i posti di quel pin, se non sono solo il suo (Porto Rico ha quello degli Stati Uniti). Dove due pin hanno lo stesso codice decide la posizione della tappa, con `data/confini.json`.
- `nome delle suddivisioni`: il titolo del menu a tendina.
- `contorno`: da dove viene la forma. Vuoto = Natural Earth; `r…` e `w…` sono codici di OpenStreetMap, uniti con `+`, sottratti con `-`, in comune con `&`; tre lettere = geo-maps.
- `riquadro`: ovest, sud, est, nord in gradi (`*` = senza limite). Restano nella forma solo i pezzi che hanno lì il centro: le isole lontane la rimpicciolirebbero.
- `bandiera`: un file di Wikimedia Commons. Vuoto = flag-icons.

`suddivisioni.tsv`, una suddivisione della mappa per riga:

- `g`: il codice che ha in `data/admin1`.
- `pin`: il Paese a cui appartiene.
- `bandiera`: `hata:` e il codice ISO, oppure un file di Wikimedia Commons. Vuoto = quella dello Stato.
- `unita a`: altre forme della mappa che ne fanno parte.
- `contorno`, `riquadro`: come sopra. Un `!` davanti al contorno tiene solo il pezzo più grande. Serve anche a capire in quale suddivisione cade una tappa: i confini di `data/admin1` sono spostati anche di parecchi chilometri. Dove le suddivisioni sono cambiate dopo la mappa (Vietnam, Uganda, Bahrein…) è vuoto e vale quello della mappa.
- `wikidata`: la voce da cui vengono nome e bandiera.

## Scelte di Luigi

- Un pin per ogni Paese ONU, per gli Stati di fatto e per i territori dipendenti; niente pin per Israele, le cui tappe contano in quello della Palestina senza suddivisione.
- Le suddivisioni sono quelle della mappa; senza bandiera propria hanno quella dello Stato.
- La forma è quella vera per tutti, Kiribati compreso.
