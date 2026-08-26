// ==========================================================
// CAS 1 — Transaction réussie (commit)
// ==========================================================
// Commentaire : ObjectId("5a9427648b0beebeb69579e7")
// Film associé : "The Land Beyond the Sunset", ObjectId("573a1390f29313caabcd4323")

const session = db.getMongo().startSession();
session.startTransaction();

try {
  const mflixSession = session.getDatabase("mflix");

  // Étape 1 : supprimer le commentaire
  mflixSession.comments.deleteOne({ _id: ObjectId("5a9427648b0beebeb69579e7") });

  // Étape 2 : décrémenter le compteur du film associé
  mflixSession.movies.updateOne(
    { _id: ObjectId("573a1390f29313caabcd4323") },
    { $inc: { num_mflix_comments: -1 } }
  );

  session.commitTransaction();
  print("Transaction validée : commentaire supprimé et compteur décrémenté.");
} catch (e) {
  session.abortTransaction();
  print("Transaction annulée : " + e);
} finally {
  session.endSession();
}

// Vérification (résultats obtenus) :
// db.comments.findOne({ _id: ObjectId("5a9427648b0beebeb69579e7") })
//   → null (commentaire bien supprimé)
// db.movies.findOne({ _id: ObjectId("573a1390f29313caabcd4323") }, { title:1, num_mflix_comments: 1 })
//   → { title: 'The Land Beyond the Sunset', num_mflix_comments: 1 }  (décrémenté)


// ==========================================================
// CAS 2 — Transaction annulée (abort volontaire pour test)
// ==========================================================
// Commentaire : ObjectId("5a9427648b0beebeb69579f5")


const session2 = db.getMongo().startSession();
session2.startTransaction();

try {
  const mflixSession2 = session2.getDatabase("mflix");

  // On "supprime" un commentaire valide
  mflixSession2.comments.deleteOne({ _id: ObjectId("5a9427648b0beebeb69579f5") });

  // forcer une erreur volontaire avant le commit
  throw new Error("Erreur simulée pour tester l'abort");
  mflixSession2.movies.updateOne(
    { _id: ObjectId("MOVIE_ID") },
    { $inc: { num_mflix_comments: -1 } }
  );

  session2.commitTransaction();
} catch (e) {
  session2.abortTransaction();
  print("Transaction annulée comme prévu : " + e);
} finally {
  session2.endSession();
}

// db.comments.findOne({ _id: ObjectId("5a9427648b0beebeb69579f5") })
//   → toujours présent (non null), confirmé par le test
