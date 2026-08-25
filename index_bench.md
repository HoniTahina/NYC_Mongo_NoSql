## Q7 — Index multi-clés sur `genres`

**Requête testée :** `db.movies.find({ genres: "Film-Noir" })`

| Métrique | Sans index (COLLSCAN) | Avec index (IXSCAN multi-clés) |
|---|---|---|
| stage | COLLSCAN | FETCH → IXSCAN |
| isMultiKey | — | true |
| totalKeysExamined | 0 | 105 |
| totalDocsExamined | 23539 | 105 |
| nReturned | 105 | 105 |
| executionTimeMillis | 56 ms | 8 ms |

**Analyse :** l'index multi-clés sur `genres` (tableau) permet de passer d'un parcours complet
de la collection (23539 documents examinés pour 105 retournés, ratio 224:1) à un accès direct
via l'index (105 examinés = 105 retournés, ratio 1:1), avec un gain de temps réel d'environ 7×
(56 ms → 8 ms). `isMultiKey: true` confirme que MongoDB indexe chaque élément du tableau
`genres` séparément.

## Q8 — Index composé & règle ESR

**Filtre :** `{ genres: "Drama", year: { $gte: 2000 } }`, trié par `imdb.rating` décroissant
**Nombre de films correspondants (a) :** 7761

**Index créé (b) :** `db.movies.createIndex({ genres: 1, "imdb.rating": -1, year: 1 })`

**Ordre ESR justifié :**
- `genres` (Equality) : filtre par égalité stricte → isole un sous-ensemble compact de l'index
- `imdb.rating` (Sort) : à l'intérieur de ce sous-ensemble, les entrées sont déjà triées par rating → aucun tri en mémoire nécessaire
- `year` (Range) : filtre par plage, appliqué en dernier sur les entrées déjà triées

**Vérification (c) :** le `winningPlan` est `FETCH → IXSCAN`, **sans stage SORT** — le tri est bien couvert par l'index. MongoDB a d'ailleurs explicitement rejeté (`rejectedPlans`) un plan alternatif qui aurait nécessité un SORT en mémoire, confirmant que l'ordre ESR choisi est optimal.

| Métrique | Valeur |
|---|---|
| stage | FETCH → IXSCAN (pas de SORT) |
| totalKeysExamined | 7834 |
| totalDocsExamined | 7761 |
| nReturned | 7761 |
| executionTimeMillis | 150 ms |

## Q9 — Index text vs $regex

**Contexte :** comparer une recherche par sous-chaîne (`$regex`, sans index dédié) à une
recherche full-text (`$text`, avec index text sur `title` + `plot`).

**Index créé :** `db.movies.createIndex({ title: "text", plot: "text" })`

| Approche | Requête | Résultats | Champs couverts |
|---|---|---|---|
| `$regex` (sans index text) | `{ title: { $regex: /Godfather/ } }` | 5 | `title` uniquement |
| `$text` (avec index text) | `{ $text: { $search: "godfather" } }` | 12 | `title` + `plot` |
| `$text` (pluriel, stemming) | `{ $text: { $search: "godfathers" } }` | 12 (identique) | `title` + `plot` |

**Analyse :**
- L'écart de 7 résultats (12 vs 5) ne vient pas d'un gain de performance sur la même requête,
  mais d'une **couverture différente** : `$text` recherche dans deux champs (`title` + `plot`)
  et normalise les mots (minuscules, stemming), alors que le `$regex` était limité au seul
  champ `title` avec correspondance exacte de la chaîne.
- Le stemming de `$text` unifie singulier/pluriel ("godfather" = "godfathers"), un comportement
  qu'un `$regex` ne peut pas reproduire sans écrire un motif équivalent à la main
  (`/godfathers?/`), et qui ne gérerait de toute façon pas les autres formes grammaticales
  (verbes conjugués, etc.).
- **Limite du $text** : contrairement à `$regex`, il est incapable de matcher une sous-chaîne
  à l'intérieur d'un mot (voir Q9e) — les deux approches restent donc complémentaires selon
  le besoin (recherche de concept/mot vs recherche de fragment technique).