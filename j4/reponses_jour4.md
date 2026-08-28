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
 ### B2 — Qualité de données et optimiseur
 
**Q18.**
 
```javascript
db.trips.countDocuments({ "birth year": { $type: "string" } })
```
```
1989
```
 
```javascript
db.trips.countDocuments({ "birth year": { $type: "int" } })
```
```
8011
```
 
```javascript
db.trips.aggregate([
  { $group: { _id: { type: { $type: "$birth year" }, usertype: "$usertype" }, n: { $sum: 1 } } }
])
```
```javascript
[
  { _id: { type: 'int', usertype: 'Subscriber' }, n: 8011 },
  { _id: { type: 'string', usertype: 'Customer' }, n: 1989 }
]
```
 
**Découverte :** la corrélation est **parfaite et exacte** — les **1989** documents avec `birth year` en chaîne correspondent **exactement** aux **1989** usagers `Customer` (Q13), et les **8011** documents avec `birth year` en entier correspondent **exactement** aux **8011** usagers `Subscriber`. Le nombre "sautant aux yeux" est immédiatement reconnaissable en comparant à la Q13 : ce ne sont pas deux populations qui se recoupent partiellement, c'est une **règle métier systématique** — le type du champ `birth year` dépend **entièrement** du type d'abonnement. Une explication plausible : les `Customer` (usagers occasionnels, pass journalier) ne fournissent probablement **jamais** une vraie année de naissance à l'inscription (peut-être une valeur par défaut ou un placeholder textuel type `"\N"` ou une chaîne vide stockée par erreur d'export), alors que les `Subscriber` (abonnés enregistrés) renseignent une vraie valeur numérique lors de leur inscription complète.
 
**Pourquoi `{ "birth year": { $lt: 1950 } }` est silencieusement fausse :** comme vu au Jour 2 (Q5 du Jour 2, sur le champ `year` de `movies`), un opérateur de comparaison numérique comme `$lt` ne compare que des valeurs du **même type BSON**. Les 1989 documents où `birth year` est stocké en **chaîne** sont **automatiquement exclus** de cette comparaison — même si leur valeur textuelle représentait une année plausible de naissance, `$lt: 1950` (un nombre) ne matche jamais une chaîne. La requête ne renvoie **aucune erreur** et semble parfaitement fonctionner, mais elle **ignore silencieusement 1989 documents sur 10 000** (soit tous les `Customer`) — une requête statistique sur les âges des usagers biaiserait automatiquement toute analyse vers la seule population `Subscriber`, sans qu'aucun signal n'alerte de cette exclusion.
 
**Q19.**
 
```javascript
db.trips.aggregate([
  { $match: { "birth year": { $type: "int" } } },
  {
    $group: {
      _id: null,
      age_moyen: { $avg: { $subtract: [2016, "$birth year"] } },
      n: { $sum: 1 },
      annee_naissance_min: { $min: "$birth year" }
    }
  }
])
```
```javascript
[
  {
    _id: null,
    age_moyen: 39.85744601173386,
    n: 8011,
    annee_naissance_min: 1885
  }
]
```
 
**Âge moyen : 39,86 ans**, sur un effectif de **8011** (uniquement les `birth year` numériques, cf. Q18 — donc uniquement les `Subscriber`).
 
**Âge du plus vieil usager :** né en **1885**, soit **131 ans** en 2016.
 
