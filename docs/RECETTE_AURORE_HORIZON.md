# Recette finale Aurore et Horizon

La recette locale est validée pour les parcours d’authentification, les droits vérifiés dans Edge et les exports RH mixtes. La mise en production reste soumise aux vérifications listées en fin de document.

## Environnement et périmètre

- Deux entreprises fictives, Aurore et Horizon, dans une instance MongoDB locale isolée. Dix comptes couvraient les profils administrateur, responsable RH, direction, chef de service et agent, à raison d’un compte par profil et par entreprise.
- Les vérifications API sur MongoDB ont obtenu 64 résultats conformes sur 64. Elles couvraient notamment la restauration de session, le changement obligatoire de mot de passe, la révocation de sessions, les périmètres des dossiers agents et l’isolation des entreprises.
- Dans Edge, les dix comptes ont pu se connecter. Les menus et les accès directs vérifiés respectaient les droits des profils. Le compte agent Aurore a dû changer son mot de passe avant d’accéder à son espace.
- Les exports finaux ont été déclenchés depuis le registre **Tous les fichiers** par le responsable RH de chaque entreprise. Chaque sélection comprenait trois fichiers ZIP fictifs stockés localement et un PDF fictif stocké en privé sur Cloudinary. Les deux PDF distants ont été supprimés après la vérification. Aucune base de production n’a été utilisée.

## Résultats des exports ZIP dans Edge

Chaque entreprise a exporté environ **1,10 Go** et téléchargé **quatre volumes**, avec quatre fichiers inclus et zéro indisponible.

| Volume | Aurore | Horizon |
| --- | --- | --- |
| 1 | `recette-cloudinary-aurore-validation.pdf` | `recette-cloudinary-horizon-validation.pdf` |
| 2 | `aurore-mixte-2.zip` — 510 Mio | `horizon-mixte-2.zip` — 510 Mio |
| 3 | `aurore-mixte-1.zip` — 270 Mio | `horizon-mixte-0.zip` — 270 Mio |
| 4 | `aurore-mixte-0.zip` — 270 Mio | `horizon-mixte-1.zip` — 270 Mio |

Les huit ZIP ont été ouverts. Chaque volume contenait la pièce attendue, `BILAN.csv` et `LIRE-MOI.txt`. Les empreintes SHA-256 des pièces extraites correspondaient aux sources. Le fichier de 510 Mio est resté entier dans son volume. Le bilan du dernier volume de chaque entreprise recensait ses quatre pièces et leurs numéros de volume, sans document de l’autre entreprise.

Lors des contrôles API complémentaires, le responsable RH a pu télécharger ses propres archives. Les archives administrateur et les archives de l’autre entreprise lui ont été refusées. Une pièce hors périmètre ne pouvait être ni téléchargée depuis le registre ni ajoutée à une sélection d’export RH.

## Erreurs HTTP 500 et correction

La première recette mixte a journalisé trois réponses HTTP 500. Les journaux d’origine ne contenaient pas le chemin des requêtes. La reproduction instrumentée dans Edge a identifié `GET /api/v1/tasks` et le même échec lors de la relance automatique du tableau de bord.

Le jeu de données avait inséré des tâches directement dans MongoDB sans `directionId`, un champ requis. `serializeTask` appelait `task.directionId.toString()` et déclenchait une `TypeError`. Le générateur de la démo a été corrigé pour passer par `TaskModel.create` et renseigner la direction, le service, l’agent affecté, l’auteur et les métadonnées du justificatif. Le correctif porte sur les données de recette.

Le dernier passage dans Edge avec les données corrigées a donné **HTTP 200** pour les deux chargements de la liste des tâches, les deux créations d’export et les huit téléchargements. Le journal HTTP de ce passage ne contient aucune réponse 5xx.

## À valider avant la mise en production

1. **Valider la version candidate en préproduction.** Refaire le contrôle TypeScript, le build et les suites de tests sur le commit candidat. Le dernier état relevé du lint web comptait 175 erreurs et 11 avertissements. Comparer ce résultat au commit de référence, corriger les régressions éventuelles et confirmer le statut du contrôle avant déploiement.
2. **Vérifier les données historiques.** Contrôler le rattachement des anciens comptes à leur dossier agent actif ainsi que les champs requis des tâches existantes, dont `directionId`. Vérifier l’accès aux anciens exports et régénérer ceux dont les RH ont encore besoin selon les règles actuelles.
3. **Terminer la recette métier par rôle.** Vérifier les opérations sensibles des autres modules avec des données fictives, notamment les validations, les suppressions, les téléchargements et les restrictions par direction ou service. Vérifier dans Edge qu’un module désactivé disparaît du menu et reste inaccessible par URL directe. Rejouer la révocation d’une session dans un second navigateur.
4. **Tester les exports avec la configuration cible.** Vérifier les exports volumineux derrière le proxy de préproduction, avec les délais HTTP, le stockage temporaire, GridFS et l’expiration des archives configurés pour le déploiement. Tester un transfert interrompu ainsi qu’une pièce Cloudinary indisponible et vérifier le résultat du bilan. La recette finale couvrait un gros lot mixte avec un petit PDF Cloudinary et des gros fichiers locaux.
5. **Confirmer la configuration d’exploitation.** Vérifier les origines web autorisées, les cookies en HTTPS et les journaux de connexion et d’export. Si plusieurs instances sont prévues, valider le limiteur partagé et la configuration du proxy. Si les sauvegardes sont activées au lancement, vérifier également la restauration en préproduction.

Références projet [Audit des rôles et permissions](AUDIT_ROLES_PERMISSIONS.md), [Sécurité de l’authentification](SECURITE_AUTHENTIFICATION.md) et [Exploitation des sauvegardes](EXPLOITATION_SAUVEGARDES.md).
