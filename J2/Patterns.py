from pymongo import MongoClient, UpdateOne

# ---------------------------------------------------------
# Connexion — MongoClient créé UNE fois par application
# ---------------------------------------------------------
client = MongoClient("mongodb://admin:motdepasse@localhost:27017/?authSource=admin")
db = client["mflix"]
movies = db["movies"]
comments = db["comments"]


# ==========================================================
# Q16. Computed Pattern — réconciliation
# ==========================================================

def reconcilier_compteurs():
    print("=== Q16. Réconciliation du Computed Pattern ===")

    # 1) Vrai nombre de commentaires par film, calculé en une seule requête
    pipeline = [
        {"$group": {"_id": "$movie_id", "vrai_compte": {"$sum": 1}}}
    ]
    vrais_comptes = {
        doc["_id"]: doc["vrai_compte"]
        for doc in comments.aggregate(pipeline)
    }
    print(f"Nombre de films distincts référencés par au moins un commentaire : {len(vrais_comptes)}")

    # 2) Comparaison avec le champ pré-calculé num_mflix_comments de chaque film
    incoherents = 0
    ecarts = []  # on garde le détail pour Q17 (correction) et pour le rapport

    for film in movies.find(
        {"num_mflix_comments": {"$exists": True}},
        {"_id": 1, "title": 1, "num_mflix_comments": 1}
    ):
        vrai_compte = vrais_comptes.get(film["_id"], 0)  # 0 si le film n'a aucun commentaire
        if film["num_mflix_comments"] != vrai_compte:
            incoherents += 1
            ecarts.append({
                "_id": film["_id"],
                "title": film["title"],
                "ancien": film["num_mflix_comments"],
                "vrai": vrai_compte
            })

    print(f"Nombre de films avec un compteur incohérent : {incoherents}")
    return vrais_comptes, ecarts


# ===========================================================
# Q17. Correction du compteur via bulk_write (UpdateOne)
# ===========================================================
def corriger_compteurs(vrais_comptes):
    print("\n=== Q17. Correction des compteurs (bulk_write) ===")

    operations = []
    for film in movies.find(
        {"num_mflix_comments": {"$exists": True}},
        {"_id": 1, "num_mflix_comments": 1}
    ):
        vrai_compte = vrais_comptes.get(film["_id"], 0)
        if film["num_mflix_comments"] != vrai_compte:
            operations.append(
                UpdateOne(
                    {"_id": film["_id"]},
                    {"$set": {"num_mflix_comments": vrai_compte}}
                )
            )

    if not operations:
        print("Aucune correction nécessaire.")
        return

    result = movies.bulk_write(operations)
    print(f"Documents modifiés (modifiedCount) : {result.modified_count}")


def verifier_apres_correction():
    """Relance la logique de Q16 pour confirmer 0 incohérence après correction."""
    print("\n=== Re-vérification après correction ===")
    pipeline = [
        {"$group": {"_id": "$movie_id", "vrai_compte": {"$sum": 1}}}
    ]
    vrais_comptes = {
        doc["_id"]: doc["vrai_compte"]
        for doc in comments.aggregate(pipeline)
    }

    incoherents = 0
    for film in movies.find(
        {"num_mflix_comments": {"$exists": True}},
        {"_id": 1, "num_mflix_comments": 1}
    ):
        vrai_compte = vrais_comptes.get(film["_id"], 0)
        if film["num_mflix_comments"] != vrai_compte:
            incoherents += 1

    print(f"Nombre de films encore incohérents : {incoherents}")


# ==========================================================
# Q18. Subset Pattern — 3 commentaires récents embarqués
# ==========================================================
# Pour les 10 films les plus commentés, on embarque un champ
# "recent_comments" contenant seulement les 3 commentaires les plus
# récents (date décroissante), avec seulement {name, text, date}.
# On n'embarque que 3 (et pas les 161) car :
#   - la donnée complète existe déjà et reste consultable dans "comments"
#   - le document movie doit rester de taille bornée (pas de croissance
#     illimitée, cf. limite BSON 16 Mo)
#   - l'usage principal (afficher un aperçu récent sous la fiche film)
#     ne nécessite qu'un petit échantillon, pas l'historique complet

def appliquer_subset_pattern():
    print("\n=== Q18. Subset Pattern — 3 commentaires récents ===")

    # 1) Identifier les 10 films les plus commentés
    top10 = list(comments.aggregate([
        {"$group": {"_id": "$movie_id", "nb": {"$sum": 1}}},
        {"$sort": {"nb": -1}},
        {"$limit": 10}
    ]))

    for entry in top10:
        movie_id = entry["_id"]

        # 2) Récupérer les 3 commentaires les plus récents pour ce film
        recents = list(comments.find(
            {"movie_id": movie_id},
            {"_id": 0, "name": 1, "text": 1, "date": 1}
        ).sort("date", -1).limit(3))

        # 3) Embarquer ce sous-ensemble dans le document movie
        movies.update_one(
            {"_id": movie_id},
            {"$set": {"recent_comments": recents}}
        )

    print(f"Subset Pattern appliqué sur {len(top10)} films.")

    # 4) Vérification sur un film : le tableau doit contenir 3 sous-documents
    film_test = movies.find_one(
        {"_id": top10[0]["_id"]},
        {"title": 1, "recent_comments": 1}
    )
    print(f"\nVérification sur '{film_test['title']}' :")
    print(f"Nombre de commentaires embarqués : {len(film_test['recent_comments'])}")
    for c in film_test["recent_comments"]:
        print(f"  - {c['name']} ({c['date']})")


# ==========================================================
# Exécution
# ==========================================================
if __name__ == "__main__":
    vrais_comptes, ecarts = reconcilier_compteurs()
    corriger_compteurs(vrais_comptes)
    verifier_apres_correction()
    appliquer_subset_pattern()

    client.close()