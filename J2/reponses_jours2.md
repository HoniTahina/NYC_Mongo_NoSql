# TP Jour 2 — Réponses

## Partie 1 — Modélisation & intégrité référentielle

**Q1.**

```javascript
db.movies.countDocuments()
```
`23539`

```javascript
db.comments.countDocuments()
```
`50304`

```javascript
db.movies.distinct("genres").length
```
`25`

**Q2.**
```javascript
db.comments.aggregate([
  { $lookup: { from: "movies", localField: "movie_id", foreignField: "_id", as: "film_associe" } },
  { $match: { film_associe: { $size: 0 } } },
  { $count: "commentaires_orphelins" }
])
```
```javascript
[ { commentaires_orphelins: 9224 } ]
```

**Q3.**
```javascript
db.comments.aggregate([
  { $group: { _id: "$movie_id" } },
  { $count: "films_references" }
])
```
```javascript
[ { films_references: 14245 } ]
```

**Q4.**

a)
```javascript
db.movies.countDocuments({ num_mflix_comments: { $exists: true } })
```
`15740`

```
pourcentage = (15740 / 23539) × 100 ≈ 66,86 %
```

b)
```javascript
db.movies.find( { title: "The Taking of Pelham 1 2 3" }, { title: 1, num_mflix_comments: 1, _id: 1 } )
```
```javascript
[
  {
    _id: ObjectId('573a13bff29313caabd5e91e'),
    title: 'The Taking of Pelham 1 2 3',
    num_mflix_comments: 437
  }
]
```

```javascript
db.comments.countDocuments({ movie_id: ObjectId("573a13bff29313caabd5e91e") })
```
`161`

c)
```
écart_absolu = |num_mflix_comments − nombre_réel| = 437 - 161 = 276
écart_% = (écart_absolu / nombre_réel) × 100 = (276 / 161) × 100 ≈ 171,4 %
```

**Q5.**
```javascript
db.movies.countDocuments({ year: { $type: "string" } })
```
`37`

Un document avec `year: 2009` (nombre) → comparé à `2000` (nombre) → 2009 ≥ 2000, matché.
Un document avec `year: "2009"` (chaîne) → comparé à `2000` (nombre) → les types diffèrent, la comparaison échoue silencieusement, le document n'est jamais retourné, même si "2009" représente sémantiquement une année postérieure à 2000.

**Q6.**
```javascript
db.movies.countDocuments({"imdb.rating": ""})
```
`61`

Pourquoi c'est un piège pour un calcul de moyenne : une note manquante est ici représentée par une chaîne vide `""` plutôt que par l'absence du champ ou `null`. Toute agrégation `$avg` sur `imdb.rating` sans filtre de type explicite risque de traiter ces 61 documents de façon incohérente selon le contexte.

## Partie 2 —  Indexation & explain()

**Q7.**

    a) stage: 'COLLSCAN', totalDocsExamined: 23539, nReturned: 105
    b) stage: 'FETCH',  totalDocsExamined: 105, nReturned: 105,

**Q8.**

    a) db.movies.countDocuments({ genres: "Drama", year: { $gte: 2000 } })
7761
    b) db.movies.createIndex({ genres: 1, "imdb.rating": -1, year: 1 }) //ESR
Equality en premier (genres) : MongoDB peut immédiatement isoler un sous-ensemble compact de l'index (uniquement les entrées où genres = "Drama"), en une seule recherche efficace dans l'arbre
Sort en second (imdb.rating) : à l'intérieur de ce sous-ensemble déjà isolé, les entrées sont déjà physiquement triées par imdb.rating (grâce à la structure de l'index) — MongoDB n'a donc rien à trier en mémoire, il lit simplement l'index dans l'ordre où il est déjà rangé
Range en dernier (year) : le filtre $gte: 2000 s'applique en dernier, comme un filtre supplémentaire sur ce sous-ensemble déjà trié
    c)  winningPlan.stage: 'FETCH'(IXSCAN), rejectedPlans.stage: 'SORT',

