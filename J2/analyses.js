// analyses.js — Partie 3 : agrégations analytiques sur la base mflix
// Exécution : docker exec -i mongodb mongosh -u admin -p motdepasse --authenticationDatabase admin mflix < analyses.js

// ==========================================================
// Q11. Top 5 des genres par nombre de films
// ==========================================================
// $unwind déplie le tableau "genres" : un film avec 2 genres devient
// 2 documents distincts, chacun comptabilisé séparément.

print("=== Q11. Top 5 des genres par nombre de films ===");
db.movies.aggregate([
  { $unwind: "$genres" },
  { $group: { _id: "$genres", nb_films: { $sum: 1 } } },
  { $sort: { nb_films: -1 } },
  { $limit: 5 }
]);
// Résultat obtenu :
// Drama     : 13789
// Comedy    : 7024
// Romance   : 3665
// Crime     : 2678
// Thriller  : 2658


// ==========================================================
// Q12. Nombre de films par décennie, top 3
// ==========================================================
// $match { year: { $type: "int" } } exclut les années mal typées (Q5)
// avant tout calcul, pour ne pas fausser le regroupement.
// Décennie = year - (year % 10), via $subtract et $mod.

print("=== Q12. Top 3 des décennies par nombre de films ===");
db.movies.aggregate([
  { $match: { year: { $type: "int" } } },
  {
    $group: {
      _id: { $subtract: ["$year", { $mod: ["$year", 10] }] },
      nb_films: { $sum: 1 }
    }
  },
  { $sort: { nb_films: -1 } },
  { $limit: 3 }
]);
// Résultat obtenu :
// 2000 : 7749 films
// 2010 : 5972 films
// 1990 : 3773 films


// ==========================================================
// Q13. Note IMDB moyenne des films Drama (notes numériques uniquement)
// ==========================================================
// $type: "double" exclut les imdb.rating égaux à "" (Q6) et tout
// autre type non numérique, pour un calcul de moyenne fiable.

print("=== Q13. Note IMDB moyenne des films Drama ===");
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
]);
// Résultat obtenu : moyenne = 6.8276, sur 12377 films


// ==========================================================
// Q14. Top 3 réalisateurs par nombre de films
// ==========================================================
// Même logique que Q11 : $unwind sur le tableau "directors"
// avant de grouper, car un film peut avoir plusieurs réalisateurs.

print("=== Q14. Top 3 réalisateurs par nombre de films ===");
db.movies.aggregate([
  { $unwind: "$directors" },
  { $group: { _id: "$directors", nb_films: { $sum: 1 } } },
  { $sort: { nb_films: -1 } },
  { $limit: 3 }
]);
// Résultat obtenu :
// Woody Allen    : 40 films
// John Ford      : 35 films
// Takashi Miike  : 34 films


// ==========================================================
// Q15. Top 5 des films les plus commentés ($lookup inversé)
// =========================================================
// On part de "comments" (pas "movies") : $group par movie_id,
// $sort + $limit AVANT le $lookup pour ne joindre que les 5
// documents finaux (performance), puis $lookup vers movies
// pour récupérer le titre.

print("=== Q15. Top 5 des films les plus commentés ===");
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
]);
// Résultat obtenu :
// The Taking of Pelham 1 2 3 : 161 commentaires
// Terminator Salvation       : 158 commentaires
// Ocean's Eleven             : 158 commentaires
// 50 First Dates             : 158 commentaires
// About a Boy                : 158 commentaires