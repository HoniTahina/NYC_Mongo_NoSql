// pipelines.js — Partie B1 à B3 : pipelines d'agrégation sur citibike.trips
// Exécution : Get-Content pipelines.js | docker exec -i mongo-j4 mongosh -u admin -p ipssi2025 --authenticationDatabase admin citibike

// ==========================================================
// Q12 — Top 5 des stations de départ par nombre de trajets
// ==========================================================

print("=== Q12 : Top 5 stations de départ ===");
db.trips.aggregate([
  { $group: { _id: "$start station name", n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 5 }
]).forEach(printjson);
// Résultat obtenu :
// Central Park S & 6 Ave : 114
// Lafayette St & E 8 St  : 99
// Carmine St & 6 Ave     : 95
// Broadway & E 14 St     : 93
// E 17 St & Broadway     : 86

// ==========================================================
// Q13 — Répartition par type d'abonnement (nombre + durée moyenne)
// ==========================================================

print("=== Q13 : Répartition par usertype ===");
db.trips.aggregate([
  {
    $group: {
      _id: "$usertype",
      n: { $sum: 1 },
      duree_moyenne: { $avg: "$tripduration" }
    }
  }
]).forEach(printjson);
// Résultat obtenu :
// Subscriber : n=8011, duree_moyenne=762.36 s
// Customer   : n=1989, duree_moyenne=2610.71 s
// Rapport : 2610.71 / 762.36 ≈ 3.42x
// (chiffres à réutiliser en Q21 après exclusion des trajets > 3h)

// ==========================================================
// Q14 — Trajets par jour (start time), triés chronologiquement
// ==========================================================

print("=== Q14 : Trajets par jour ===");
db.trips.aggregate([
  { $group: { _id: { $dateTrunc: { date: "$start time", unit: "day" } }, n: { $sum: 1 } } },
  { $sort: { _id: 1 } }
]).forEach(printjson);
// Résultat obtenu : seulement 2 jours (1er et 2 janvier 2016)
// 2016-01-01 : 6348
// 2016-01-02 : 3652
// Cohérent avec Q11 : les DEPARTS ont lieu sur 2 jours, mais certains
// trajets très longs (cf. Q20) ne se terminent (stop time) que le 5 janvier.

// ==========================================================
// Q15 — Heure de pointe (top 5 des heures de départ)
// ==========================================================

print("=== Q15 : Heure de pointe ===");
db.trips.aggregate([
  { $group: { _id: { $hour: "$start time" }, n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 5 }
]).forEach(printjson);
// Résultat obtenu : pic entre 11h et 15h (13h en tête, 1061 trajets)
// PAS un profil domicile-travail (pas de double pic 7-9h/17-19h)
// Explication : 1er janvier 2016 = vendredi férié (Nouvel An),
// 2 janvier 2016 = samedi — aucun jour ouvré dans le jeu de données.

// ==========================================================
// Q16 — Distribution des durées avec $bucket
// ==========================================================

print("=== Q16 : Distribution des durées ($bucket) ===");
db.trips.aggregate([
  {
    $bucket: {
      groupBy: "$tripduration",
      boundaries: [0, 300, 600, 1800, 3600, 1000000],
      output: { n: { $sum: 1 } }
    }
  }
]).forEach(printjson);
// Résultat obtenu :
// 0-300s (0-5min)    : 2009
// 300-600s (5-10min) : 3136
// 600-1800s (10-30min): 3953  <-- tranche la plus peuplée (~40%)
// 1800-3600s (30-60min): 652
// 3600s+ (>1h)        : 250

// ==========================================================
// Q17 — Boucles (départ = arrivée), via $expr
// ==========================================================

print("=== Q17 : Boucles (départ = arrivée) ===");
print(db.trips.countDocuments({
  $expr: { $eq: ["$start station id", "$end station id"] }
}));
// Résultat obtenu : 316

// ==========================================================
// Q24 — $merge : créer la collection dérivée "stations"
// ==========================================================

print("=== Q24 : Création de la collection stations ($merge) ===");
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
]);
print("Nombre de stations : " + db.stations.countDocuments({}));
db.stations.find().sort({ departs: -1 }).limit(3).forEach(printjson);
// Résultat obtenu : 462 stations
// Top 3 : Central Park S & 6 Ave (114), Lafayette St & E 8 St (99),
//         Carmine St & 6 Ave (95) — cohérent avec Q12

// ==========================================================
// Q26 — $lookup : top 5 des stations d'arrivée avec leur nom
// ==========================================================

print("=== Q26 : Top 5 stations d'arrivée ===");
db.trips.aggregate([
  { $group: { _id: "$end station id", n: { $sum: 1 } } },
  { $sort: { n: -1 } },
  { $limit: 5 },
  { $lookup: { from: "stations", localField: "_id", foreignField: "_id", as: "station" } },
  { $project: { _id: 0, nom: { $first: "$station.nom" }, arrivees: "$n" } }
]).forEach(printjson);
// Résultat obtenu :
// E 17 St & Broadway (96), Central Park S & 6 Ave (95),
// Broadway & E 14 St (91), W 21 St & 6 Ave (85), West St & Chambers St (85)
// 3 stations communes avec le top 5 départs (Q12) : Central Park S & 6 Ave,
// Broadway & E 14 St, E 17 St & Broadway