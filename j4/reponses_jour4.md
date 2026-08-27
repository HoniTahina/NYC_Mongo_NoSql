# TP Jour 4 — Réponses

## Partie A — Sharding appliqué

### A0 — Monter le cluster

Cluster monté avec succès (5 étapes manuelles, PowerShell) :
```powershell
docker compose -f docker-compose.shard.yml up -d
docker exec cfg1 mongosh --quiet --eval "rs.initiate({_id:'cfgRS',configsvr:true,members:[{_id:0,host:'cfg1:27017'}]})"
docker exec shardA mongosh --quiet --eval "rs.initiate({_id:'shardA',members:[{_id:0,host:'shardA:27017'}]})"
docker exec shardB mongosh --quiet --eval "rs.initiate({_id:'shardB',members:[{_id:0,host:'shardB:27017'}]})"
docker exec mongos mongosh --quiet --eval "sh.addShard('shardA/shardA:27017'); sh.addShard('shardB/shardB:27017')"
docker exec mongos mongosh --quiet config --eval "db.settings.updateOne({_id:'chunksize'},{`$set:{value:1}},{upsert:true})"
```

Vérification (`sh.status()`) :
```javascript
shards
[
  { _id: 'shardA', host: 'shardA/shardA:27017', state: 1 },
  { _id: 'shardB', host: 'shardB/shardB:27017', state: 1 }
]
balancer: { 'Currently enabled': 'yes' }
```

**Q1.**

| Conteneur | Rôle |
|---|---|
| `cfg1` | **Config Server** — stocke les métadonnées du cluster : la carte indiquant quel intervalle de valeurs de la shard key vit sur quel shard (frontières de chunks, config des collections shardées, liste des shards). |
| `shardA` / `shardB` | **Shards** — chacun un Replica Set (réduit à 1 nœud ici) stockant une portion réelle des données de la collection shardée. |
| `mongos` | **Routeur** — point d'entrée unique pour l'application ; consulte le Config Server pour rediriger chaque requête vers le(s) bon(s) shard(s), puis agrège les résultats si nécessaire. |

**Lequel stocke la carte ?** `cfg1`.
**Lequel n'héberge aucune donnée ?** `mongos`.

**Pourquoi réduire les chunks à 1 Mo est indispensable dans ce TP :** avec seulement 29 470 documents légers, la taille par défaut de 128 Mo ne serait jamais atteinte — toute la collection tiendrait dans un seul chunk, sans aucun découpage observable. Réduire à 1 Mo force la création de plusieurs chunks avec un volume de données réaliste pour un TP, permettant d'observer concrètement le balancer, les migrations et la distribution.

**Pourquoi ce serait une très mauvaise idée en production :** des chunks aussi petits sur une vraie collection de production généreraient un nombre de chunks énorme, alourdissant les métadonnées gérées par le Config Server et multipliant le nombre de migrations nécessaires pour rééquilibrer le cluster — chaque migration ayant un coût réseau et CPU, pour un gain de granularité qui n'apporte rien de plus qu'un chunk de taille standard.

### A1 — Sharder sur `state`
 
```javascript
sh.enableSharding("census")
use census
db.zips.createIndex({ state: 1 })
sh.shardCollection("census.zips", { state: 1 })
```
 
**Q2.**
 
```javascript
db.zips.getShardDistribution()
```
```
Shard shardA at shardA/shardA:27017
{ data: '1006KiB', docs: 9242, chunks: 1, ... }
---
Shard shardB at shardB/shardB:27017
{ data: '2.15MiB', docs: 29470, chunks: 1, ... }
---
Totals
{
  data: '3.13MiB', docs: 38712, chunks: 2,
  'Shard shardA': [ '31.31 % data', '23.87 % docs in cluster', ... ],
  'Shard shardB': [ '68.68 % data', '76.12 % docs in cluster', ... ]
}
```
 
**Nombre de chunks :** 2 (1 par shard).
 
**Pourcentage de documents par shard (tel qu'affiché) :** shardA 23,87 %, shardB 76,12 %.
 
**La répartition est-elle équilibrée ?** En apparence non (24 % / 76 %), mais ce chiffre est **trompeur** : le total affiché (38 712 documents) **dépasse** le nombre réel de documents dans la collection (29 470). Ceci s'explique par le phénomène des **documents orphelins** : après la migration d'un chunk de shardB vers shardA, MongoDB copie d'abord les documents vers le shard de destination, puis ne les supprime du shard source qu'après un délai de sécurité (`orphanCleanupDelaySecs`, 900 secondes par défaut = 15 minutes). Tant que ce délai n'est pas écoulé, shardB affiche encore les 29 470 documents originaux **en plus** des 9 242 déjà dupliqués sur shardA — d'où le total de 38 712 (29 470 + 9 242) et des pourcentages faussés. Une attente de 30 secondes ne suffit pas à observer la disparition de ces doublons ; il faudra revérifier après le délai complet.
 
**Q3.**
 
Sortie brute (`printjson`) :
```javascript
{
  min: { state: MinKey() },
  max: { state: 'KY' },
  shard: 'shardA',
  ...
}
{
  min: { state: 'KY' },
  max: { state: MaxKey() },
  shard: 'shardB',
  ...
}
```
 
Sortie formatée (fonction `borne()`) :
```
shardA [MinKey -> KY]
shardB [KY -> MaxKey]
```
 
**Que signifient `MinKey` et `MaxKey` ?** Ce sont des **valeurs sentinelles internes** à MongoDB, représentant respectivement la plus petite et la plus grande valeur possible dans l'ordre de tri BSON, quel que soit le type réel des données. Elles marquent les **bornes ouvertes** du tout premier et du tout dernier chunk : `MinKey` garantit que le premier chunk absorbe **toute** valeur de `state`, aussi petite soit-elle (même une valeur qui n'existe pas encore dans les données actuelles), et `MaxKey` fait de même pour la borne supérieure du dernier chunk.
 
**Sur quelle valeur la coupure a-t-elle été faite ?** **"KY"** (Kentucky) — shardA reçoit tous les états de `MinKey` (exclu) jusqu'à `KY` (exclu), shardB reçoit tout le reste, de `KY` (inclus) à `MaxKey`.
 
**Cette valeur est-elle le milieu de l'alphabet ?** Non — "KY" est proche du milieu alphabétique des noms d'états (K se situe environ au 11ᵉ rang sur 26 lettres), mais **pas exactement au milieu**, et surtout, ce n'est **pas un simple découpage alphabétique arbitraire**.
 
**Qu'est-ce que le balancer a donc cherché à équilibrer ?** Pas l'alphabet, mais le **nombre de documents** (ou la taille de données) de part et d'autre de la coupure. Le balancer découpe et migre les chunks pour équilibrer la **charge réelle** entre les shards — ici, le nombre de codes postaux, qui n'est absolument pas réparti uniformément selon la première lettre du nom de l'État (des États très peuplés comme la Californie, New York, le Texas concentrent beaucoup plus de codes postaux que des États moins peuplés comme le Wyoming ou le Vermont, indépendamment de leur position alphabétique). La coupure sur "KY" reflète donc une tentative d'équilibrage par **volume de données**, pas une simple bissection alphabétique.
 
**Q4.**
 
```javascript
["FL","MI","NY","TX"].forEach(s => sh.splitAt("census.zips", { state: s }))
```
 
Après ~1 minute :
```javascript
db.zips.getShardDistribution()
```
```
Shard shardB: docs: 20228, chunks: 4, '68.64 % data', '68.63 % docs in cluster'
Shard shardA: docs: 9242,  chunks: 2, '31.35 % data', '31.36 % docs in cluster'
Totals: docs: 29470, chunks: 6
```
 
**(a) Combien de chunks maintenant ?** **6** chunks 
 
**(b) Pourcentage avant/après :**
 
| | Q2 (avant, avec orphelins) | Q4 (après, chiffres fiables) |
|---|---|---|
| shardA | 23,87 % | **31,36 %** |
| shardB | 76,12 % | **68,63 %** |
 
Le mouvement exact entre Q2 et Q4 n'est pas directement comparable à cause de l'anomalie des orphelins en Q2 — mais entre l'état stable initial (shardA avait reçu son premier chunk avec ~31 % des données, cohérent avec les 9242 documents déjà présents avant les nouvelles coupures) et l'état après 4 coupures supplémentaires, **le pourcentage n'a quasiment pas bougé** : shardA reste autour de 31 %, malgré le passage de 1 à 2 chunks sur ce shard.
 
**(c) Explication du résultat :**
 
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
 
**Pourquoi découper davantage n'a pas rééquilibré :** créer plus de chunks (2 → 6) ne garantit **pas** une meilleure répartition si les nouvelles frontières tombent à l'intérieur d'une zone déjà déséquilibrée. Le Texas (**1676** codes postaux) et New York (**1596**) sont justement deux des points de coupure demandés par la Q4 — mais avec une taille de chunk fixée à **1 Mo**, un seul de ces États peut à lui seul remplir (voire dépasser) un chunk entier : un chunk contenant plusieurs milliers de documents à ~111 octets chacun (taille moyenne observée) atteint rapidement plusieurs centaines de Ko, proche de la limite de 1 Mo. Si un **seul État** concentre à lui seul plus de documents qu'un chunk entier ne peut idéalement en contenir, ce state reste **groupé** sur un seul shard tant qu'aucune coupure ne tombe **à l'intérieur même** de sa plage de valeurs (par exemple entre deux codes postaux du Texas) — ce que `sh.splitAt("census.zips", {state:"TX"})` ne fait pas : cette commande coupe **avant** "TX" dans l'ordre alphabétique, pas **au milieu** des documents "TX" eux-mêmes.
 
Le balancer ne peut déplacer que des **chunks entiers** — si la distribution des données par état est très inégale (quelques states volumineux comme TX/NY/CA, beaucoup de petits states), découper à des frontières alphabétiques (comme "FL", "MI", "NY", "TX" choisis ici) ne fait que multiplier le nombre de chunks sans nécessairement isoler ni répartir plus finement les states les plus lourds. **La règle générale qui en découle** : le nombre de chunks n'est pas un gage d'équilibrage ; c'est la **position** des frontières de chunks par rapport à la distribution réelle des données qui détermine si le cluster est équilibré. Quand un seul état dépasse la taille d'un chunk, le balancer doit lui-même le re-découper en plusieurs chunks internes à cet état pour pouvoir le répartir — un processus qui prend du temps et qui explique pourquoi l'équilibrage réel converge progressivement plutôt qu'instantanément après chaque `splitAt` manuel.

### A2 — Le piège du comptage
 
**Q5.**
 
```javascript
db.zips.countDocuments({})
```
```
29470
```
 
```javascript
db.zips.estimatedDocumentCount()
```
```
29470
```
 
**(a) Les deux nombres et l'écart :** 29 470 et 29 470 — **écart de 0** dans notre mesure. Ce résultat, bien que ne montrant pas d'écart au moment précis du test, est cohérent avec le phénomène observé en Q2 : suffisamment de temps s'est écoulé depuis les dernières migrations de chunks (Q3, Q4) pour que les documents orphelins aient déjà été nettoyés par le mécanisme automatique de MongoDB.
 
**(b) Comparaison avec le nombre de documents d'un shard en Q2 :** en Q2, l'écart observé entre le total affiché (38 712) et le total réel (29 470) était de **9 242** — un nombre qui correspond **exactement** au nombre de documents affichés sur shardA à ce moment-là (`docs: 9242`). Ce n'est pas une coïncidence : l'écart de comptage lors d'une migration correspond très précisément au **volume du chunk en cours de migration**, encore présent en double (copié sur le shard de destination, pas encore supprimé du shard source).
 
**(c) Nom du phénomène :** **documents orphelins** (*orphaned documents*). Après une migration de chunk, MongoDB copie les documents vers le shard de destination et ne les supprime du shard source qu'après un délai de sécurité, contrôlé par le paramètre **`orphanCleanupDelaySecs`**.
 
**Quelle commande bannir sur un cluster shardé, et pourquoi l'autre est plus coûteuse ?**
- **`estimatedDocumentCount()`** est la commande à **bannir** : elle s'appuie sur les métadonnées de comptage stockées **par shard**, sans vérifier l'appartenance réelle (ownership) de chaque document à son chunk — elle peut donc **compter les orphelins en trop**, comme démontré en Q2 (38 712 au lieu de 29 470). Elle est rapide précisément parce qu'elle **ne vérifie rien**.
- **`countDocuments()`** est plus **coûteuse**, car elle s'exécute comme une véritable agrégation qui **vérifie l'appartenance de chaque document** à son chunk propriétaire (filtrage explicite des orphelins), garantissant un résultat exact — au prix d'un vrai parcours de données plutôt qu'une simple lecture de métadonnées.
**(d) Valeur par défaut d'`orphanCleanupDelaySecs` : 900 secondes (15 minutes).**
 
**Prédiction (formulée avant vérification finale) :** si l'on relance `countDocuments()` et `estimatedDocumentCount()` **15 minutes après une migration**, les deux commandes devraient désormais **coïncider** (comme c'est déjà le cas dans notre mesure Q5 ci-dessus, le temps écoulé depuis les migrations de la Q3/Q4 ayant déjà dépassé ce délai) : les documents orphelins auront été supprimés du shard source, éliminant la source de la surestimation par `estimatedDocumentCount()`.
 
**En quoi une anomalie qui disparaît d'elle-même est-elle plus dangereuse en production qu'une anomalie permanente ?** Une anomalie **permanente** est rapidement détectée : elle apparaît de façon reproductible dans les tests, les monitorings, les alertes — elle finit par être corrigée. Une anomalie **transitoire et auto-résolutive** comme celle-ci est bien plus insidieuse : si un développeur teste `estimatedDocumentCount()` **après** l'expiration du délai de nettoyage, tout semble parfaitement normal — le bug ne se manifeste que dans une **fenêtre temporelle étroite et imprévisible** (juste après une migration active), rendant le problème très difficile à reproduire en debug, et donc à diagnostiquer si un incident de production (un compteur affiché temporairement faux à un utilisateur, par exemple) survient précisément dans cette fenêtre sans que personne ne pense à la relier à une migration de chunk en cours.
 
 ### A3 — Targeted vs broadcast
 
**Q6.**
 
**Requête 1 — filtre sur la shard key (`state`) :**
```javascript
db.zips.find({ state: "NY" }).explain("executionStats")
```
 
| Métrique | Valeur |
|---|---|
| `winningPlan.stage` (racine, niveau mongos) | `SINGLE_SHARD` |
| Shards interrogés | `shardB` uniquement |
| `nReturned` | 1596 |
| `totalDocsExamined` | 1596 |
| `totalKeysExamined` | 1596 |
| Plan interne sur shardB | `FETCH` → `IXSCAN` (utilise l'index `state_1`) |
 
**Requête 2 — filtre sur un champ autre que la shard key (`city`) :**
```javascript
db.zips.find({ city: "NEW YORK" }).explain("executionStats")
```
 
| Métrique | Valeur |
|---|---|
| `winningPlan.stage` (racine, niveau mongos) | `SHARD_MERGE` |
| Shards interrogés | `shardA` **et** `shardB` (les deux) |
| `nReturned` | 40 |
| `totalDocsExamined` | 29470 (9242 sur shardA + 20228 sur shardB) |
| `totalKeysExamined` | 0 (aucun index utilisé) |
| Plan interne sur chaque shard | `SHARDING_FILTER` → `COLLSCAN` (aucun index sur `city`) |
 
**Q7.**
 
**(a) Laquelle est targeted, laquelle est broadcast ?**
 
La requête 1 (`state: "NY"`) est **targeted** : le signe précis est le stage racine **`SINGLE_SHARD`**, avec `winningPlan.shards` ne contenant qu'**un seul élément** (`shardB`) — mongos a su, grâce à la shard key, calculer directement quel shard héberge les documents recherchés, sans interroger l'autre.
 
La requête 2 (`city: "NEW YORK"`) est **broadcast** (scatter-gather) : le stage racine est **`SHARD_MERGE`**, avec `winningPlan.shards` contenant **les deux shards** (`shardA` et `shardB`) — mongos ne pouvant pas savoir sur quel shard se trouvent les documents recherchés (puisque `city` n'est pas la shard key), il interroge **tous** les shards et fusionne les résultats.
 
**(b) Ratio `totalDocsExamined` / `nReturned` pour la requête broadcast :**
```
29470 / 40 = 736,75
```
 
**(c) Extrapolation à un cluster de 20 shards et 500 millions de documents :**
 
Une requête broadcast sur un champ non-shard-key mobiliserait **les 20 shards simultanément** (elle ne peut pas cibler un sous-ensemble, faute d'information sur la localisation des données recherchées). En conservant le même ordre de grandeur du ratio observé (~737 documents examinés par document retourné), et en supposant une distribution comparable des documents sur les 500 millions au total, cette requête **lirait potentiellement l'intégralité des 500 millions de documents** (puisque chaque shard doit parcourir sa portion complète des données, faute d'index utilisable sur ce filtre) — soit un `totalDocsExamined` de l'ordre de **500 000 000**, pour ne retourner qu'une poignée de résultats pertinents.
 
**Ce que cela dit de la scalabilité d'un cluster mal shardé :** une requête broadcast **ne bénéficie d'aucun gain** du sharding — au contraire, elle **dégrade** la situation par rapport à une base non shardée unique, puisqu'elle mobilise **la totalité des machines du cluster** pour un résultat que même une seule machine aurait pu potentiellement traiter avec un bon index. Plus le cluster grossit (plus de shards, plus de documents), plus le **coût d'une requête broadcast croît proportionnellement**, alors que l'intérêt du sharding est justement de ne solliciter qu'une fraction du cluster par requête. Un cluster shardé sur une mauvaise clé (ou interrogé sur des champs qui ne sont pas la shard key) peut donc devenir **plus lent et plus coûteux en ressources** qu'une architecture non distribuée, ce qui souligne l'importance capitale du choix de la shard key (Q9) et de l'alignement des requêtes métier avec cette clé.
 
 ### A4 — La clé hachée, et le compromis
 
**Q8.**
 
```javascript
sh.shardCollection("census.zips_hashed", { _id: "hashed" })
```
```powershell
docker exec mongos mongoimport --db census --collection zips_hashed --file /tmp/zips.json
```
```javascript
db.zips_hashed.getShardDistribution()
```
```
Shard shardA: docs: 14517, chunks: 2, '49.26 % data', '49.26 % docs in cluster'
Shard shardB: docs: 14953, chunks: 2, '50.73 % data', '50.73 % docs in cluster'
Totals: docs: 29470, chunks: 4
```
 
**Combien de documents et quel pourcentage par shard ?** shardA : 14 517 documents (49,26 %) ; shardB : 14 953 documents (50,73 %) — une répartition **quasi parfaitement équilibrée** (écart de seulement 1,47 point), sans aucune intervention manuelle.
 
**Combien de chunks, sans aucun `splitAt` manuel ?** **4 chunks** (2 par shard), créés automatiquement dès le sharding de la collection.
 
**Pourquoi le hachage donne d'emblée cette répartition (pre-splitting) :** avec une clé hachée, MongoDB applique une fonction de hachage (MD5) sur la valeur de `_id` avant de déterminer le chunk de destination. Cette transformation **détruit tout ordre naturel** dans les valeurs (contrairement à `state`, où "AL" et "AK" restent proches alphabétiquement) et produit une distribution **quasi uniforme** sur l'espace des valeurs possibles. Surtout, MongoDB effectue un **pre-splitting** : au moment de shardez une collection avec une clé hachée, il **pré-crée immédiatement plusieurs chunks** couvrant uniformément l'espace de hachage (avant même d'importer la moindre donnée), répartis d'emblée entre les shards disponibles — contrairement au sharding sur `state`, où le premier chunk unique doit être **progressivement divisé et migré** par le balancer au fur et à mesure que les données révèlent un déséquilibre.
 
**Comparaison `countDocuments` / `estimatedDocumentCount` :**
```javascript
db.zips_hashed.countDocuments({})        // 29470
db.zips_hashed.estimatedDocumentCount()  // 29470
```
 
**L'écart de la Q5 existe-t-il ici ? Pourquoi ?** Non, aucun écart (29 470 dans les deux cas). Contrairement à la collection `zips` (sur `state`), aucune migration de chunk n'a eu lieu ici après l'import — le pre-splitting a immédiatement réparti les données sans nécessiter de rééquilibrage ultérieur par le balancer, donc aucun document orphelin n'a jamais été généré.
 
 **Q9. Le compromis, prouvé, puis arbitré**
 
```javascript
db.zips_hashed.find({ state: "NY" }).explain("executionStats")
```
 
| Métrique | census.zips (Q6) | census.zips_hashed (Q9) |
|---|---|---|
| Stage racine | **SINGLE_SHARD** | **SHARD_MERGE** |
| Shards interrogés | shardB uniquement | shardA ET shardB |
| nReturned | 1596 | 1596 |
| totalDocsExamined | 1596 | 29470 (14517 + 14953) |
| totalKeysExamined | 1596 (index utilisé) | 0 (aucun index, COLLSCAN) |
 
**(a) Le stage racine est-il le même que pour `census.zips` ?** **Non** — c'est même **exactement l'inverse** : `SINGLE_SHARD` (targeted) pour `zips` sur `state`, contre `SHARD_MERGE` (broadcast) pour `zips_hashed` sur la même requête `{state: "NY"}`.
 
**Le compromis fondamental que cette comparaison démontre, en une phrase :** une clé hachée garantit une **distribution parfaitement équilibrée** des données entre les shards, mais au prix de **détruire toute possibilité de requête ciblée (targeted)** sur les champs métier habituels — puisque le hachage ne préserve aucune relation entre la valeur d'origine (`_id`) et les champs réellement filtrés par les requêtes (`state`), chaque requête sur `state` doit inévitablement interroger tous les shards.
 
**(b) Tableau de décision complet :**
 
| Shard key candidate | Cardinalité | Distribution mesurée | Requêtes métier ciblées ? | Verdict |
|---|---|---|---|---|
| `{ state: 1 }` | Moyenne (~51 valeurs distinctes) | Déséquilibrée à l'origine (31 % / 69 % après sharding initial, cf. Q2), rééquilibrable progressivement mais limitée par les États volumineux (TX, NY, CA — Q4c) | **Oui** — `SINGLE_SHARD` confirmé en Q6 pour un filtre sur `state` | **Acceptable** si les requêtes filtrent presque toujours sur `state` ; accepter une distribution imparfaite en échange du ciblage |
| `{ _id: "hashed" }` | Très élevée (chaque `_id` est unique) | Quasi parfaite d'emblée (49,26 % / 50,73 %, Q8), sans intervention manuelle | **Non** — `SHARD_MERGE` confirmé en Q9a, même pour un filtre sur `state` | **À rejeter** pour ce cas d'usage : l'équilibre parfait ne compense pas la perte totale de ciblage sur les requêtes métier réelles (filtrage par état) |
| `{ zip: 1 }` | **Quasi unique mais pas totalement** — 3 doublons détectés sur 29 470 documents (cf. Q4 du Jour 1 : 29467 valeurs distinctes pour 29470 documents, empêchant un index unique) | Non testée dans ce TP, mais `zip` est une valeur largement dispersée alphanumériquement, sans lien direct avec la charge géographique réelle | Non pour les requêtes métier habituelles (`state`, `city`) — seulement utile si l'application filtre systématiquement par code postal exact | **À rejeter** : ni la meilleure distribution, ni la meilleure couverture des requêtes réelles |
| `{ state: 1, zip: 1 }` | Élevée (combinaison quasi unique, `zip` désambiguïsant les rares doublons au sein d'un même état) | Non testée, mais hérite probablement du déséquilibre de `state` en tête de clé composée | **Oui** pour `state` seul (une clé composée reste utilisable en préfixe pour le ciblage), mais **n'apporte rien de plus** qu'une clé simple `{state:1}` pour une requête qui ne filtre que sur `state` — `zip` n'entre en jeu que si la requête filtre aussi sur ce second champ | **Inutile ici** : complexifie la clé sans bénéfice pour les requêtes métier observées (filtrage sur `state` seul) |
 
**Verdict final pour la DSI :** `{ state: 1 }` reste le choix le plus pertinent pour ce jeu de données et ces requêtes métier, malgré son déséquilibre imparfait — le ciblage des requêtes (`SINGLE_SHARD`) prime sur l'équilibre parfait mais aveugle de la clé hachée, tant que les requêtes de l'application continuent de filtrer principalement sur `state`.

## Partie B — Performances & diagnostic
 
### B0 — Environnement et import
 
```powershell
docker compose -f docker-compose.citibike.yml up -d
docker cp trips.json mongo-j4:/tmp/trips.json
docker exec mongo-j4 mongoimport -u admin -p ipssi2025 --authenticationDatabase admin --db citibike --collection trips --drop --file /tmp/trips.json
```
 
Point de contrôle B0 :
```javascript
db.trips.countDocuments({})  // 10000
db.trips.findOne()
```
```javascript
{
  _id: ObjectId('572bb8222b288919b68abf63'),
  tripduration: 615,
  'start station id': 432,
  'start station name': 'E 7 St & Avenue A',
  'end station id': 311,
  'end station name': 'Norfolk St & Broome St',
  bikeid: 23993,
  usertype: 'Subscriber',
  'birth year': 1971,
  gender: 1,
  'start station location': { type: 'Point', coordinates: [-73.98379855, 40.72621788] },
  'end station location': { type: 'Point', coordinates: [-73.98802084, 40.7172274] },
  'start time': ISODate('2016-01-01T00:03:43.000Z'),
  'stop time': ISODate('2016-01-01T00:13:59.000Z')
}
```
 
**Q10.**
 
**Conséquence des espaces dans les noms de champs :** un nom de champ contenant un espace **ne peut plus être utilisé en notation pointée directe** (`db.trips.start station id` provoquerait une erreur de syntaxe JavaScript) — il faut systématiquement l'entourer de **guillemets** et l'utiliser comme une clé de chaîne dans un objet.
 
**(a) Filtre `find` :**
```javascript
db.trips.find({ "start station id": 432 })
```
 
**(b) Référence dans un `$group` :**
```javascript
db.trips.aggregate([
  { $group: { _id: "$start station id", n: { $sum: 1 } } }
])
```
Notez que même en référence `$champ` (avec le `$` devant), les guillemets restent obligatoires : `"$start station id"`.
 
**Que se passe-t-il si on oublie les guillemets ?** En JavaScript, `{ start station id: 432 }` (sans guillemets) est une **erreur de syntaxe pure** — un identifiant d'objet ne peut pas contenir d'espace sans être une chaîne de caractères. mongosh (ou tout interpréteur JS) refuserait immédiatement la commande avec un `SyntaxError`, avant même de tenter de la transmettre à MongoDB — l'erreur est détectée dès l'écriture du script, pas au moment de l'exécution de la requête.
 
**Q11.**
 
```javascript
db.trips.aggregate([
  { $group: { _id: null, debut: { $min: "$start time" }, fin: { $max: "$stop time" } } }
])
```
```javascript
[
  {
    _id: null,
    debut: ISODate('2016-01-01T00:00:41.000Z'),
    fin: ISODate('2016-01-05T21:47:46.000Z')
  }
]
```
 
**Plage temporelle réelle :** du **1er janvier 2016 à 00:00:41** au **5 janvier 2016 à 21:47:46**.
 
**Commentaire :** l'énoncé annonce le jeu comme couvrant "les 1ᵉʳ et 2 janvier 2016" (contexte professionnel) ou plus largement "janvier 2016" (titre du fichier `sample_training/trips.json`), mais la donnée réelle ne couvre en fait que **5 jours** (1ᵉʳ au 5 janvier inclus), pas un mois complet. C'est un exemple concret et immédiat de l'avertissement de l'énoncé — *"la donnée réelle est piégée"* — dès la toute première question de vérification : le nom ou la description d'un jeu de données ne garantit jamais son contenu exact, il faut **toujours vérifier empiriquement** la plage réelle avant de baser une analyse dessus (ce qui sera directement réutilisé en Q14 pour expliquer le nombre de jours obtenus).
 
### B1 — Aggregation Pipeline : les fondamentaux
 
**Q12.**
 
```javascript
db.trips.aggregate([
  { $group: { _id: "$start station name", n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 5 }
])
```
```javascript
[
  { _id: 'Central Park S & 6 Ave', n: 114 },
  { _id: 'Lafayette St & E 8 St', n: 99 },
  { _id: 'Carmine St & 6 Ave', n: 95 },
  { _id: 'Broadway & E 14 St', n: 93 },
  { _id: 'E 17 St & Broadway', n: 86 }
]
```
 
**Q13.**
 
```javascript
db.trips.aggregate([
  {
    $group: {
      _id: "$usertype",
      n: { $sum: 1 },
      duree_moyenne: { $avg: "$tripduration" }
    }
  }
])
```
```javascript
[
  { _id: 'Subscriber', n: 8011, duree_moyenne: 762.3570091124703 },
  { _id: 'Customer', n: 1989, duree_moyenne: 2610.709401709402 }
]
```
 
**Rapport entre les deux moyennes :**
```
2610,71 / 762,36 ≈ 3,42×
```
 
Les usagers **Customer** roulent en moyenne **3,42 fois plus longtemps** que les **Subscriber** (2611 s ≈ 43,5 min contre 762 s ≈ 12,7 min).
 
**Hypothèse métier :** les **Subscriber** sont des abonnés réguliers qui utilisent le vélo en libre-service pour des trajets **utilitaires courts** (typiquement domicile-travail, ou déplacements ponctuels dans la ville), avec un tarif qui encourage des trajets brefs (au-delà d'une certaine durée, les abonnements Citi Bike appliquent généralement des suppléments). Les **Customer** sont probablement des usagers occasionnels (touristes, visiteurs) qui payent un pass journalier ou similaire, et qui utilisent le vélo pour des trajets de **loisir ou découverte** de la ville, sans la même pression tarifaire à rendre le vélo rapidement — d'où une durée moyenne bien plus longue.
 
*(Chiffres à conserver précieusement : la Q21 demandera de recalculer ces deux moyennes après exclusion des trajets aberrants de plus de 3 heures.)*
 
```javascript
db.trips.aggregate([
  { $group: { _id: "$start station name", n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 5 }
])
```
```javascript
[
  { _id: 'Central Park S & 6 Ave', n: 114 },
  { _id: 'Lafayette St & E 8 St', n: 99 },
  { _id: 'Carmine St & 6 Ave', n: 95 },
  { _id: 'Broadway & E 14 St', n: 93 },
  { _id: 'E 17 St & Broadway', n: 86 }
]
```
 **Q14.**
 
```javascript
db.trips.aggregate([
  { $group: { _id: { $dateTrunc: { date: "$start time", unit: "day" } }, n: { $sum: 1 } } },
  { $sort: { _id: 1 } }
])
```
```javascript
[
  { _id: ISODate('2016-01-01T00:00:00.000Z'), n: 6348 },
  { _id: ISODate('2016-01-02T00:00:00.000Z'), n: 3652 }
]
```
 
**Combien de jours obtenus ?** Seulement **2 jours** (1ᵉʳ et 2 janvier 2016) apparaissent dans ce regroupement — alors que la Q11 avait montré une plage allant jusqu'au **5 janvier** (`stop time` maximum).
 
**Ce résultat est-il cohérent avec la Q11 ?** En apparence contradictoire, mais en réalité cohérent une fois qu'on comprend la nuance : ce pipeline regroupe par **`start time`** (heure de **départ**), alors que la borne maximale de la Q11 (`fin: 2016-01-05...`) provient du **`$max` sur `stop time`** (heure d'**arrivée**). Il est tout à fait possible qu'un trajet ait **débuté le 2 janvier** mais ne se soit **terminé que le 5 janvier** — un délai de plusieurs jours entre début et fin, cohérent avec les valeurs aberrantes de durée qui seront explorées en Q20 (des trajets de plusieurs heures, voire plus). Concrètement : tous les départs (`start time`) ont bien lieu sur seulement 2 jours (1ᵉʳ et 2 janvier), mais certains trajets exceptionnellement longs repoussent la date de fin (`stop time`) jusqu'au 5 janvier — expliquant pourquoi la Q11 (basée sur `stop time`) montre une plage plus large que ce simple regroupement par jour de départ. Ceci confirme, dès la Q14, la présence de données aberrantes déjà pressentie par l'avertissement de l'énoncé.
 
**Q15.**
 
```javascript
db.trips.aggregate([
  { $group: { _id: { $hour: "$start time" }, n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 5 }
])
```
```javascript
[
  { _id: 13, n: 1061 },
  { _id: 12, n: 827 },
  { _id: 11, n: 778 },
  { _id: 15, n: 709 },
  { _id: 14, n: 685 }
]
```
 
**Top 5 des heures de départ :** 13h (1061), 12h (827), 11h (778), 15h (709), 14h (685) — le pic se concentre entre **11h et 15h**, autour du déjeuner.
 
**Ce profil ressemble-t-il à un usage domicile-travail ?** **Non, pas du tout.** Un usage domicile-travail typique afficherait deux pics distincts : un le matin (7h-9h) et un le soir (17h-19h), correspondant aux trajets aller-retour au bureau. Ici, on observe au contraire un **pic unique et centré sur la mi-journée**, un profil bien plus caractéristique d'un usage **loisir ou touristique**.
 
**Justification avec le jour de la semaine :** le jeu de données ne couvre que 2 jours de départs (Q14) — le **1ᵉʳ janvier 2016**, qui était un **vendredi, jour férié** (Nouvel An), et le **2 janvier 2016**, un **samedi**. Ni l'un ni l'autre n'est un jour ouvré typique : personne ne se rend au travail un jour de Nouvel An ou un samedi selon le schéma domicile-travail classique. Cela explique parfaitement l'absence des pics matin/soir habituels, et la concentration de l'usage sur la mi-journée — cohérent avec des déplacements de loisir, de tourisme, ou de sorties pendant les vacances de fin d'année plutôt qu'un usage utilitaire de navette.
 
**Q16.**
 
```javascript
db.trips.aggregate([
  {
    $bucket: {
      groupBy: "$tripduration",
      boundaries: [0, 300, 600, 1800, 3600, 1000000],
      output: { n: { $sum: 1 } }
    }
  }
])
```
```javascript
[
  { _id: 0, n: 2009 },      // 0-300 s (0-5 min)
  { _id: 300, n: 3136 },    // 300-600 s (5-10 min)
  { _id: 600, n: 3953 },    // 600-1800 s (10-30 min)
  { _id: 1800, n: 652 },    // 1800-3600 s (30-60 min)
  { _id: 3600, n: 250 }     // 3600+ s (plus d'1 heure)
]
```
 
**5 effectifs :** 2009 / 3136 / 3953 / 652 / 250 (total : 10 000, cohérent avec le nombre total de trajets).
 
**Tranche la plus peuplée :** **600-1800 secondes (10 à 30 minutes)**, avec **3953 trajets** — près de 40 % du jeu de données. C'est cohérent avec un usage de vélo en libre-service classique : suffisant pour un trajet de quelques kilomètres en ville, ni trop court (juste quelques rues) ni anormalement long.
 
**Q17.**
 
```javascript
db.trips.countDocuments({
  $expr: { $eq: ["$start station id", "$end station id"] }
})
```
```
316
```
 
**316 trajets** repartent de la même station où ils sont arrivés (boucles). Comparer deux champs du même document nécessite `$expr` dans un `$match`/`countDocuments`, car la syntaxe classique `{ "start station id": "$end station id" }` chercherait la **valeur littérale** de la chaîne `"$end station id"`, pas la valeur du champ correspondant — `$expr` autorise l'usage d'expressions d'agrégation (comme `$eq`) directement dans un filtre de requête, permettant de comparer deux champs entre eux au sein du même document.
 
```javascript
db.trips.aggregate([
  { $group: { _id: "$start station name", n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 5 }
])
```
```javascript
[
  { _id: 'Central Park S & 6 Ave', n: 114 },
  { _id: 'Lafayette St & E 8 St', n: 99 },
  { _id: 'Carmine St & 6 Ave', n: 95 },
  { _id: 'Broadway & E 14 St', n: 93 },
  { _id: 'E 17 St & Broadway', n: 86 }
]
```
 