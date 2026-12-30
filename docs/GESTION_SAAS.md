# Gestion commerciale SaaS — RH Plateforme

## 1. Mise en service après déploiement de l'API et du frontend

**Vous n'avez pas encore de compte propriétaire ?** Utilisez la procédure dédiée dans `docs/CREATION_COMPTE_PROPRIETAIRE.md` et la commande `npm run saas:prepare-owner`. Elle prépare un compte dans l'espace interne réservé, sans inscription publique ni choix préalable d'identifiants MongoDB. Les étapes manuelles ci-dessous concernent les opérateurs disposant déjà d'un compte administrateur interne.

1. Conserver une entreprise interne réservée au propriétaire et utiliser son compte administrateur nominatif actif (rôle `TENANT_ADMIN`). Ne pas employer le compte d'une entreprise cliente.
2. Se connecter, ouvrir **Abonnement** dans le menu latéral, puis les identifiants techniques du compte. Relever les identifiants MongoDB de l'entreprise et de l'utilisateur.
3. Dans Render, ouvrir le service API et ajouter une variable d'environnement serveur `SAAS_OPERATOR_ACCOUNTS` avec la valeur `IDENTIFIANT_ENTREPRISE:IDENTIFIANT_UTILISATEUR`. Ce sont deux ObjectId de 24 caractères, séparés par deux-points. Pour plusieurs opérateurs nominatifs de confiance, séparer les paires par une virgule. Ne jamais publier cette configuration dans Vite, le frontend ou GitHub. Aucun administrateur client n'est opérateur SaaS par défaut.
4. Rédéployer et se reconnecter. Vérifier l'apparition du menu **Administration SaaS** avec les onglets Entreprises et Offres. Tester également un compte administrateur d'une autre société : il doit voir uniquement son abonnement.
5. Configurer, si souhaité, `SAAS_SUPPORT_CONTACT` (coordonnées commerciales, 200 caractères maximum) et `SAAS_PAYMENT_INSTRUCTIONS` (instructions de règlement, 1 200 caractères maximum). Ne jamais y saisir de PIN, code OTP, mot de passe ou secret d'API. Les instructions financières sont visibles pour les administrateurs des entreprises.
6. Initialiser le catalogue commercial avec la configuration facultative ci-dessous, ou créer et gérer les offres directement depuis **Administration SaaS → Offres**. Le tarif mensuel est en GNF hors taxes (francs entiers), le quota concerne les comptes actifs et la durée de paiement est de 1, 3, 6, 12, 24 ou 36 mois.
7. Conserver `SAAS_ENABLE_NEW_TRIALS=false` tant que le propriétaire ne décide pas d'activer les essais automatiques. Dès qu'un compte opérateur SaaS est configuré, les nouvelles entreprises attendent une souscription ou un essai manuel, même si le libre-service commercial est désactivé. L'activation facultative de `SAAS_ENABLE_NEW_TRIALS=true` accorde un essai de 30 jours limité à 10 comptes actifs à chaque nouvelle entreprise. Les établissements déjà enregistrés restent en accès historique jusqu'à leur prise en charge commerciale explicite.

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
- L'appel conserve le tarif et la capacité contractuels au moment de l'émission. Un seul appel ouvert est autorisé par entreprise. Le montant de base est le tarif mensuel multiplié par le nombre de mois sélectionné ; les rabais applicables sont ensuite déduits, puis la TVA est calculée sur le net hors taxes.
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

## Relation client et assistance SaaS (CRM)

Dans **Administration SaaS → Relation client**, les opérateurs SaaS explicitement autorisés peuvent gérer les prospects et dossiers clients indépendamment de la facturation. Les clients ne voient jamais ce CRM interne.

