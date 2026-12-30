# Gestion commerciale SaaS — RH Plateforme

## 1. Mise en service après déploiement de l'API et du frontend

**Vous n'avez pas encore de compte propriétaire ?** Utilisez la procédure dédiée dans `docs/CREATION_COMPTE_PROPRIETAIRE.md` et la commande `npm run saas:prepare-owner`. Elle prépare un compte dans l'espace interne réservé, sans inscription publique ni choix préalable d'identifiants MongoDB. Les étapes manuelles ci-dessous concernent les opérateurs disposant déjà d'un compte administrateur interne.

1. Conserver une entreprise interne réservée au propriétaire et utiliser son compte administrateur nominatif actif (rôle `TENANT_ADMIN`). Ne pas employer le compte d'une entreprise cliente.
2. Se connecter, ouvrir **Abonnement** dans le menu latéral, puis les identifiants techniques du compte. Relever les identifiants MongoDB de l'entreprise et de l'utilisateur.
3. Dans Render, ouvrir le service API et ajouter une variable d'environnement serveur `SAAS_OPERATOR_ACCOUNTS` avec la valeur `IDENTIFIANT_ENTREPRISE:IDENTIFIANT_UTILISATEUR`. Ce sont deux ObjectId de 24 caractères, séparés par deux-points. Pour plusieurs opérateurs nominatifs de confiance, séparer les paires par une virgule. Ne jamais publier cette configuration dans Vite, le frontend ou GitHub. Aucun administrateur client n'est opérateur SaaS par défaut.
4. Rédéployer et se reconnecter. Vérifier l'apparition du menu **Administration SaaS** avec les onglets Entreprises et Offres. Tester également un compte administrateur d'une autre société : il doit voir uniquement son abonnement.
5. Configurer, si souhaité, `SAAS_SUPPORT_CONTACT` (coordonnées commerciales, 200 caractères maximum) et `SAAS_PAYMENT_INSTRUCTIONS` (instructions de règlement, 1 200 caractères maximum). Ne jamais y saisir de PIN, code OTP, mot de passe ou secret d'API. Les instructions financières sont visibles pour les administrateurs des entreprises.
6. Initialiser le catalogue commercial avec la configuration facultative ci-dessous, ou créer et gérer les offres directement depuis **Administration SaaS → Offres**. Le tarif mensuel est en GNF hors taxes (francs entiers), le quota concerne les comptes actifs et la durée de paiement est de 1, 3, 6, 12, 24 ou 36 mois.
7. Conserver `SAAS_ENABLE_NEW_TRIALS=false` tant que le propriétaire ne décide pas d'activer les essais automatiques. Avec le libre-service activé, les nouvelles entreprises attendent une souscription ou un essai manuel. L'activation facultative de `SAAS_ENABLE_NEW_TRIALS=true` accorde un essai de 30 jours limité à 10 comptes actifs à chaque nouvelle entreprise. Les établissements déjà enregistrés restent en accès historique jusqu'à leur prise en charge commerciale explicite.

### Catalogue initial RH Plateforme

| Offre | Tarif mensuel | Plafond de comptes actifs |
| --- | ---: | ---: |
| Essentiel | 200 000 GNF | 8 |
| Professionnel | 500 000 GNF | 20 |
| Entreprise | 1 000 000 GNF | 150 |
| Grande entreprise | 2 000 000 GNF | 300 (plafond initial, modifiable) |

Dans Render, sur le **service API uniquement**, ajouter les deux variables suivantes depuis **Environment** (une valeur par variable, sans le préfixe du nom ni guillemets englobants). Les mêmes variables sont utilisables dans `apps/api/.env` (ignoré par Git).

```env
SAAS_INITIAL_PLANS=[{"name":"Essentiel","description":"Petites structures","monthlyPriceGnf":200000,"maxUsers":8,"active":true},{"name":"Professionnel","description":"PME et organisations","monthlyPriceGnf":500000,"maxUsers":20,"active":true},{"name":"Entreprise","description":"Entreprises et institutions","monthlyPriceGnf":1000000,"maxUsers":150,"active":true},{"name":"Grande entreprise","description":"Organisations de plus grande capacité","monthlyPriceGnf":2000000,"maxUsers":300,"active":true}]
SAAS_PAYMENT_INSTRUCTIONS=Règlement par Mobile Money ou virement bancaire. Demandez les coordonnées de règlement au fournisseur, puis indiquez l'opérateur ou la banque, la référence et la date de votre paiement.
```