**Cette valeur est-elle crédible ?** Absolument pas — aucun humain n'a jamais atteint 131 ans (le record mondial vérifié est d'environ 122 ans). C'est manifestement une **valeur aberrante** : soit une erreur de saisie lors de l'inscription (année tronquée, transposition de chiffres), soit une valeur par défaut/sentinelle mal choisie par le système source (par exemple, un champ obligatoire laissé à une valeur arbitraire ancienne quand l'utilisateur ne renseigne pas sa vraie date de naissance).
 
**Que faire en production de ce document :** ne **jamais** le supprimer silencieusement sans traçabilité, mais **l'exclure explicitement** de tout calcul statistique sur l'âge (via un filtre de plage raisonnable, par exemple `birth year` entre 1920 et 2010, en documentant ce choix). Il faudrait aussi **remonter l'anomalie** à l'équipe produit/source de données, car une valeur aussi extrême suggère un problème potentiellement systémique dans le processus d'inscription (pas nécessairement isolé à ce seul document) — une vérification plus large sur la distribution complète des `birth year` serait justifiée avant de considérer le nettoyage comme terminé.
 
**Q20.**
 
```javascript
db.trips.countDocuments({ tripduration: { $gt: 10800 } })  // > 3 heures
```
```
54
```
 
```javascript
db.trips.countDocuments({ tripduration: { $gt: 86400 } })  // > 24 heures
```
```
9
```
 
```javascript
db.trips.find({}, { tripduration: 1, usertype: 1, _id: 0 }).sort({ tripduration: -1 }).limit(3)
```
```javascript
[
  { tripduration: 326222, usertype: 'Subscriber' },
  { tripduration: 279620, usertype: 'Customer' },
  { tripduration: 173357, usertype: 'Customer' }
]
```
 
**54 trajets** durent plus de 3 heures, dont **9** durent plus de 24 heures.
 
**Les 3 plus longs :** 326 222 s (≈ **90,6 heures**, presque 4 jours), 279 620 s (≈ 77,7 heures), 173 357 s (≈ 48,2 heures) — ces durées expliquent directement l'écart observé en Q14/Q11 : un trajet démarré le 2 janvier et « terminé » seulement le 5 janvier correspond exactement à ce premier trajet de 326 222 secondes.
 
**Explication métier probable :** un trajet de plusieurs jours ne correspond **jamais** à un usage réel de vélo en libre-service — il s'agit presque certainement d'un **vélo non retourné à une station** (vol, oubli, panne du système de verrouillage, ou usager ayant gardé le vélo sans le "clore" correctement dans le système). Le compteur `tripduration` continue alors de s'incrémenter jusqu'au retour effectif du vélo (ou jusqu'à une intervention manuelle de l'opérateur), produisant ces valeurs extrêmes qui n'ont **aucune signification métier réelle** en tant que "durée de trajet".
 
**Q21.**
 
```javascript
db.trips.aggregate([
  { $match: { tripduration: { $lte: 10800 } } },
  { $group: { _id: "$usertype", n: { $sum: 1 }, duree_moyenne: { $avg: "$tripduration" } } }
])
```
```javascript
[
  { _id: 'Customer', n: 1948, duree_moyenne: 1717.92659137577 },
  { _id: 'Subscriber', n: 7998, duree_moyenne: 648.5897724431107 }
]
```
 
**(a) Nouvelles moyennes :** Subscriber : **648,59 s** (≈ 10,8 min) ; Customer : **1717,93 s** (≈ 28,6 min).
 
**(b) Pourcentage d'écart avec la Q13 :**
 
| usertype | Moyenne Q13 (brute) | Moyenne Q21 (nettoyée) | Écart |
|---|---|---|---|
| Subscriber | 762,36 s | 648,59 s | **−14,9 %** |
| Customer | 2610,71 s | 1717,93 s | **−34,2 %** |
 
**Les deux populations sont-elles affectées de la même façon ?** Non, très nettement pas — l'écart est **plus de 2 fois plus important** pour les Customer (−34,2 %) que pour les Subscriber (−14,9 %). **Pourquoi :** les usagers `Customer` sont statistiquement bien plus exposés au phénomène des vélos non retournés (Q20) — cohérent avec l'hypothèse métier de la Q13 (usage occasionnel/touristique, moins familier avec la procédure de clôture du trajet, ou plus enclin à garder le vélo plus longtemps sans réaliser les implications). Les `Subscriber`, habitués réguliers du système, commettent proportionnellement moins cette erreur.
 
**(c) Trajets exclus :**
```
Total exclus = (8011 − 7998) + (1989 − 1948) = 13 + 41 = 54
```
Exactement les **54** trajets de plus de 3 heures identifiés en Q20(a) — cohérence confirmée. Cela représente :
```
54 / 10000 × 100 = 0,54 %
```
du jeu de données total.
 
**Commentaire sur le rapport entre ce pourcentage et l'écart calculé :** un volume d'exclusion **minuscule** (0,54 % du jeu) produit un **écart massif** sur la moyenne (jusqu'à −34,2 % pour les Customer) — la preuve chiffrée que la moyenne est une statistique **extrêmement sensible aux valeurs extrêmes** (non robuste). Quelques dizaines de documents aberrants suffisent à fausser significativement une moyenne calculée sur des milliers de documents, surtout quand les valeurs aberrantes sont des ordres de grandeur supérieurs à la médiane réelle (un trajet de 326 222 s pèse autant dans la somme qu'environ 500 trajets normaux de 650 s).
 
**(d) Quelle valeur communiquer à la direction, et pourquoi ?** La valeur **nettoyée (Q21)** — 648,59 s pour Subscriber, 1717,93 s pour Customer. La valeur brute de la Q13 est **mathématiquement exacte** mais **trompeuse en pratique** : elle intègre des trajets qui ne représentent pas un "usage" réel du service mais des incidents (vélos non retournés), gonflant artificiellement la perception de la durée typique d'un trajet Citi Bike. Communiquer la valeur nettoyée, **en précisant explicitement le critère d'exclusion utilisé** (trajets > 3h), donne une image bien plus fidèle du comportement réel des usagers.
 
**Q22. `$match` en premier — vraiment ?**
 
**Pipeline A** (`$match` puis `$group`, écrit dans l'ordre "recommandé") :
```javascript
db.trips.explain("executionStats").aggregate([
  { $match: { usertype: "Subscriber" } },
  { $group: { _id: "$start station id", n: { $sum: 1 } } }
])
```
 
**Pipeline B** (`$group` puis `$match`, écrit dans l'ordre "inversé") :
```javascript
db.trips.explain("executionStats").aggregate([
  { $group: { _id: { s: "$start station id", u: "$usertype" }, n: { $sum: 1 } } },
  { $match: { "_id.u": "Subscriber" } }
])
```
 
| Métrique | Pipeline A | Pipeline B |
|---|---|---|
| `$cursor.queryPlanner.parsedQuery` | `{ usertype: { '$eq': 'Subscriber' } }` | `{ usertype: { '$eq': 'Subscriber' } }` |
| `totalDocsExamined` (niveau `$cursor`) | 10000 | 10000 |
| `nReturned` après `$cursor` | 8011 | 8011 |
| `nReturned` final (après `$group`) | 459 | 459 |
 
**Les deux plans sont-ils différents ?** **Non — identiques dans leur exécution réelle.** Le point le plus révélateur : dans le Pipeline B, alors que le `$match` est **écrit après** le `$group` dans le code, le `$cursor` (première étape du plan) contient déjà `parsedQuery: { usertype: { '$eq': 'Subscriber' } }` — exactement le même filtre que le Pipeline A. Le nombre de documents examinés (10000, la collection entière — car sans index sur `usertype`, un `COLLSCAN` reste nécessaire, mais avec le filtre déjà appliqué) et le nombre de documents transmis au `$group` (8011) sont **rigoureusement identiques** entre les deux pipelines.
 
**Ce que "aggregation pipeline optimization" signifie ici :** MongoDB analyse le pipeline **dans son ensemble avant de l'exécuter**, et applique des règles de réécriture automatiques. L'une de ces règles reconnaît qu'un `$match` portant sur un champ qui apparaît **identiquement** dans la clé de regroupement d'un `$group` précédent (ici `_id.u` provient directement de `$usertype`, sans transformation) peut être **remonté avant** ce `$group`, car filtrer les documents avant de les regrouper ne change pas le résultat final — mais réduit considérablement le volume de données traité par le `$group`. L'optimiseur a ainsi transformé le Pipeline B en une exécution strictement équivalente au Pipeline A, sans qu'aucune intervention manuelle ne soit nécessaire.
 
**Q23. La limite de l'optimiseur**
 
```javascript
db.trips.explain("executionStats").aggregate([
  { $group: { _id: "$start station id", n: { $sum: 1 } } },
  { $match: { n: { $gt: 50 } } }
])
```
 
Résultat clé :
```javascript
'$cursor': { queryPlanner: { parsedQuery: {} }, executionStats: { totalDocsExamined: 10000, nReturned: 10000 } }
'$group': { nReturned: 462 }
'$match': { n: { '$gt': 50 } }, nReturned: 34 }
```
 
**Combien de documents traversent le `$group` cette fois ?** **10 000** — la collection **entière**, sans aucune réduction préalable (`parsedQuery: {}` au niveau du `$cursor` confirme qu'aucun filtre n'a été appliqué avant le `$group`).
 
**Pourquoi l'optimiseur ne peut-il rien faire ici ?** Contrairement à la Q22, le champ filtré par le `$match` (`n`) n'**existe pas** dans les documents source — c'est un champ **calculé par le `$group` lui-même** (`$sum: 1`, un comptage cumulé). L'optimiseur ne peut remonter un `$match` avant un `$group` que lorsque le critère de filtre porte sur un champ **déjà présent** dans les documents d'origine (comme `usertype` en Q22) ; il ne peut absolument pas **deviner à l'avance** quels groupes dépasseront le seuil de 50 avant d'avoir réellement exécuté l'agrégation complète — le résultat du `$group` (le nombre de trajets par station) n'existe tout simplement pas avant que le `$group` n'ait traité l'intégralité des documents.
 
**Combien de stations dépassent 50 départs ?** **34 stations** (`nReturned: 34` au niveau du `$match` final).
 
**Règle générale qui en découle :** l'optimiseur d'agrégation MongoDB peut remonter un `$match` avant un `$group` **uniquement** si le critère filtré porte sur un champ **directement issu des documents source** (éventuellement renommé, comme `_id.u` en Q22), **jamais** si le critère porte sur une valeur **calculée pendant** l'agrégation (comme un `$sum`, `$avg`, ou toute autre fonction d'accumulation). Autrement dit : **filtrer avant d'agréger, l'optimiseur s'en charge automatiquement même si on l'écrit dans le mauvais ordre ; mais filtrer sur le résultat d'une agrégation ne peut être fait qu'après elle**, quel que soit l'ordre d'écriture — d'où l'intérêt réel de bien comprendre cette distinction plutôt que de compter aveuglément sur l'optimiseur pour tout corriger.
 
### B3 — Matérialisation et jointure
 
**Q24.**
 
```javascript
db.trips.aggregate([
  {
    $group: {
      _id: "$start station id",
      nom: { $first: "$start station name" },
      position: { $first: "$start station location" },
      departs: { $sum: 1 }
    }
  },
  { $merge: { into: "stations", whenMatched: "replace" } }
])
```
 
```javascript
db.stations.countDocuments({})
```
```
462
```
 
```javascript
db.stations.find().sort({ departs: -1 }).limit(3)
```
```javascript
[
  { _id: 2006, nom: 'Central Park S & 6 Ave', position: {...}, departs: 114 },
  { _id: 293, nom: 'Lafayette St & E 8 St', position: {...}, departs: 99 },
  { _id: 368, nom: 'Carmine St & 6 Ave', position: {...}, departs: 95 }
]
```
 
**462 stations** obtenues — cohérent avec le `nReturned: 462` observé dans le `$group` de la Q23 (même critère de regroupement sur `start station id`).
 
**3 premières par nombre de départs :** Central Park S & 6 Ave (114), Lafayette St & E 8 St (99), Carmine St & 6 Ave (95) — exactement le même classement que la Q12, confirmant la cohérence entre les deux approches.
 
**Q25.**
 
**`$out`** : **remplace entièrement** la collection cible — supprime tout son contenu précédent avant d'y écrire le résultat du pipeline. Chaque exécution repart de zéro, sans aucune fusion partielle possible.
 
**`$merge`** : permet un contrôle **fin et incrémental** de l'écriture, avec des stratégies configurables (`whenMatched`: replace/merge/keepExisting/fail/pipeline personnalisé ; `whenNotMatched`: insert/discard/fail). Il peut mettre à jour certains documents existants tout en insérant les nouveaux, sans toucher aux documents non concernés par l'exécution en cours.
 
**Laquelle permet un rafraîchissement quotidien incrémental, et pourquoi ?** **`$merge`** — un tableau de bord rafraîchi chaque matin doit mettre à jour les statistiques existantes sans perdre l'historique ni devoir recalculer l'intégralité de l'agrégation depuis l'origine à chaque exécution. `$out`, en effaçant systématiquement tout, forcerait un recalcul complet à chaque rafraîchissement — un gaspillage de ressources incompatible avec un usage incrémental quotidien.
 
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
 **Q26.**
 
```javascript
db.trips.aggregate([
  { $group: { _id: "$end station id", n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 5 },
  { $lookup: { from: "stations", localField: "_id", foreignField: "_id", as: "station" } },
  { $project: { _id: 0, nom: { $first: "$station.nom" }, arrivees: "$n" } }
])
```
```javascript
[
  { nom: 'E 17 St & Broadway', arrivees: 96 },
  { nom: 'Central Park S & 6 Ave', arrivees: 95 },
  { nom: 'Broadway & E 14 St', arrivees: 91 },
  { nom: 'W 21 St & 6 Ave', arrivees: 85 },
  { nom: 'West St & Chambers St', arrivees: 85 }
]
```
 
**Comparaison avec le top 5 des départs (Q12) :**
 
| Rang | Départs (Q12) | Arrivées (Q26) |
|---|---|---|
| 1 | Central Park S & 6 Ave (114) | E 17 St & Broadway (96) |
| 2 | Lafayette St & E 8 St (99) | Central Park S & 6 Ave (95) |
| 3 | Carmine St & 6 Ave (95) | Broadway & E 14 St (91) |
| 4 | Broadway & E 14 St (93) | W 21 St & 6 Ave (85) |
| 5 | E 17 St & Broadway (86) | West St & Chambers St (85) |
 
**Une station apparaît-elle dans les deux ?** Oui, **trois stations** sont communes aux deux classements : **Central Park S & 6 Ave**, **Broadway & E 14 St**, et **E 17 St & Broadway** — bien que leur rang diffère légèrement entre départs et arrivées.
 
**Que peut signaler une station qui reçoit beaucoup plus de vélos qu'elle n'en émet ?** Un déséquilibre structurel entre arrivées et départs indique un **flux net de vélos vers cette station**, sans retour équivalent — typiquement une zone d'attraction (bureaux, point touristique, zone de destination du matin) qui accumule des vélos au fil de la journée. Opérationnellement, cela signale un besoin de **rééquilibrage manuel** par l'opérateur (camions redistribuant les vélos vers les stations déficitaires), sans quoi la station finirait par **saturer** (plus de place pour garer un vélo) pendant que d'autres stations, à l'inverse, se retrouveraient **vides** (aucun vélo disponible pour un usager qui souhaite en emprunter un).
 
### B4 — Index géospatial 2dsphere
 
**Point de référence :** Times Square, `[-73.9855, 40.7580]`.
 
**Q27.**
 
```javascript
db.trips.find({ "start station location": { $near: {
  $geometry: { type: "Point", coordinates: [-73.9855, 40.7580] }, $maxDistance: 500 } } })
```
```
Uncaught:
MongoServerError[NoQueryExecutionPlans]: error processing query: ns=citibike.trips
Tree: GEONEAR field=start station location maxdist=500 isNearSphere=0
planner returned error :: caused by :: unable to find index for $geoNear query
```
 
**Que dit exactement l'erreur ?** MongoDB refuse **catégoriquement** d'exécuter la requête, avec le code `NoQueryExecutionPlans` — littéralement "aucun plan d'exécution possible" — et un message explicite : `unable to find index for $geoNear query`.
 
**Pourquoi un index est-il obligatoire ici, alors qu'il est seulement conseillé pour une requête classique ?** Une requête classique sans index reste **exécutable**, simplement moins performante (`COLLSCAN`, parcours complet mais fonctionnel). Une requête `$near` (ou tout opérateur `$geoNear`), en revanche, a besoin d'un **index géospatial** (`2dsphere` ou `2d`) pour son fonctionnement même : l'algorithme de recherche par proximité s'appuie sur la structure interne de l'index (qui organise les points selon une hiérarchie géographique, comme un quadtree ou une courbe de Hilbert) pour trouver efficacement les points les plus proches **sans avoir à calculer la distance entre le point de référence et chacun des documents un par un**. Sans cette structure, MongoDB n'a **littéralement aucun moyen algorithmique** de répondre à "quels sont les points les plus proches, triés par distance croissante" — contrairement à un simple filtre d'égalité ou de plage, qui peut toujours être évalué (lentement) par un balayage complet.
 
**Q28.**
 
```javascript
db.trips.createIndex({ "start station location": "2dsphere" })
```
 
```javascript
db.trips.find({ "start station location": { $near: {
  $geometry: { type: "Point", coordinates: [-73.9855, 40.7580] }, $maxDistance: 500 } } })
```
 
**Combien de résultats ?**
```javascript
db.trips.find({ "start station location": { $near: {...} } }).count()
```
```
148
```
 
**5 premiers noms de station, dans l'ordre :** d'après l'extrait des résultats (documents dans l'ordre retourné) :
1. **W 45 St & 6 Ave**
2. **W 45 St & 6 Ave** *(même station, plusieurs trajets)*
3. **W 45 St & 6 Ave**
4. **W 45 St & 6 Ave**
5. **W 45 St & 8 Ave**
**Dans quel ordre `$near` les renvoie-t-il ?** Par **distance croissante** au point de référence (Times Square) — les documents dont `start station location` est la plus proche apparaissent en premier. Ici, "W 45 St & 6 Ave" (coordonnées `[-73.98291153, 40.7568001]`) est la station la plus proche de Times Square parmi celles trouvées, d'où sa présence en tête des résultats, suivie par "W 45 St & 8 Ave" légèrement plus éloignée.
 
**Q29.**
 
```javascript
db.trips.countDocuments({ "start station location": { $near: {
  $geometry: { type: "Point", coordinates: [-73.9855, 40.7580] }, $maxDistance: 500 } } })
```
```
MongoServerError[Location5626500]: $geoNear, $near, and $nearSphere are not allowed
in this context, as these operators require sorting geospatial data. If you do not
need sort, consider using $geoWithin instead.
```
 
**Explication de l'erreur :** `countDocuments()` est implémenté en interne comme une **agrégation** (`$match` + `$group`), et `$near` (comme `$geoNear`/`$nearSphere`) **exige un tri** par distance croissante — un tri sans aucun sens pour un simple comptage, où l'ordre des documents est indifférent. MongoDB refuse cette incompatibilité et suggère lui-même l'alternative : `$geoWithin`, qui ne trie pas, se contentant de tester l'appartenance à une zone.
 
**Requêtes avec `$geoWithin` + `$centerSphere`** (rayon en radians = distance en km / 6378,1, soit distance en m / 6378100) :
 
```javascript
db.trips.countDocuments({
  "start station location": { $geoWithin: { $centerSphere: [[-73.9855, 40.7580], 500 / 6378100] } }
})
```
```
148
```
 
```javascript
db.trips.countDocuments({
  "start station location": { $geoWithin: { $centerSphere: [[-73.9855, 40.7580], 1000 / 6378100] } }
})
```
```
774
```
 
**148 trajets** partent à moins de **500 m** de Times Square (cohérent avec le résultat obtenu via `$near` en Q28), et **774 trajets** partent à moins de **1000 m**.
 
**Q30.**
 
```javascript
db.stations.createIndex({ position: "2dsphere" })
```
 
```javascript
db.stations.aggregate([
  {
    $geoNear: {
      near: { type: "Point", coordinates: [-73.9855, 40.7580] },
      distanceField: "distance",
      maxDistance: 1000,
      spherical: true
    }
  },
  { $project: { _id: 0, nom: 1, distance: { $round: ["$distance", 0] }, departs: 1 } }
])
```
 
Extrait des premiers résultats (triés par distance croissante) :
```javascript
[
  { nom: 'W 45 St & 6 Ave', departs: 4, distance: 256 },
  { nom: 'W 45 St & 8 Ave', departs: 33, distance: 298 },
  { nom: 'Broadway & W 49 St', departs: 24, distance: 310 },
  ...
]
```
 
**Combien de stations ?**
```javascript
db.stations.aggregate([
  { $geoNear: { near: {...}, distanceField: "distance", maxDistance: 1000, spherical: true } },
  { $count: "nombre_stations" }
])
```
```javascript
[ { nombre_stations: 34 } ]
```
**34 stations** au total dans un rayon d'1 km autour de Times Square.
 
**Station la plus proche : "W 45 St & 6 Ave"**, à **256 mètres** de Times Square (cohérent avec les Q28/Q29, où cette même station apparaissait déjà en tête des résultats `$near`/`$geoWithin`).
 
**Pourquoi `$geoNear` doit être le premier stage du pipeline :** `$geoNear` a besoin d'utiliser **directement l'index géospatial** de la collection source pour calculer efficacement les distances et trier les résultats — il ne peut opérer que sur les documents **originaux** de la collection, pas sur des documents déjà transformés par des stages précédents (qui auraient pu, par exemple, supprimer ou modifier le champ de position, rendant l'index inutilisable pour ce stage). C'est une contrainte technique similaire à celle de `$match` avec un index classique (Jour 2, règle ESR) : pour bénéficier d'un index, l'opérateur qui l'exploite doit être placé là où l'index est encore directement applicable — en tête de pipeline, avant toute transformation.
 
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
 ### B5 — Diagnostic
 
**Q31.**
 
**(a) Avant tout index :**
```javascript
db.trips.find({ "start station id": 476 }).explain("executionStats")
```
 
| Métrique | Valeur |
|---|---|
| stage | COLLSCAN |
| totalDocsExamined | 10000 |
| nReturned | 36 |
 
**(b) Après création de l'index :**
```javascript
db.trips.createIndex({ "start station id": 1 })
```
```javascript
db.trips.find({ "start station id": 476 }).explain("executionStats")
```
 
| Métrique | Valeur |
|---|---|
| stage | FETCH → IXSCAN |
| totalKeysExamined | 36 |
| totalDocsExamined | 36 |
| nReturned | 36 |
 
**(c) Calcul des ratios :**
```
Avant : 10000 / 36 ≈ 277,8
Après : 36 / 36 = 1
```
 
**Valeur idéalement visée :** **1** — chaque document examiné correspond exactement à un document retourné, aucun travail "gâché". C'est exactement ce qu'on obtient après l'index.
 
**Pourquoi ne l'atteint-on presque jamais sans projection ?** Le ratio de **1** mesuré ici concerne `totalDocsExamined`/`nReturned`, atteint grâce à l'index qui permet de **localiser directement** les documents pertinents sans en examiner d'autres. Mais ce ratio parfait sur le **nombre de documents** ne dit rien du **volume de données réellement transféré** : sans projection, chaque document retourné inclut **tous ses champs**, même ceux dont l'application n'a pas besoin — un gaspillage de bande passante et de mémoire qui n'apparaît pas dans ce ratio simple. Une **projection** (`{ "start station id": 1, _id: 0 }`) permettrait en plus d'obtenir potentiellement une **requête couverte** (*covered query*, `PROJECTION_COVERED`), où même le `FETCH` du document complet devient inutile car l'index contient déjà toutes les données demandées — un niveau d'optimisation supplémentaire que ce test simple n'exploite pas encore.
 
**Q32.**
 
```javascript
db.setProfilingLevel(1, { slowms: 0 })
```
 
```javascript
db.trips.find({ "end station name": "W 52 St & 9 Ave" }).toArray()
db.trips.aggregate([{ $group: { _id: "$usertype", n: { $sum: 1 } } }]).toArray()
```
 
```javascript
db.setProfilingLevel(0)
```
 
```javascript
db.system.profile.find({}, { op: 1, ns: 1, millis: 1, planSummary: 1, _id: 0 }).sort({ ts: 1 })
```
```javascript
[
  { op: 'query', ns: 'citibike.trips', millis: 6, planSummary: 'COLLSCAN' },
  { op: 'command', ns: 'citibike.trips', millis: 31, planSummary: 'COLLSCAN' }
]
```
 
**Combien d'entrées ?** **2 entrées** — une par opération exécutée pendant la fenêtre de profiling (le `find` et l'`aggregate`).
 
**Que vaut `planSummary`, et qu'est-ce que cela apprend ?** `planSummary: 'COLLSCAN'` pour les **deux** opérations — ni le `find` sur `"end station name"` (champ non indexé), ni l'agrégation `$group` sur `usertype` (champ non indexé non plus) n'ont pu bénéficier d'un index, forçant un parcours complet de la collection dans les deux cas. Le profiler révèle ainsi, de façon **passive et rétrospective**, exactement les mêmes informations qu'un `explain()` aurait données **prospectivement** sur ces mêmes requêtes — mais l'avantage du profiler est de capturer **automatiquement** toutes les opérations réellement exécutées en production, sans qu'il faille deviner à l'avance quelles requêtes analyser.
 
**Q33.**
 
**Les trois niveaux de profiling :**
- **Niveau 0** : profiler désactivé (aucune capture).
- **Niveau 1** : capture uniquement les opérations dépassant un seuil `slowms` (défaut 100 ms).
- **Niveau 2** : capture **toutes** les opérations, sans exception.
**Niveau recommandé en production, et `slowms` :** **Niveau 1**, avec un `slowms` ajusté au contexte métier (typiquement 100-200 ms pour une application transactionnelle classique ; potentiellement abaissé à 50 ms pour détecter proactivement des dégradations sur une base très sollicitée). Le niveau 0 ne donnerait aucune visibilité, et le niveau 2 génère un volume de données ingérable pour un usage permanent.
 
**Deux risques du niveau 2 sur une base chargée :**
1. **Surcharge de performance** : chaque opération, même triviale, doit être journalisée — un coût CPU/IO cumulé non négligeable à très fort débit.
2. **Saturation rapide de `system.profile`** : cette collection étant capped (taille fixe), un volume d'écriture massif (niveau 2) écrase très rapidement les entrées les plus anciennes, réduisant la fenêtre d'historique exploitable à quelques minutes seulement sur une base très active.
**Conséquence de `system.profile` étant capped** (`db.system.profile.stats().capped` → `true`) : comme toute collection capped, son comportement est **circulaire** — une fois pleine, les entrées les plus anciennes sont automatiquement écrasées, sans intervention manuelle. Cela garantit un espace disque borné, mais implique qu'aucun historique de profiling n'est garanti sur le long terme sans export régulier vers un système de stockage externe.
 
**Q34.**
 
```javascript
db.system.profile.find({
  "planSummary": "COLLSCAN",
  "millis": { $gt: 100 }
}, { op: 1, ns: 1, millis: 1, planSummary: 1, ts: 1, _id: 0 }).sort({ millis: -1 })
```
 
Cette requête isole précisément les opérations **les plus problématiques** : celles qui à la fois **n'utilisent aucun index** (`COLLSCAN`) **et** dépassent un seuil de durée significatif (ici `N = 100` ms, à ajuster selon le contexte). C'est exactement le type de requête qu'on placerait dans un tableau de bord de production pour repérer en un coup d'œil les candidates prioritaires à l'optimisation (création d'index manquant, réécriture de requête) — combiner les deux critères (pas d'index + lenteur) évite de se noyer dans des `COLLSCAN` rapides et sans impact réel sur des petites collections.
 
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

## Partie C — Réflexion
 
**R1. Le tableau de bord quotidien**
 
**Architecture proposée :** plutôt que de recalculer les agrégations complexes (top stations, répartitions, durées moyennes) à **chaque affichage** du tableau de bord, on matérialise les résultats **une fois par jour**, tôt le matin, via un job planifié qui exécute les pipelines d'agrégation (comme la Q24) et écrit leurs résultats dans des collections dérivées (`stations`, ou d'autres collections de synthèse selon les métriques voulues) grâce à **`$merge`** — permettant une mise à jour incrémentale sans tout recalculer depuis zéro à chaque fois. Ces collections dérivées sont ensuite **indexées** selon les besoins d'affichage (par exemple un index sur `departs` pour trier rapidement le tableau de bord), et le **profiler** reste actif en continu (niveau 1) pour détecter toute dérive de performance sur ces requêtes de lecture quotidiennes.
 
