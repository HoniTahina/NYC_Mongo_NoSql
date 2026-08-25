# TP Jour 1 — Réponses

## Partie 1

**Q1.** Nombre de resto :
```javascript
db.restaurants.countDocuments()
```
`25359`

**Q2.** Nombre de types de cuisine :
```javascript
db.restaurants.distinct("cuisine").length
```
`85`

**Q3.** Nombre de resto dans l'arrondissement Brooklyn :
```javascript
db.restaurants.countDocuments({borough: "Brooklyn"})
```
`6086`

**Q4.** Nombre de resto de cuisine French :
```javascript
db.restaurants.countDocuments({cuisine: "French"})
```
`344`

**Q5.** Nombre de resto cuisine Italian dans Manhattan (ET) :
```javascript
db.restaurants.countDocuments({$and :[{borough: "Manhattan"}, {cuisine: "Italian"}]})
```
`621`

**Q6.** Nombre de resto cuisine Chinese dans Bronx (ET) :
```javascript
db.restaurants.countDocuments({$and :[{borough: "Bronx"}, {cuisine: "Chinese"}]})
```
`323`

**Q7.** Nombre de resto avec le nom Subway :
```javascript
db.restaurants.countDocuments({name: "Subway"})
```
`421`

**Q8.** Nombre de resto cuisine Japanese, Korean, Thai, Indian (IN/OR) :
```javascript
db.restaurants.countDocuments({cuisine: {$in: ["Japanese", "Korean", "Thai", "Indian"]}})
```
`1623`

**Q9.**

a)
```javascript
db.restaurants.countDocuments({ name: /BBQ/ })
```
`0`

b)
```javascript
db.restaurants.countDocuments({ name: /BBQ/i })
```
`73`

c)
```javascript
db.restaurants.find( { name: /BBQ/i }, { _id: 0, name: 1 }).limit(3)
```
```javascript
[
  { name: 'Dallas Bbq' },
  { name: 'Dallas Bbq' },
  { name: "Virgil'S Bbq" }
]
```

d)
```javascript
db.restaurants.countDocuments({ name: /House/ })
```
`387`
```javascript
db.restaurants.countDocuments({ name: /House/i })
```
`503`
```javascript
db.restaurants.find(
  { $and: [
    { name: /House/i },
    { name: { $not: /House/ } }
  ]},
  { _id: 0, name: 1 }
).limit(3)
```
```javascript
[
  { name: 'Peter Luger Steakhouse' },
  { name: 'Roadhouse Restaurant' },
  { name: "Sammy'S Steakhouse" }
]
```
Il a aussi pris les mots contenant house (Steakhouse)

e) Entre les deux, la version (b) `/House/i` (insensible à la casse) est celle à livrer : une recherche qui rate "Peter Luger Steakhouse" en tapant "house" est un bug produit visible et frustrant, mieux vaut plus de bruit que de cacher des résultats pertinents.

Mais ni (a) ni (b) ne conviennent vraiment en production : un `$regex` non ancré oblige MongoDB à scanner chaque caractère comme point de départ possible (impossible d'exploiter un index B-tree, optimisé pour les recherches par préfixe), et le drapeau `i` empêche en plus toute utilisation directe de l'index, même avec un `^` en début de motif.

**Troisième solution proposée (Jour 2) :** un index de recherche textuelle (`$text` avec `createIndex({ name: "text" })`), ou un moteur dédié type Atlas Search / Elasticsearch, qui indexe le texte en tokens normalisés (minuscules, sans accents) et gère nativement la recherche par sous-chaîne sans scanner l'intégralité de la collection.

**Q10.** Nombre de resto dans le 10462 :
```javascript
db.restaurants.countDocuments({"address.zipcode": "10462"})
```
`150`

**Q11.** Name du resto avec le restaurant_id = "30075445" :
```javascript
db.restaurants.find({restaurant_id: "30075445"}, {_id: 0, name: 1})
```
```javascript
[ { name: 'Morris Park Bake Shop' } ]
```

---

## Partie 2

**Q12.** Nombre de resto qui ont un score > 50 :
```javascript
db.restaurants.countDocuments({"grades.score" : {$gt:50}})
```
`349`

**Q13.**

a) Nombre de resto qui ont un grade C :
```javascript
db.restaurants.countDocuments({"grades.grade" : "C"})
```
`2708`

