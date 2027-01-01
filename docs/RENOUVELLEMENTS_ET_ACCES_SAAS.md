# Renouvellements contractuels et contrôle des accès

## Console propriétaire

- **Renouvellements** : consulter les contrats publiés, les échéances à 30 jours, les échéances dépassées, les conventions sans fin, les avenants et les relances à traiter. Le calendrier est en UTC (heure de Conakry) ; sélectionner un jour renseigné ouvre la liste correspondante. La liste est paginée et filtrable par type, entreprise et référence. Un avenant ne prolonge pas automatiquement la licence ou le contrat qu'il référence.
- Les notifications commerciales du propriétaire comprennent maintenant les échéances documentaires à 30 et 7 jours, le jour de l'échéance, puis l'échéance dépassée. Elles sont calculées à partir des documents publiés, distinctement des alertes de licence. Une notification ouverte conserve le mécanisme existant de lecture et de navigation vers le dossier. Les brouillons et documents retirés ne génèrent pas d'alertes.
- La relance est une action interne : enregistrer le contact, la prochaine date, une note et la clôture du suivi. Aucun SMS, courriel ou message commercial n'est envoyé automatiquement. Le suivi est distinct du document publié et il n'active ni ne renouvelle un abonnement. L'historique des modifications est inscrit dans le journal commercial.

## Blocage global et individuel

Dans **Entreprises > fiche de l'entreprise > Accès à la plateforme** :

1. Sélectionner le bouton de blocage de l'entreprise, ou l'icône du compte concerné.
2. Saisir le motif et confirmer explicitement.
3. Pour lever un blocage, sélectionner l'action inverse puis confirmer le motif. Les sessions concernées sont révoquées à chaque changement, et une nouvelle connexion est nécessaire.

Le blocage global prévaut sur les accès individuels et interdit également l'accès à la récupération d'abonnement. Il est indépendant de la licence (payante, VIP, essai), du statut administratif de l'entreprise et des droits de modules. Lever un blocage global ne lève pas les restrictions individuelles. Lever une restriction individuelle ne réactive pas un compte désactivé par son administrateur RH. Les quotas actifs, périodes, licences et données restent intacts. Une entreprise archivée ne peut pas être réactivée par cette fonction. Le compte propriétaire et les organisations des opérateurs configurés restent protégés.

Les droits sont vérifiés à la connexion, lors de la restauration ou du renouvellement d'une session, et avant l'accès aux modules authentifiés. Une révision dans le jeton permet d'invalider les sessions qui auraient été créées pendant le changement de blocage ; les anciens jetons sans révision restent compatibles si aucun blocage propriétaire n'a été appliqué. Les changements des comptes individuels incrémentent également la version d'authentification. La révocation et l'événement d'audit sont enregistrés dans une transaction MongoDB. Les notes et motifs internes ne sont pas transmis aux administrateurs clients.

## Recette préproduction

- Vérifier la connexion d'un compte administrateur, puis bloquer le compte seul et vérifier la déconnexion au prochain accès serveur. Vérifier que l'autre utilisateur de l'entreprise reste autorisé.
- Lever le blocage du compte, se reconnecter, puis bloquer l'entreprise entière. Vérifier l'impossibilité de récupérer une session ou d'accéder aux modules, même pour un compte VIP.
- Lever le blocage global. Vérifier qu'une restriction utilisateur préexistante demeure et que les comptes désactivés par le RH restent désactivés.
- Vérifier l'indépendance d'une seconde entreprise, l'intégrité des factures/licences et le journal des actions.
- Créer des documents contractuels fictifs sur la préproduction, les publier, vérifier le calendrier, les alertes et les notes de relance. Retirer un document puis confirmer sa disparition du suivi actif.

Ne pas effectuer ces opérations sur des entreprises clientes de production sans accord. Aucun nouveau paramètre d'environnement n'est requis.
