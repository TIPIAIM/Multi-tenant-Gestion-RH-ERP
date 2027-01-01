# Configuration globale — RH Plateforme

Dans le compte propriétaire, ouvrir **SaaS → Configuration**. Les réglages sont conservés dans MongoDB et ne modifient pas le fichier .env.

| Section | Effet |
|---|---|
| Identité | Nom public, monogramme, message d'accueil, contact commercial dans l'abonnement. Les chartes propres aux entreprises sont inchangées. |
| Facturation | Émetteur, NIF, adresse et instructions complémentaires. Les nouvelles factures et les brouillons contractuels reprennent les réglages ; les documents déjà émis/publiés conservent leurs données. Les offres, rabais et TVA de 18 % restent gérés selon les règles existantes. |
| Notifications | Rappels facultatifs à 30 jours et relances à venir. Les alertes urgentes, de paiement, d'assistance, de risque et de sécurité restent actives. Les compteurs utilisent le même filtre que la liste. |
| Conditions d'utilisation | Publication manuelle, confirmation explicite, numéro de version et date. Le texte est consultable dans l'abonnement et rendu sans HTML ; il n'existe pas encore de preuve d'acceptation individuelle. |
| Fonctions optionnelles | Activation ou désactivation de l'aperçu des images dans les tickets, sans empêcher leur téléchargement autorisé. |
| Historique | Révision, section, acteur, date et valeurs enregistrées ; historique en lecture seule. |

Les variables déjà utilisées pour l'émetteur, le contact et les instructions restent les valeurs initiales tant que la section correspondante n'est pas enregistrée. Les modifications concurrentes sont refusées par contrôle de révision. Chaque publication et chaque enregistrement crée un événement et une version dans une transaction.

**Ne pas déplacer les secrets vers l'interface** : URI MongoDB, JWT, clés, comptes opérateurs, bénéficiaire Orange Money et activation des inscriptions libres/essais restent dans l'environnement serveur. Les instructions complémentaires saisies sont destinées aux clients ; ne jamais y placer un code secret ou mot de passe.

## Recette en préproduction

1. Vérifier l'accès réservé au propriétaire, refusé aux clients et opérateurs délégués.
2. Enregistrer le nom public puis consulter l'abonnement client sans modifier son identité RH propre.
3. Créer un document avec de nouvelles mentions fictives et comparer avec un document antérieur.
4. Désactiver les rappels facultatifs ; vérifier les compteurs et le maintien des alertes urgentes.
5. Publier deux versions fictives des conditions ; consulter la dernière côté client et vérifier l'historique.
6. Désactiver l'aperçu des images et vérifier que les téléchargements restent disponibles.
7. Enregistrer depuis deux sessions à la même révision : la seconde doit être refusée.
8. Inclure les collections de configuration et d'historique dans la sauvegarde globale.

Aucune nouvelle variable d'environnement et aucun service payant obligatoire.