b) Nombre de resto qui ont un premier grade C :
```javascript
db.restaurants.countDocuments({"grades.0.grade" : "C"})
```
`220`

c) Écart : `2488`. L'indice 0 est la note la plus RÉCENTE.
La version (b), `"grades.0.grade": "C"` (220 restaurants) répond à « restaurants actuellement mal notés ».

**Q14.** Nombre de resto avec un grades vide :
```javascript
db.restaurants.countDocuments({grades : []})
```
`738`

Pourquoi vide ?
- Restaurant nouvellement ouvert : établissement enregistré dans le système mais pas encore visité par un inspecteur (première inspection pas encore programmée/réalisée)
- Restaurant fermé avant inspection : fermé (faillite, changement de propriétaire) avant qu'une inspection ait pu avoir lieu
- Erreur d'import/export de données : les notes existent bien dans le système source mais n'ont pas été correctement exportées vers ce jeu de données
- Type d'établissement particulier : certains établissements (marchés, cantines temporaires...) suivent un circuit d'inspection différent qui n'alimente pas ce même champ grades

**Q15.** Nombre de resto qui ont au moins 6 notes :
```javascript
db.restaurants.countDocuments({"grades.5" : {$exists:true}})
```
`3864`

**Q16.** Nombre de resto avec premier grade A :
```javascript
db.restaurants.countDocuments({"grades.0.grade" : "A"})
```
`20687`

**Q17.** Nombre de resto avec grade B et score > 20

a)
```javascript
db.restaurants.countDocuments({"grades.grade" : "B", "grades.score": {$gt:20}})
```
`4908`

b)
```javascript
db.restaurants.countDocuments({grades: {$elemMatch : {"grade" : "B", "score": {$gt:20}}}})
```
`4280`

c) `{ "grades.grade": "B", "grades.score": { $gt: 20 } }`
Cette requête dit : "il existe un élément avec grade B" ET "il existe un élément avec score > 20" mais ce ne sont pas forcément les mêmes éléments.
`$elemMatch` sert à exiger qu'un seul et même élément d'un tableau remplisse plusieurs conditions à la fois.

**Q18.**

a)
```javascript
db.restaurants.countDocuments({"grades.score": {$lt:0}})
```
`13`

Il n'y a aucun sens métier plausible. Le score d'une inspection sanitaire représente un nombre de points de violation donc ne peut pas être négatif.

b)
```javascript
db.restaurants.aggregate([{ $unwind: "$grades" },{ $group: { _id: null, moy: { $avg: "$grades.score" } } }])
```
```javascript
[ { _id: null, moy: 11.434842161583735 } ]
```

```javascript
db.restaurants.aggregate([ { $unwind: "$grades" },{$match: {"grades.score": {$gte: 0}}}, { $group: { _id: null, moy: { $avg: "$grades.score" } } } ] )
```
```javascript
[ { _id: null, moy: 11.436572235838051 } ]
```

c) Un écart de 0,015 % sur la moyenne globale est négligeable, ces anomalies doivent être corrigées à terme, mais elles ne justifient aucune urgence opérationnelle : aucun rapport, aucune décision basée sur le score moyen global n'est faussé de façon significative par leur présence.

**Q19.**
```javascript
db.restaurants.find(
  {},
  { name: 1, "grades.score": 1, _id: 0 }
).sort({ "grades.score": -1 }).limit(1)
```
```javascript
[
  {
    grades: [
      { score: 11 },
      { score: 131 },
      { score: 11 },
      { score: 25 },
      { score: 11 },
      { score: 13 }
    ],
    name: "Murals On 54/Randolphs'S"
  }
]
```