- **Prospection :** coordonnées, source, qualification, étapes de la prospection à la négociation, classement sans suite motivé et historique d'activités (appels, démonstrations, e-mails, rendez-vous, notes et relances).
- **Transformation :** association explicite d'un prospect à une entreprise déjà inscrite, ou création directe d'un dossier de suivi pour une entreprise existante. L'association est conservée et unique. Elle ne crée aucun compte, n'active aucune licence et ne vaut pas confirmation de paiement. Le statut commercial affiché provient de la licence réelle.
- **Suivi :** date de prochaine relance (UTC), filtre des relances dues ou prévues dans les sept prochains jours, statut relationnel normal / à risque / non-renouvellement envisagé. Les motifs des situations à risque et des prospects perdus sont requis. Une intention de non-renouvellement ne résilie pas un abonnement.
- **Assistance :** depuis **Abonnement → Assistance et réclamations**, les administrateurs d'entreprise peuvent ouvrir un ticket, choisir sa catégorie et sa priorité, échanger avec le support et consulter leur historique. Les opérateurs répondent dans le CRM et gèrent les statuts. L'assistance est accessible dans l'écran de récupération d'abonnement lorsque la licence SaaS bloque les modules métiers, sous réserve que l'entreprise soit elle-même active.
- **Satisfaction :** seul un administrateur de l'entreprise concernée peut évaluer un ticket résolu, une seule fois, de 1 à 5 avec commentaire facultatif. Un ticket déjà évalué ne peut pas être rouvert. Les notes ne peuvent pas être créées par le propriétaire.
- **Indicateurs :** pipeline, relances, dossiers associés, licences payantes actives, risques relationnels, tickets et satisfaction. Le nombre d'entreprises ayant payé au moins deux fois repose sur les confirmations historiques; il n'est pas un taux de résiliation ni une prévision commerciale.

Les activités CRM sont internes. Les tickets et messages sont filtrés côté serveur par entreprise. Les opérations concurrentes sont protégées par révision ; les messages et modifications associées sont atomiques sur MongoDB Atlas. Les données sont paginées, et les quatre collections CRM possèdent des index dédiés. Aucun e-mail, SMS, WhatsApp ou relance externe n'est envoyé automatiquement. Le module ne collecte pas de pièces jointes ou données bancaires ; éviter les secrets et informations RH confidentielles dans les messages.

Aucune nouvelle variable d'environnement : la configuration existante du compte propriétaire suffit. SAAS_ENABLE_NEW_TRIALS reste inchangée. Ni le catalogue, ni la politique tarifaire, ni les modules RH ne sont modifiés.

## Centre de notifications commerciales

Le compte propriétaire (opérateur SaaS nominativement autorisé) dispose de l’onglet **Notifications** avec compteur des alertes actives non lues, recherche, filtres par catégorie et lecture, priorité et accès au dossier. Les administrateurs des entreprises clientes ne peuvent pas accéder à ce flux transversal.

| Source | Déclenchement interne |
| --- | --- |
| Abonnements et essais | Échéance dans les 30 jours, puis dans les 7 jours, puis échéance atteinte. Hors espace interne, licences suspendues et inscription en attente de souscription. |
| Règlements | Déclaration de paiement à vérifier immédiatement. Appel de paiement non réglé depuis au moins 7 jours, puis 30 jours ; il s’agit d’un délai de suivi et non d’une échéance contractuelle. |
| Assistance | Dernier message du client sur un ticket ouvert ou en cours. Le traitement ou une réponse du support retire l’alerte correspondante. |
| Prospection | Date de relance dans les sept jours suivant la journée UTC actuelle, puis date due ou passée. Les prospects classés sans suite sont exclus. |
| Fidélisation | Entreprise associée signalée à risque ou avec intention de non-renouvellement. Une modification de cette situation déclenche une nouvelle alerte sans changer la licence. |

Les alertes sont calculées à partir des données courantes ; les états devenus sans objet disparaissent. Une clé déterministe par événement et étape évite de recréer chaque minute les mêmes alertes. La lecture est persistée par couple entreprise/utilisateur opérateur dans la collection des reçus d’alerte. Le marquage groupé concerne uniquement la page affichée (25 éléments), et les opérations vérifient à nouveau les clés actives côté serveur. Aucun client n’est avisé automatiquement par SMS, e-mail ou WhatsApp. L’actualisation s’effectue à l’ouverture, après une action liée au SaaS/CRM et toutes les 60 secondes pendant l’utilisation de la console, sans intervalle en arrière-plan.

