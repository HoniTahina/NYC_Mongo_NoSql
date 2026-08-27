# watch_primary.py — surveille le cluster et affiche chaque changement de primary
# Usage : python watch_primary.py [nom_du_noeud]
#   nom_du_noeud : mongo1 (défaut), mongo2, ou mongo3 

import sys
import time
from pymongo import MongoClient
from pymongo.errors import PyMongoError

PORTS = {
    "mongo1": 27017,
    "mongo2": 27018,
    "mongo3": 27019,
}

noeud = sys.argv[1] if len(sys.argv) > 1 else "mongo1"
port = PORTS.get(noeud, 27017)

uri = f"mongodb://localhost:{port}/?serverSelectionTimeoutMS=2000&directConnection=true"

print(f"Surveillance du cluster via {noeud} (localhost:{port})")
print("Ctrl+C pour arrêter.\n")

client = MongoClient(uri)

t0 = time.time()
dernier_primary = None
derniere_seconde_affichee = -1

while True:
    t = time.time() - t0
    try:
        hello = client.admin.command("hello")
        primary_actuel = hello.get("primary")
    except PyMongoError as e:
        primary_actuel = None
        print(f"[t={t:7.2f}s] Erreur de connexion : {e}")

    if primary_actuel != dernier_primary:
        print(f"\n[t={t:7.2f}s] Changement de primary : {dernier_primary} -> {primary_actuel}")
        dernier_primary = primary_actuel
    else:
        seconde_courante = int(t)
        if seconde_courante != derniere_seconde_affichee:
            print(f"[t={t:7.2f}s] .", end="\r")
            derniere_seconde_affichee = seconde_courante

    time.sleep(0.3)