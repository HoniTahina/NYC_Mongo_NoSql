# bench_shard.md — Mesures du sharding sur census.zips

## Distribution après sharding initial (Q2)

```
Shard shardA at shardA/shardA:27017
{ data: '1006KiB', docs: 9242, chunks: 1 }
---
Shard shardB at shardB/shardB:27017
{ data: '2.15MiB', docs: 29470, chunks: 1 }
---
Totals
{
  data: '3.13MiB', docs: 38712, chunks: 2,
  'Shard shardA': [ '31.31 % data', '23.87 % docs in cluster' ],
  'Shard shardB': [ '68.68 % data', '76.12 % docs in cluster' ]
}
```

⚠️ **Total anormal (38712 au lieu de 29470)** : documents orphelins en cours de nettoyage suite à une migration de chunk (cf. Q2, Q5 dans `reponses_jour4.md`). L'écart (9242) correspond exactement au nombre de documents affichés sur shardA à ce moment.

## Frontières de chunks (Q3)

```
shardA [MinKey -> KY]
shardB [KY -> MaxKey]
```

Coupure sur "KY" (Kentucky) — reflète un équilibrage par volume de documents, pas une bissection alphabétique.

## Distribution après 4 coupures supplémentaires (Q4)

```
Shard shardB: docs: 20228, chunks: 4, '68.64 % data', '68.63 % docs in cluster'
Shard shardA: docs: 9242,  chunks: 2, '31.35 % data', '31.36 % docs in cluster'
Totals: docs: 29470, chunks: 6
```

Total exact cette fois (orphelins de la migration précédente nettoyés). Répartition quasi inchangée malgré le doublement du nombre de chunks — le Texas (1676 zips) et New York (1596 zips) concentrent à eux seuls plus de documents qu'un chunk de 1 Mo ne peut absorber, limitant l'effet des coupures alphabétiques demandées.

## Top 5 des États par nombre de codes postaux

```javascript
db.zips.aggregate([{$group:{_id:"$state",n:{$sum:1}}},{$sort:{n:-1}},{$limit:5}])
```
```javascript
[
  { _id: 'TX', n: 1676 },
  { _id: 'NY', n: 1596 },
  { _id: 'CA', n: 1523 },
  { _id: 'PA', n: 1458 },
  { _id: 'IL', n: 1240 }
]
```

---

## Explain #1 — Requête targeted (filtre sur la shard key)

```javascript
db.zips.find({ state: "NY" }).explain("executionStats")
```

| Métrique | Valeur |
|---|---|
| Stage racine (mongos) | **SINGLE_SHARD** |
| Shards interrogés | shardB uniquement |
| nReturned | 1596 |
| totalDocsExamined | 1596 |
| totalKeysExamined | 1596 |
| Plan interne | FETCH → IXSCAN (index `state_1` utilisé) |

## Explain #2 — Requête broadcast (filtre hors shard key)

```javascript
db.zips.find({ city: "NEW YORK" }).explain("executionStats")
```

| Métrique | Valeur |
|---|---|
| Stage racine (mongos) | **SHARD_MERGE** |
| Shards interrogés | shardA ET shardB (les deux) |
| nReturned | 40 |
| totalDocsExamined | 29470 (9242 + 20228) |
| totalKeysExamined | 0 (aucun index) |
| Plan interne | SHARDING_FILTER → COLLSCAN sur chaque shard |

**Ratio totalDocsExamined / nReturned (broadcast) : 29470 / 40 = 736,75**

## Explain #3 — Requête targeted sur la collection hachée (Q9)

```javascript
db.zips_hashed.find({ state: "NY" }).explain("executionStats")
```

| Métrique | Valeur |
|---|---|
| Stage racine (mongos) | **SHARD_MERGE** (broadcast, contrairement à Explain #1 sur `zips`) |
| Shards interrogés | shardA ET shardB (les deux) |
| nReturned | 1596 |
| totalDocsExamined | 29470 (14517 + 14953) |
| totalKeysExamined | 0 (aucun index, COLLSCAN sur chaque shard) |

**Démonstration clé** : la même requête métier (`state: "NY"`), sur la même donnée, passe de `SINGLE_SHARD` (Explain #1, clé `state`) à `SHARD_MERGE` (Explain #3, clé hachée) — preuve directe que le hachage détruit la possibilité de ciblage sur les champs métier habituels.

---

## Tableau de décision — choix de shard key (Q9b)

| Shard key candidate | Cardinalité | Distribution mesurée | Requêtes métier ciblées ? | Verdict |
|---|---|---|---|---|
| `{ state: 1 }` | Moyenne (~51 valeurs) | 31 %/69 % puis 31,4 %/68,6 % (Q2, Q4) — déséquilibrée, limitée par TX/NY/CA | **Oui** — SINGLE_SHARD (Explain #1) | **Acceptable** : le ciblage prime sur l'équilibre imparfait |
| `{ _id: "hashed" }` | Très élevée (unique) | 49,26 %/50,73 % (Q8) — quasi parfaite | **Non** — SHARD_MERGE même sur `state` (Explain #3) | **À rejeter** : équilibre parfait mais aveugle aux requêtes réelles |
| `{ zip: 1 }` | Quasi unique (3 doublons/29470, cf. Q4 Jour 1) | Non testée | Non pour `state`/`city` | **À rejeter** : ni distribution ni couverture optimales |
| `{ state: 1, zip: 1 }` | Élevée (composée) | Non testée, hérite du déséquilibre de `state` | Oui pour `state` (préfixe), mais rien de plus qu'une clé simple pour ce cas | **Inutile** : complexité sans bénéfice ici |

**Verdict final :** `{ state: 1 }` reste le meilleur choix pour ce jeu de données et ces requêtes métier — le ciblage (targeted) l'emporte sur l'équilibre parfait mais aveugle de la clé hachée.