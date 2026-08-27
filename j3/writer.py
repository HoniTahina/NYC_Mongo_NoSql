# writer.py — écrit un document par seconde dans census.heartbeat et
# journalise l'horodatage, le primary courant, et le résultat de l'écriture.
#
# Usage :
#   python writer.py "<URI_DE_CONNEXION>"
#
# Exemples d'URI (voir Q29-Q32 du TP) :
#   mongodb://localhost:27017,localhost:27018,localhost:27019/?replicaSet=rs0
#   mongodb://mongo1:27017,mongo2:27017,mongo3:27017/?replicaSet=rs0&retryWrites=true
#   ... avec retryWrites=false pour comparer (Q32)
#
# Le script tourne pendant DUREE_SECONDES, puis affiche un récapitulatif
# (écritures réussies / échouées, comparé au count_documents réel).

import sys
import time
from datetime import datetime, timezone

from pymongo import MongoClient
from pymongo.errors import PyMongoError

DUREE_SECONDES = 60  # durée totale d'exécution du script

if len(sys.argv) < 2:
    print("Usage: python writer.py \"<URI_DE_CONNEXION>\"")
    sys.exit(1)

uri = sys.argv[1]

# serverSelectionTimeoutMS=5000 : le driver attend au maximum 5s pour
# trouver un serveur disponible avant de lever une erreur 
client = MongoClient(uri, serverSelectionTimeoutMS=5000)
db = client["census"]
heartbeat = db["heartbeat"]
from pymongo import WriteConcern
heartbeat = heartbeat.with_options(write_concern=WriteConcern(w="majority"))

print(f"Connexion : {uri}")
print(f"Topologie découverte : {client.topology_description.topology_type_name}")
print("Démarrage de l'écriture (1 document/seconde)...\n")

succes = 0
echecs = 0

debut = time.time()
compteur = 0

try:
    while time.time() - debut < DUREE_SECONDES:
        compteur += 1
        horodatage = datetime.now(timezone.utc).isoformat()

        try:
            hello = client.admin.command("hello")
            primary_actuel = hello.get("primary", "AUCUN")
        except PyMongoError:
            primary_actuel = "INCONNU"

        try:
            heartbeat.insert_one({"seq": compteur, "ts": horodatage})
            succes += 1
            print(f"[{horodatage}] seq={compteur:4d} primary={primary_actuel:20s} OK")
        except PyMongoError as e:
            echecs += 1
            print(f"[{horodatage}] seq={compteur:4d} primary={primary_actuel:20s} ECHEC: {type(e).__name__}: {e}")

        time.sleep(1)

except KeyboardInterrupt:
    print("\nInterruption manuelle (Ctrl+C).")

# ---------------------------------------------------------
# Récapitulatif final
# ---------------------------------------------------------
print("\n=== Récapitulatif ===")
print(f"Écritures tentées   : {compteur}")
print(f"Écritures réussies (comptées par le script) : {succes}")
print(f"Écritures échouées (comptées par le script) : {echecs}")

vrai_compte = heartbeat.count_documents({})
print(f"count_documents() réel dans la collection    : {vrai_compte}")
print(f"Écart (succès script - count réel)           : {succes - vrai_compte}")

client.close()