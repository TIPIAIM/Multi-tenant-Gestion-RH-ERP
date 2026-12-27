# Gestion commerciale SaaS — RH Plateforme

## 1. Mise en service après déploiement de l'API et du frontend

**Vous n'avez pas encore de compte propriétaire ?** Utilisez la procédure dédiée dans `docs/CREATION_COMPTE_PROPRIETAIRE.md` et la commande `npm run saas:prepare-owner`. Elle prépare un compte dans l'espace interne réservé, sans inscription publique ni choix préalable d'identifiants MongoDB. Les étapes manuelles ci-dessous concernent les opérateurs disposant déjà d'un compte administrateur interne.

1. Conserver une entreprise interne réservée au propriétaire et utiliser son compte administrateur nominatif actif (rôle `TENANT_ADMIN`). Ne pas employer le compte d'une entreprise cliente.
2. Se connecter, ouvrir **Abonnement** dans le menu latéral, puis les identifiants techniques du compte. Relever les identifiants MongoDB de l'entreprise et de l'utilisateur.
3. Dans Render, ouvrir le service API et ajouter une variable d'environnement serveur `SAAS_OPERATOR_ACCOUNTS` avec la valeur `IDENTIFIANT_ENTREPRISE:IDENTIFIANT_UTILISATEUR`. Ce sont deux ObjectId de 24 caractères, séparés par deux-points. Pour plusieurs opérateurs nominatifs de confiance, séparer les paires par une virgule. Ne jamais publier cette configuration dans Vite, le frontend ou GitHub. Aucun administrateur client n'est opérateur SaaS par défaut.
4. Rédéployer et se reconnecter. Vérifier l'apparition du menu **Administration SaaS** avec les onglets Entreprises et Offres. Tester également un compte administrateur d'une autre société : il doit voir uniquement son abonnement.
5. Configurer, si souhaité, `SAAS_SUPPORT_CONTACT` (coordonnées commerciales, 200 caractères maximum) et `SAAS_PAYMENT_INSTRUCTIONS` (instructions de règlement, 1 200 caractères maximum). Ne jamais y saisir de PIN, code OTP, mot de passe ou secret d'API. Les instructions financières sont visibles pour les administrateurs des entreprises.
6. Créer les offres et leurs tarifs mensuels en GNF (francs entiers), déterminer la capacité de comptes actifs et la durée de paiement : 1, 3, 6 ou 12 mois. Aucun montant commercial n'est imposé ni préchargé.
7. Une fois le compte propriétaire et les parcours vérifiés, activer facultativement `SAAS_ENABLE_NEW_TRIALS=true`. Les nouvelles entreprises bénéficieront alors d'un essai de 30 jours, limité à 10 comptes utilisateurs actifs. Les établissements déjà enregistrés restent en accès historique jusqu'à leur prise en charge commerciale explicite. Si la variable n'est pas activée, les inscriptions conservent leur comportement précédent.

## 2. Cycle de vente et de renouvellement

- Le propriétaire retrouve les entreprises inscrites, consulte l'état commercial et ouvre, si nécessaire, un essai personnalisé de 1 à 90 jours pour une entreprise non titulaire d'une licence. Il peut aussi émettre un appel de paiement associé à une offre et à une durée.
- L'appel conserve le tarif et la capacité contractuels au moment de l'émission. Un seul appel ouvert est autorisé par entreprise. Le montant est le tarif mensuel multiplié par le nombre de mois sélectionné.
- Le client administrateur consulte ses appels et déclare un règlement (Mobile Money, virement, espèces ou autre mode proposé) en indiquant le prestataire, la référence et la date. Aucune capture d'écran ou simple déclaration ne suffit à renouveler la licence.
- Le propriétaire vérifie l'encaissement réel dans son compte marchand ou ses registres, puis confirme, rejette ou annule l'appel avec motif lorsque nécessaire. Une confirmation est atomique et ne peut être appliquée deux fois ; les références confirmées sont dédupliquées par mode, prestataire et référence normalisés. En cas de **rejet**, le client peut soumettre une déclaration corrigée.
- Le paiement confirmé active ou prolonge la licence. Un renouvellement anticipé préserve le temps restant payé. Le changement d'offre doit attendre la fin de la période payée. Une suspension administrative n'est pas levée implicitement par le règlement : l'opérateur doit la lever.
- Chaque entreprise consulte ses appels récents et ses paiements confirmés ; le propriétaire dispose également d'un historique des événements commerciaux. Les données RH d'autres entreprises ne sont pas exposées par l'administration SaaS.
- La synthèse commerciale du propriétaire distingue les entreprises par état de licence, le montant des appels ouverts et les encaissements validés pendant le mois UTC en cours. Le montant validé repose sur la date de confirmation, et non sur une synchronisation bancaire.

