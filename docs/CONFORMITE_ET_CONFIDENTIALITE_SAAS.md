# Conformité et confidentialité — RH Plateforme

## Parcours

- Propriétaire : SaaS → Conformité (demandes de compte, politique, conservation, registre).
- Toute personne authentifiée : menu du profil → Confidentialité et données, ou depuis l'abonnement / la page d'accès restreint. La fonctionnalité ne dépend pas de l'activation d'un module métier. Un compte bloqué ou inactif ne contourne pas le contrôle de sécurité ; prévoir une procédure de contact hors plateforme pour ces personnes.
- Administrateur d'entreprise : Confidentialité → Demandes RH. Il ne voit que les demandes RH de sa propre entreprise ; le propriétaire ne voit dans son centre que les demandes de compte SaaS.

## Preuves et publications

La politique est publiée uniquement après confirmation du propriétaire, avec version, date et historique. Les CGU restent dans Configuration. Aucune politique juridique de fond n'est préremplie : le responsable doit rédiger et valider ses textes.

Une acceptation personnelle des CGU et une prise de connaissance de la politique sont deux événements distincts. Les confirmations enregistrent l'utilisateur, son entreprise, la version, la date et une empreinte SHA-256 du texte exact. Elles ne sont pas une signature électronique qualifiée, ne valent pas acceptation pour toute l'entreprise et ne bloquent pas l'accès. Le choix commercial est facultatif, désactivé par défaut et révocable ; aucun envoi automatique n'est activé.

## Demandes, export et conservation

Les demandes d'accès, d'exportation, de rectification, de suppression et de limitation sont suivies avec des états, réponses, dates et révisions. Une demande de même type et périmètre ouverte est unique par utilisateur ; une limite de demandes récentes et d'échanges protège le serveur. La clôture est manuelle, avec réponse. Aucun dossier RH, compte, licence, facture ou historique n'est supprimé par le module.

L'export direct ne contient que les informations autorisées du compte, ses confirmations, ses choix et ses demandes personnelles récentes (limites 250 confirmations et 50 demandes, signalement si export partiel). Il ne contient ni secret d'authentification ni dossier RH. Pour un export RH ou complet, soumettre une demande et traiter la remise par un canal sécurisé validé.

Le réglage de conservation correspond à un **délai de réexamen des demandes closes**, initialement 365 jours, modifiable par le propriétaire. Ce n'est pas une durée légale prédéterminée ; aucune purge des données n'est automatisée. Le filtre « Dossiers clos à réexaminer » respecte le périmètre du gestionnaire. Le bouton « Réexamen effectué » enregistre la date et décale l'échéance suivante après confirmation, sans effacer le dossier. Le registre opérationnel enregistre des métadonnées, jamais les textes libres des demandes.

## Recette de préproduction

1. Publier des textes fictifs, confirmer deux versions avec un agent, vérifier l'historique et la non-validation d'une version périmée.
2. Autoriser puis retirer le choix commercial ; vérifier le maintien de l'accès et la persistance du choix.
3. Soumettre une demande RH depuis entreprise A. Un administrateur de B et le propriétaire ne doivent pas pouvoir ouvrir ce dossier. L'administrateur de A peut traiter la demande.
4. Soumettre une demande de compte SaaS. L'administrateur d'entreprise ne doit pas la traiter avec son rôle RH ; le propriétaire peut la traiter.
5. Vérifier les conflits de révision, les réponses, l'annulation et les dossiers à réexaminer.
6. Exporter son compte : vérifier qu'aucun secret ou donnée d'un autre compte ne s'y trouve.
7. Désactiver Abonnement et vérifier que le menu personnel reste accessible ; tester séparément le blocage de sécurité.
8. Inclure les nouvelles collections de conformité et l'historique de publication dans les sauvegardes globales ; valider la politique de conservation avant tout effacement réel.

Aucune nouvelle variable d'environnement. Aucun déploiement, aucune purge et aucun envoi commercial automatique requis.