---

## Partie 3

**Q20.**
```javascript
db.restaurants.insertOne({ name: "HRT", borough: "Montpellier", cuisine:"French", address: {coord: [3.8767, 43.6108], zipcode: "34000"}, grades : [{grade: "A", score: 7, date: new Date()}]})
```
```javascript
{
  acknowledged: true,
  insertedId: ObjectId('6a8c4d24dc80aee75bd805db')
}
```

```javascript
db.restaurants.findOne({name: "HRT"})
```
```javascript
{
  _id: ObjectId('6a8c4d24dc80aee75bd805db'),
  name: 'HRT',
  borough: 'Montpellier',
  cuisine: 'French',
  address: { coord: [ 3.8767, 43.6108 ], zipcode: '34000' },
  grades: [ { grade: 'A', score: 7, date: ISODate('2026-08-24T13:54:44.437Z') } ]
}
```

**Q21.**
```javascript
db.restaurants.update({restaurant_id: "30075445"},{$push: {grades: { grade: "A", score: 3, date: new Date()}} })
```
```javascript
{
  acknowledged: true,
  insertedId: null,
  matchedCount: 1,
  modifiedCount: 1,
  upsertedCount: 0
}
```

**Q22.**
```javascript
db.restaurants.updateMany( 
  {"grades.score" : {$gt: 50}},
  {$set : {risque : "eleve"}})
```
```javascript
{
  acknowledged: true,
  insertedId: null,
  matchedCount: 349,
  modifiedCount: 349,
  upsertedCount: 0
}
```

**Q23.**
```javascript
db.restaurants.updateMany(
  {cuisine:'French'},
  {$set : {label_qualite: true}})
```
```javascript
{
  acknowledged: true,
  insertedId: null,
  matchedCount: 345,
  modifiedCount: 345,
  upsertedCount: 0
}
```
Il y a 345 resto modifié.

---

## Partie 4

**Q24.** Nombre de borough Missing :
```javascript
db.restaurants.countDocuments({borough: "Missing"})
```
`51`

**Q25.**
```javascript
db.restaurants.countDocuments()
```
`25309`

**Q26.**

a) pourcentage = (737 / 25309) × 100 ≈ 2,912 %
Environ 2,91 % des restaurants actuels ont un tableau grades vide.

b) `borough: "Missing"` est une donnée corrompue et irrécupérable — la valeur "Missing" ne porte aucune information exploitable sur l'arrondissement réel (l'information est définitivement perdue), alors qu'un tableau `grades` vide est une donnée incomplète mais cohérente et potentiellement légitime : le restaurant existe bel et bien, ses autres champs (name, address, cuisine, borough) sont valides et exploitables, et l'absence de note peut simplement refléter un état réel (établissement pas encore inspecté) plutôt qu'une erreur — rien n'empêche qu'une future inspection vienne remplir ce tableau, contrairement au borough qui restera "Missing" pour toujours si on ne supprime pas la ligne.

---

## Partie 5

**Q27.** Script `rapport.js` (voir fichier joint).

**Total obtenu :** 25 309, contre **25 359** en Q1, soit un écart de **−50** documents.

**Reconstitution opération par opération :**

| Question | Opération                                              | Effet sur le total |
|----------|---------------------------------------------------------|---------------------|
| Q1       | Total initial après import                               | 25 359              |
| Q20      | `insertOne` — insertion de mon restaurant fictif          | +1                  |
| Q21      | `$push` d'une note sur un document existant               | 0                   |
| Q22      | `updateMany` — ajout du champ `risque` (`$set`)            | 0                   |
| Q23      | `updateMany` — ajout du champ `label_qualite` (`$set`)     | 0                   |
| Q25      | `deleteMany` sur `borough: "Missing"`                       | −51                 |

Seules les opérations qui créent ou suppriment des **documents entiers** (Q20 et Q25) modifient le total. Les opérations `$push`, `$set` (Q21, Q22, Q23) modifient des champs ou des tableaux à l'intérieur de documents existants, sans changer leur nombre.

