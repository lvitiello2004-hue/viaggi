// Salvataggio locale (IndexedDB): trip, foto e scelte restano solo su questo dispositivo.
const DB = (() => {
  // le scelte stanno in un database a parte: così quello di trip e foto non deve cambiare versione
  const BASES = { viaggi: ['trips', 'photos'], 'viaggi-scelte': ['scelte'] }, opened = {};
  function open(store) {
    const name = Object.keys(BASES).find(n => BASES[n].includes(store));
    if (!opened[name]) opened[name] = new Promise((res, rej) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => { for (const s of BASES[name]) r.result.createObjectStore(s, { keyPath: 'id' }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return opened[name];
  }
  async function tx(store, mode, fn) {
    const d = await open(store);
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode), s = t.objectStore(store);
      let out;
      const r = fn(s);
      if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
    });
  }
  return {
    allTrips: () => tx('trips', 'readonly', s => s.getAll()),
    putTrip: t => tx('trips', 'readwrite', s => s.put(t)),
    // cambia un trip salvato partendo dalla sua ultima versione: non cancella modifiche fatte nel frattempo e non fa tornare un trip eliminato
    patchTrip: (id, change) => tx('trips', 'readwrite', s => { s.get(id).onsuccess = e => { const t = e.target.result; if (t && change(t)) s.put(t); }; }),
    delTrip: id => tx('trips', 'readwrite', s => s.delete(id)),
    getPhoto: id => tx('photos', 'readonly', s => s.get(id)),
    putPhoto: p => tx('photos', 'readwrite', s => s.put(p)),
    delPhoto: id => tx('photos', 'readwrite', s => s.delete(id)),
    allPhotos: () => tx('photos', 'readonly', s => s.getAll()),
    allChoices: () => tx('scelte', 'readonly', s => s.getAll()),
    putChoice: c => tx('scelte', 'readwrite', s => s.put(c)),
    // toglie i dati di una prenotazione che non sono più completi; le scelte tra alternative vere restano
    dropBooked: id => tx('scelte', 'readwrite', s => { s.get(id).onsuccess = e => { if (e.target.result?.giaPrenotato) s.delete(id); }; }),
  };
})();