## 3. États et contrôle des licences

| État | Comportement |
| --- | --- |
| Historique | Entreprise antérieure à l'activation commerciale : accès conservé. |
| Essai | Accès limité au quota de comptes actifs et à la durée d'essai. |
| Active | Accès métier pendant la période payée. |
| Délai de grâce | 7 jours supplémentaires après la fin d'une période payée, pas après un essai. |
| Expirée | Accès métier refusé côté API ; authentification et abonnement restent consultables. |
| Suspendue | Accès métier refusé jusqu'à réactivation explicite ; aucune donnée supprimée. |

Le quota concerne les comptes utilisateurs actifs, pas le nombre de fiches agents. Il est contrôlé lors de la création et de la réactivation des comptes. Aucun compte préexistant n'est désactivé automatiquement ; choisir une offre couvrant les comptes actifs avant attribution. Les restaurations/imports de données doivent être vérifiés avant toute reprise d'exploitation commerciale. Les dates et périodes s'appuient sur UTC, adapté à la Guinée.

## 4. Sécurité et tests d'acceptation

- L'administration SaaS repose sur une liste nominative de paires entreprise/utilisateur côté serveur et le rôle administrateur actuel. Les entreprises hébergeant un opérateur ne sont pas facturables depuis cette console.
- L'API refuse l'accès aux modules métier d'une licence bloquée, indépendamment de l'interface. Les opérations client sont filtrées par le tenant authentifié ; les actions commerciales sont historisées.
- Le stockage utilise des collections SaaS et un état de licence intégré à l'entreprise. Les validations de paiement exigent les transactions MongoDB (Atlas avec replica set) et les index uniques créés au démarrage. Vérifier les logs de démarrage et `/api/v1/health` avant ouverture commerciale.
- En préproduction, créer deux entreprises de test avec des données fictives et vérifier : accès client isolé, impossibilité d'accéder à la console propriétaire, émission, déclaration sans renouvellement, confirmation unique, rejet, expiration/suspension, renouvellement, limite de comptes, conservation des données et retour à l'accès métier après réactivation. Tester également avec la configuration Atlas/Render réelle, y compris transactions simultanées et restauration des données.
- Sauvegarder les collections commerciales **et** les données des entreprises via une sauvegarde complète Atlas administrée par le propriétaire (les sauvegardes RH propres aux tenants ne constituent pas une sauvegarde commerciale). Ne pas permettre au client de restaurer lui-même sa licence ou son journal financier. Vérifier qu'une restauration complète conserve leur cohérence. Ne pas utiliser des paiements ou des données RH réels pour les recettes de préproduction.

## 5. Périmètre et étapes suivantes

Cette version est un socle de gestion commerciale, non un prestataire de paiement : elle ne prélève aucun fonds et ne valide aucun encaissement automatiquement. Les paiements partiels, remboursements, prélèvement récurrent, relances externes automatiques, intégration d'API Mobile Money, facturation fiscale réglementaire et export comptable nécessitent un cadrage distinct. Les appels de paiement affichés ne constituent pas des factures fiscales. Les tarifs, conditions de vente, coordonnées d'encaissement et règles contractuelles sont à valider par le propriétaire avant commercialisation. Les tests locaux ne remplacent pas une recette sur l'infrastructure de production.
