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
