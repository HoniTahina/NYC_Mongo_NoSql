// Exécution : docker exec -i mongo-ipssi mongosh -u admin -p ipssi2025 --authenticationDatabase admin nyc < rapport.js

print("========================================");
print("  RAPPORT — Base nyc / collection restaurants");
print("========================================");
print("");

// 1. Nombre total de restaurants
const total = db.restaurants.countDocuments({});
print("1. Nombre total de restaurants : " + total);
print("");

// 2. Top 5 des cuisines les plus fréquentes
print("2. Top 5 des cuisines les plus fréquentes :");

const cuisines = db.restaurants.distinct("cuisine");
const cuisineCounts = new Map();

cuisines.forEach(function (cuisine) {
  const count = db.restaurants.countDocuments({ cuisine: cuisine });
  cuisineCounts.set(cuisine, count);
});

// Tri décroissant par nombre de restaurants
const cuisinesTriees = Array.from(cuisineCounts.entries()).sort(function (a, b) {
  return b[1] - a[1];
});

const top5 = cuisinesTriees.slice(0, 5);

top5.forEach(function (entry, index) {
  print("   " + (index + 1) + ". " + entry[0] + " : " + entry[1] + " restaurants");
});
print("");

// 3. Nombre de restaurants par arrondissement
print("3. Nombre de restaurants par arrondissement :");

const boroughs = db.restaurants.distinct("borough");

boroughs.forEach(function (borough) {
  const count = db.restaurants.countDocuments({ borough: borough });
  print("   - " + borough + " : " + count);
});
print("");

print("========================================");
print("  Fin du rapport");
print("========================================");