Les agrégations incluent uniquement des clients actifs et commerciaux, sauf les prospects non associés du CRM, et limitent le volume retourné. Les compteurs sont calculés avant les filtres de la liste. Les collections de lectures et les dates de changement de relation doivent être incluses dans la sauvegarde Atlas globale du propriétaire. Le temps de réponse réel doit être mesuré en préproduction avec Atlas et Render, en particulier quand le nombre de dossiers actifs augmente.

Aucune nouvelle variable d’environnement ni modification du catalogue, des rabais, de la TVA ou des modalités de paiement. Les seuils de relance sont des valeurs opérationnelles internes, pas des pénalités ni des échéances contractuelles.

## Recette du parcours client de bout en bout

### Règles d'entrée en service

| Configuration serveur sur une plateforme SaaS gérée | Nouvelle inscription |
| --- | --- |
| Essais automatiques désactivés | Espace et administrateur créés, abonnement requis. Accès aux fonctions de souscription et d'assistance, pas aux modules RH. |
| Essais automatiques activés | Essai de 30 jours, limité à 10 comptes actifs. |
| Libre-service commercial désactivé | Le propriétaire émet les appels de paiement et peut accorder un essai manuel ; aucun accès historique illimité n'est attribué. |
| Configuration commerciale demandée mais aucun identifiant opérateur valide | Inscription temporairement indisponible (503), sans création partielle. |

L'entreprise, son administrateur et la preuve d'acceptation des conditions sont créés dans la même transaction MongoDB. Le serveur prépare leurs index avant la mise en service. Les écritures consommant un compte actif relisent la licence et se synchronisent avec les changements de licence, même si l'entreprise était historiquement non soumise à un abonnement. Les anciennes licences ne sont pas converties automatiquement : examiner le statut historique dans la console avant toute régularisation.

### Contrôles automatisés

`apps/api/test/saas-journey.test.ts` utilise les routes HTTP réelles, deux entreprises fictives, un propriétaire fictif et une persistance simulée en mémoire. Aucun accès MongoDB Atlas, compte de paiement ou données de clients réels n'est nécessaire. Lancer depuis la racine :

```bash
node --import tsx --test apps/api/test/saas-journey.test.ts
npm test
```

Le scénario couvre : inscription et authentification par cookie ; annulation de la transaction si l'enregistrement de l'acceptation échoue ; identifiant d'espace réservé ou déjà pris ; refus d'accès croisé ; essais automatiques désactivés et activés ; appel de paiement propriétaire et souscription autonome ; rabais annuels, premier abonnement et TVA ; déclaration, montant incorrect, rejet, correction et confirmation ; référence de paiement déjà utilisée ; reçu PDF ; limite de comptes et réactivation ; renouvellement anticipé sans perte de période payée ; suspension, reprise, expiration et assistance.

### Recette de préproduction avant ouverture aux clients

Utiliser un déploiement de préproduction et une base Atlas **distincte de la production**, avec le compte propriétaire et des entreprises entièrement fictifs. Ne pas déclarer de référence de paiement réelle, ni enregistrer de données personnelles. Garder les valeurs actuelles de production inchangées.