**Calcul :** 25 359 + 1 − 51 = **25 309** ✓ (conforme au total observé)

**Nouvelle valeur d'arrondissement :** la liste des arrondissements du rapport contient désormais **"Montpellier"**, une valeur absente du jeu de données d'origine, introduite par l'insertion de mon restaurant fictif en Q20 (`borough: "Montpellier"`).

**Commande d'exécution du script :**

PowerShell :
```powershell
Get-Content rapport.js | docker exec -i mongodb mongosh -u admin -p motdepasse --authenticationDatabase admin nyc
```

cmd :
```cmd
docker exec -i mongodb mongosh -u admin -p motdepasse --authenticationDatabase admin nyc < rapport.js
```

**Q28.** Export de la collection `restaurants` filtrée sur `borough: "Staten Island"` avec `mongoexport`.

Fichier de requête `query.json` :
```json
{"borough":"Staten Island"}
```

**Étapes (copie du fichier de requête, export, récupération du résultat, comptage) :**

PowerShell :
```powershell
docker cp query.json mongodb:/tmp/query.json

docker exec mongodb mongoexport `
  --username admin --password motdepasse --authenticationDatabase admin `
  --db nyc --collection restaurants `
  --queryFile /tmp/query.json `
  --out /tmp/staten_island.json

docker cp mongodb:/tmp/staten_island.json staten_island.json

(Get-Content staten_island.json | Measure-Object -Line).Lines
```

cmd :
```cmd
docker cp query.json mongodb:/tmp/query.json

docker exec mongodb mongoexport --username admin --password motdepasse --authenticationDatabase admin --db nyc --collection restaurants --queryFile /tmp/query.json --out /tmp/staten_island.json

docker cp mongodb:/tmp/staten_island.json staten_island.json

find /c /v "" staten_island.json
```

**Résultat :** *(nombre de lignes obtenu à compléter)*

`mongoexport` écrit un document JSON par ligne (format JSON Lines) — le nombre de lignes correspond donc au nombre de documents exportés, à vérifier avec `db.restaurants.countDocuments({ borough: "Staten Island" })` dans mongosh.

---

## Partie 6 — Réflexion

**R1. Les 5 V, chiffrés**

*Volume.* Le jeu de données compte 25 359 restaurants au départ (Q1), et parmi eux 3 864 ont au moins 6 notes d'inspection distinctes (Q15) — soit un historique cumulé de plusieurs dizaines de milliers de sous-documents `grades` à parcourir pour la moindre agrégation, largement au-delà de ce qu'un simple tableau en mémoire pourrait gérer efficacement sans index.

