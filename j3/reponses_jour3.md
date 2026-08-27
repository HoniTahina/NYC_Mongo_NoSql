# TP Jour 3 — Réponses

## Partie 0 — Monter le Replica Set

**Q1.**

État avant initialisation du Replica Set :

```javascript
docker exec mongo1 mongosh --quiet --eval 'printjson(db.hello())'
```
```javascript
{
  isWritablePrimary: false,
  secondary: false,
  info: 'Does not have a valid replica set config',
  isreplicaset: true,
  maxBsonObjectSize: 16777216,
  ...
  ok: 1
}
```

Tentative d'écriture :

```javascript
docker exec mongo1 mongosh --quiet --eval "try { db.test.insertOne({ a: 1 }) } catch(e) { printjson(e) }"
```
```javascript
{
  errorResponse: {
    errmsg: 'not primary',
    code: 10107,
    codeName: 'NotWritablePrimary'
  },
  code: 10107,
  codeName: 'NotWritablePrimary'
}
```

| Élément | Valeur |
|---|---|
| `isWritablePrimary` | `false` |
| Champ `primary` | Absent (remplacé par le champ `info`) |
| `info` | `'Does not have a valid replica set config'` |
| `codeName` de l'erreur d'écriture | `NotWritablePrimary` (code `10107`) |

**Conclusion :** un `mongod` lancé avec `--replSet` mais non initialisé n'est **ni primary ni secondary**. `isreplicaset: true` confirme qu'il "sait" qu'il doit faire partie d'un replica set, mais l'absence de configuration valide (`rs.initiate()` jamais exécuté) l'empêche d'assumer l'un ou l'autre rôle. Il refuse toute écriture avec l'erreur `NotWritablePrimary` — un état transitoire, en attente de configuration.

**Q2.**
 
```javascript
docker exec mongo1 mongosh --quiet --eval "rs.status().members.map(m => m.name + ' ' + m.stateStr).join(' | ')"
```
```
mongo1:27017 PRIMARY | mongo2:27017 SECONDARY | mongo3:27017 SECONDARY
```
 
**Nœud élu PRIMARY :** `mongo1`
 
**Champ qui explique ce choix** (dans `init-rs.js`) : `priority`
- `mongo1` : `priority: 2`
- `mongo2` : `priority: 1`
- `mongo3` : `priority: 1`
Une priorité plus élevée augmente la probabilité qu'un membre soit élu primary lors du vote initial, et qu'il **reprenne** ce rôle après un redémarrage.

**0.4 — Chargement des données (point de contrôle P0)**
 
```powershell
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/neelabalan/mongodb-sample-dataset/main/sample_training/zips.json" -OutFile "zips.json"
(Get-Content zips.json | Measure-Object -Line).Lines
```
```
29470
```
 
```powershell
docker cp zips.json mongo1:/tmp/zips.json
docker exec mongo1 mongoimport --db census --collection zips --drop --file /tmp/zips.json
```
```
29470 document(s) imported successfully. 0 document(s) failed to import.
```
 
P0 validé : 29470 documents importés, conforme à l'attendu.
 
**Q3.**
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "print(db.zips.countDocuments({}))"
```
```
29470
```
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "print(db.zips.distinct('state').length)"
```
```
51
```
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "printjson(db.zips.aggregate([{ `$group: { _id: null, total_pop: { `$sum: '`$pop' } } }]).toArray())"
```
```javascript
[ { _id: null, total_pop: 248709873 } ]
```
 
| Métrique | Valeur |
|---|---|
| Nombre de documents | 29470 |
| États distincts | 51 |
| Population totale | 248 709 873 |
 
**Le nombre de 51 États surprend-il ?** Oui — les États-Unis comptent officiellement **50 États**. Le 51ᵉ correspond au **District of Columbia (DC)**, confirmé présent dans `db.zips.distinct('state')`. DC n'est pas un État au sens constitutionnel, mais possède ses propres codes postaux et est traité comme une entité distincte dans ce jeu de données — un cas classique où une donnée "État" au sens administratif/postal ne correspond pas exactement à la notion politique d'État.
 
**Q4.**
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "print(db.zips.distinct('zip').length)"
```
```
29467
```
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "printjson(db.zips.aggregate([{ `$group: { _id: '`$zip', n: { `$sum: 1 } } }, { `$match: { n: { `$gt: 1 } } }]).toArray())"
```
```javascript
[
  { _id: '42223', n: 2 },
  { _id: '63673', n: 2 },
  { _id: '32350', n: 2 }
]
```
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "printjson(db.zips.createIndex({ zip: 1 }, { unique: true }))"
```
```
MongoServerError: Index build failed: ... E11000 duplicate key error
collection: census.zips index: zip_1 dup key: { zip: "32350" }
```
 
**Analyse :** 29470 documents pour seulement **29467 valeurs distinctes** de `zip` — un écart de 3, exactement le nombre de codes postaux dupliqués trouvés (`42223`, `63673`, `32350`, chacun apparaissant 2 fois).
 
