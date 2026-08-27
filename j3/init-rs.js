// init-rs.js — Initialisation du Replica Set rs0
// Exécution : docker exec -i mongo1 mongosh < init-rs.js
// Execution powershell : Get-Content init-rs.js | docker exec -i mongo1 mongosh

rs.initiate({
  _id: "rs0",
  members: [
    { _id: 0, host: "mongo1:27017", priority: 2 },
    { _id: 1, host: "mongo2:27017", priority: 1 },
    { _id: 2, host: "mongo3:27017", priority: 1 }
  ]
});