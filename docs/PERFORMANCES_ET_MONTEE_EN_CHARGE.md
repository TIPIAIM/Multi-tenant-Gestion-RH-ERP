# RH ERP — Performances et montée en charge

## Périmètre et limites

Les changements préservent les parcours métier, les règles d'accès et la séparation des entreprises.
Ils n'introduisent pas de service de télémétrie externe, de cache serveur de données RH entre comptes,
ni de dépendance npm supplémentaire. Les tests automatisés s'exécutent sur la boucle locale avec
des données fictives et des modèles simulés. Ils ne mesurent pas les temps de réponse d'Atlas,
le réseau réel d'un utilisateur ni les ressources de l'instance Render.

## Exploitation

Les paramètres suivants sont **facultatifs** sur le serveur. Les valeurs par défaut sont conservatrices
et doivent être ajustées après mesure, pas en fonction d'une estimation du nombre d'utilisateurs.

| Variable | Défaut | Plage | Rôle |
|---|---:|---:|---|
| MONGO_MAX_POOL_SIZE | 20 | 5–100 | Connexions du pool MongoDB, par serveur de base et par processus |
| MONGO_WAIT_QUEUE_TIMEOUT_MS | 5000 | 1000–30000 | Attente maximale d'une connexion disponible au pool |
| API_MAX_NOTIFICATION_STREAMS | 150 | 10–2000 | Connexions SSE de tâches, par processus |
| API_MAX_STREAMS_PER_ACCOUNT | 4 | 1–20 | Connexions SSE de tâches par compte et entreprise |
| API_METRICS_INTERVAL_MS | 60000 | 10000–300000 | Période des métriques dans les journaux |

Une saturation du flux SSE ne bloque pas les notifications : l'interrogation HTTP périodique
reste active. La limite de 150 n'est donc **pas** un plafond de comptes ou d'entreprises.
En cas d'absence de connexion MongoDB disponible, le serveur renvoie une erreur temporaire
503 avec Retry-After ; cela ne déclenche aucune répétition automatique de mutation.

### Lire les mesures

Après déploiement, consulter les logs du service API Render et chercher `api_performance`.
Chaque ligne JSON représente une fenêtre de mesure, sans identifiant d'entreprise ou d'utilisateur,
URL, donnée RH, secret ni contenu des requêtes.

- `p50Ms`, `p95Ms`, `p99Ms` : estimations de la latence HTTP côté API par histogramme borné.
  Le percentile p95 est la durée en dessous de laquelle se trouvent environ 95 % des réponses.
- `completed`, `failures`, `rejected`, `aborted`, `requestsPerSecond` : activité HTTP de la fenêtre.
- `active`, `peakConcurrent` : requêtes HTTP actives et pic simultané.
- `streams`, `peakStreams`, `streamDisconnects`, `streamRejected` : flux de notifications.
- `rssMb`, `heapUsedMb`, `externalMb` : mémoire du processus Node ; RSS ne représente pas
  à lui seul toute la mémoire du conteneur Render.
- `cpuPercentOneCore`, `eventLoopP95Ms` : consommation CPU rapportée à un cœur et délai de boucle.

Les sondes health/ready sont exclues des percentiles. Les flux SSE sont comptés séparément.
Ne pas confondre le temps côté API avec le temps complet côté navigateur (latence réseau comprise).
Les statistiques sont agrégées **par instance**, sans stockage durable par l'API.

### MongoDB

Les notifications de tâches ciblent d'abord les avis personnels, puis vérifient les tâches
correspondantes avec `tenantId` et les restrictions du rôle. La vérification des tâches est découpée
en lots de 500 identifiants. Le flux SSE n'énumère plus toutes les tâches visibles. La synchronisation
des anciens avis se fait par indexation en mémoire en une seule passe plutôt que par recherches
répétées. Un index composé additionnel facilite cette synchronisation ; il est créé au démarrage
par le mécanisme existant, sans suppression d'index ni migration de données. Contrôler le journal
du premier démarrage : la création de l'index peut augmenter temporairement la durée de démarrage.

Les comptages de la communication sont exécutés par lots de 250 discussions ; les noms
de présentation ne sont hydratés que pour les discussions non lues. Les requêtes restent
cloisonnées par entreprise et destinataire.

Dans un Atlas de recette, mesurer avec les plans d'exécution : index utilisé, documents examinés,
documents renvoyés, durée d'exécution. Ne pas supprimer d'index existant sans mesure.
Sur des historiques extrêmes, les listes d'identifiants des avis et discussions doivent encore
être remplacées par des agrégations/cursors entièrement bornés : cette étape est à prévoir
si les volumes réels le justifient.

### Navigation sur réseau lent