**Conclusion : non, `zip` ne peut pas servir de clé naturelle.** La tentative de création d'un index unique **échoue réellement** avec une erreur `E11000 duplicate key error` dès le premier doublon rencontré (`32350`). Un champ qui ressemble à une clé naturelle doit être **vérifié empiriquement** avant d'être utilisé comme tel — ici, malgré l'intuition qu'un code postal identifie un lieu unique, la réalité des données (doublons, fusions de zones postales, erreurs d'import historiques) contredit cette hypothèse.

**Q5.**
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "print(db.zips.countDocuments({ pop: 0 }))"
```
```
67
```
 
**Erreur de saisie ou réalité métier ?** C'est une **réalité métier plausible, pas systématiquement une erreur** : de nombreux codes postaux américains sont attribués à des zones sans population résidentielle — bases militaires, aéroports, zones industrielles, boîtes postales d'entreprises (ZIP codes dédiés), parcs nationaux ou zones fédérales protégées. Un code postal existe pour des raisons logistiques (distribution du courrier), pas uniquement démographiques — il est donc parfaitement cohérent qu'un ZIP code référence une zone géographique réelle avec 0 habitant permanent.
 
## Partie 1 - Partie 1 — Anatomie du Replica Set et de l'oplog
 **Q6.**
 
```powershell
docker exec mongo1 mongosh --quiet --eval "printjson(rs.conf().settings)"
```
```javascript
{
  chainingAllowed: true,
  heartbeatIntervalMillis: 2000,
  heartbeatTimeoutSecs: 10,
  electionTimeoutMillis: 10000,
  catchUpTimeoutMillis: -1,
  catchUpTakeoverDelayMillis: 30000,
  getLastErrorModes: {},
  getLastErrorDefaults: { w: 1, wtimeout: 0 },
  replicaSetId: ObjectId('6a8ebea247bb4f4e21f6eb72')
}
```
 
| Paramètre | Valeur |
|---|---|
| `electionTimeoutMillis` | 10000 ms (10 s) |
| `heartbeatIntervalMillis` | 2000 ms (2 s) |
 
**Traduction en français :** un secondary déclare le primary mort au bout de **10 secondes** sans réponse, alors qu'il l'interroge (heartbeat) toutes les **2 secondes**.
 
*(Ces deux valeurs seront confrontées à un chronomètre réel en Q21, puis modifiées en R3.)*
 
**Q7.**
 
```powershell
docker exec mongo1 mongosh --quiet --eval "printjson(rs.status().members.map(m => ({ name: m.name, stateStr: m.stateStr, health: m.health, lastHeartbeat: m.lastHeartbeat })))"
```
```javascript
[
  {
    name: 'mongo1:27017',
    stateStr: 'PRIMARY',
    health: 1,
    lastHeartbeat: undefined
  },
  {
    name: 'mongo2:27017',
    stateStr: 'SECONDARY',
    health: 1,
    lastHeartbeat: ISODate('2026-08-26T12:26:59.623Z')
  },
  {
    name: 'mongo3:27017',
    stateStr: 'SECONDARY',
    health: 1,
    lastHeartbeat: ISODate('2026-08-26T12:26:59.605Z')
  }
]
```
 
**Remarque sur `lastHeartbeat: undefined` pour mongo1 :** ce n'est pas une anomalie — la commande est exécutée **depuis mongo1 lui-même**, qui est le nœud courant dans `rs.status()`. Un nœud n'envoie pas de heartbeat à lui-même, donc ce champ n'a pas de sens pour sa propre entrée ; il est en revanche correctement renseigné pour les deux autres membres, qu'il interroge activement.
 
**Champ qui indiquerait, en production, qu'un nœud est injoignable :** `health` — sa valeur passe de `1` (sain) à `0` dès que le nœud ne répond plus aux heartbeats. `lastHeartbeat` est complémentaire : même si `health` reste à `1` transitoirement, un `lastHeartbeat` qui cesse de se rafraîchir (horodatage de plus en plus ancien par rapport à l'heure actuelle) est un signal d'alerte précoce qu'un nœud commence à avoir des problèmes de connectivité, avant même que `health` ne bascule à `0`.

## 1.2 — L'oplog
 
**Q8.**
 
Ligne `command:` de `docker-compose.rs.yml` :
```yaml
"--oplogSize", "128"
```
 
**Taille maximale de l'oplog :** **128 Mo**, fixée explicitement par `--oplogSize 128`.
 
**Pourquoi cette valeur précise :** c'est un choix volontairement **petit** à des fins pédagogiques. Par défaut, MongoDB calcule automatiquement la taille de l'oplog (généralement environ 5 % de l'espace disque disponible), ce qui donnerait plusieurs Go sur une machine réelle — beaucoup trop grand pour observer en TP le comportement circulaire de l'oplog (écrasement des entrées les plus anciennes) sans devoir générer un volume d'écritures irréaliste.
 
**Que se passerait-il sans cette option :** MongoDB calculerait une taille par défaut automatiquement à partir de l'espace disque disponible du conteneur, probablement bien plus grande que 128 Mo — rendant beaucoup plus difficile (ou trop long) d'observer la saturation de l'oplog dans le cadre du TP.

**Q9.**
 
```powershell
docker exec mongo1 mongosh --quiet --eval "print(db.getSiblingDB('local').oplog.rs.countDocuments({ op: 'i', ns: 'census.zips' }))"
```
```
29470
```
 
**Comparaison :** ce nombre est **exactement égal** au nombre de documents importés (29470).
 
**Ce que démontre cette égalité sur la granularité de la réplication :** même si `mongoimport` envoie physiquement les documents au serveur par **lots** de plusieurs milliers (pour l'efficacité réseau), l'oplog contient **une entrée par opération unitaire**, pas une entrée par lot. Chaque insertion individuelle de document génère sa propre entrée `op: "i"` dans l'oplog. C'est indispensable au bon fonctionnement de la réplication : un secondary doit pouvoir rejouer l'oplog document par document, sans dépendre de la façon dont les écritures ont été regroupées côté client au moment de l'envoi.
 
**Q10.**
 
```powershell
docker exec mongo1 mongosh --quiet --eval "printjson(db.getSiblingDB('local').oplog.rs.findOne({ op: 'i', ns: 'census.zips' }))"
```
```javascript
{
  op: 'i',
  ns: 'census.zips',
  o: {
    _id: ObjectId('5c8eccc1caa187d17ca6ed17'),
    city: 'BESSEMER',
    zip: '35020',
    loc: { y: 33.409002, x: 86.947547 },
    pop: 40549,
    state: 'AL'
  },
  o2: { _id: ObjectId('5c8eccc1caa187d17ca6ed17') },
  ts: Timestamp({ t: 1787740550, i: 2 }),
  wall: ISODate('2026-08-26T10:35:50.679Z'),
  ...
}
```
 
| Champ | Rôle |
|---|---|
| `op` | Type d'opération : `'i'` = insertion |
| `ns` | Namespace concerné : `census.zips` (base.collection) |
| `o` | Le document **complet** qui a été inséré |
| `ts` | Timestamp interne MongoDB (horloge logique du replica set, utilisée pour l'ordre des opérations) |
| `wall` | Horodatage "mur" (horloge murale classique, lisible) du moment de l'écriture |
 
**Pourquoi le contenu de `o` rend l'opération idempotente :** pour une insertion, `o` contient le **document complet à insérer**, `_id` inclus. Rejouer cette même opération une deuxième fois donne exactement le même résultat que la première fois : soit le document avec cet `_id` n'existe pas encore et il est créé, soit il existe déjà (rejeu accidentel) et MongoDB refuse le doublon sur la clé primaire (`_id` est unique par défaut) sans corrompre l'état de la collection. Rejouer 1 fois ou 10 fois la même entrée produit **le même état final** — c'est la définition même de l'idempotence, essentielle pour que la resynchronisation d'un secondary reste sûre même en cas de rejeu partiel ou de doublons accidentels dans le flux d'oplog.
 
**Q11.**
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "printjson(db.zips.updateMany({ state: 'TX' }, { `$inc: { pop: 1 } }))"
```
```javascript
{
  acknowledged: true,
  matchedCount: 1676,
  modifiedCount: 1676,
  upsertedCount: 0
}
```
 
```powershell
docker exec mongo1 mongosh --quiet --eval "printjson(db.getSiblingDB('local').oplog.rs.findOne({ op: 'u', ns: 'census.zips' }))"
```
```javascript
{
  op: 'u',
  ns: 'census.zips',
  o: {
    '$v': 2,
    diff: { u: { pop: 37700 } }
  },
  o2: { _id: ObjectId('5c8eccc1caa187d17ca74cf7') },
  ts: Timestamp({ t: 1787749606, i: 1 }),
  wall: ISODate('2026-08-26T13:06:46.274Z')
}
```
 
**Trouve-t-on un `$inc` dans le champ `o` ?** Non, absolument pas.
 
**Ce qu'on trouve à la place :** un `diff` avec `u: { pop: 37700 }` — c'est-à-dire la **valeur finale déjà calculée** (37700, pas "+1"), pas l'opérateur `$inc` original ni une valeur relative.
 
**Pourquoi MongoDB procède ainsi :** l'oplog ne stocke jamais un opérateur relatif comme `$inc`, `$push` ou `$mul` tel quel — il enregistre le **résultat déterministe** de l'opération (ici, la nouvelle valeur absolue du champ `pop`). C'est directement lié à l'idempotence vue en Q10 : si l'oplog stockait littéralement `$inc: { pop: 1 }`, **rejouer cette entrée deux fois** incrémenterait le compteur deux fois (37699 → 37700 → 37701), ce qui casserait l'idempotence et rendrait la resynchronisation dangereuse en cas de rejeu accidentel. En stockant la valeur finale (`pop: 37700`) plutôt que l'opération relative, rejouer l'entrée 1 fois ou 10 fois donne toujours **exactement le même résultat** : `pop = 37700`. MongoDB traduit donc systématiquement les opérateurs relatifs en une écriture absolue équivalente avant de les journaliser dans l'oplog.
 
**Q12.**
 
```powershell
docker exec mongo1 mongosh --quiet --eval "const l = db.getSiblingDB('local'); print('maxSize:', l.oplog.rs.stats().maxSize); print('size:', l.oplog.rs.stats().size); print('count:', l.oplog.rs.countDocuments({}))"
```
```
maxSize: 134217728
size: 12144042
count: 32214
```
 
**(a) Taille moyenne d'une opération :**
```
size / count = 12144042 / 32214 ≈ 377 octets/opération
```
 
**(b) Nombre d'opérations mémorisables dans l'oplog de 128 Mo :**
```
maxSize / taille_moyenne = 134217728 / 377 ≈ 356015 opérations
```
 
**(c) Fenêtre de réplication à 300 écritures/seconde :**
```
356015 / 300 ≈ 1186,7 secondes ≈ 19,78 minutes ≈ 0,33 heure
```
 
**Un secondary tombé vendredi 18h peut-il rattraper lundi 9h ?** Non, absolument pas. La fenêtre de réplication n'est que d'environ **20 minutes** avant que l'oplog ne commence à écraser ses entrées les plus anciennes (comportement circulaire d'une collection capped). Un week-end complet (63 heures entre vendredi 18h et lundi 9h) dépasse très largement cette fenêtre — l'oplog aura tourné en boucle des centaines de fois avant le retour du secondary.
 
**Que se passe-t-il sinon :** le secondary ne peut plus rattraper son retard par simple relecture de l'oplog (les opérations manquantes ont été écrasées depuis longtemps). MongoDB détecte cette situation et bascule le secondary vers une **resynchronisation complète (initial sync)** : il doit retélécharger l'intégralité des données depuis un autre membre du set, une opération beaucoup plus lourde, longue, et consommatrice de bande passante qu'un simple rattrapage incrémental via l'oplog.

## Partie 2 - Lire et écrire dans un Replica Set
**Q13.**
 
```powershell
docker exec mongo2 mongosh --quiet census --eval "print(db.zips.countDocuments({}))"
```
```
29470
```
 
**Obtient-on les données ?** Oui, directement, sans aucune configuration préalable — la lecture réussit du premier coup sur ce secondary.
 
**Pourquoi `rs.secondaryOk()` n'est plus nécessaire :** dans les anciennes versions de MongoDB, se connecter directement à un secondary et tenter une lecture provoquait une erreur par défaut, car le driver/shell supposait qu'on voulait lire depuis un primary. Il fallait explicitement autoriser la lecture sur un secondary avec `rs.secondaryOk()` (autrefois nommé `rs.slaveOk()`).
 
Dans les versions modernes de mongosh, lorsqu'on se **connecte directement** à un membre secondary (plutôt que via l'URI complète du replica set), mongosh détecte automatiquement ce contexte et positionne implicitement le `readPreference` sur une valeur qui autorise la lecture locale sur ce nœud — l'équivalent de ce que faisait manuellement `rs.secondaryOk()` auparavant. Le comportement par défaut a été rendu plus permissif pour une connexion directe explicite à un secondary, rendant la commande manuelle obsolète dans ce cas de figure précis.
 
**Q14.**
 
```powershell
docker exec mongo2 mongosh --quiet census --eval "try { db.zips.insertOne({ test: 1 }) } catch(e) { printjson(e) }"
```
```javascript
{
  errorResponse: {
    errmsg: 'not primary',
    code: 10107,
    codeName: 'NotWritablePrimary'
  },
  code: 10107,
  codeName: 'NotWritablePrimary'
}
```
 
**`codeName` :** `NotWritablePrimary` (code `10107`) — le même code qu'en Q1.
 
**Pourquoi MongoDB refuse l'écriture alors qu'il a laissé lire :** MongoDB applique une règle stricte et non négociable de la réplication : **toutes les écritures doivent obligatoirement passer par le primary**, jamais par un secondary. Un secondary n'est qu'une **copie en lecture seule**, synchronisée de façon asynchrone via l'oplog — s'il acceptait des écritures locales, ces écritures ne seraient jamais propagées vers le reste du set et créeraient une divergence de données entre les membres (rompant la cohérence même du replica set). Autoriser la lecture reste possible car cela ne modifie pas l'état partagé du cluster, contrairement à l'écriture.
 
**Q15.**
 
**Avant l'insertion :**
```powershell
docker exec mongo1 mongosh --quiet --eval "rs.printSecondaryReplicationInfo()"
```
```
source: mongo2:27017
{ syncedTo: 'Wed Aug 26 2026 13:15:44 GMT+0000', replLag: '0 secs (0 hrs) behind the primary ' }
---
source: mongo3:27017
{ syncedTo: 'Wed Aug 26 2026 13:15:44 GMT+0000', replLag: '0 secs (0 hrs) behind the primary ' }
```
 
**Insertion de 1000 documents :**
```powershell
docker exec mongo1 mongosh --quiet census --eval "for (let i = 0; i < 1000; i++) { db.charge.insertOne({ n: i }) }"
```
 
**Après l'insertion :**
```powershell
docker exec mongo1 mongosh --quiet --eval "rs.printSecondaryReplicationInfo()"
```
```
source: mongo2:27017
{ syncedTo: 'Wed Aug 26 2026 13:17:48 GMT+0000', replLag: '0 secs (0 hrs) behind the primary ' }
---
source: mongo3:27017
{ syncedTo: 'Wed Aug 26 2026 13:17:48 GMT+0000', replLag: '0 secs (0 hrs) behind the primary ' }
```
 
**Le retard bouge-t-il ?** Non, il reste mesuré à `0 secs` avant comme après l'insertion des 1000 documents.
 
**Conclusion sur le caractère asynchrone de la réplication :** l'absence de retard mesurable ici ne contredit pas le caractère **asynchrone** de la réplication — elle illustre plutôt que, sur un environnement local (3 conteneurs sur la même machine, réseau interne à très faible latence, volume de seulement 1000 petits documents), la propagation de l'oplog vers les secondaries est si rapide qu'aucun délai n'est perceptible à la granularité de la seconde utilisée par `printSecondaryReplicationInfo()`. La réplication reste fondamentalement asynchrone dans son **mécanisme** (le primary ne bloque pas en attendant que les secondaries confirment avant de répondre au client en `w:1`, cf. Partie 4) — elle est simplement **si rapide en pratique ici** que le décalage temporel entre écriture sur le primary et réplication sur les secondaries est indétectable à cette échelle. Sur une infrastructure de production distribuée géographiquement (secondaries dans d'autres datacenters/régions), ce même mécanisme afficherait un retard mesurable, potentiellement de plusieurs dizaines à centaines de millisecondes.

**Q16.**
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "db.getMongo().setReadPref('primary'); print(db.zips.countDocuments({ state: 'NY' }))"
```
```
1596
```
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "db.getMongo().setReadPref('secondary'); print(db.zips.countDocuments({ state: 'NY' }))"
```
```
1596
```
 
**Le résultat est-il identique ?** Oui, `1596` dans les deux cas — cohérent avec la Q15, où le retard de réplication mesuré était nul : les secondaries sont parfaitement synchronisés à cet instant, donc lire l'un ou l'autre nœud donne le même résultat ici.
 
**Cas métier où lire sur un secondary est acceptable :** un tableau de bord analytique ou un rapport statistique global (ex : "population totale par État"), consulté périodiquement, où une fraîcheur à quelques centaines de millisecondes ou quelques secondes près n'a aucun impact métier. Lire sur un secondary permet de **décharger le primary** de cette charge de lecture non critique, en particulier utile en production sous forte charge d'écriture.
 
**Cas métier où c'est dangereux (données stale) :** un système de réservation ou d'inventaire en temps réel (ex : vérifier le stock disponible juste avant de valider un achat). Si l'écriture de décrémentation du stock vient d'avoir lieu sur le primary mais n'a pas encore été répliquée sur le secondary interrogé, l'utilisateur pourrait voir un stock disponible qui n'existe déjà plus, menant à une survente. Ici, la fraîcheur des données (lire uniquement sur le primary, ou avec `readConcern: majority`) est indispensable pour éviter une incohérence métier visible et coûteuse.

## Partie 3 - Failover : provoquer la panne et la chronométrer
**Q17. Panne propre (arrêt maîtrisé)**
 
```powershell
docker stop mongo1
```
 
Chronométrage manuel au moment de la validation de la commande : le changement de primary apparaît à **t ≈ 0,73 seconde**.
 
**Délai mesuré : environ 0,73 seconde** entre l'arrêt de mongo1 et l'élection de mongo2 comme nouveau primary.
 
**Nœud élu :** `mongo2:27017`
 
*(Valeur à reporter dans `failover.md`, ligne "Arrêt propre / docker stop".)*
 
**Q18.**
 
```powershell
docker exec mongo2 mongosh --quiet --eval "printjson(rs.status().members.map(m => ({ name: m.name, stateStr: m.stateStr, health: m.health })))"
```
```javascript
[
  { name: 'mongo1:27017', stateStr: '(not reachable/healthy)', health: 0 },
  { name: 'mongo2:27017', stateStr: 'PRIMARY', health: 1 },
  { name: 'mongo3:27017', stateStr: 'SECONDARY', health: 1 }
]
```
 
**`stateStr` et `health` de mongo1 pendant/après la bascule :** `stateStr: '(not reachable/healthy)'`, `health: 0`. Le nœud arrêté n'est plus dans un état nommé classique (PRIMARY/SECONDARY) — les autres membres le considèrent explicitement comme injoignable, avec un indicateur de santé à 0, exactement le signal évoqué en Q7 pour détecter un nœud en panne en production

## 3.3 — Retour du nœud et reprise de rôle
 
**Q19.**
 
```powershell
docker start mongo1
docker exec mongo1 mongosh --quiet --eval "print(rs.status().myState)"
```
```
2
```
 
**État immédiat au retour :** `myState: 2` = **SECONDARY**. mongo1 ne redevient pas primary instantanément — il rejoint d'abord le set en tant que secondary, se resynchronise (via l'oplog, cf. Q9-Q11), puis seulement ensuite déclenche une nouvelle élection.
 
**Redevient-il PRIMARY ? Au bout de combien de temps ?** Oui — chronométré manuellement à **environ 13,19 secondes** après le `docker start mongo1`.
 
**Mécanisme (priority takeover) :** rappelé en Q2 et visible dans `rs.conf().members[0].priority`, mongo1 a une priorité de **2**, supérieure à celle de mongo2 et mongo3 (priorité **1** chacun). Lorsqu'un membre à priorité plus élevée que le primary actuel rejoint le set (ou redevient joignable) et qu'il est suffisamment à jour dans sa réplication, MongoDB déclenche automatiquement une nouvelle élection pour lui redonner le rôle de primary — c'est le **priority takeover**. C'est un mécanisme distinct d'une élection classique déclenchée par une panne : ici, le cluster fonctionne normalement (mongo2 est un primary parfaitement valide), mais la configuration favorise explicitement le retour de mongo1 au pouvoir.
 
**Nombre total de bascules depuis le `docker stop` initial :** 2 bascules — (1) mongo1 → mongo2 lors du `docker stop` (Q17), puis (2) mongo2 → mongo1 lors du priority takeover après le `docker start` (Q19).
 
**En quoi est-ce un argument contre les priorités asymétriques en production :** chaque bascule de primary, même "propre" et volontaire comme ce priority takeover, provoque une **brève interruption d'écriture** le temps de la nouvelle élection (les clients doivent redécouvrir le nouveau primary), et peut interrompre des opérations en cours. Avec des priorités asymétriques, un nœud qui redémarre après une simple maintenance planifiée (mise à jour, redémarrage système) déclenche **automatiquement** une seconde bascule évitable, doublant l'impact opérationnel d'un seul incident. Une configuration à priorités égales (ou sans priorité définie explicitement) éviterait ce retour automatique et laisserait le primary en poste (mongo2 ici) tant qu'il fonctionne correctement, minimisant le nombre total de bascules et donc l'impact cumulé sur la disponibilité.
 
**Q20.**
 
```powershell
docker stop mongo1
```
*(bascule vers mongo2, confirmée via watch_primary.py)*
 
```powershell
docker exec mongo2 mongosh --quiet census --eval "db.pendant_absence.insertMany([{n:1},{n:2},{n:3}])"
```
*(3 documents insérés sur mongo2, le nouveau primary, pendant l'absence de mongo1)*
 
```powershell
docker start mongo1
```
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "print(db.pendant_absence.countDocuments({}))"
```
```
3
```
 
