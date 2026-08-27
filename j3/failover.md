# failover.md — Mesures de bascule (failover)

## Tableau de synthèse

| Scénario | Commande | Délai mesuré | Nœud élu | Écritures perdues ? |
|---|---|---|---|---|
| Arrêt propre | `docker stop mongo1` | ≈ 0,73 s | mongo2 | Non observées (aucune écriture en cours pendant le test) |
| Panne brutale | `docker kill mongo1` | ≈ 10,83 s (vu du cluster) / ≈ 10,62 s (vu de l'application, `writer.py`, Q31) | mongo3 (Q21) / mongo2 (Q31, exécution différente) | **Zéro écriture perdue** — grâce à `retryWrites=true`, le driver bloque ~10,6 s le temps de l'élection puis réussit silencieusement, sans jamais renvoyer d'erreur au script (cf. `resilience.md`) |
| Retour du nœud | `docker start mongo1` | ≈ 13,19 s puis ≈ 7-8 s (priority takeover) | mongo1 reprend PRIMARY | N/A (mongo1 rattrape via l'oplog, cf. Q20) |

## Commentaire pour la DSI (SLA 99,9 % = 43 min/mois)

Le contraste entre les deux scénarios est déterminant : un arrêt maîtrisé (maintenance planifiée, `docker stop`) ne coûte qu'environ **0,73 seconde** d'indisponibilité en écriture, alors qu'une panne brutale et non préavisée (`docker kill`, équivalent d'une coupure serveur réelle) coûte environ **10,83 secondes** — un facteur **14,8×**. Cette dernière valeur est directement pilotée par `electionTimeoutMillis` (10 secondes par défaut) : c'est le temps que les secondaries doivent attendre sans heartbeat avant de déclarer le primary mort et de déclencher une élection.

Ramené au budget mensuel du SLA 99,9 % (43 minutes/mois maximum), une panne brutale isolée ne consomme qu'environ 0,4 % de ce budget — largement soutenable pour un incident occasionnel. Le risque réel pour la tenue du SLA n'est donc pas la durée d'une bascule individuelle, mais la **fréquence** des pannes brutales (chaque panne brutale coûte ~10 s ; 258 pannes brutales dans le mois épuiseraient le budget) et les priorités asymétriques qui multiplient le nombre de bascules pour des raisons non liées à une vraie panne (cf. Q19 — chaque retour de nœud favorisé déclenche une bascule supplémentaire évitable).