- Conserver `SAAS_OPERATOR_ACCOUNTS`. L'import nécessite le compte propriétaire interne actif, avec son mot de passe temporaire déjà changé.
- L'import se déroule au prochain démarrage avec ces variables. Il rapproche les offres existantes par nom sans changer leurs identifiants ; les autres offres restent intactes. Il crée les offres absentes. Un nom ambigu ou un JSON invalide empêche tout changement.
- Une transaction unique enregistre les offres et le marqueur d'initialisation. Après confirmation du log `[SaaS] Catalogue initialisé` et vérification de l'onglet Offres, on peut retirer `SAAS_INITIAL_PLANS` de Render. Même si cette variable reste présente, les modifications du propriétaire ne sont pas écrasées aux prochains démarrages.
- Attention : un serveur local démarré avec ces variables et connecté à la même base Atlas que la production peut effectuer ce même import. Préférer une base de test distincte en local.
- Depuis l'onglet Offres, le propriétaire peut créer une offre, ajuster ses tarifs, augmenter ou réduire son plafond de comptes actifs et désactiver sa commercialisation. Les modifications du catalogue ne modifient pas rétroactivement les licences ni les appels de paiement émis. Un changement de capacité d'une licence payée est possible à la fin de la période en cours.
- Les seules nouvelles modalités de déclaration sont Mobile Money et virement bancaire. Renseigner les coordonnées d'encaissement officielles dans `SAAS_PAYMENT_INSTRUCTIONS` lorsque vous les aurez validées. Les déclarations historiques d'autres modalités restent consultables.

### Pilotage financier du propriétaire

Dans **Administration SaaS → Finances**, le filtre d'exercice porte sur les paiements confirmés (`paidAt`, UTC), et le journal permet de consulter les confirmations ou les appels ouverts (tous exercices), de retrouver une référence, une offre ou un nom de facturation et de télécharger les documents correspondants. Les indicateurs et exports sont réservés aux opérateurs SaaS autorisés ; ils excluent les espaces internes. Les encaissements historiques dont l'entreprise a été archivée restent comptabilisés.

- **Encaissements** : total réellement confirmé dans la plateforme, pas une synchronisation bancaire ni une comptabilité d'engagement. La ventilation HT/TVA provient exclusivement du détail conservé à l'émission et réconcilié au montant ; à défaut, le montant est classé « non ventilé », sans TVA recalculée.
- **MRR / ARR actuels** : moyenne mensuelle du net HT du contrat payé couvrant la date du rapport, rabais inclus, hors essais et entreprises suspendues. Un seul contrat par entreprise est retenu, et les renouvellements payés à l'avance ne sont pas comptés deux fois. Les contrats sans détail HT fiable sont signalés et exclus du MRR. L'ARR est l'estimation annualisée du MRR (× 12), non une prévision garantie.
- **Suivi des règlements** : appels à régler, paiements déclarés à vérifier, ancienneté de 30 jours à partir de l'émission et lien vers les échéances à venir. L'ancienneté ne constitue pas à elle seule un retard juridiquement exigible.
- **Exports** : le classeur Excel natif et le PDF de synthèse contiennent les indicateurs, les 12 mois, les encaissements par offre et les contrats payés en cours. Le journal reste paginé ; les factures et reçus sont téléchargeables individuellement. Ces rapports internes ne remplacent pas les déclarations fiscales ou la comptabilité officielle.

Aucune variable d'environnement supplémentaire n'est requise ; les règles de paiement et les droits commerciaux existants restent inchangés.

### Souscription en libre-service, rabais et TVA

Pour activer la souscription depuis **Abonnement** et orienter les nouveaux administrateurs vers le choix d'une offre après inscription, configurer ces variables sur le service API Render, après la recette et la confirmation du compte propriétaire :

```env
SAAS_ENABLE_SELF_SERVICE=true
SAAS_ENABLE_NEW_TRIALS=false
```