- [ ] Vérifier les variables SaaS, l'identité du propriétaire, et vérifier que le bootstrap propriétaire est retiré.
- [ ] Créer deux entreprises ; vérifier les index uniques et la création atomique sur Atlas, y compris une double inscription simultanée sur le même identifiant.
- [ ] Tester l'inscription avec essais désactivés, puis avec essais activés uniquement en préproduction. Vérifier le blocage et l'accès aux écrans de récupération.
- [ ] Vérifier les offres, le détail HT/rabais/TVA/TTC et le reçu PDF sur mobile et ordinateur.
- [ ] Déclarer un règlement fictif Mobile Money puis un virement fictif ; confirmer depuis le compte propriétaire après simulation de la vérification. Vérifier qu'une déclaration seule ne prolonge pas une licence.
- [ ] Tester des confirmations simultanées d'une même facture et des créations simultanées de comptes à la limite de l'offre. Une seule opération autorisée doit réussir lorsque la capacité restante est d'un compte.
- [ ] Tester l'assistance, les alertes, la notation et le renouvellement. Vérifier que la suspension ou l'expiration bloque les fonctions RH sans effacer les données.
- [ ] Tester les sessions de navigateurs distincts, les contrôles d'isolation, les temps de réponse et la mémoire Render, ainsi que les sauvegardes et une restauration isolée.
- [ ] Exécuter les contrôles TypeScript, ESLint, les tests et le build sur l'environnement de développement autorisé.

Les tests HTTP simulés ne mesurent ni la capacité réelle de Render, ni la durabilité des transactions et index Atlas, ni la validation visuelle dans les navigateurs, ni l'encaissement bancaire réel. La recette de préproduction est nécessaire avant ouverture commerciale.
## Pilotage financier et charges d'exploitation

Dans **Administration SaaS → Finances**, le propriétaire dispose de trois vues :

- **Synthèse** : encaissements de l'exercice, ventilation HT/TVA, revenu récurrent, échéances, montant des appels ouverts et leur ancienneté (moins de 7 jours, 7 à 29 jours, 30 jours ou plus), modes de règlement et rabais effectivement enregistrés. Les paramètres de promotion restent modifiables depuis le catalogue et les dossiers de fidélisation restent dans Relation client.
- **Règlements** : journal paginé de 25 opérations, filtre par exercice/mois pour les encaissements, par statut et mode de règlement, recherche littérale par référence, offre, raison sociale ou nom/identifiant de l'entreprise ; ouverture directe du dossier client. Les appels ouverts couvrent tous les exercices.
- **Charges** : saisie manuelle de décaissements d'exploitation en GNF HT (hébergement, stockage, assistance, marketing, logiciels et autres). Une charge peut être commune ou directement affectée à une offre ; elle ne déclenche aucun paiement ni aucune modification de facture ou de licence. Une rectification conserve un événement commercial ; une annulation motivée conserve la ligne mais l'exclut des indicateurs. La révision et la transaction MongoDB protègent les modifications concurrentes. Les administrateurs des entreprises clientes ne peuvent accéder ni au journal global ni aux charges.

L'analyse d'exploitation soustrait **les charges renseignées** des encaissements HT effectivement ventilés par date de confirmation, et calcule une contribution directe indicative par offre. Le taux est affiché uniquement si le HT est positif, les coûts directs sont renseignés et aucun règlement de l'offre n'est non ventilé. Les charges communes ne sont jamais réparties arbitrairement. Sans charge saisie, la contribution n'est pas estimée. Un solde indicatif n'est ni un résultat comptable, ni une marge nette certifiée : les charges non saisies, le décalage des périodes prépayées et les données fiscales historiques peuvent en modifier l'interprétation. Les montants d'appels ouverts ne sont pas automatiquement des créances exigibles.

Les synthèses PDF et Excel incluent désormais les charges, les modes de règlement, les rabais et les contributions. Les journaux peuvent être exportés en PDF ou véritable XLSX avec les filtres courants, au maximum 1 000 lignes : au-delà, l'API refuse l'export et invite à affiner les filtres. Les textes restent littéraux dans Excel, les montants sont numériques, les en-têtes sont répétés dans le PDF. Aucun export n'inclut d'identifiant de paiement bancaire secret.

Les agrégations côté MongoDB utilisent les dates et index des règlements/charges ; les totaux et la page d'un journal sont obtenus dans la même agrégation. Les informations d'entreprise ne sont jointes qu'aux lignes affichées/à exporter, sauf en cas de recherche par nom qui nécessite la jointure avant le filtre. Le frontend ne rafraîchit que la vue financière active, avec cache et pagination ; les bibliothèques PDF/Excel sont chargées à la demande. Les performances de ces requêtes doivent être mesurées sur Atlas dans les conditions réelles.