**Chiffrage du gain :** l'agrégation complète sur `trips` (Q23) examine **10 000 documents** (`totalDocsExamined`) à chaque exécution. La collection dérivée `stations` (Q24) n'en contient que **462**. Le rapport :
```
10000 / 462 ≈ 21,6×
```
Consulter le tableau de bord depuis `stations` plutôt que de relancer l'agrégation complète sur `trips` à chaque affichage réduit le volume de données à parcourir d'un facteur **~21,6×** — un gain d'autant plus significatif que le volume de `trips` continuerait de croître avec le temps (des millions de trajets en production), alors que le nombre de stations reste **stable et borné** (le nombre de stations physiques d'un réseau de vélos en libre-service évolue très lentement).
 
**Compromis accepté :** la fraîcheur des données. Le tableau de bord affiche des statistiques figées au moment du dernier rafraîchissement (6h du matin), pas en temps réel — un décalage de plusieurs heures est accepté en échange d'une consultation quasi instantanée tout au long de la journée. C'est un compromis raisonnable pour un usage de reporting/pilotage (pas pour une décision opérationnelle immédiate, comme savoir si un vélo est disponible maintenant à telle station).
 
**R2. La règle d'écriture des pipelines — vérifiée**
 
**Règle formulée en trois phrases, à partir des Q22 et Q23 :**
1. L'optimiseur d'agrégation peut remonter un `$match` avant un `$group` (ou tout autre stage transformateur) **uniquement** lorsque le champ filtré provient **directement et sans altération** des documents source, même si le pipeline est écrit dans un ordre différent (Q22).
2. Il **ne peut rien faire** lorsque le critère de filtre porte sur une valeur **calculée pendant** l'agrégation (comme le résultat d'un `$sum`), car cette valeur n'existe tout simplement pas avant l'exécution complète du stage qui la produit (Q23).
3. Filtrer avant de transformer, l'optimiseur s'en charge automatiquement même écrit dans le mauvais ordre ; mais filtrer sur le résultat d'une transformation ne peut être fait qu'après elle, et filtrer sur un champ **qui n'existe plus** après une transformation antérieure produit un résultat silencieusement faux, pas une erreur.
**Test du troisième cas — `$match` après un `$project` qui supprime le champ filtré :**
 