Le parcours comprend l'identification de l'organisation (dénomination, NIF et RCCM facultatifs, coordonnées), la sélection de l'offre et de la durée, la génération d'une facture pro forma, la déclaration du règlement et sa validation manuelle par le propriétaire. Les identifiants déclarés ne constituent pas une vérification administrative. Avec les essais automatiques désactivés, le nouvel espace est placé en attente de souscription, sans accès métier illimité. Le propriétaire peut néanmoins ouvrir un seul essai personnalisé de 1 à 90 jours ; un essai déjà consommé ne peut pas être relancé. Les espaces historiques déjà enregistrés ne sont pas modifiés. L'essai automatique de 30 jours pour 10 comptes ne doit être activé que sur décision explicite du propriétaire.

Dans **Administration SaaS → Offres → Rabais et fiscalité**, le propriétaire peut modifier les taux de rabais annuel (1 % par défaut dès 12 mois), premier abonnement (2 % par défaut, à condition de n'avoir jamais confirmé de règlement ni détenu de licence payée) et promotion générale (0 % par défaut). Les taux applicables se cumulent sur le montant HT, maximum 99 %. Un rabais exceptionnel en GNF et motivé peut également être accordé par le propriétaire sur un appel. Le net HT doit rester positif. La TVA de 18 % est calculée après rabais et arrondie au franc guinéen ; le règlement doit correspondre au TTC. Les taux et montants sont enregistrés à l'émission ; aucun recalcul rétroactif des anciens appels de paiement.

Exemple annuel Essentiel, premier abonnement : 200 000 × 12 = 2 400 000 GNF HT ; rabais cumulés 72 000 GNF ; net HT 2 328 000 GNF ; TVA 419 040 GNF ; total TTC 2 747 040 GNF. Les anciens règlements émis avant cette mise à jour gardent leur montant d'origine.

Le téléchargement PDF propose une facture pro forma avant règlement, une facture commerciale après confirmation et un reçu de paiement. Pour compléter les mentions de l'émetteur, configurer `SAAS_RECEIPT_ISSUER`, `SAAS_ISSUER_NIF` et `SAAS_ISSUER_ADDRESS` à partir des données officielles. Les documents commerciaux ne sont pas présentés comme des factures fiscales certifiées ; valider l'assujettissement, la numérotation et les mentions réglementaires avant usage fiscal.

### Recette locale sans Atlas

La recette fictive n'utilise pas de données réelles et ne requiert pas de base MongoDB. Depuis la racine du projet, lancer `npm run recette:saas` dans un terminal, ou ouvrir deux terminaux PowerShell pour démarrer les services séparément :

```powershell
# Terminal 1 — API fictive, uniquement sur la boucle locale
$env:RECETTE_API_ONLY='1'
$env:RECETTE_SAAS='1'
$env:RECETTE_PORT='5088'
node --import tsx apps/web/test/recette-fixture.ts
```

```powershell
# Terminal 2 — interface locale sur un port distinct
$env:VITE_API_URL='http://127.0.0.1:5088/api/v1'
npm run dev --workspace=@fades/web -- --host 127.0.0.1 --port 5188 --strictPort
```

Accéder à `http://127.0.0.1:5188/login` avec les identifiants fictifs : `owner@recette.invalid` (propriétaire) ou `admin@recette.invalid` (client), mot de passe `fictional-password`. La recette contient uniquement des données fictives en mémoire et n'est pas un test de connexion à Atlas. Les commandes s'arrêtent avec Ctrl+C.

## 2. Cycle de vente et de renouvellement

- Le propriétaire retrouve les entreprises inscrites, consulte l'état commercial et ouvre, si nécessaire, un essai personnalisé de 1 à 90 jours pour une entreprise non titulaire d'une licence ou en attente de sa première souscription sans essai consommé. Il peut aussi émettre un appel de paiement associé à une offre et à une durée.
- L'appel conserve le tarif et la capacité contractuels au moment de l'émission. Un seul appel ouvert est autorisé par entreprise. Le montant est le tarif mensuel multiplié par le nombre de mois sélectionné.
- Le client administrateur consulte ses appels et déclare un règlement (Mobile Money ou virement bancaire) en indiquant l'opérateur ou la banque, la référence et la date. Aucune capture d'écran ou simple déclaration ne suffit à renouveler la licence.
- Le propriétaire vérifie l'encaissement réel dans son compte marchand ou ses registres, puis confirme, rejette ou annule l'appel avec motif lorsque nécessaire. Une confirmation est atomique et ne peut être appliquée deux fois ; les références confirmées sont dédupliquées par mode, prestataire et référence normalisés. En cas de **rejet**, le client peut soumettre une déclaration corrigée.
- Le paiement confirmé active ou prolonge la licence. Un renouvellement anticipé préserve le temps restant payé. Le changement d'offre doit attendre la fin de la période payée. Une suspension administrative n'est pas levée implicitement par le règlement : l'opérateur doit la lever.
- Chaque entreprise consulte ses appels récents et ses paiements confirmés ; le propriétaire dispose également d'un historique des événements commerciaux. Les données RH d'autres entreprises ne sont pas exposées par l'administration SaaS.
- La synthèse commerciale du propriétaire distingue les entreprises par état de licence, le montant des appels ouverts et les encaissements validés pendant le mois UTC en cours. Le montant validé repose sur la date de confirmation, et non sur une synchronisation bancaire.

### Suivi et encaissements

- Dans **Administration SaaS → Entreprises**, le filtre de suivi commercial distingue les échéances à venir (30 jours), les échéances dépassées (y compris le délai de grâce), les appels de paiement à régler et les déclarations à vérifier. Les entreprises internes ne figurent pas dans ces filtres commerciaux. Une échéance dépassée n'est pas nécessairement une dette : elle peut aussi correspondre à la fin d'un essai.
- Les rappels sont calculés à partir de la date réelle de fin de licence, sans envoi externe ni modification automatique de la licence. L'administrateur client voit l'indicateur dans son abonnement et un signal dans le menu latéral dès 30 jours avant l'échéance ; les mises à jour s'effectuent automatiquement lors de l'actualisation de l'état du compte. Les propriétaires disposent des filtres et d'un indicateur des prochaines échéances. Aucun SMS ou e-mail n'est envoyé automatiquement.
- La vue d'ensemble ajoute les encaissements confirmés par mois et le cumul de l'année civile UTC en cours. Il s'agit d'un suivi de trésorerie, pas d'un calcul comptable du chiffre d'affaires acquis. Les montants correspondent au net des remises réellement confirmé.
- Le propriétaire peut accorder une remise exceptionnelle en GNF lors de l'émission d'un appel, avec un motif. Le montant net doit rester strictement positif. Le prix initial, la remise et le montant net sont enregistrés dans l'appel ; le catalogue et les autres entreprises ne sont pas affectés. Le client ne peut pas modifier cette remise. La déclaration et la confirmation restent fondées sur le montant net exact.
- Après confirmation, le client administrateur et le propriétaire peuvent télécharger le reçu PDF depuis l'appel de paiement réglé. Les noms de l'émetteur et du client sont figés au moment de la confirmation pour les nouveaux règlements. Les anciens reçus sans ces informations utilisent les noms actuels disponibles. Vous pouvez configurer `SAAS_RECEIPT_ISSUER` sur Render (nom commercial ou dénomination officielle de l'émetteur, 180 caractères maximum ; défaut : RH Plateforme). Aucun identifiant fiscal ni coordonnées bancaires ne sont inventés.
- Le reçu est un justificatif de règlement de la plateforme, pas une facture fiscale. Il comprend le montant net reçu, la réduction éventuelle, la période couverte, le mode et la référence de paiement.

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

Cette version est un socle de gestion commerciale, non un prestataire de paiement : elle ne prélève aucun fonds et ne valide aucun encaissement automatiquement. Les paiements partiels, remboursements, prélèvement récurrent, relances externes automatiques, intégration d'API Mobile Money, facturation fiscale réglementaire et export comptable nécessitent un cadrage distinct. Les appels de paiement et reçus affichés ne constituent pas des factures fiscales. Les tarifs, conditions de vente, coordonnées d'encaissement et règles contractuelles sont à valider par le propriétaire avant commercialisation. Les tests locaux ne remplacent pas une recette sur l'infrastructure de production.
