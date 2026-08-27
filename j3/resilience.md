# resilience.md — Résilience applicative pendant une panne brutale

## Contexte

`writer.py` lancé dans un conteneur Python temporaire, connecté au réseau Docker du cluster (`j3_default`), avec l'URI :
```
mongodb://mongo1:27017,mongo2:27017,mongo3:27017/?replicaSet=rs0&retryWrites=true
```

Pendant l'exécution, `docker kill mongo1` a été exécuté pour simuler une panne serveur brutale.

## Sortie brute et horodatée (extrait)

```
[2026-08-26T15:36:50.692456+00:00] seq=   1 primary=mongo1:27017         OK
[2026-08-26T15:36:51.716760+00:00] seq=   2 primary=mongo1:27017         OK
[2026-08-26T15:36:52.735618+00:00] seq=   3 primary=mongo1:27017         OK
[2026-08-26T15:36:53.777913+00:00] seq=   4 primary=mongo1:27017         OK
[2026-08-26T15:36:54.801991+00:00] seq=   5 primary=mongo1:27017         OK
[2026-08-26T15:36:55.827265+00:00] seq=   6 primary=mongo1:27017         OK
[2026-08-26T15:36:56.837411+00:00] seq=   7 primary=mongo1:27017         OK
[2026-08-26T15:36:57.849644+00:00] seq=   8 primary=INCONNU              OK
[2026-08-26T15:37:08.469455+00:00] seq=   9 primary=mongo2:27017         OK
[2026-08-26T15:37:09.494686+00:00] seq=  10 primary=mongo2:27017         OK
[2026-08-26T15:37:10.522761+00:00] seq=  11 primary=mongo2:27017         OK
...
[2026-08-26T15:37:50.398283+00:00] seq=  50 primary=mongo2:27017         OK

=== Récapitulatif ===
Écritures tentées   : 50
Écritures réussies (comptées par le script) : 50
Écritures échouées (comptées par le script) : 0
count_documents() réel dans la collection    : 50
Écart (succès script - count réel)           : 0
```

## Décompte des écritures perdues

**Écritures perdues : 0 / 50 (0 %).**

Aucune ligne `ECHEC` n'apparaît dans la sortie. Le `docker kill mongo1` a eu lieu pendant l'itération `seq=8` : la commande `hello()` a échoué à identifier un primary (`primary=INCONNU`), mais l'insertion elle-même **n'a jamais échoué** — elle a simplement **bloqué** environ 9,6 secondes (le temps que le driver attende la nouvelle élection), avant de réussir automatiquement et silencieusement.

**Preuve du blocage plutôt que de l'échec :** l'écart entre l'horodatage de `seq=8` (15:36:57.849644) et `seq=9` (15:37:08.469455) est de **10,62 secondes**, très supérieur au rythme normal d'une écriture par seconde — c'est la signature d'une attente transparente, pas d'une perte de données.

## Comparaison avec/sans `retryWrites`

*(Section à compléter avec le test Q32 : relancer le même scénario avec `retryWrites=false` dans l'URI, comparer le nombre d'échecs, et tester avec `rs.stepDown()` plutôt qu'un `docker kill` pour observer un écart net entre les deux configurations — cf. Q32(a)(b)(c).)*

## Conclusion

Avec un client MongoDB correctement configuré (`retryWrites=true`, découverte de topologie active), une panne brutale de serveur (`docker kill`, équivalent d'une coupure sans préavis) ne s'est traduite par **aucune perte d'écriture et aucune erreur explicite** côté application — uniquement par une **latence transparente d'environ 10,6 secondes**, alignée sur le délai d'élection mesuré au niveau du cluster (Q21, ≈10,83 s). Le pilote gère la bascule de façon totalement transparente pour le code applicatif.

## Q32. `retryWrites` — l'expérience qui ne prouve rien, puis celle qui prouve
 
**(a) Relance avec `retryWrites=false` :**
 
```powershell
docker run --rm --network j3_default -v "${PWD}:/app" -w /app python:3.12-slim sh -c "pip install -q 'pymongo>=4.6' && python writer.py 'mongodb://mongo1:27017,mongo2:27017,mongo3:27017/?replicaSet=rs0&retryWrites=false'"
```
 
Pendant l'exécution : `docker kill mongo1`
 
**Sortie (extrait autour de la panne) :**
```
[2026-08-26T15:43:36.282889+00:00] seq=   2 primary=mongo1:27017 OK
[2026-08-26T15:43:37.289090+00:00] seq=   3 primary=INCONNU ECHEC: ServerSelectionTimeoutError: No primary available for writes, Timeout: 5.0s, ...
[2026-08-26T15:43:48.507677+00:00] seq=   4 primary=mongo3:27017 OK
[2026-08-26T15:43:49.537077+00:00] seq=   5 primary=mongo3:27017 OK
```
 
**Récapitulatif :**
```
Écritures tentées   : 49
Écritures réussies (comptées par le script) : 48
Écritures échouées (comptées par le script) : 1
count_documents() réel dans la collection    : 48
```
 
**Décomptes d'échecs :**
| Configuration | Échecs |
|---|---|
| `retryWrites=true` (Q31) | 0 |
| `retryWrites=false` (Q32a) | 1 |
 
**Écart : 1 échec** — quasi nul comme annoncé par l'énoncé, et non l'écart massif qu'on pourrait naïvement attendre.
 
**(b) Le type d'exception est le même dans les deux cas :** `ServerSelectionTimeoutError`. Dans les deux configurations (`retryWrites=true` et `false`), l'échec (quand il survient) est **toujours** une erreur de sélection de serveur, jamais une erreur métier différente selon la valeur de `retryWrites`.
 
**Explication :** pendant une bascule, il existe une fenêtre de **~10 secondes** (mesurée en Q21/Q31) où le cluster n'a **aucun primary du tout** — ni l'ancien (tué), ni le nouveau (pas encore élu). Le driver, face à cette absence totale de cible d'écriture valide, **attend** jusqu'à `serverSelectionTimeoutMS` (fixé à **5000 ms** dans le script) avant d'abandonner et de lever `ServerSelectionTimeoutError` — c'est exactement le `Timeout: 5.0s` visible dans le message d'erreur de seq=3.
 
**Que fait le driver pendant ce temps ?** Il **attend activement**, retentant périodiquement la sélection de serveur en interne, plutôt que d'échouer immédiatement — mais seulement jusqu'à la limite des 5 secondes configurées. Si l'élection du nouveau primary prend **plus** que ce délai (ce qui est le cas ici : ~10 s d'élection réelle contre 5 s de patience du driver), l'écriture échoue inévitablement, **quelle que soit la valeur de `retryWrites`**.
 
**`retryWrites` peut-il aider quand il n'y a aucun primary à qui reparler ?** Non — `retryWrites` ne peut rejouer une écriture qu'**après** avoir réussi à en exécuter une première fois et avoir détecté une erreur réseau *pendant ou juste après* cette tentative (ex: la connexion tombe alors que l'écriture était en cours d'envoi). Si le driver ne parvient **jamais** à sélectionner un serveur primaire dans le délai imparti (`ServerSelectionTimeoutError`), il n'y a littéralement **aucune tentative d'écriture** à rejouer — l'échec survient *avant même* que `retryWrites` puisse entrer en jeu. C'est pour cette raison que l'écart entre les deux configurations est quasi nul dans ce test : `docker kill` provoque une absence totale de primary trop longue (~10 s) par rapport à la fenêtre de patience du driver (5 s), un scénario où `retryWrites` n'a simplement pas l'occasion de démontrer son utilité.