**Q9.**

a) db.movies.countDocuments({ title: { $regex: /Godfather/ } })
   5

b) db.movies.createIndex({ title: "text", plot: "text" })
   db.movies.countDocuments({ $text: { $search: "godfather" } })
   12

c) Écart : 12 - 5 = 7
   db.movies.aggregate([...]) → 3 films où "godfather" apparaît dans le plot mais pas le titre :
   Jane Austen's Mafia!, The Nutcracker in 3D, C(r)ook

d) db.movies.countDocuments({ $text: { $search: "godfathers" } })
   12 (identique à b) — le stemming réduit "godfathers" à la même racine que "godfather".
   Un $regex /godfathers/ aurait donné 0 résultat parmi ces 12 films (aucun ne contient
   littéralement "godfathers" avec le "s").

e) $regex reste préférable pour chercher un fragment à l'intérieur d'un mot (numéro de série,
   code, préfixe incomplet pour autocomplétion) — $text ne travaille qu'au niveau du mot entier
   après stemming, incapable d'isoler une sous-chaîne interne à un token.

**Q10.**

db.movies.getIndexes()
→ [liste vos 4 index ici : _id_, genres_1, genres_1_imdb.rating_-1_year_1, title_text_plot_text]

Index non créé manuellement : _id_ (créé automatiquement par MongoDB dès la création
de la collection, aucune action nécessaire de notre part).

db.movies.dropIndex("title_text_plot_text")

Pourquoi un index inutilisé est un coût pur :
- Ralentit chaque écriture (insert/update/delete) sur la collection, car l'index doit être
  mis à jour à chaque modification, même s'il n'est jamais consulté en lecture
- Consomme de la RAM (idéalement, un index tient en mémoire pour rester performant)
- Occupe de l'espace disque
- N'apporte aucun bénéfice en lecture puisqu'aucune requête ne s'en sert
- Détectable via db.movies.aggregate([{ $indexStats: {} }]), qui révèle les compteurs
  d'utilisation réels de chaque index

## Partie 3 —  Agrégation analytique
**Q11.**

```javascript
db.movies.aggregate([ { $unwind: "$genres" }, { $group: { _id: "$genres", nb_films: { $sum: 1 } } }, { $sort: { nb_films: -1 } }, { $limit: 5 } ] )
```
[
  { _id: 'Drama', nb_films: 13789 },
  { _id: 'Comedy', nb_films: 7024 },
  { _id: 'Romance', nb_films: 3665 },
  { _id: 'Crime', nb_films: 2678 },
  { _id: 'Thriller', nb_films: 2658 }
]

**Q12.**
```javascript
db.movies.aggregate([
|   { $match: { year: { $type: "int" } } },
|   {
|     $group: {
|       _id: { $subtract: ["$year", { $mod: ["$year", 10] }] },
|       nb_films: { $sum: 1 }
|     }
|   },
|   { $sort: { nb_films: -1 } },
|   { $limit: 3 }
| ])
```
```
[
  { _id: 2000, nb_films: 7749 },
  { _id: 2010, nb_films: 5972 },
  { _id: 1990, nb_films: 3773 }
]
```
**Q13.**
```
db.movies.aggregate([
  {
    $match: {
      genres: "Drama",
      "imdb.rating": { $type: "double" }
    }
  },
  {
    $group: {
      _id: null,
      moyenne: { $avg: "$imdb.rating" },
      nb_films: { $sum: 1 }
    }
  },
  {
    $project: {
      _id: 0,
      moyenne: { $round: ["$moyenne", 4] },
      nb_films: 1
    }
  }
])
```
```
[ { nb_films: 12377, moyenne: 6.8276 } ]
```

