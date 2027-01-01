# Centre d'assistance — RH Plateforme

## Parcours

- Propriétaire : **SaaS → Relation client → Assistance**. Les indicateurs sont cliquables. Les filtres par statut, priorité et attribution peuvent être combinés avec la recherche.
- Entreprise cliente : **Abonnement → Assistance et réclamations**. Le compteur indique les tickets avec une réponse non lue, même lorsque le panneau est fermé.
- Les tickets historiques, les statuts, les réponses et les évaluations existantes sont conservés.
- Le propriétaire peut attribuer un ticket aux opérateurs SaaS autorisés et actifs. Un opérateur délégué peut prendre un ticket libre ou libérer le sien, mais pas réattribuer celui d'un collègue.

## Lecture et mesures

Le nombre de non-lus correspond à des tickets, pas au nombre de messages. La lecture est commune à l'équipe d'assistance et, côté client, aux administrateurs de la même entreprise. Les alertes commerciales restent personnelles. Un accusé de lecture ne peut pas effacer un message arrivé après la conversation consultée. Les anciens tickets sans pointeur ne reçoivent pas de faux historique de lecture.

Le délai de première réponse est calculé sur les tickets bénéficiant du nouveau suivi depuis leur création. Le délai de résolution repose sur les dates enregistrées et la satisfaction sur les évaluations effectivement remises. Une valeur indisponible est affichée par un tiret.

## Pièces jointes

Deux fichiers au maximum par message, 1 Mio par fichier et 10 fichiers par ticket. Formats : PNG, JPEG, WebP et PDF. Le serveur contrôle la signature, la taille et le nom des fichiers ; il ne s'agit pas d'une analyse antivirus. Les pièces jointes sont conservées dans une collection séparée de MongoDB et récupérées uniquement après contrôle de l'entreprise et du ticket. Les documents sont téléchargés ; l'aperçu d'image nécessite une action. Aucun lien public permanent n'est généré. Surveiller la place consommée dans Atlas et inclure cette nouvelle collection dans les sauvegardes globales.

Ne pas transmettre de mots de passe, d'informations bancaires ou de documents RH confidentiels. Aucun changement de variable d'environnement nécessaire.

## Recette de préproduction

1. Avec deux entreprises distinctes, créer un ticket et vérifier que l'autre entreprise n'accède ni aux messages ni aux pièces jointes, même par URL directe.
2. Créer, attribuer, répondre et résoudre un ticket ; vérifier le compteur à chaque étape, y compris un nouveau message reçu pendant une lecture.
3. Tester une image et un PDF conformes, un fichier trop volumineux, un format interdit et le dépassement du quota.
4. Vérifier les permissions d'attribution du propriétaire et d'un éventuel opérateur délégué.
5. Évaluer un ticket résolu ; vérifier les indicateurs et les filtres sur mobile et ordinateur.
