# Étape 4 — Journal de sécurité et harmonisation des interfaces

## Journal de sécurité

Dans **Paramètres > Journal de sécurité**, l'administrateur de l'entreprise peut consulter les opérations enregistrées, les filtrer par module, résultat ou période, et parcourir les résultats (30 par page ; affiner la période au-delà de 200 pages). La consultation elle-même est journalisée. Les autres rôles ne disposent ni de l'entrée de navigation, ni de l'autorisation API `AUDIT_VIEW`. Le serveur utilise exclusivement l'entreprise du contexte authentifié.

Le journal enregistre les connexions réussies attribuables à un compte, les changements de mot de passe, les requêtes de modification des modules couverts, les refus d'accès authentifiés, et certaines consultations de ressources sensibles, notamment paie, documents, attestations, certificats, rapports, évaluations et téléchargements. Les consultations ordinaires à haute fréquence ne sont pas toutes journalisées. L'historique utilisateur existant indique également l'ancien et le nouveau rôle lors d'un changement de rôle.

Chaque événement conserve des métadonnées : date, identifiant du compte et de l'entreprise, rôle, méthode HTTP, module, route déclarée côté serveur, identifiants de ressources reconnus, statut et identifiant de requête lorsque disponible. Le contenu des messages, des documents, des formulaires, les mots de passe, jetons, cookies et paramètres de requête ne sont pas enregistrés. Le nom affiché du compte est résolu dans la même entreprise au moment de la consultation.

### Exploitation et limites

- La collecte débute à la mise en service de cette version et ne reconstitue pas les opérations antérieures.
- Un résultat réussi indique un statut HTTP réussi, pas nécessairement l'achèvement d'un traitement asynchrone.
- Les tentatives non attribuables à un compte authentifié, les connexions interrompues avant la réponse et les opérations internes sans requête ne figurent pas dans ce journal.
- L'écriture est asynchrone et limitée en mémoire pour ne pas bloquer les opérations métier pendant une panne de MongoDB. Surveiller dans les logs serveur l'événement `security_audit_write_unavailable` : des entrées peuvent manquer pendant une indisponibilité ou une saturation. Il ne s'agit pas d'un registre immuable ou d'une preuve exhaustive.
- Aucun effacement automatique par défaut. Une durée de conservation doit être validée selon les besoins et obligations applicables. L'option `AUDIT_RETENTION_DAYS` (entier de 30 à 3650) déclare un index TTL MongoDB lorsqu'elle est définie au chargement du modèle. Avant activation, vérifier la création de l'index et les conséquences de l'expiration sur les entrées existantes. Si un index TTL existe déjà, retirer la variable ne suffit pas à le supprimer ; prévoir une migration d'index dédiée.
- Vérifier l'accès dans deux entreprises de test, avec un compte administrateur et un compte sans permission. Tester l'affichage d'un événement après une opération de test, et surveiller la capacité et les index de la collection.

## Charte commune des écrans métier

- Rayon des surfaces, champs et boutons concernés : `6px 0 6px 0`.
- Titres et indicateurs compacts, densité de tableaux cohérente, marges/paddings partagés, limitation des largeurs de modales et adaptation des drawers.
- Actions iconographiques compactes sur ordinateur, libellés accessibles et infobulles existantes conservés ; cibles tactiles des actions compactes agrandies à 44 px sur téléphone et pointeur tactile.
- Les formulaires restent utilisables sur les petits écrans et les tableaux larges peuvent défiler horizontalement ; le nouveau journal se présente en cartes sur petit écran.
- Ne pas appliquer les règles de densité des écrans aux mises en page d'impression des rapports, évaluations et bulletins de paie. Les avatars, commutateurs, badges et autres éléments dont la forme est sémantique ne sont pas uniformisés aveuglément.
- Après compilation, effectuer une recette visuelle sur les principaux écrans à 375, 768 et 1440 px, puis vérifier les formulaires, informations-bulles, menus, drawers, documents et exports dans un environnement de test.