```javascript
db.trips.explain("executionStats").aggregate([
  { $project: { usertype: 0 } },
  { $match: { usertype: "Subscriber" } }
])
```
 
Résultat clé :
```javascript
'$cursor': { queryPlanner: { parsedQuery: {} }, executionStats: { nReturned: 10000 } }
'$match': { usertype: { '$eq': 'Subscriber' } }, nReturned: 0 }
```
 
**L'optimiseur remonte-t-il le `$match` cette fois ?** **Non** — `parsedQuery: {}` au niveau du `$cursor` confirme qu'aucun filtre n'a été poussé avant le `$project`. Les 10 000 documents traversent intégralement le `$project` (qui **supprime** le champ `usertype`), puis le `$match` tente de filtrer sur ce champ **désormais inexistant**.
 
**Ce que ce troisième cas apprend sur la frontière exacte de ce que l'optimiseur sait faire :** le résultat est **encore plus grave qu'un simple manque d'optimisation** — le `$match` final renvoie **`nReturned: 0`**, soit **zéro document**, silencieusement. Comme le champ `usertype` n'existe plus dans les documents à ce stade du pipeline, la comparaison `{ usertype: { $eq: "Subscriber" } }` ne matche **jamais rien** (un champ absent n'est jamais égal à une valeur non-null). Ce n'est pas une erreur signalée — la requête s'exécute sans problème et retourne un résultat vide, qui pourrait facilement passer pour "il n'y a aucun Subscriber" plutôt que pour ce que c'est réellement : une **erreur de conception du pipeline**. La frontière de l'optimiseur n'est donc pas seulement "il ne peut pas optimiser certains cas" — c'est aussi qu'**il ne protège en rien contre des pipelines syntaxiquement valides mais sémantiquement incohérents**, où l'ordre des stages peut rendre un filtre totalement inopérant sans qu'aucun signal d'alerte ne soit levé.
 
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
 