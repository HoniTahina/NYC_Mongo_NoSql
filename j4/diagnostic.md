# diagnostic.md — Partie B5 : diagnostic et profiler

## Q31 — explain() sur `{ "start station id": 476 }`

| Métrique | Avant index (COLLSCAN) | Après index (FETCH → IXSCAN) |
|---|---|---|
| stage | COLLSCAN | FETCH → IXSCAN |
| totalKeysExamined | 0 | 36 |
| totalDocsExamined | 10000 | 36 |
| nReturned | 36 | 36 |
| Ratio docsExamined/nReturned | 277,8 | **1** |

**Index créé :** `db.trips.createIndex({ "start station id": 1 })`

**Valeur idéale du ratio :** 1 (atteint après l'index). Ce ratio ne mesure cependant que le nombre de documents, pas le volume de données transféré — une projection permettrait d'aller plus loin (requête couverte, PROJECTION_COVERED), en évitant même le FETCH du document complet.

---

## Q32 — Le profiler

```javascript
db.setProfilingLevel(1, { slowms: 0 })
db.trips.find({ "end station name": "W 52 St & 9 Ave" }).toArray()
db.trips.aggregate([{ $group: { _id: "$usertype", n: { $sum: 1 } } }]).toArray()
db.setProfilingLevel(0)
db.system.profile.find({}, { op: 1, ns: 1, millis: 1, planSummary: 1, _id: 0 }).sort({ ts: 1 })
```

| op | ns | millis | planSummary |
|---|---|---|---|
| query | citibike.trips | 6 | COLLSCAN |
| command | citibike.trips | 31 | COLLSCAN |

**2 entrées** capturées. Les deux opérations (find sur `end station name`, aggregate sur `usertype`) tombent en **COLLSCAN** — aucun index disponible sur ces champs, parcours complet de la collection dans les deux cas.

## Q33 — Les trois niveaux de profiling

- **0** : désactivé. **1** : opérations > slowms (défaut 100 ms). **2** : toutes les opérations.
- **Recommandation production** : niveau 1, slowms ~100-200 ms (ou 50 ms sur base très sollicitée pour détection proactive).
- **Deux risques du niveau 2** : (1) surcharge CPU/IO à journaliser chaque opération triviale ; (2) saturation rapide de `system.profile` (collection capped) qui écrase l'historique en quelques minutes sur base très active.
- **`system.profile.stats().capped` → true** : comportement circulaire, entrées anciennes écrasées automatiquement — espace disque borné mais historique non garanti sans export externe.

## Q34 — Requête d'isolement des COLLSCAN lents

```javascript
db.system.profile.find({
  "planSummary": "COLLSCAN",
  "millis": { $gt: 100 }
}, { op: 1, ns: 1, millis: 1, planSummary: 1, ts: 1, _id: 0 }).sort({ millis: -1 })
```

Isole les opérations combinant absence d'index (COLLSCAN) ET durée significative (>100 ms) — les candidates prioritaires à l'optimisation dans un tableau de bord de production.