**mongo1 récupère-t-il les écritures faites pendant son absence ?** Oui, confirmé : les **3 documents** insérés sur mongo2 pendant que mongo1 était arrêté sont bien présents sur mongo1 une fois celui-ci redémarré et resynchronisé.
 
**Mécanisme utilisé:** l'**oplog**. À son retour, mongo1 rejoint le set en tant que secondary (`myState: 2`, cf. Q19) et **rejoue** les opérations qu'il a manquées depuis son dernier point de synchronisation connu, en lisant l'oplog du primary actuel (mongo2). Comme l'oplog contient une entrée par opération unitaire (Q9) sous une forme idempotente (Q10-Q11), ce rattrapage est fiable même si mongo1 a raté plusieurs opérations d'affilée — il les rejoue simplement dans l'ordre depuis le point où il s'était arrêté, jusqu'à rattraper l'état courant du primary.

## 3.4 — Panne brutale
 
**Q21. La question centrale de la journée**
 
```powershell
docker kill mongo1
```
 
Sortie de `watch_primary.py` (relancé juste avant le kill) :
```
[t=   0.00s] Changement de primary : None -> mongo1:27017
[t=   0.94s] Changement de primary : mongo1:27017 -> None
[t=  10.83s] Changement de primary : None -> mongo3:27017
```
 
**Délai mesuré (panne brutale) : environ 10,83 secondes** entre le `docker kill mongo1` et l'élection du nouveau primary.
 