La collection `saasoperatingcosts` et les événements du journal commercial doivent être inclus dans la sauvegarde globale isolée de la plateforme (les sauvegardes d'entreprise ne doivent pas les exposer). Aucune nouvelle variable d'environnement n'est requise.

Pour votre recette manuelle locale, `npm run recette:saas` puis `http://127.0.0.1:5188/login` permettent d'accéder aux finances avec `owner@recette.invalid` et `fictional-password`. Saisissez une charge commune et une charge affectée à une offre, vérifiez la synthèse, modifiez puis annulez une charge, et comparez les deux exports filtrés. Les écritures de cette recette sont uniquement en mémoire et disparaissent à l'arrêt. Ce mode ne valide pas les transactions réelles Atlas ni le comportement du serveur Render.

## Pilotage stratégique (compte propriétaire)

La navigation **Administration SaaS → Pilotage** propose trois vues : **Synthèse**, **Risques** et **Objectifs**. Les routes sont réservées à un opérateur autorisé dans l'espace interne propriétaire, y compris les lectures, les objectifs et les dossiers à surveiller. Un administrateur client ou un opérateur délégué hors de l'espace interne ne peut pas y accéder. Les réponses ne sont pas mises en cache publiquement.

- **Prévisions à 3, 6 et 12 mois** : le revenu mensuel récurrent HT est estimé à partir d'une seule facture payée couvrant la date courante pour chaque contrat payé actif. Les paiements anticipés ne sont pas recomptés en trésorerie. La base constante maintient le revenu connu, le scénario applique chaque mois le taux de revenu conservé et ajoute le nouveau revenu mensuel récurrent défini par le propriétaire. Il s'agit de revenus normalisés modélisés et non de promesses d'encaissements. Les contrats sans preuve fiscale exploitable sont signalés et exclus du montant connu.
- **Objectifs** : encaissements HT confirmés et premiers abonnements du mois. Ils sont distincts du revenu récurrent. Les objectifs et hypothèses sont modifiables pour le mois courant et les douze mois suivants ; chaque mois possède ses propres paramètres historisés. Au passage au mois suivant, les paramètres déjà préparés pour ce mois sont utilisés. À défaut, les objectifs et coûts sont non renseignés, le scénario conserve 100 % de la base connue et n'ajoute aucun nouveau revenu. Les réglages ne modifient aucun tarif ni contrat client.
- **Croissance** : inscriptions des entreprises encore enregistrées et premier règlement confirmé par entreprise durant les douze derniers mois. Deux flux distincts, pas un taux de conversion de la même cohorte. Le dernier mois est en cours.
- **Fidélisation et désabonnement observé** : sur le dernier mois civil clôturé, cohortes de la couverture payée au début et à la fin. Une absence de couverture en fin de mois ne signifie pas une résiliation définitive ; les suspensions historiques ne sont pas reconstituées. Sans cohorte initiale, le taux n'est pas calculé.
- **Risques** : liste paginée de 20 entreprises déjà abonnées dont l'espace est actif, dédupliquée, avec recherche et filtre de priorité. Les motifs proviennent de l'expiration, de la suspension commerciale, des échéances à 7/30 jours, des appels de paiement anciens ou déclarés et des statuts de fidélisation du CRM. Chaque ligne ouvre le dossier de l'entreprise ; aucune prédiction opaque ni décision automatique sur une licence.
- **Seuil de rentabilité** : coûts fixes mensuels HT / (1 − proportion des coûts variables). Les deux hypothèses doivent être renseignées. La moyenne des charges réellement saisies sur les trois derniers mois clôturés (calculée uniquement sur ceux avec des écritures) est un repère, pas une ventilation automatique ni un bénéfice comptable. Si le revenu récurrent connu est incomplet, l'écart au seuil n'est pas calculé.
- **Signaux financiers** : règles transparentes sur les risques, objectifs, données fiscales incomplètes et seuil. Les comparaisons de progression mensuelle sont de simples repères linéaires. Ils sont calculés à l'ouverture ou à l'actualisation du pilotage ; les alertes de paiement et de renouvellement conduisent au module Notifications existant. Pas de nouveau processus d'envoi, de compteur parallèle ou de paiement automatique.

Les requêtes regroupent les sommes et cohortes côté Atlas, projettent les seules colonnes nécessaires, utilisent les index des dates, des contrats et des paiements et limitent les listes. Le frontend charge le pilotage à la demande, maintient un cache de courte durée par compte et n'interroge que la vue active. La requête historique doit parcourir les règlements confirmés pour identifier le premier paiement exact des entreprises ; elle ne tronque pas silencieusement l'historique. La capacité réelle reste à mesurer avec les données de préproduction.

La collection `saasstrategysettings` contient les objectifs mensuels et les hypothèses du propriétaire. Les modifications sont protégées par une révision optimiste et journalisées dans `saasevents` avec une transaction. Inclure ces collections dans la sauvegarde globale isolée, jamais dans les sauvegardes accessibles à un client. Aucune nouvelle variable d'environnement n'est nécessaire.

### Recette manuelle du pilotage

Dans le mode fictif `npm run recette:saas`, se connecter avec le compte propriétaire de recette, ouvrir **Pilotage**, définir des objectifs, un scénario et des coûts fixes/variables pour le mois courant, puis préparer le mois suivant. Revenir à Synthèse pour vérifier les projections et le seuil. Confirmer un abonnement fictif, examiner les indicateurs, déclarer un renouvellement fictif pour vérifier le suivi des risques. Se connecter comme administrateur client pour vérifier que la rubrique n'apparaît pas. Les écritures sont en mémoire et perdues à l'arrêt ; vérifier séparément en préproduction les transactions, les index, les temps de réponse Atlas et l'affichage mobile/desktop.

### Centre de supervision (propriétaire)
Menu SaaS > Supervision. Les cinq routes de lecture exigent simultanément le compte opérateur déclaré et l'espace interne propriétaire. Aucune nouvelle variable d'environnement obligatoire. Les requêtes sont paginées (20 résultats), limitées dans le temps, et ne consultent que les métadonnées nécessaires. Les vues clients excluent les espaces internes et les comptes opérateurs.

- **Vue technique** : mesures de l'instance API uniquement, avec les 60 derniers intervalles en mémoire. Latence P95 approximative, requêtes hors flux persistants, CPU en équivalent d'un cœur, RSS/heap et événements Node.js. La limite mémoire est détectée si le système la fournit, sans présenter cette valeur comme un quota Render. MongoDB utilise le ping de readiness existant ; Cloudinary indique seulement la présence de la configuration.
- **Incidents** : base inaccessible/rétablie dès une mesure ; latence P95 >= 1 s, erreurs 5xx >= 5 % et au moins 3, rejets 429/503 >= 3 (au moins 20 requêtes), boucle P95 >= 100 ms, RSS >= 80 % de la limite connue, après deux intervalles consécutifs. Rétablissement après deux intervalles sains (hors MongoDB). Seules les transitions sont persistées, rétention de 30 jours, queue de 100 événements avec compteur de pertes. Redémarrage ou panne totale peuvent perdre les événements non écrits ; une sonde externe reste nécessaire pour mesurer la disponibilité réelle.
- **Entreprises** : comptes actifs/total, capacité licence, agents, sessions non révoquées et non expirées (pas une présence en ligne), taille et nombre de documents RH enregistrés, pas la consommation physique de Cloudinary ni une attribution CPU/RAM.
- **Sauvegardes** : espaces actifs ; métadonnées des archives et tentatives planifiées, dernier instantané, volume déclaré, statut de surveillance, sans lecture des archives ni modification de planification. Un statut à jour ne prouve pas la restaurabilité. Les sauvegardes d'entreprise ne couvrent pas automatiquement toutes les collections globales SaaS ou le cluster Atlas.
- **Journal** : événements de sécurité authentifiés et actions commerciales, dates, catégories, entreprises, résultats ; aucune identité individuelle, référence de règlement, route brute, corps de requête, jeton ou contenu RH. Les refus ne constituent pas une preuve de cyberattaque. Le journal technique n'est pas une garantie d'exhaustivité pendant une panne.

### Centre de maintenance et informations de service

- Menu propriétaire **SaaS > Maintenance** : annonces, opérations planifiées, incidents, nouvelles versions, priorité, recherche, filtres, pagination et historique. Une création produit exclusivement un brouillon. Publication, démarrage, résolution et annulation nécessitent une action explicite.
- Horaires saisis en UTC (Conakry). La planification est informative : elle ne met pas le serveur hors ligne, ne déclenche pas un déploiement et n'arrête aucun module. Aucun e-mail, SMS, Mobile Money ou push externe n'est envoyé.
- Le propriétaire choisit toutes les entreprises ou une entreprise cliente active. Type et audience deviennent immuables après publication, les modifications restantes sont publiques. Les annulations après publication restent consultables ; celles des brouillons restent privées. La révision atomique évite d'écraser une modification concurrente. Historique borné à 100 événements par information.
- Dans **Abonnement > Informations de service**, les comptes authentifiés consultent les annonces publiées générales et celles ciblées vers leur propre entreprise, y compris pendant une restriction de licence autorisant l'accès SaaS. Les identifiants d'acteurs et les brouillons ne sont pas exposés. Le compteur représente le total des annonces accessibles, pas les non-lus. Le résumé léger (nombre et titre urgent) est actualisé toutes les deux minutes ; les annonces complètes ne sont chargées qu'à l'ouverture de la rubrique.
- La vue **Anomalies techniques** lit les tickets CRM de catégorie technique et permet d'ouvrir leur fiche pour répondre, changer la priorité ou traiter la résolution. Pas de deuxième base de tickets.
- Les routes propriétaire exigent l'identité d'opérateur et l'espace interne propriétaire. Aucune variable d'environnement supplémentaire. Le centre reste interne à l'application : une panne complète peut le rendre inaccessible ; une page de statut externe est une option distincte.


## Lancement commercial et exploitation

Voir [Recette finale et ouverture commerciale](RECETTE_LANCEMENT_SAAS.md) : grille de validation, go/no-go, déploiement contrôlé, retour arrière et procédures d'exploitation.

## Console propriétaire et autorisations des modules

L'espace interne authentifié comme propriétaire (compte figurant dans `SAAS_OPERATOR_ACCOUNTS` et tenant interne) arrive désormais sur sa propre console SaaS à l'adresse `/abonnement`. Les sections sont accessibles directement via le sélecteur ou le paramètre `section` (par exemple `/abonnement?section=modules`). L'ERP RH du client n'est pas monté dans cette console.

Dans **Accès aux modules**, rechercher l'entreprise, sélectionner le module, confirmer le nouveau droit et indiquer un motif. Les droits sont enregistrés par entreprise, avec une révision indépendante de la facturation et un événement `MODULE_ACCESS_CHANGED`. L'historique de la fiche présente les 30 derniers changements.

| Module | Autorisation SaaS par défaut |
| --- | --- |
| Sauvegardes manuelles | Refusée (y compris pour les entreprises existantes sans autorisation explicite) |
| Les 19 autres modules : tableau de bord, structure, agents, utilisateurs, fichiers, communications, tâches, feuilles de route, paie, pointage, congés, rapports, évaluations, attestations, certificats, formations, recrutement, configuration, journal de sécurité | Autorisés par défaut, sous réserve des droits RH et paramètres publiés du tenant |

L'autorisation SaaS est un plafond : un refus ne peut être neutralisé par la configuration interne. Le serveur contrôle chaque requête authentifiée des modules concernés ; les menus, recherches, raccourcis, paramètres et notifications suivent les autorisations. La synchronisation de l'interface est périodique et une réponse `SAAS_MODULE_DISABLED` déclenche sa réactualisation. Les données ne sont pas effacées. Les sauvegardes automatiques existantes demeurent soumises à leur propre configuration opérationnelle et restent indépendantes des autorisations manuelles.

La console propriétaire ne fournit pas d'accès transversal au contenu RH des entreprises. La supervision des sauvegardes est distincte des fonctions de restauration/téléchargement d'un tenant. Autoriser la sauvegarde manuelle donne au seul administrateur habilité de cette entreprise les fonctions de sauvegarde, import, téléchargement et restauration prévues par le module ; n'accorder ce droit qu'aux entreprises pour lesquelles il est nécessaire. Aucun changement de variable d'environnement et aucune migration destructrice ne sont requis.

Après déploiement, vérifier avec un compte client : absence de Sauvegardes dans le menu et dans la recherche ; accès direct refusé ; autorisation accordée à une seule entreprise ; droit visible après actualisation ; retrait de nouveau effectif ; sauvegardes automatiques toujours supervisées.
Les vingt accès sont indépendants. Les autorisations déjà enregistrées sont conservées. Les références de personnel et d'organisation nécessaires aux modules autorisés restent consultables dans un périmètre de lecture réduit, avec les droits et le contexte tenant existants. Les attestations et certificats sont contrôlés séparément sur l'API commune. Le partage vers les communications requiert l'autorisation du module Communications. Masquer une interface ne supprime ni les données, ni les copies déjà partagées par ailleurs, ni la journalisation de sécurité. Les fonctions indispensables (authentification, récupération d'abonnement, paramètres publics d'apparence, console propriétaire) restent disponibles. Si le tableau de bord est désactivé, l'utilisateur est dirigé vers son premier module disponible ou vers Abonnement.

Recette supplémentaire : vérifier la présence des 20 modules dans la fiche propriétaire, la recherche et les filtres ; désactiver puis réactiver une entrée dans une entreprise fictive, vérifier l'accès direct refusé et le maintien des droits d'une seconde entreprise ; vérifier les sélecteurs d'agents/directions dans les modules encore autorisés, les notifications, et le retour vers Abonnement lorsque tous les modules métier sont masqués.
## Parcours Orange Money et paiement client

Les tarifs, rabais et TVA du catalogue sont affichés sur les cartes pour la durée sélectionnée. La facture émise reste la source du montant TTC, y compris pour la séquence USSD. Configuration serveur (API locale et service Render) :

```env
SAAS_ORANGE_MONEY_RECIPIENT=624138395
SAAS_ORANGE_MONEY_USSD_SHORTCUT_ENABLED=true
```

Le numéro bénéficiaire guinéen et la séquence abrégée ont été confirmés par le propriétaire. Le raccourci affiché est un modèle textuel où le montant est celui de la facture en GNF et le code secret reste un texte à remplacer **uniquement sur le téléphone**. Aucun PIN ou OTP n'est demandé, conservé ni envoyé par l'application. Sans coordonnées valides, le client est invité à contacter le fournisseur avant tout versement. Désactiver le raccourci pour afficher uniquement le menu Orange Money et les coordonnées. Ne pas importer ces coordonnées dans un environnement de test fictif.

Le client qui a déjà payé déclare son numéro payeur (format national ou +224), sans référence ni date déclarée. La facture conserve le numéro normalisé, la date de déclaration et l'état DECLARED ; la licence ne change pas. Le propriétaire retrouve ce numéro dans Entreprises > fiche cliente > Appels de paiement et vérifie l'encaissement sur son compte Orange Money. Il saisit la référence réelle et la date effective du transfert, puis confirme. Le numéro n'est jamais utilisé comme clé de transaction : la référence réelle vérifiée conserve le contrôle anti-double utilisation. Les règlements bancaires et les déclarations historiques conservent leur parcours avec référence et date. Aucun débit, dépôt ou intégration API Orange Money automatique n'est effectué.