*Variété.* Le dataset mélange 85 types de cuisine distincts (Q2) et des structures hétérogènes par document : sous-documents (`address` avec `coord`), tableaux de sous-documents de longueur variable (`grades`, de 0 à plusieurs dizaines d'éléments), champs parfois absents ou incohérents (`borough: "Missing"`, Q24) — une variété structurelle qu'un schéma relationnel rigide aurait beaucoup plus de mal à absorber sans normalisation lourde.

*Véracité.* 13 documents portent un score de note strictement négatif (Q18a), une valeur sans aucun sens métier pour un compteur de points de violation. Mesuré, l'impact de cette anomalie sur le score moyen global est cependant minime : 11,434842 avec les valeurs négatives contre 11,436572 sans elles (Q18b), soit un écart d'environ 0,015 % — la preuve chiffrée que toute anomalie de véracité ne mérite pas la même urgence de correction.

**R2. CAP & BASE, appliqué à ce service**

Le restaurant de la Q11, *Morris Park Bake Shop*, vient d'être fermé pour insalubrité par un inspecteur. La donnée est mise à jour sur le nœud primaire, mais une partition réseau empêche sa réplication immédiate vers les nœuds secondaires.

**(a) Si l'on privilégie la Cohérence (C) :** un usager qui consulte la fiche du restaurant via un nœud secondaire injoignable ou non synchronisé se voit refuser la réponse (erreur, timeout, ou redirection forcée vers le primaire) plutôt que de recevoir une donnée potentiellement obsolète. Le service est momentanément **indisponible** pour une partie des usagers, mais personne ne voit jamais une information fausse.

**(b) Si l'on privilégie la Disponibilité (A) :** l'usager obtient toujours une réponse, y compris depuis un nœud secondaire pas encore synchronisé — qui affichera encore le restaurant comme ouvert et bien noté, **alors qu'il vient d'être fermé pour insalubrité**. Le service reste disponible, mais au prix d'une information sanitaire potentiellement dangereuse.

**Tranchage :** pour ce service précis (inspections sanitaires publiques), je privilégierais la **Cohérence (C)** — comportement par défaut de MongoDB, qui est CP. Le dommage accepté est une **indisponibilité ponctuelle** (l'usager ne peut pas consulter la fiche pendant quelques secondes/minutes lors d'une partition), ce qui est largement préférable à laisser un usager croire qu'un restaurant fermé pour insalubrité est encore sûr à fréquenter — l'enjeu de santé publique justifie de sacrifier la disponibilité plutôt que l'exactitude.

**R3. Embarqué vs référencé — le calcul**

**(a) Taille d'une note.**
```javascript
Object.bsonsize(db.restaurants.findOne({ restaurant_id: "30075445" }))
```
`524` octets, pour un document qui contient **6 notes** (5 notes d'origine + 1 ajoutée par `$push` en Q21).

```
taille moyenne par note ≈ 524 / 6 ≈ 87,3 octets
```

Cette estimation surestime légèrement la vraie taille d'une note isolée, puisqu'elle répartit aussi une part des champs fixes du document (`name`, `address`, `borough`, `cuisine`, `restaurant_id`, `_id`) sur les 6 notes — mais elle donne un ordre de grandeur correct.

**(b) Projection à 520 notes (10 ans, 1 inspection/semaine).**

```
taille estimée ≈ 520 × 87,3 ≈ 45 400 octets ≈ 44,3 Ko
```

À comparer à la **limite maximale d'un document BSON : 16 Mo (16 777 216 octets)**.

44,3 Ko représente environ **0,26 %** de cette limite — le modèle embarqué **tient largement** pour ce cas d'usage, même après 10 ans d'inspections hebdomadaires. Il faudrait un volume de notes environ 370 fois supérieur (soit près de 192 000 notes, ou plus de 3 600 ans d'inspections hebdomadaires) pour atteindre la limite des 16 Mo.

**(c) Avantage, limite, et seuil de bascule.**

*Avantage* du modèle embarqué : une seule lecture (`findOne`) suffit pour récupérer le restaurant **et** tout son historique de notes en une requête, sans jointure — pratique et performant pour l'usage principal de ce service (afficher la fiche complète d'un restaurant avec ses inspections).

*Limite* : chaque mise à jour du tableau `grades` (via `$push`, comme en Q21) réécrit potentiellement tout le document en mémoire côté serveur, et le document grossit indéfiniment avec le temps — un restaurant très ancien avec un historique très dense finirait par avoir un document nettement plus lourd à charger que la moyenne, même sans jamais atteindre la limite BSON.

*Seuil de bascule* : au vu du calcul ci-dessus (44,3 Ko pour 520 notes sur 10 ans, très loin des 16 Mo), rien ne justifie de basculer vers un modèle référencé pour ce cas d'usage précis. Un modèle référencé (collection `grades` séparée, avec un `restaurant_id` en clé étrangère) ne deviendrait pertinent que si le volume de notes par restaurant explosait de plusieurs ordres de grandeur — par exemple avec des inspections quotidiennes automatisées (capteurs IoT, contrôles continus) plutôt qu'humaines et ponctuelles, ce qui multiplierait le rythme d'accumulation par un facteur 7 et rapprocherait sensiblement la limite BSON sur le très long terme.