Vite produit les variantes Brotli et Gzip des principaux fichiers JS/CSS publics versionnés.
Le serveur négocie la variante avec le navigateur, conserve le type MIME et le cache immutable
et laisse le HTML se revalider. Les données métier privées ne sont pas précompressées ni
placées dans ce cache. En cas d'erreur réseau, les notifications ralentissent leurs interrogations
jusqu'à 60 secondes, reprennent leur fréquence habituelle après succès, et suspendent les
interrogations répétées en cas de refus d'accès. Les événements de tâches rapprochés sont regroupés.

## Vérification locale

```bash
npm run typecheck
npm test
npm run build
npm run test:tenant-isolation --workspace=@fades/api
```

Le test d'isolation inclut des rafales de 10, 25, 50 et 100 requêtes concurrentes réparties entre
deux entreprises simulées : il mesure p95 et le temps total tout en vérifiant le contenu de chaque
réponse et l'absence de fuite inter-entreprises. Ce résultat est un test de non-régression HTTP,
et non une estimation de la capacité d'un plan Render.

### Résultats locaux du 26 décembre 2026

| Requêtes simultanées | Entreprises simulées | p95 (test isolé) | p95 (suite complète) |
|---:|---:|---:|---:|
| 10 | 2 | 18 ms | 32 ms |
| 25 | 2 | 35 ms | 46 ms |
| 50 | 2 | 93 ms | 94 ms |
| 100 | 2 | 159 ms | 182 ms |

Les 185 réponses par exécution étaient conformes à l'entreprise authentifiée, sans erreur.
La suite locale complète a validé 75 tests. Les compilateurs TypeScript API et web ainsi
que Vite ont réussi. Le contrôle ESLint, précédemment interrompu par le contrôle de
sécurité de l'environnement, a été validé après ajout d'un lanceur local le 27 décembre
2026 : **213 fichiers analysés, 0 erreur et 0 avertissement**.

La commande `npm run lint --workspace=@fades/web` utilise désormais
`apps/web/scripts/lint-offline.mjs`. Le lanceur exécute la configuration ESLint
existante en lecture seule, dans un processus Node restreint, et vérifie le
blocage des points d'entrée réseau usuels avant de charger les règles et plugins.
Aucune dépendance, règle ESLint ou protection de la machine n'a été modifiée.
Ce mode n'est pas un remplacement du pare-feu et ne permet pas la correction
automatique des fichiers. La commande globale `npm run check` continue de
l'utiliser. La provenance exacte de la tentative de télémétrie initiale n'a
pas été établie. Lors de la vérification globale, TypeScript a réussi et le
lanceur ESLint a démarré avec sa garde réseau active ; le contrôle de
sécurité de l'environnement a cependant à nouveau interrompu cette exécution
sur une tentative de télémétrie Visual Studio externe. Le succès du contrôle
ESLint isolé est confirmé, mais le succès d'une nouvelle exécution complète
de `npm run check` n'est donc pas établi.

Pour ce build, 92 ressources disposaient chacune d'une variante Brotli et Gzip.
Le JS principal pesait 398 974 octets brut, 121 880 octets Brotli et 128 277 octets Gzip.
Le CSS principal pesait 92 728 octets brut et 13 892 octets Brotli. Ces tailles ne sont
pas une mesure du trafic complet d'une session ni du débit de Render.

## Recette de capacité avant ouverture à plusieurs clients

Utiliser une instance de recette et un cluster/base séparés avec uniquement des données fictives.
Ne pas lancer de charge sur la production. Constituer des comptes et des volumes représentatifs,
puis augmenter progressivement : 10, 25, 50, 100 et, si les précédents paliers sont stables,
250 utilisateurs virtuels avec des temps de lecture réalistes. Mélanger consultation des agents,
tâches, communications, notifications, rapports et téléchargements. Vérifier les permissions à
chaque palier, notamment en présence de plusieurs entreprises actives.

Objectifs initiaux à ajuster au contexte réel :

| Indicateur | Objectif de recette |
|---|---|
| p95 API des lectures courantes | au plus 500 ms hors réseau client |
| Erreurs HTTP 5xx | moins de 1 % et aucune fuite de données |
| Mémoire du processus/conteneur | stable après échauffement, marge avant la limite du plan |
| Délai de boucle p95 | au plus 100 ms sous charge courante |
| MongoDB | pas de saturation soutenue du pool ; plans indexés pour les lectures courantes |

Tester également sur un profil réseau lent dans les outils développeur du navigateur,
avec cache froid puis chaud. Ne pas en déduire une capacité maximale sans chronométrage réel,
temps de montée en charge et observation du CPU, de la mémoire et d'Atlas.

Si le trafic nécessite plusieurs instances, mesurer les sessions et le stockage partagés,
prévoir une diffusion d'événements distribuée pour les notifications et vérifier
les travailleurs/sauvegardes planifiés avant d'activer la montée en charge horizontale.
Les flux SSE actuels restent locaux à chaque processus ; la relève HTTP conserve la cohérence
des notifications en attendant ce chantier.