**Q14.**
```
db.movies.aggregate([
  { $unwind: "$directors" },
  { $group: { _id: "$directors", nb_films: { $sum: 1 } } },
  { $sort: { nb_films: -1 } },
  { $limit: 3 }
])
```
```
[
  { _id: 'Woody Allen', nb_films: 40 },
  { _id: 'John Ford', nb_films: 35 },
  { _id: 'Takashi Miike', nb_films: 34 }
]
```

**Q15.**
```
db.comments.aggregate([
  { $group: { _id: "$movie_id", nb_commentaires: { $sum: 1 } } },
  { $sort: { nb_commentaires: -1 } },
  { $limit: 5 },
  {
    $lookup: {
      from: "movies",
      localField: "_id",
      foreignField: "_id",
      as: "film"
    }
  },
  { $unwind: "$film" },
  {
    $project: {
      _id: 0,
      titre: "$film.title",
      nb_commentaires: 1
    }
  }
])
```
```
[
  { nb_commentaires: 161, titre: 'The Taking of Pelham 1 2 3' },
  { nb_commentaires: 158, titre: 'Terminator Salvation' },
  { nb_commentaires: 158, titre: "Ocean's Eleven" },
  { nb_commentaires: 158, titre: '50 First Dates' },
  { nb_commentaires: 158, titre: 'About a Boy' }
]
```
## Partie 4 —  Drivers : PyMongo

**Q16.**

Résultat du script patterns.py :
Nombre de films distincts référencés par au moins un commentaire : 14245
(cohérent avec Q3, qui donnait le même chiffre par une méthode différente)

Nombre de films avec un compteur incohérent : 12244

Rapporté aux 15740 films portant le champ num_mflix_comments (Q4a) :
12244 / 15740 × 100 ≈ 77,79 % des compteurs pré-calculés étaient faux.

**Q17.**

bulk_write avec UpdateOne pour chaque film incohérent.
Documents modifiés (modifiedCount) : 12244
Re-vérification (relance de la logique Q16) : 0 incohérence restante — confirmé.

**Q18.**

Subset Pattern appliqué sur les 10 films les plus commentés.
Vérification sur "The Taking of Pelham 1 2 3" : 3 commentaires embarqués dans
recent_comments, triés par date décroissante :
- Robert Baratheon (2017-06-28)
- Shireen Baratheon (2016-12-18)
- Deborah Kennedy (2016-09-22)

Pourquoi 3 commentaires et pas les 161 : le document movie doit rester de taille
bornée (éviter de s'approcher de la limite BSON de 16 Mo sur les films les plus
commentés) ; l'usage principal (aperçu récent sous la fiche film) ne nécessite
qu'un petit échantillon ; la donnée complète reste consultable dans la collection
comments, qui fait référence.

## Partie 5 — Transaction ACID multi-documents
**Q19.**

Prérequis : instance en replica set démarrée séparément (conteneur mongo-rs,
port 27018), avec réimport de movies et comments.

**CAS 1 — Transaction réussie (commit) :**

Commentaire testé : _id: ObjectId("5a9427648b0beebeb69579e7")
Film associé : _id: ObjectId("573a1390f29313caabcd4323"), "The Land Beyond the Sunset"

session.startTransaction() → deleteOne(commentaire) + updateOne($inc: -1) → commitTransaction()

Vérifications après commit :
- db.comments.findOne({_id: ...}) → null (commentaire bien supprimé)
- db.movies.findOne({_id: ...}) → num_mflix_comments: 1 (décrémenté)

**CAS 2 — Transaction annulée (abort volontaire) :**

Un deuxième commentaire (avec film valide) est supprimé, puis une erreur est
levée volontairement AVANT le commit → abortTransaction() déclenché.

Vérification après abort :
- db.comments.findOne({_id: ...}) → toujours présent (non-null)
→ Preuve que le deleteOne exécuté avant l'erreur a bien été annulé dans son
intégralité, malgré son exécution apparente dans le flux du code.

**Ce que garantit chaque lettre ACID ici :**

