// geo.js — Partie B4 : requêtes géospatiales sur citibike.trips
// Point de référence : Times Square [-73.9855, 40.7580]
// Exécution : Get-Content geo.js | docker exec -i mongo-j4 mongosh -u admin -p ipssi2025 --authenticationDatabase admin citibike

// ==========================================================
// Q27 — Sans index : erreur attendue
// ==========================================================
// db.trips.find({ "start station location": { $near: {
//   $geometry: { type: "Point", coordinates: [-73.9855, 40.7580] }, $maxDistance: 500 } } })
//
// Erreur obtenue :
// MongoServerError[NoQueryExecutionPlans]: unable to find index for $geoNear query

// ==========================================================
// Q28 — Créer l'index 2dsphere, relancer la requête
// ==========================================================

print("=== Q28 : Index 2dsphere + requête $near ===");
db.trips.createIndex({ "start station location": "2dsphere" });

const proches = db.trips.find({
  "start station location": {
    $near: {
      $geometry: { type: "Point", coordinates: [-73.9855, 40.7580] },
      $maxDistance: 500
    }
  }
});

print("Nombre de résultats : " + db.trips.find({
  "start station location": {
    $near: {
      $geometry: { type: "Point", coordinates: [-73.9855, 40.7580] },
      $maxDistance: 500
    }
  }
}).count());
// Résultat obtenu : 148

print("5 premiers noms de station (triés par distance croissante) :");
proches.limit(5).forEach(t => print("  - " + t["start station name"]));
// Résultat obtenu : W 45 St & 6 Ave (x4), W 45 St & 8 Ave

// ==========================================================
// Q29 — Le piège du comptage : $near incompatible avec countDocuments
// ==========================================================
// db.trips.countDocuments({ "start station location": { $near: {...} } })
// Erreur : Location5626500 — $near exige un tri, incompatible avec un comptage.
// Solution : $geoWithin + $centerSphere (rayon en radians = mètres / 6378100)

print("=== Q29 : $geoWithin + $centerSphere ===");
print("Trajets à moins de 500m : " + db.trips.countDocuments({
  "start station location": { $geoWithin: { $centerSphere: [[-73.9855, 40.7580], 500 / 6378100] } }
}));
// Résultat obtenu : 148

print("Trajets à moins de 1000m : " + db.trips.countDocuments({
  "start station location": { $geoWithin: { $centerSphere: [[-73.9855, 40.7580], 1000 / 6378100] } }
}));
// Résultat obtenu : 774

// ==========================================================
// Q30 — $geoNear : stations à moins de 1km avec distance + départs
// ==========================================================

print("=== Q30 : $geoNear sur stations ===");
db.stations.createIndex({ position: "2dsphere" });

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
]).forEach(printjson);
// Résultat obtenu : 34 stations, la plus proche étant "W 45 St & 6 Ave" à 256 m

print("Nombre total de stations dans le rayon : " + db.stations.aggregate([
  { $geoNear: { near: { type: "Point", coordinates: [-73.9855, 40.7580] }, distanceField: "distance", maxDistance: 1000, spherical: true } },
  { $count: "nombre_stations" }
]).toArray()[0].nombre_stations);
// Résultat obtenu : 34

// $geoNear doit être le PREMIER stage : il a besoin de l'index géospatial
// de la collection SOURCE, non transformée par des stages précédents.