**Nœud élu : mongo3** (et non mongo2 cette fois — les deux secondaries restants sont éligibles, l'élection retient celui qui remporte le vote majoritaire à cet instant).
 
**Comparaison des deux délais :**
 
| Scénario | Délai mesuré |
|---|---|
| Arrêt propre (Q17, `docker stop`) | ≈ 0,73 s |
| Panne brutale (Q21, `docker kill`) | ≈ 10,83 s |
 
**Rapport :** 10,83 / 0,73 ≈ **14,8×** plus lent pour la panne brutale.
 
**Relation avec `electionTimeoutMillis` (10000 ms, Q6) :** le délai mesuré (10,83 s) est **très proche, et légèrement supérieur**, à la valeur exacte d'`electionTimeoutMillis` = 10 secondes. Ce n'est pas une coïncidence : c'est **exactement le mécanisme attendu**.
 
**Explication de l'écart avec Q17 (pourquoi le stop est quasi instantané et le kill ne l'est pas) :** avec un `docker stop` (SIGTERM), mongod a le temps d'exécuter une procédure d'arrêt propre : il **prévient activement** les autres membres du set de son départ imminent avant de s'éteindre, déclenchant une élection immédiate sans attendre un timeout. Avec `docker kill` (SIGKILL), le processus est tué **instantanément, sans aucun préavis** — comme une coupure de courant brutale. Les autres membres n'ont aucune notification explicite ; ils ne peuvent détecter la panne qu'en **constatant l'absence de heartbeat** pendant la durée d'`electionTimeoutMillis` (10 secondes par défaut). Le compte à rebours démarre au dernier heartbeat reçu avec succès (envoyé toutes les `heartbeatIntervalMillis` = 2 secondes, Q6) — une fois ce délai de 10 secondes écoulé sans réponse, le secondary déclare officiellement le primary mort et déclenche une élection, qui prend elle-même un temps supplémentaire (~0,83 s ici, cohérent avec un vote rapide sur un cluster local à faible latence). C'est cette somme (10 s de détection + temps d'élection propre) qui explique que le délai mesuré soit **légèrement supérieur** à `electionTimeoutMillis`, jamais strictement égal ni inférieur.
 
 **Q22. Synthèse**
 
*(Tableau complet dans `failover.md`.)*
 
| Scénario | Commande | Délai mesuré | Nœud élu |
|---|---|---|---|
| Arrêt propre | `docker stop mongo1` | ≈ 0,73 s | mongo2 |
| Panne brutale | `docker kill mongo1` | ≈ 10,83 s | mongo3 |
| Retour du nœud | `docker start mongo1` | ≈ 13,19 s (secondary) puis ≈ 7-8 s (priority takeover) | mongo1 reprend PRIMARY |
 
**Commentaire pour la DSI (SLA 99,9 % = 43 min/mois) :** le facteur **14,8×** entre arrêt propre et panne brutale est directement piloté par `electionTimeoutMillis`. Une panne brutale isolée (~11 s) ne consomme qu'environ 0,4 % du budget mensuel de 43 minutes — largement soutenable pour un incident occasionnel. Le vrai risque pour le SLA n'est pas la durée d'une bascule individuelle, mais la **fréquence** des pannes brutales (une possible panne unique de 11 s ne casse rien ; des dizaines de pannes cumulées dans le mois pourraient épuiser le budget) et les **priorités asymétriques**, qui multiplient artificiellement le nombre de bascules (cf. Q19) pour des raisons de configuration plutôt que de vraies pannes.
 
**Q23. Le quorum**
 
```powershell
docker stop mongo2 mongo3
```
 
**Relevé immédiat et relevé à +15 secondes (identiques) :**
```powershell
docker exec mongo1 mongosh --quiet --eval "print(db.hello().isWritablePrimary, rs.status().myState)"
```
```
false 2
```
*(même résultat aux deux instants : `isWritablePrimary: false`, `myState: 2` = SECONDARY)*
 
**(a) Les deux relevés diffèrent-ils ?** Non, ils sont **identiques** dans ce test : `false 2` immédiatement après l'arrêt des 2 nœuds, et toujours `false 2` quinze secondes plus tard. **Rien ne se passe entre les deux relevés** — mongo1 reste bloqué en SECONDARY sans jamais parvenir à devenir primary, aussi longtemps qu'il reste seul (minorité). Il n'y a pas d'élection en cours qui aboutirait après un délai : sans majorité disponible, aucune élection ne peut réussir, quel que soit le temps écoulé.
 
**(b) Le nœud survivant peut-il encore écrire ? Lire ?**
 
Test d'écriture :
```powershell
docker exec mongo1 mongosh --quiet census --eval "try { db.zips.insertOne({test:1}) } catch(e) { printjson(e) }"
```
```javascript
{
  errorResponse: { errmsg: 'not primary', code: 10107, codeName: 'NotWritablePrimary' },
  code: 10107,
  codeName: 'NotWritablePrimary'
}
```
 
Test de lecture :
```powershell
docker exec mongo1 mongosh --quiet census --eval "print(db.zips.countDocuments({}))"
```
```
29470
```
 
**Écriture : refusée** (`NotWritablePrimary`, code `10107`). **Lecture : toujours possible** (29470 documents retournés normalement).
 
**(c) Explication avec le mot « majorité » :**
 
Un Replica Set de **3 nœuds** nécessite une **majorité stricte** pour élire ou maintenir un primary, soit **2 voix sur 3** (⌊3/2⌋ + 1 = 2). En arrêtant 2 nœuds sur 3, il ne reste qu'**1 seule voix** disponible (mongo1) — insuffisant pour atteindre la majorité de 2. mongo1 ne peut donc ni rester primary (s'il l'était), ni le redevenir : il bascule ou reste bloqué en SECONDARY, refusant toute écriture par sécurité, pour éviter tout risque de **split-brain** (deux primaries actifs simultanément écrivant des données divergentes).
 
Un Replica Set de **3 nœuds tolère 1 panne** (il reste 2 nœuds sur 3, soit exactement la majorité requise) **mais pas 2 pannes** (il ne resterait qu'1 nœud, sous la majorité de 2).
 
**Pourquoi un set de 4 nœuds ne tolère pas mieux qu'un set de 3 :** avec 4 nœuds, la majorité requise est de **3 voix sur 4** (⌊4/2⌋ + 1 = 3). Une panne de 2 nœuds sur 4 laisse exactement **2 nœuds survivants** — insuffisant pour atteindre 3, donc le set de 4 nœuds tolère lui aussi **seulement 1 panne** avant de perdre le quorum, exactement comme un set de 3. Ajouter un 4ᵉ nœud n'améliore donc **pas** la tolérance aux pannes (toujours 1 panne tolérée), tout en ajoutant un risque de **split-brain avec 2 groupes de 2 nœuds égaux** en cas de partition réseau (ni l'un ni l'autre groupe n'atteint la majorité) — c'est précisément pourquoi le cours recommande des nombres **impairs** de membres (3, 5, 7).
 
 ## Partie 4 — Write Concern & Read Concern
 
**Remise en marche des 3 nœuds :**
```powershell
docker start mongo1 mongo2 mongo3
```
```javascript
[
  { name: 'mongo1:27017', stateStr: 'PRIMARY' },
  { name: 'mongo2:27017', stateStr: 'SECONDARY' },
  { name: 'mongo3:27017', stateStr: 'SECONDARY' }
]
```
 
**Q24.**
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "printjson(db.demo.insertOne({ a: 1 }, { writeConcern: { w: 1 } }))"
```
```javascript
{ acknowledged: true, insertedId: ObjectId('6a8effcb5553427281d805db') }
```
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "printjson(db.demo.insertOne({ b: 1 }, { writeConcern: { w: 'majority' } }))"
```
```javascript
{ acknowledged: true, insertedId: ObjectId('6a8effcccd35ed25e4d805db') }
```
 
**Les deux réussissent — quelle est la différence de garantie ?**
 
- **`w: 1`** : l'écriture est confirmée dès que **seul le primary** l'a appliquée dans sa mémoire, **avant** toute propagation vers les secondaries. C'est la confirmation la plus rapide, mais la plus fragile : si le primary tombe **immédiatement après** avoir renvoyé l'accusé de réception au client, mais **avant** d'avoir répliqué cette écriture vers au moins un secondary, l'écriture peut être **perdue** définitivement lors du failover suivant (un nouveau primary sera élu parmi les secondaries, qui n'auront jamais reçu cette donnée).
- **`w: "majority"`** : l'écriture n'est confirmée que lorsque la **majorité des membres votants** (2 sur 3 ici) l'ont appliquée. Cette garantie est bien plus forte : une fois confirmée, l'écriture est **certaine de survivre** à un failover, puisqu'elle est présente sur au moins 2 des 3 nœuds — et toute nouvelle élection ne peut retenir comme primary qu'un nœud à jour par rapport à cette majorité ("l'oplog le plus à jour" est un critère d'élection).
**Dans quel scénario précis de la Partie 3 le `w:1` aurait-il pu perdre l'écriture ?** Le scénario de la **Q21 (panne brutale, `docker kill mongo1`)** est exactement ce cas de figure : si une écriture avait été confirmée en `w:1` sur mongo1 juste avant le `kill`, sans avoir eu le temps d'être répliquée vers mongo2 ou mongo3 (la réplication est asynchrone, même si très rapide ici), cette écriture aurait été **définitivement perdue** au moment où mongo3 a été élu nouveau primary à sa place — mongo3 n'ayant jamais reçu cette donnée.

**Q25.**
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "const t0 = Date.now(); try { db.demo.insertOne({ a: 1 }, { writeConcern: { w: 4, wtimeout: 3000 } }) } catch(e) { print('temps:', Date.now()-t0, 'ms'); printjson(e) }"
```
```
temps: 24 ms
```
```javascript
{
  code: 100,
  codeName: 'UnsatisfiableWriteConcern',
  errmsg: 'Not enough data-bearing nodes',
  errInfo: {
    writeConcern: { w: 4, wtimeout: 3000, provenance: 'clientSupplied' }
  },
  n: 1,
  writeConcernError: {
    code: 100,
    codeName: 'UnsatisfiableWriteConcern',
    errmsg: 'Not enough data-bearing nodes'
  },
  ...
}
```
 
**`codeName` :** `UnsatisfiableWriteConcern` (code `100`)
**Message :** `Not enough data-bearing nodes`
 
**Temps mesuré : 24 ms** — quasiment instantané, très loin des 3000 ms de `wtimeout`.
 
**Pourquoi MongoDB refuse immédiatement plutôt que d'attendre les 3 secondes :** `w: 4` demande une confirmation par **4 membres porteurs de données** (data-bearing nodes), mais le replica set n'en compte que **3 au total** (mongo1, mongo2, mongo3) — aucune configuration future ni aucun délai d'attente ne pourrait jamais satisfaire cette exigence, puisque le nombre de membres du set est **connu et fixe** à l'instant de la requête. MongoDB analyse la configuration du replica set (`rs.conf()`) **avant** même de tenter l'écriture, détecte que `w: 4 > nombre total de membres = 3`, et conclut immédiatement que la condition est **structurellement impossible** à satisfaire — inutile d'attendre le `wtimeout`, qui n'a de sens que pour des conditions théoriquement atteignables mais qui prennent du temps (ex: `w: "majority"` en attendant qu'un nœud temporairement lent réponde). Le `wtimeout` protège contre une attente **trop longue** d'une condition possible ; `UnsatisfiableWriteConcern` protège contre une attente **vaine** d'une condition impossible — deux mécanismes de protection différents, déclenchés dans des circonstances distinctes.
 
**Point notable :** `n: 1` dans la réponse indique que le document **a bien été écrit** sur le primary (l'insertion elle-même a réussi) — seule la **confirmation** du write concern demandé a échoué. C'est cohérent avec le sujet de la Q26 juste après : un échec de write concern ne signifie pas que l'écriture n'a pas eu lieu.
 
**Q26. La question d'écart de la journée**
 
```powershell
docker stop mongo3
```
 
**Tentative 1 — `w: "majority"` :**
```powershell
docker exec mongo1 mongosh --quiet census --eval "try { printjson(db.demo.insertOne({ b: 1 }, { writeConcern: { w: 'majority', wtimeout: 3000 } })) } catch(e) { printjson(e) }"
```
```javascript
{ acknowledged: true, insertedId: ObjectId('6a8f025c6f4148a8bdd805db') }
```
**Résultat : réussit** — avec mongo3 arrêté, il reste mongo1 (primary) + mongo2 (secondary), soit 2 nœuds sur 3, exactement la majorité requise.
 
**Tentative 2 — `w: 3` :**
```powershell
docker exec mongo1 mongosh --quiet census --eval "try { printjson(db.demo.insertOne({ c: 1 }, { writeConcern: { w: 3, wtimeout: 3000 } })) } catch(e) { printjson(e) }"
```
```javascript
{
  code: 64,
  codeName: 'WriteConcernFailed',
  errmsg: 'waiting for replication timed out',
  errInfo: { wtimeout: true, writeConcern: { w: 3, wtimeout: 3000 } },
  n: 1,
  ...
}
```
**Résultat : échoue** en timeout après les 3000 ms — `w: 3` exige la confirmation des **3** membres, mais mongo3 étant arrêté, cette condition ne peut structurellement pas être atteinte tant qu'il reste hors ligne.
 
**(a) Laquelle passe, laquelle échoue, avec quel `codeName` ?** `w: "majority"` **passe**. `w: 3` **échoue** avec `codeName: 'WriteConcernFailed'` (code `64`), message `'waiting for replication timed out'`.
 
**(b) Comptage des documents :**
 
Avant la tentative `w: 3` (juste après le succès de `w: "majority"`) :
```
5
```
 
Après la tentative `w: 3` (celle qui a échoué en timeout) :
```powershell
docker exec mongo1 mongosh --quiet census --eval "print(db.demo.countDocuments({}))"
```
```
6
```
 
**Combien attendiez-vous si un échec signifiait « rien n'a été écrit » ?** Si l'échec de `w: 3` avait réellement empêché l'insertion, le compte serait resté à **5** après cette tentative. Or il est passé à **6** — le document `{c: 1}` **a bien été inséré** malgré l'erreur retournée au client.
 
**Écart : +1** — exactement le document que l'on croyait "en échec".
 
**(c) Explication de ce résultat contre-intuitif :**
 
Un échec de write concern **ne signifie jamais que l'écriture a été annulée ou n'a pas eu lieu**. Il signifie uniquement que MongoDB **n'a pas pu confirmer**, dans le délai imparti (`wtimeout`), que le nombre de nœuds demandé avait bien appliqué l'opération. L'écriture elle-même est appliquée sur le primary **indépendamment** du write concern demandé — le write concern ne fait que déterminer **quand et comment le client est informé** du succès, pas si l'opération a réellement lieu.
 
**Conséquence pour une application qui rejouerait l'écriture après l'erreur :** si l'application interprète naïvement l'erreur `WriteConcernFailed` comme "l'écriture a échoué, il faut la retenter", elle risque d'**insérer le même document une seconde fois** — créant un doublon, puisque la première tentative avait en réalité déjà réussi à écrire la donnée sur le primary. C'est une source classique de bugs de duplication en production : il faut distinguer explicitement un échec de write concern (donnée déjà écrite, juste pas confirmée à temps) d'un échec d'écriture véritable (ex: `NotWritablePrimary`, où rien n'a été écrit) avant de décider de rejouer une opération.

**Q27.**
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "printjson(db.demo.insertOne({ d: 1 }, { writeConcern: { w: 'majority', j: true, wtimeout: 3000 } }))"
```
```javascript
{ acknowledged: true, insertedId: ObjectId('6a8f03039ed9b9f7e6d805db') }
```
 
**Ce que garantit `j: true` en plus :** l'écriture n'est confirmée que lorsque l'opération a été **physiquement écrite dans le journal (WAL — write-ahead log) sur disque**, pas seulement appliquée en mémoire. Sans `j: true`, une écriture peut être confirmée alors qu'elle ne réside encore **que dans la RAM** du nœud (pas encore flushée sur disque), ce qui la rend vulnérable à une perte totale en cas d'extinction brutale du serveur avant l'écriture physique du journal.
 
**À quel coût :** `j: true` ajoute une **latence supplémentaire**, car il faut attendre la confirmation d'écriture disque (plus lente qu'une simple écriture mémoire), sur **chacun** des nœuds comptant pour le write concern demandé (ex: `w: "majority", j: true` attend que la majorité des nœuds aient confirmé l'écriture disque, pas seulement l'écriture mémoire).
 
**Lien avec le scénario "les 3 machines perdent le courant en même temps" :** sans `j: true`, une écriture confirmée en `w: "majority"` (sans jamais toucher le disque) pourrait être **intégralement perdue** si les nœuds qui l'avaient appliquée en mémoire s'éteignent brutalement avant tout flush disque — même si "la majorité" l'avait "confirmée" en mémoire, rien ne garantit sa survie à une coupure totale simultanée. Avec `j: true`, l'écriture n'est confirmée qu'après avoir été **physiquement gravée sur le disque** d'au moins autant de nœuds que le write concern l'exige — une coupure de courant totale ne peut alors pas effacer une donnée déjà persistée sur disque (sauf défaillance matérielle du disque lui-même). `j: true` est donc la garantie qui protège spécifiquement contre ce scénario de panne totale et simultanée, là où `w: "majority"` seul protège contre la panne d'un sous-ensemble de nœuds mais pas contre une extinction électrique généralisée avant tout flush.
 
**Q28.**
 
En reprenant l'observation de la **Q26** — le document `{c: 1}` a été **écrit localement sur le primary** malgré l'échec de son write concern `w: 3` (confirmation insuffisante) — voici ce que change `readConcern` du point de vue d'un utilisateur final :
 
Avec **`readConcern: "local"`** (le défaut), un utilisateur qui lit juste après cette écriture **verrait le document `{c: 1}`**, même si sa réplication n'a été confirmée que sur le primary (voire sur aucun autre nœud si le failover survient juste après) — l'utilisateur consulte une donnée qui pourrait **disparaître** lors d'un futur rollback si le primary actuel perdait son rôle avant que cette écriture soit vraiment propagée à la majorité.
 
Avec **`readConcern: "majority"`**, cette même lecture **ne renverrait pas** le document `{c: 1}` tant qu'il n'a pas été confirmé par la majorité des nœuds — l'utilisateur ne voit que des données dont la persistance est **garantie**, jamais susceptibles d'être annulées après coup par un rollback. C'est plus lent (il faut attendre la confirmation majoritaire avant de répondre à la lecture), mais élimine le risque de montrer à l'utilisateur une donnée "fantôme" qui n'aurait en réalité jamais dû être considérée comme définitivement écrite.
 
 ## Partie 5 -  Résilience applicative : ce que voit vraiment l'application
**Q29. Le piège de l'URI**
 
**Première tentative** (avec `?replicaSet=rs0`) :
```powershell
python writer.py "mongodb://localhost:27017,localhost:27018,localhost:27019/?replicaSet=rs0"
```
```
Topologie découverte : ReplicaSetNoPrimary
ServerSelectionTimeoutError: mongo2:27017: [Errno 11001] getaddrinfo failed ...,
mongo3:27017: [Errno 11001] getaddrinfo failed ...,
mongo1:27017: [Errno 11001] getaddrinfo failed ...,
Timeout: 5.0s,
Topology Description: <TopologyDescription id: ..., topology_type: ReplicaSetNoPrimary,
servers: [<ServerDescription ('mongo1', 27017) ... error=AutoReconnect('mongo1:27017: [Errno 11001] getaddrinfo failed ...')>,
<ServerDescription ('mongo2', 27017) ... error=AutoReconnect('mongo2:27017: [Errno 11001] getaddrinfo failed ...')>,
<ServerDescription ('mongo3', 27017) ... error=AutoReconnect('mongo3:27017: [Errno 11001] getaddrinfo failed ...')>]>
```
 
**(a) Quels hostnames le driver a-t-il essayé de joindre ?** `mongo1:27017`, `mongo2:27017`, `mongo3:27017` — **pas** les `localhost:PORT` fournis dans l'URI.
 
**(b) D'où sortent ces noms ?** La configuration du replica set (`rs.conf()`, `init-rs.js`) déclare les membres avec leurs hostnames **internes au réseau Docker** (`mongo1:27017`, etc.). Dès que le driver PyMongo contacte un premier nœud et découvre qu'il appartient à un replica set, il interroge ce nœud sur la composition complète du set et **remplace sa liste de seeds** par celle que le replica set annonce lui-même — ces hostnames internes, invisibles depuis l'extérieur du réseau Docker.
 
**(c) Vérification de l'hypothèse — sans `?replicaSet=rs0` :**
```powershell
python writer.py "mongodb://localhost:27017"
```
```
Topologie découverte : Unknown
ServerSelectionTimeoutError: mongo1:27017: [Errno 11001] getaddrinfo failed ...,
mongo2:27017: [Errno 11001] getaddrinfo failed ...,
mongo3:27017: [Errno 11001] getaddrinfo failed ...,
Topology Description: <TopologyDescription ..., topology_type: ReplicaSetNoPrimary, ...>
```
**Échoue encore** — l'hypothèse initiale (b) n'était donc **pas fausse sur le fond, mais imprécise sur la cause déclenchante** : ce n'est pas le paramètre `?replicaSet=rs0` lui-même qui provoque le remplacement de la liste de seeds.
 
Ce que le nœud annonce de lui-même :
```powershell
docker exec mongo1 mongosh --quiet --eval "const h=db.hello(); print(h.setName); printjson(h.hosts)"
```
```
rs0
[ 'mongo1:27017', 'mongo2:27017', 'mongo3:27017' ]
```
 
**Reformulation :** ce n'est pas le paramètre `?replicaSet=` qui déclenche le remplacement de la liste de seeds — c'est la **découverte du replica set elle-même**, que le driver effectue automatiquement dès qu'un nœud contacté **se déclare membre d'un replica set** (champ `setName` présent dans sa réponse `hello()`). Que l'URI contienne `?replicaSet=rs0` ou non, PyMongo détecte ce `setName` et bascule en topologie `ReplicaSetNoPrimary`, puis adopte la liste `hosts` annoncée par le nœud — remplaçant silencieusement les `localhost:PORT` initiaux par les hostnames internes Docker.

**(d) Option d'URI qui désactive cette découverte : `directConnection=true`**
 
```powershell
python writer.py "mongodb://localhost:27017/?directConnection=true"
```
```
Topologie découverte : Single
[...] seq=   1 primary=mongo1:27017 OK
[...] seq=  34 primary=mongo1:27017 OK
Interruption manuelle (Ctrl+C).
 
=== Récapitulatif ===
Écritures tentées   : 34
Écritures réussies (comptées par le script) : 34
Écritures échouées (comptées par le script) : 0
count_documents() réel dans la collection    : 34
Écart (succès script - count réel)           : 0
```
 
**Ça marche** — 34 écritures réussies sur 34 tentées, aucun écart.
 
**`client.topology_description.topology_type_name` :** `'Single'` (confirmé par le log affiché au démarrage). **`client.primary` :** l'adresse littérale `('localhost', 27017)` fournie dans l'URI, puisque plus aucune découverte n'a lieu.
 
**Ce qui est perdu au passage :** toute la **résilience automatique** du driver face à un failover. Avec `directConnection=true`, le client reste rivé à **une seule adresse fixe** — si ce nœud précis tombe ou cesse d'être primary (comme lors du `docker kill mongo1` de la Q21), le driver ne redirigera **jamais automatiquement** ses écritures vers le nouveau primary élu. C'est utile pour du diagnostic ponctuel sur un nœud précis, mais **inadapté à une application de production** qui doit survivre à un failover — l'objet même de ce TP.
 
 ## 5.2 — Lancer l'application dans le réseau du cluster
 
**Q30.**
 
```powershell
docker run --rm --network j3_default -v "${PWD}:/app" -w /app python:3.12-slim sh -c "pip install -q 'pymongo>=4.6' && python writer.py 'mongodb://mongo1:27017,mongo2:27017,mongo3:27017/?replicaSet=rs0&retryWrites=true'"
```
 
**5 premières lignes de sortie :**
```
Connexion : mongodb://mongo1:27017,mongo2:27017,mongo3:27017/?replicaSet=rs0&retryWrites=true
Topologie découverte : ReplicaSetNoPrimary
Démarrage de l'écriture (1 document/seconde)...
 
[2026-08-26T15:28:58.794110+00:00] seq=   1 primary=mongo1:27017 OK
[2026-08-26T15:28:59.811046+00:00] seq=   2 primary=mongo1:27017 OK
```
 
**Quel primary voit-il ?** `mongo1:27017` — cette fois, depuis l'intérieur du réseau Docker, les hostnames internes (`mongo1`, `mongo2`, `mongo3`) sont normalement résolvables, et le script se connecte avec succès dès le départ.
 
**Remarque sur le récapitulatif final de cette exécution :**
```
Écritures tentées   : 58
Écritures réussies (comptées par le script) : 58
count_documents() réel dans la collection    : 92
Écart (succès script - count réel)           : -34
```
Le nombre de documents réellement présents (92) est **supérieur** au nombre d'écritures de cette exécution (58) — ce n'est pas une incohérence : la collection `census.heartbeat` contenait déjà **34 documents** issus du test précédent réussi en `directConnection=true` (Q29d), qui n'ont pas été vidés entre les deux tests. `92 = 58 + 34`, l'addition est cohérente. Ce n'est pas un signe de perte ou de duplication d'écritures, simplement une collection cumulative entre deux exécutions successives du script sans nettoyage intermédiaire.
 
 ## 5.3 — Tuer le primary pendant que l'application écrit
 
**Q31. La mesure qui compte**
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "db.heartbeat.deleteMany({})"
```
```javascript
{ acknowledged: true, deletedCount: 92 }
```
 
```powershell
docker run --rm --network j3_default -v "${PWD}:/app" -w /app python:3.12-slim sh -c "pip install -q 'pymongo>=4.6' && python writer.py 'mongodb://mongo1:27017,mongo2:27017,mongo3:27017/?replicaSet=rs0&retryWrites=true'"
```
 
Pendant l'exécution (5-10 s après le démarrage) :
```powershell
docker kill mongo1
```
 
**Sortie brute et horodatée (extrait autour de la panne) :**
```
[2026-08-26T15:36:56.837411+00:00] seq=   7 primary=mongo1:27017         OK
[2026-08-26T15:36:57.849644+00:00] seq=   8 primary=INCONNU              OK
[2026-08-26T15:37:08.469455+00:00] seq=   9 primary=mongo2:27017         OK
[2026-08-26T15:37:09.494686+00:00] seq=  10 primary=mongo2:27017         OK
...
[2026-08-26T15:37:50.398283+00:00] seq=  50 primary=mongo2:27017         OK
```
 
**Récapitulatif final :**
```
Écritures tentées   : 50
Écritures réussies (comptées par le script) : 50
Écritures échouées (comptées par le script) : 0
count_documents() réel dans la collection    : 50
Écart (succès script - count réel)           : 0
```
 
**(a) Combien de secondes consécutives d'écritures ont échoué ?**
 
**Zéro** — c'est le résultat le plus important de cette mesure : **aucune ligne `ECHEC` n'apparaît**, même pendant le `docker kill mongo1`. En revanche, un **blocage** est clairement visible : l'écart entre l'horodatage de seq=8 (`15:36:57.849644`) et seq=9 (`15:37:08.469455`) est de **10,62 secondes**, très supérieur au rythme normal d'une écriture par seconde. Ce n'est pas un échec explicite, mais une **latence d'attente** : le driver a bloqué sur l'écriture de seq=8 jusqu'à ce qu'un nouveau primary soit élu, avant de réussir silencieusement.
 
Ligne juste avant le trou (dernier rythme normal) : **seq=7, t=15:36:56.837411**. Ligne où le nouveau primary est confirmé : **seq=9, t=15:37:08.469455**, primary passé à `mongo2:27017`.
 
**(b) Total des écritures réussies/échouées :** **50 réussies, 0 échouées**, sur 50 tentatives — comptage confirmé par `count_documents()` (50 documents réels, écart nul).
 
**(c) Le driver s'est-il reconnecté seul ?** Oui, **sans aucune intervention manuelle** — ni redémarrage du script, ni reconnexion explicite. Le changement se voit précisément à la ligne **seq=9**, où `primary` passe de `INCONNU` à `mongo2:27017` automatiquement : PyMongo a détecté la perte du primary, redécouvert la nouvelle topologie du replica set, et redirigé la prochaine écriture vers le nouveau primary élu — tout cela de façon totalement transparente pour le code applicatif.
 
**(d) Comparaison avec la Q21 :** le blocage mesuré ici (**10,62 s**, entre seq=8 et seq=9) est **quasiment identique** à la mesure de panne brutale de la Q21 (**10,83 s**, `docker kill` → nouveau primary élu au niveau du cluster). Ce n'est pas une coïncidence : la durée que l'application "ressent" comme un blocage correspond très exactement au temps que le **cluster** met à élire un nouveau primary — l'application ne fait qu'attendre passivement (grâce à `retryWrites=true` et à la logique de sélection de serveur du driver) que cette élection aboutisse, sans jamais renvoyer d'erreur au code appelant. Le très léger écart (10,62 s vs 10,83 s) s'explique par des variations normales de mesure (timing du `hello()` interne, aller-retour réseau du conteneur Python vers le cluster, arrondis).

## Q32. `retryWrites` — l'expérience qui ne prouve rien, puis celle qui prouve
 
**(a) Relance avec `retryWrites=false` :**
 
```powershell
docker run --rm --network j3_default -v "${PWD}:/app" -w /app python:3.12-slim sh -c "pip install -q 'pymongo>=4.6' && python writer.py 'mongodb://mongo1:27017,mongo2:27017,mongo3:27017/?replicaSet=rs0&retryWrites=false'"
```
 
Pendant l'exécution : `docker kill mongo1`
 
**Sortie (extrait autour de la panne) :**
```
[2026-08-26T15:43:36.282889+00:00] seq=   2 primary=mongo1:27017 OK
[2026-08-26T15:43:37.289090+00:00] seq=   3 primary=INCONNU ECHEC: ServerSelectionTimeoutError: No primary available for writes, Timeout: 5.0s, ...
[2026-08-26T15:43:48.507677+00:00] seq=   4 primary=mongo3:27017 OK
[2026-08-26T15:43:49.537077+00:00] seq=   5 primary=mongo3:27017 OK
```
 
**Récapitulatif :**
```
Écritures tentées   : 49
Écritures réussies (comptées par le script) : 48
Écritures échouées (comptées par le script) : 1
count_documents() réel dans la collection    : 48
```
 
**Décomptes d'échecs :**
| Configuration | Échecs |
|---|---|
| `retryWrites=true` (Q31) | 0 |
| `retryWrites=false` (Q32a) | 1 |
 
**Écart : 1 échec** — quasi nul comme annoncé par l'énoncé, et non l'écart massif qu'on pourrait naïvement attendre.
 
**(b) Le type d'exception est le même dans les deux cas :** `ServerSelectionTimeoutError`. Dans les deux configurations (`retryWrites=true` et `false`), l'échec (quand il survient) est **toujours** une erreur de sélection de serveur, jamais une erreur métier différente selon la valeur de `retryWrites`.
 
**Explication :** pendant une bascule, il existe une fenêtre de **~10 secondes** (mesurée en Q21/Q31) où le cluster n'a **aucun primary du tout** — ni l'ancien (tué), ni le nouveau (pas encore élu). Le driver, face à cette absence totale de cible d'écriture valide, **attend** jusqu'à `serverSelectionTimeoutMS` (fixé à **5000 ms** dans le script) avant d'abandonner et de lever `ServerSelectionTimeoutError` — c'est exactement le `Timeout: 5.0s` visible dans le message d'erreur de seq=3.
 
**Que fait le driver pendant ce temps ?** Il **attend activement**, retentant périodiquement la sélection de serveur en interne, plutôt que d'échouer immédiatement — mais seulement jusqu'à la limite des 5 secondes configurées. Si l'élection du nouveau primary prend **plus** que ce délai (ce qui est le cas ici : ~10 s d'élection réelle contre 5 s de patience du driver), l'écriture échoue inévitablement, **quelle que soit la valeur de `retryWrites`**.
 
**`retryWrites` peut-il aider quand il n'y a aucun primary à qui reparler ?** Non — `retryWrites` ne peut rejouer une écriture qu'**après** avoir réussi à en exécuter une première fois et avoir détecté une erreur réseau *pendant ou juste après* cette tentative (ex: la connexion tombe alors que l'écriture était en cours d'envoi). Si le driver ne parvient **jamais** à sélectionner un serveur primaire dans le délai imparti (`ServerSelectionTimeoutError`), il n'y a littéralement **aucune tentative d'écriture** à rejouer — l'échec survient *avant même* que `retryWrites` puisse entrer en jeu. C'est pour cette raison que l'écart entre les deux configurations est quasi nul dans ce test : `docker kill` provoque une absence totale de primary trop longue (~10 s) par rapport à la fenêtre de patience du driver (5 s), un scénario où `retryWrites` n'a simplement pas l'occasion de démontrer son utilité.
 
 **(c) L'expérience qui prouve — `rs.stepDown()`**
 
Contrairement à `docker kill` (le nœud meurt et devient injoignable), `rs.stepDown()` fait céder le primary **tout en restant vivant et joignable** — un scénario radicalement différent.
 
**Avec `retryWrites=true` :**
```powershell
docker exec mongo1 mongosh --quiet --eval "rs.stepDown(20)"
```
Extrait de la sortie :
```
[2026-08-27T07:08:32.541219+00:00] seq=   6 primary=mongo1:27017         OK
[2026-08-27T07:08:33.546913+00:00] seq=   7 primary=mongo2:27017         OK
...
[2026-08-27T07:08:53.956784+00:00] seq=  27 primary=mongo1:27017         OK
```
```
Écritures tentées   : 54
Écritures réussies (comptées par le script) : 54
Écritures échouées (comptées par le script) : 0
```
**Résultat : 0 échec.** La bascule se produit entre seq=6 et seq=7 **sans aucune interruption visible** — ni ligne `ECHEC`, ni ralentissement notable (contrairement au blocage de ~10 s observé en Q31 avec `docker kill`). On observe même le retour naturel de mongo1 en primary vers seq=27 (priority takeover).
 
**Avec `retryWrites=false` :**
```powershell
docker exec mongo2 mongosh --quiet --eval "rs.stepDown(20)"
```
Extrait de la sortie :
```
[2026-08-27T07:32:59.279655+00:00] seq=  20 primary=mongo2:27017 OK
[2026-08-27T07:33:00.654662+00:00] seq=  21 primary=mongo2:27017 ECHEC: WriteConcernError: operation was interrupted, full error: {'code': 11602, 'codeName': 'InterruptedDueToReplStateChange', 'errmsg': 'operation was interrupted', 'errInfo': {'writeConcern': {'w': 'majority', 'wtimeout': 0, 'provenance': 'implicitDefault'}}}
[2026-08-27T07:33:02.504637+00:00] seq=  22 primary=mongo1:27017 OK
```
```
Écritures tentées   : 28
Écritures réussies (comptées par le script) : 27
Écritures échouées (comptées par le script) : 1
count_documents() réel dans la collection    : 28
Écart (succès script - count réel)           : -1
```
 
**Cette fois l'écart est net : 0 échec (`retryWrites=true`) contre 1 échec (`retryWrites=false`)** — une vraie démonstration de l'utilité de `retryWrites`, contrairement au test (a)/(b) avec `docker kill`.
 
**Type d'exception et code d'erreur exacts (`retryWrites=false`) :** `WriteConcernError`, `codeName: 'InterruptedDueToReplStateChange'`, `code: 11602`, message `'operation was interrupted'`.
 
**En quoi diffèrent-ils de ceux du (a) ?** En (a), l'échec était un `ServerSelectionTimeoutError` — le driver n'a **jamais trouvé** de serveur primaire à qui parler, l'échec survient **avant** toute tentative d'écriture. Ici, avec `stepDown`, l'échec est un `InterruptedDueToReplStateChange` — l'écriture avait **déjà commencé** sur mongo2 (encore primary à cet instant), mais l'opération a été **interrompue en plein vol** par le changement de rôle du nœud (le `stepDown` volontaire), avant que le write concern (`majority`) ait pu être satisfait.
 
**Point notable :** l'écart de comptage `-1` (27 succès rapportés vs 28 documents réels) montre que le document de la ligne en échec **a probablement quand même été écrit** sur mongo2 avant l'interruption — exactement le même phénomène qu'en Q26 (un échec de write concern ne signifie pas que rien n'a été écrit).
 
**Conclusion en une phrase :** `retryWrites` protège efficacement contre une **opération interrompue en plein vol par un changement d'état du replica set** (comme un `stepDown`, une erreur réseau transitoire, ou un failover pendant que l'écriture était déjà en cours de traitement sur le primary) en la **rejouant automatiquement** vers le nouveau primary — mais il **ne peut rien** contre une **absence totale et prolongée** de primary disponible (comme lors d'un `docker kill`), puisqu'il n'y a alors même pas de tentative d'écriture initiée à rejouer, seulement une sélection de serveur qui échoue avant que l'opération ne commence.
 
**(d) À quelle condition `retryWrites` peut-il rejouer une écriture sans risque de doublon ?**
 
Rappel de la Q10 : chaque entrée d'oplog contient un `lsid` (identifiant de session) et un `txnNumber` (numéro de transaction). Lorsque le driver rejoue une écriture après une erreur retryable, il renvoie la **même** paire `(lsid, txnNumber)** que la tentative originale. Le serveur MongoDB reconnaît cette combinaison déjà traitée dans son historique de transactions et **renvoie le résultat déjà obtenu** au lieu de ré-exécuter l'opération — garantissant qu'une insertion n'est jamais dupliquée, même rejouée plusieurs fois.
 
**Pourquoi `updateMany` et `deleteMany` ne sont-ils jamais rejoués automatiquement ?** Ces opérations affectent **potentiellement plusieurs documents en une seule commande**, sans garantie d'atomicité globale sur l'ensemble des documents touchés : si l'opération est interrompue **après** avoir modifié une partie des documents mais **avant** la fin, rejouer la commande entière risquerait de **réappliquer l'effet sur les documents déjà modifiés** (par exemple, incrémenter deux fois un compteur `$inc` sur les documents traités avant l'interruption), car il n'existe pas de mécanisme équivalent au couple `(lsid, txnNumber)` capable de distinguer, document par document, ce qui a déjà été appliqué de ce qui ne l'a pas été. `insertOne`, `updateOne`, `deleteOne` (et leurs variantes findAndModify) portent sur **un seul document** et sont donc naturellement idempotents via ce mécanisme ; les opérations multi-documents ne le sont pas.
 
 ## Q33. Le décompte final
 
**(a) Coïncidence entre écritures "réussies" (script) et `count_documents()` réel :**
 
Sur l'ensemble des tests menés en Partie 5 (Q30, Q31, Q32), **l'écart a toujours été nul** :
 
| Test | Écritures réussies (script) | count_documents() réel | Écart |
|---|---|---|---|
| Q31 (`docker kill`, `retryWrites=true`, `w:1` implicite) | 50 | 50 | 0 |
| Q32a (`docker kill`, `retryWrites=false`) | 48 | 48 | 0 |
| Q32c (`stepDown`, `retryWrites=false`) | 27 | 28 | **-1** (un document écrit malgré une erreur rapportée, cf. analyse Q32c) |
 
Le cas Q32c est le seul avec un écart non nul, et il va dans le sens **"plus de données réelles que ce que le script croit avoir réussi"** — jamais l'inverse (aucune duplication observée, aucune perte silencieuse détectée).
 
**(b) Rejeu du scénario `docker kill` avec `w: "majority"` forcé sur les insertions :**
 
```powershell
docker exec mongo1 mongosh --quiet census --eval "db.heartbeat.deleteMany({})"
docker run --rm --network j3_default -v "${PWD}:/app" -w /app python:3.12-slim sh -c "pip install -q 'pymongo>=4.6' && python writer.py 'mongodb://mongo1:27017,mongo2:27017,mongo3:27017/?replicaSet=rs0&retryWrites=true'"
```
Pendant l'exécution : `docker kill mongo1`
 
**Extrait (autour de la panne) :**
```
[2026-08-27T07:42:26.120961+00:00] seq=   1 primary=mongo1:27017 OK
[2026-08-27T07:42:27.146542+00:00] seq=   2 primary=INCONNU ECHEC: ServerSelectionTimeoutError: No primary available for writes, Timeout: 5.0s, ...
[2026-08-27T07:42:38.657945+00:00] seq=   3 primary=INCONNU OK
[2026-08-27T07:42:48.892430+00:00] seq=   4 primary=mongo3:27017 OK
```
```
Écritures tentées   : 37
Écritures réussies (comptées par le script) : 36
Écritures échouées (comptées par le script) : 1
count_documents() réel dans la collection    : 36
Écart (succès script - count réel)           : 0
```
 
**L'écart (compté vs réel) change-t-il ?** Non — il reste à **0** dans les deux configurations (`w:1` implicite en Q31, `w:"majority"` forcé ici). Ce qui change, c'est le **nombre d'échecs explicites** (0 en Q31, contre 1 ici) — mais cette différence s'explique surtout par le **timing exact** du `docker kill` par rapport au cycle du script (ici, la panne est survenue quasiment dès la première itération, seq=2 a immédiatement rencontré l'absence totale de primary et échoué après les 5 s de `serverSelectionTimeoutMS`, exactement le même mécanisme que la Q32b — `retryWrites` ne peut rien contre une absence totale de primary), plutôt qu'une conséquence directe du passage à `w: "majority"`.
 
**Ce que `w: "majority"` apporte réellement ici (bénéfice théorique, pas visible dans l'écart)** : chaque écriture rapportée comme réussie par le script est désormais **garantie durable** face à un futur rollback (cf. Q24) — un avantage de robustesse qui ne se manifeste pas nécessairement par un écart de comptage différent dans ce test précis, mais qui élimine un risque de fond (une écriture "réussie" en `w:1` qui serait silencieusement annulée après un failover ultérieur).
 
**(c) Le chiffre honnête pour la DSI :**
 
> « Lors d'une panne serveur brutale, notre service est indisponible en écriture pendant environ **10 à 11 secondes** (mesuré à 10,83 s au niveau du cluster en situation contrôlée, et à 10,62 s vu de l'application dans notre test le plus favorable), et perd au plus **1 écriture sur 37 tentées dans le pire cas observé**, à condition que le client utilise `retryWrites=true`, une découverte de topologie active (pas de `directConnection`), et que la fenêtre d'indisponibilité du primary ne dépasse pas le `serverSelectionTimeoutMS` configuré côté application (5 secondes dans nos tests) — au-delà de cette fenêtre de patience, ou avec un `retryWrites=false`, des écritures individuelles peuvent échouer explicitement, sans toutefois qu'aucune duplication ni perte silencieuse n'ait été observée dans nos mesures. »

## Partie 6 — Réflexion
 
**R1. Le collègue qui veut un 4ᵉ nœud**
 
**Ajout d'un 4ᵉ nœud et vérification de la synchronisation :**
```powershell
docker run -d --name mongo4 --network j3_default mongo:7.0 mongod --replSet rs0 --bind_ip_all --port 27017 --oplogSize 128
docker exec mongo1 mongosh --quiet --eval "rs.add('mongo4:27017')"
```
```javascript
[
  { name: 'mongo1:27017', stateStr: 'PRIMARY' },
  { name: 'mongo2:27017', stateStr: 'SECONDARY' },
  { name: 'mongo3:27017', stateStr: 'SECONDARY' },
  { name: 'mongo4:27017', stateStr: 'SECONDARY' }
]
```
 
**Arrêt de 2 nœuds sur 4 :**
```powershell
docker stop mongo3 mongo4
```
 
**Interrogation immédiate du nœud survivant (mongo1) :**
```powershell
docker exec mongo1 mongosh --quiet --eval "print(db.hello().isWritablePrimary, rs.status().myState)"
```
```
true 1
```
 
**Tentative d'écriture, juste après :**
```powershell
docker exec mongo1 mongosh --quiet census --eval "try { db.zips.insertOne({test:1}) } catch(e) { printjson(e) }"
```
```javascript
{
  errorResponse: { errmsg: 'not primary', code: 10107, codeName: 'NotWritablePrimary' },
  code: 10107,
  codeName: 'NotWritablePrimary'
}
```
 
**Observation remarquable :** la première commande affiche encore `isWritablePrimary: true` et `myState: 1` (PRIMARY), mais la commande d'écriture qui suit **immédiatement** échoue avec `NotWritablePrimary`. Ceci capture **en flagrant délit** la bascule de mongo1 : entre les deux commandes, mongo1 a détecté qu'il ne détenait plus la majorité (avec 4 membres, il faut 3 voix ; il n'en reste que 2 disponibles — mongo1 + mongo2) et s'est **démis spontanément** de son rôle de primary, quelques centaines de millisecondes avant la tentative d'écriture.
 
**Comparaison avec la Q23 (3 nœuds, 2 pannes) :** résultat **identique** — dans les deux configurations (3 nœuds avec 1 panne tolérée, ou 4 nœuds avec 2 pannes), la perte de 2 membres sur 4 (ou 2 sur 3) fait perdre la majorité et bloque toute écriture. **Le set à 4 nœuds n'a pas mieux résisté que le set à 3 nœuds** face à 2 pannes simultanées — conforme au calcul théorique de la Q23(c) : la majorité d'un set à 4 nœuds est de 3, donc 2 pannes suffisent à la faire perdre, exactement comme pour un set à 3 nœuds (majorité de 2, perdue dès 2 pannes).
 
**Réponse au collègue en une phrase :** *"Passer à 4 nœuds n'améliore pas la tolérance aux pannes — elle reste strictement de 1 panne tolérée, comme démontré à l'instant (échec d'écriture confirmé après l'arrêt de 2 nœuds sur 4) — et introduit en plus un risque de split-brain en cas de partition réseau en 2 groupes égaux de 2, ce qu'un nombre impair de membres évite structurellement."*
 
**Que proposer à la place si le budget ne permet que 4 machines ?** Ajouter un **arbitre** (`rs.addArb()`) comme 5ᵉ "membre" léger plutôt qu'un 4ᵉ nœud de données complet — un arbitre ne stocke aucune donnée et ne consomme que très peu de ressources, mais participe au vote, ramenant le total à 5 votants (nombre impair) tout en ne nécessitant qu'une machine supplémentaire modeste plutôt qu'un nœud de données complet. Alternative si une seule machine reste disponible : héberger l'arbitre en tant que **conteneur léger** sur l'une des 4 machines existantes plutôt que d'exiger une 5ᵉ machine dédiée — au prix des limites documentées en B1 (l'arbitre ne "voit" pas la donnée réelle, ce qui peut donner un faux sentiment de sécurité si un write concern `majority` est utilisé alors que la donnée n'existe que sur une minorité de nœuds porteurs de données).
 
**Nettoyage effectué :**
```powershell
docker exec mongo1 mongosh --quiet --eval "rs.remove('mongo4:27017')"
docker rm -f mongo4
docker start mongo3
```
 
**R2. Deux problèmes, deux réponses**
 
**Formulation des deux problèmes, chacun en une phrase :**
 
- **Réplication** : *"Que se passe-t-il si le serveur qui héberge mes données tombe en panne ?"* — la réplication répond à un problème de **disponibilité et de tolérance aux pannes**, en maintenant plusieurs copies synchronisées des mêmes données sur des serveurs distincts.
- **Sharding** : *"Que se passe-t-il quand le volume de données (ou de requêtes) dépasse la capacité d'une seule machine ?"* — le sharding répond à un problème de **scalabilité horizontale**, en répartissant les données sur plusieurs machines distinctes plutôt que de tout faire tenir sur une seule.
**Calcul du nombre de machines pour un cluster de production à 3 shards, en repartant de la Q23(c) :**
 
Rappel de la Q23(c) : un Replica Set nécessite une **majorité stricte**, donc au minimum **3 nœuds** pour tolérer 1 panne (2 nœuds ne suffiraient pas : une panne romprait immédiatement la majorité).
 
Un cluster shardé de production combine plusieurs Replica Sets :
- **Config Servers** : 1 Replica Set de 3 nœuds (obligatoire, cf. cours) → **3 machines**
- **mongos** (routeurs) : au moins 2 instances pour la redondance (cf. cours) → **2 machines**
- **Chaque shard** : 1 Replica Set de 3 nœuds → pour **3 shards** → **3 × 3 = 9 machines**
**Total : 3 + 2 + 9 = 14 machines** — exactement le chiffre donné par le cours (slide 10-11) pour un cluster de production à 3 shards.
 
**Pourquoi un cluster shardé dont les shards ne seraient pas répliqués serait plus fragile qu'un simple Replica Set :**
 
Si chaque shard n'était qu'un **unique nœud** (sans réplication), le cluster combinerait le **pire des deux mondes** : la panne d'un **seul** shard sur N rendrait indisponible (ou incomplète) une portion entière des données, **sans aucun mécanisme de bascule automatique** pour ce shard précis — contrairement à un simple Replica Set (où la panne du primary est absorbée par une élection en quelques secondes, comme démontré tout au long de ce TP). Pire encore : plus on ajoute de shards non répliqués, plus on **multiplie les points de défaillance uniques** (chaque shard devient un SPOF indépendant), alors que l'objectif du sharding est justement de répartir la charge sans sacrifier la disponibilité. Un cluster shardé sans réplication des shards serait donc **statistiquement plus fragile** qu'un simple Replica Set à 3 nœuds : avec N shards non répliqués, la probabilité qu'**au moins un** tombe en panne à un instant donné croît avec N, alors qu'un Replica Set unique ne dépend que de la fiabilité individuelle de ses propres 3 nœuds. C'est précisément pourquoi le cours insiste sur le couplage systématique réplication + sharding en production : chaque shard doit lui-même être un Replica Set, pour que la scalabilité horizontale ne se paie pas au prix de la disponibilité.
 
**R3. Régler le curseur — expérience obligatoire**
 
**Modification du paramètre :**
```powershell
docker exec mongo1 mongosh --quiet --eval "cfg = rs.conf(); cfg.settings.electionTimeoutMillis = 2000; rs.reconfig(cfg)"
docker exec mongo1 mongosh --quiet --eval "print(rs.conf().settings.electionTimeoutMillis)"
```
```
2000
```
 
**Mesures après `docker kill mongo1` (2 répétitions, `watch_primary.py`) :**
 
Mesure 1 :
```
[t=   0.00s] Changement de primary : None -> mongo1:27017
[t=   1.88s] Changement de primary : mongo1:27017 -> None
[t=   3.43s] Changement de primary : None -> mongo3:27017
```
 
Mesure 2 :
```
[t=   0.00s] Changement de primary : None -> mongo1:27017
[t=   3.38s] Changement de primary : mongo1:27017 -> mongo2:27017
```
 
**(a) Les deux délais mesurés et leur rapport :**
 
| electionTimeoutMillis | Délai mesuré |
|---|---|
| 10000 ms (Q21) | ≈ 10,83 s |
| 2000 ms (R3) | ≈ 3,4 s (moyenne de 3,43 s et 3,38 s) |
 
**Rapport :** 10,83 / 3,4 ≈ **3,2×** plus rapide — **pas 5 fois plus rapide**, alors que le paramètre lui-même a été réduit d'un facteur exact de 5 (10000 → 2000 ms).
 
**Quelle part du délai ne dépend pas de ce paramètre ?** Le délai total d'une bascule se décompose en (1) le temps de **détection** de l'absence du primary (directement piloté par `electionTimeoutMillis`) et (2) le temps de **l'élection elle-même** une fois la panne détectée (vote, propagation du résultat, mise à jour de la topologie côté clients) — cette seconde partie est indépendante d'`electionTimeoutMillis` et reste globalement stable (de l'ordre de moins d'une seconde sur cet environnement local, cohérent avec le délai de ~0,73 s observé pour un arrêt propre en Q17, où la détection est quasi instantanée). En réduisant `electionTimeoutMillis` de 10000 à 2000 ms (÷5), seule la partie "détection" est divisée par 5 ; la partie "élection" reste incompressible, ce qui explique pourquoi le gain total observé (÷3,2) est inférieur au gain théorique du seul paramètre (÷5).
 
**(b) Risque à descendre ce timeout trop bas :**
 
Un `electionTimeoutMillis` très court rend le cluster **hypersensible aux hoquets réseau transitoires**. Si le réseau connaît une simple interruption de 3 secondes (congestion, micro-coupure, garbage collection du système d'exploitation, pic de charge CPU) sans que le primary ne soit réellement en panne, un timeout de 2000 ms **déclencherait une élection inutile** dès ce court hoquet — alors qu'un timeout de 10000 ms aurait laissé le temps au réseau de se rétablir sans provoquer de bascule. Une élection a un **coût réel** : interruption brève des écritures, redécouverte de topologie par tous les clients connectés, risque accru de bascules répétées ("election storms") si le réseau reste instable de façon intermittente — un cluster qui bascule sans cesse pour de fausses alertes est **moins fiable**, pas plus, qu'un cluster avec un timeout plus conservateur.
 
**(c) Valeur recommandée à la DSI, remise à l'origine :**
 
```powershell
docker exec mongo1 mongosh --quiet --eval "cfg = rs.conf(); cfg.settings.electionTimeoutMillis = 10000; rs.reconfig(cfg)"
```
 
**Recommandation : conserver la valeur par défaut de 10000 ms.** Argument chiffré : le gain observé en abaissant à 2000 ms n'est que de **≈7,4 secondes** sur le délai total de bascule (10,83 s → 3,4 s), un gain qui ne représente que **0,017 % du budget mensuel de 43 minutes** du SLA 99,9 % — un bénéfice marginal et quasi invisible à l'échelle du mois. En revanche, le risque de déclencher des élections inutiles sur de simples hoquets réseau (point b) menace de **multiplier le nombre de bascules réelles**, chacune coûtant son propre délai d'indisponibilité et son propre risque de perte d'écriture (cf. Q26, Q31-Q33) — un risque qui, lui, peut consommer bien plus que 7 secondes cumulées sur un mois si le réseau de production n'est pas parfaitement stable. Le rapport bénéfice/risque penche clairement en faveur de la prudence : mieux vaut une bascule légèrement plus lente mais rare et fiable, qu'une bascule plus rapide mais déclenchée à tort par la moindre instabilité réseau.
 
**R4. Le chiffre honnête**
 
**Phrase unique pour la DSI, croisant Q21, Q31 et Q26 :**
 
> *« Lors d'une panne serveur brutale, le cluster met environ 10,8 secondes à élire un nouveau primary (Q21), pendant lesquelles une application correctement configurée (`retryWrites=true`) ne perd aucune écriture mais subit un blocage transparent d'environ 10,6 secondes (Q31) — à condition toutefois de ne pas exiger de confirmation immédiate par tous les nœuds : une écriture confirmée en `w:1` sur l'ancien primary peut exister localement sans jamais avoir été propagée à la majorité, et donc disparaître silencieusement lors du failover (Q26), un risque que seul `w:"majority"` élimine. »*
 
**Pourquoi annoncer le seul chiffre de la Q21 serait malhonnête, en 3 lignes :**
 
1. **Le délai de la Q21 (10,83 s) mesure la bascule vue du cluster** (`rs.status()`), pas ce que vit réellement l'application — annoncer ce seul chiffre laisse croire que le service est "indisponible" pendant cette durée, alors que la Q31 démontre qu'avec la bonne configuration cliente, cette même fenêtre peut se traduire par un simple **ralentissement invisible**, sans aucune erreur remontée à l'utilisateur final.
2. **Le chiffre de la Q21 ne dit rien du risque de perte de données**, qui dépend entièrement du write concern utilisé (Q24, Q26) — un service peut basculer en 10,83 secondes tout en ayant perdu une écriture si celle-ci n'était confirmée qu'en `w:1`, un risque totalement invisible dans la seule mesure du délai d'élection.
3. **Le délai réel dépend de facteurs configurables** (`electionTimeoutMillis`, `serverSelectionTimeoutMS` côté client) démontrés en R3 et en Q32 — présenter un chiffre unique et figé masque le fait que la DSI dispose de leviers pour ajuster ce compromis, et que le "vrai" chiffre à surveiller n'est pas une constante universelle mais dépend directement des choix de configuration retenus.