- Atomicity : suppression + décrément forment un tout indivisible — le CAS 2
  démontre que même une opération déjà "exécutée" (le deleteOne) est annulée
  si la transaction échoue avant le commit.
- Consistency : num_mflix_comments reste toujours synchronisé avec le nombre
  réel de commentaires, jamais dans un état intermédiaire incohérent.
- Isolation : aucune requête concurrente ne peut observer un état partiel
  (commentaire supprimé sans compteur décrémenté, ou l'inverse) pendant
  l'exécution de la transaction.
- Durability : une fois commitTransaction() validé (CAS 1), le changement
  est définitivement persisté, même en cas de panne immédiatement après.

## Partie 6 — Réflexion
 
**R1. Ce que le SGBD ne fait plus pour vous**
 
Au vu de la Partie 1, la responsabilité de l'**intégrité référentielle** passe entièrement du SGBD vers l'application. Contrairement à une base relationnelle où une contrainte de clé étrangère empêcherait la création d'un commentaire pointant vers un film inexistant (ou déclencherait une suppression en cascade), MongoDB n'offre aucune garantie de ce type. Le chiffre le prouve : **9224 commentaires sur 50304 (Q2) pointent vers un film qui n'existe pas**, soit :
```
9224 / 50304 × 100 ≈ 18,34 %
```
— près d'un commentaire sur cinq est orphelin.
 
Deux stratégies pour éviter ce problème côté application :
1. **Vérifier l'existence du film avant chaque insertion de commentaire** (un `findOne` sur `movies._id` avant le `insertOne` sur `comments`) — coûte une requête réseau supplémentaire à chaque écriture (latence, charge accrue), mais garantit l'intégrité au moment de la création.
2. **Utiliser une transaction ACID multi-documents** (comme en Q19) pour lier la création du commentaire à une vérification atomique du film — plus robuste contre les race conditions, mais ajoute la complexité et le coût de performance des transactions (10-40 % vs write simple, cf. cours), et nécessite un replica set.
Aucune des deux stratégies n'élimine le risque a posteriori (un film supprimé après coup laisse quand même des commentaires orphelins) — une purge périodique reste nécessaire en complément.
 
**R2. Embed vs reference — la borne**
 
Pour la relation film ↔ commentaires, référencer est le bon choix. Le film le plus commenté (*The Taking of Pelham 1 2 3*) porte **161 commentaires** (Q15). Un commentaire pèse environ **270 octets** (mesuré via `Object.bsonsize` sur un document `comments`). Si l'on imbriquait tous les commentaires du film le plus actif, le tableau embarqué atteindrait environ :
```
161 × 270 ≈ 43 470 octets ≈ 42,5 Ko
```
— soit à peine **0,26 %** de la limite BSON de 16 Mo.
 
Ce n'est donc **pas** la limite des 16 Mo qui tranche ici — même le film le plus commenté du catalogue en est extraordinairement loin. La vraie raison de choisir reference plutôt qu'embed est **structurelle**, pas liée à la taille : les commentaires ont une **existence propre** (un utilisateur consulte parfois un commentaire isolément, via une recherche ou une modération globale, indépendamment du film), sont écrits **fréquemment et indépendamment** du film (un nouveau commentaire ne doit pas nécessiter de réécrire tout le document film), et représentent une relation **1:beaucoup non bornée dans le temps** — un film ancien continue d'accumuler des commentaires indéfiniment.
 
On imbriquerait quand même dans un cas précis : pour un **sous-ensemble borné et à usage spécifique**, comme le Subset Pattern appliqué en Q18 — embarquer seulement les 3 commentaires les plus récents pour un affichage rapide en aperçu, tout en gardant la collection `comments` complète comme source de vérité.
 
**R3. ESR — vérifié par l'expérience**
 
Réexpliqué avec mes mots : l'ordre Equality → Sort → Range est optimal car un index B-Tree trie physiquement ses entrées champ par champ dans l'ordre déclaré. Placer l'égalité en premier permet d'isoler immédiatement un sous-ensemble compact de l'index ; placer le tri en second exploite le fait que ce sous-ensemble est déjà rangé dans le bon ordre, sans calcul supplémentaire ; placer la plage en dernier filtre finement ce sous-ensemble déjà trié.
 
Second index créé (mauvais ordre) :
```javascript
db.movies.createIndex({ genres: 1, year: 1, "imdb.rating": -1 })
```
 
Requête forcée avec `.hint()` :
```javascript
db.movies.find(
  { genres: "Drama", year: { $gte: 2000 } }
).sort({ "imdb.rating": -1 }).hint({ genres: 1, year: 1, "imdb.rating": -1 }).explain("executionStats")
```
 
| Métrique | Bon ordre ESR (Q8) | Mauvais ordre (R3) |
|---|---|---|
| Index | `{ genres:1, "imdb.rating":-1, year:1 }` | `{ genres:1, year:1, "imdb.rating":-1 }` |
| `winningPlan` | `FETCH → IXSCAN` (pas de SORT) | `FETCH → SORT → IXSCAN` |
| Stage SORT ? | Non | **Oui** |
| `totalKeysExamined` | 7834 | 7761 |
| `totalDocsExamined` | 7761 | 7761 |
| `executionTimeMillis` | 150 ms | 121 ms |
 
**(a)** Oui, un stage `SORT` apparaît bien avec le mauvais ordre — visible dans `winningPlan.inputStage.stage: 'SORT'`, avec `sortPattern: { 'imdb.rating': -1 }`, opérant sur les 7761 documents déjà récupérés par l'`IXSCAN`.
 
**(b)** Contre-intuitivement, le mauvais ordre est ici **plus rapide en temps brut** (121 ms vs 150 ms) — mais c'est trompeur : `totalKeysExamined` est quasiment identique (7761 vs 7834), donc le vrai coût du `SORT` supplémentaire ne se voit pas dans ces métriques déterministes à ce volume. Le `SORT` opère en mémoire sur `totalDataSizeSorted: 625437` octets (~610 Ko) — largement sous la limite mémoire, donc rapide ici. Mais ce coût grandirait fortement avec un volume de résultats plus important, jusqu'à risquer de dépasser la limite mémoire.
 
**(c)** Si le tri en mémoire dépasse les **32 Mo** autorisés par défaut, MongoDB lève une erreur explicite de dépassement mémoire, **sauf si `allowDiskUse: true`** est spécifié dans la requête, auquel cas MongoDB déverse le tri sur disque (plus lent, mais fonctionnel) plutôt que d'échouer.
 
**R4. Patterns — le bénéfice et sa facture**
 
Le champ `num_mflix_comments` illustre le Computed Pattern. Le **bénéfice** se mesure en évitant un recomptage coûteux à l'affichage : sans ce pattern, chaque consultation d'un film parmi les **14245** ayant au moins un commentaire (Q3) nécessiterait un `countDocuments` sur `comments` — un coût multiplié par le nombre de vues, alors qu'avec le pattern, la lecture du film suffit.
 
Le **risque** est tout aussi chiffrable et sévère : sur les **15740** films portant le champ (Q4a), **12244** avaient un compteur incohérent avec la réalité (Q16), soit :
```
12244 / 15740 × 100 ≈ 77,79 %
```
— plus des trois quarts des compteurs pré-calculés étaient faux avant correction.
 
**Conclusion** : ce pattern n'est acceptable en production qu'à la condition d'un **mécanisme de synchronisation systématique et fiable** (transaction ACID à chaque écriture liée, comme en Q19, ou un job de réconciliation périodique comme celui de Q16-Q17) — sans cela, le gain de performance en lecture se paie d'une dérive silencieuse et massive de la donnée affichée, comme le prouve le taux de 77,79 % observé ici.

