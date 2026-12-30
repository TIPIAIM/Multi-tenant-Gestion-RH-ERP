# RH Plateforme — Recette finale et ouverture commerciale

**Version de la procédure : 30 décembre 2026 — UTC / Conakry**  
**Statut : candidat à la recette, non approuvé pour une nouvelle mise en production.**  
Responsable : propriétaire de la plateforme. Renseigner le commit exact et les résultats observés avant de décider.

Ce dossier complète [GESTION_SAAS.md](GESTION_SAAS.md), [RECETTE_VERSION_CANDIDATE.md](RECETTE_VERSION_CANDIDATE.md), [EXPLOITATION_SAUVEGARDES.md](EXPLOITATION_SAUVEGARDES.md), [PERFORMANCES_ET_MONTEE_EN_CHARGE.md](PERFORMANCES_ET_MONTEE_EN_CHARGE.md), [SECURITE_AUTHENTIFICATION.md](SECURITE_AUTHENTIFICATION.md) et [CREATION_COMPTE_PROPRIETAIRE.md](CREATION_COMPTE_PROPRIETAIRE.md). Les résultats antérieurs ne valident pas automatiquement les modifications récentes.

## 1. Fiche de validation de la version

| Élément | À renseigner |
|---|---|
| Commit Git candidat | |
| Date et heure UTC | |
| Version précédente effectivement déployée | |
| Service Render de recette / URL | |
| Service Render de production / URL | |
| Projet et cluster Atlas dédiés à la recette | |
| Responsable technique / décisionnaire | |
| Référence des preuves de recette (sans secrets) | |
| Décision | NON VALIDÉ / GO / NO-GO |
| Date de décision et observations | |

**Aucune commande de cette procédure ne doit être exécutée sur la production pour les tests destructifs.** Ne pas copier de données RH, mots de passe, clés, pièces, sauvegardes ou références de paiement réelles dans la recette ou dans Git. Conserver les preuves dans un espace privé et expurger les données de connexion.

## 2. Environnements et limites

| Niveau | Usage | Interdictions |
|---|---|---|
| Recette UI locale fictive | Vérifier l'interface et les parcours simulés sans données réelles | Ne jamais saisir de véritables identifiants, données de clients ou effectuer un paiement. |
| Recette Render / Atlas isolée | Vérifier déploiement, autorisations et transactions sur deux entreprises synthétiques | Aucun cluster, utilisateur Mongo, secret, SMTP, Cloudinary ou sauvegarde de production. |
| Production | Exploitation normale, vérifications non destructives du service | Aucun test de charge, désactivation, restauration, création fictive ou simulation de paiement. |

Le garde-fou de recette exige un service HTTPS dédié, le cluster Atlas nommé rh-recette, la base rh_plateforme_recette, l'utilisateur limité rh_recette et des secrets propres. Il refuse notamment les intégrations Cloudinary, SMTP, les clés de sauvegarde métier et les programmations automatiques héritées. Respecter ces contraintes ; **les essais réels de pièces jointes et de restauration restent à organiser sur un environnement de test indépendant autorisé** si l'offre gratuite ne les permet pas. Se référer à la section de préproduction de GESTION_SAAS.md. Ne jamais ouvrir Atlas à 0.0.0.0/0 pour faciliter les essais.

### 2.1 Commandes à réaliser par le responsable dans son terminal autorisé

Depuis la racine, vérifier d'abord la branche et la version de Node correspondant à package.json, puis traiter le contrôle de sécurité existant sans le contourner.

~~~bash
git status --short
git rev-parse HEAD
npm ci
npm audit
npm audit --omit=dev
npm run typecheck
npm test
npm run lint --workspace=@fades/web
npm run build
~~~

Les commandes npm, ESLint ou build peuvent être bloquées par la protection lorsqu'une télémétrie externe non autorisée est détectée. Si cela se produit, arrêter l'étape, conserver le motif expurgé, demander au responsable de l'environnement de traiter la cause et ne pas désactiver la protection. Une étape bloquée n'est pas une réussite.

Pour la recette d'interface fictive (si son exécution est autorisée) : npm run recette:saas. Lancer uniquement sur loopback, URL affichée http://127.0.0.1:5188/login. Comptes fictifs owner@recette.invalid et admin@recette.invalid (mot de passe fictif fictional-password) ; agent@recette.invalid pour les accès restreints. Arrêt Ctrl+C ; la mémoire de la fixture est remise à zéro au redémarrage. La simulation ne constitue pas un test de MongoDB, Render, Cloudinary, de paiement ou d'isolation réelle.

## 3. Grille de recette (preuves à produire)

Statuts autorisés : **À vérifier, PASS, FAIL, BLOQUÉ, N/A justifié**. P0 = blocage lancement ; P1 = à corriger avant commercialisation sauf décision motivée ; P2 = amélioration. Aucun résultat n'est prérempli comme PASS. Tester sur deux espaces réellement distincts A et B en recette, avec les comptes de chacun.

| ID | Priorité | Scénario | Résultat attendu | État / preuve |
|---|---|---|---|---|
| A01 | P0 | Connexion et déconnexion depuis Chrome, Edge, Safari mobile | Session valide, cookies protégés, aucune persistance du compte après déconnexion | À vérifier |
| A02 | P0 | Mot de passe invalide, compte désactivé, expiration de session | Refus propre ; aucun identifiant, jeton ou secret dans les erreurs | À vérifier |
| A03 | P0 | 5 rôles : administrateur, RH, direction, responsable service, agent | Menu et API conformes aux matrices de droits ; navigation directe refusée si non autorisée | À vérifier |
| A04 | P0 | A tente de consulter, modifier, supprimer ou télécharger une ressource B par identifiant connu de recette | Aucun accès et aucune modification de B ; le serveur contrôle le tenant, pas seulement l'interface | À vérifier |
| A05 | P0 | Échange d'en-tête tenant, slug, paramètres et filtres de recherche | Identité de l'entreprise authentifiée prévaut ; résultats jamais mélangés | À vérifier |
| A06 | P0 | Admin A, agent et opérateur délégué essaient les routes propriétaire | Refus des routes réservées ; aucun accès Supervision/Pilotage/Maintenance | À vérifier |
| A07 | P0 | Journal de sécurité et accès refusés | Événements réellement enregistrés ; journal sans corps, jeton ni documents personnels | À vérifier |
| C01 | P0 | Inscription d'une entreprise, essais automatiques désactivés | Compte initial créé, abonnement requis ; modules métier bloqués | À vérifier |
| C02 | P0 | Essai manuel et essai activé explicitement (recette seulement) | Durée et quota conformes, aucune licence historique illimitée pour une nouvelle inscription | À vérifier |
| C03 | P0 | Sélection Essentiel, Professionnel, Entreprise, Grande entreprise | Offres et plafonds correctement calculés ; modification tarifaire et de quota réservée au propriétaire | À vérifier |
| C04 | P0 | Premier abonnement, paiement annuel, promo et TVA | Montants HT, rabais, TVA et TTC cohérents avec le calcul serveur de référence §4 | À vérifier |
| C05 | P0 | Déclaration fictive Mobile Money / virement bancaire | Déclaration à vérifier, pas de licence activée avant confirmation propriétaire | À vérifier |
| C06 | P0 | Confirmer un paiement puis répéter confirmation ou référence | Révision et déduplication ; aucune double activation ou double comptabilisation | À vérifier |
| C07 | P0 | Télécharger appel de paiement, facture et reçu | Données cohérentes, rendu professionnel, référence et identité émetteur exactes ; protection inter-entreprises | À vérifier |
| C08 | P0 | Atteindre quota, ajouter/réactiver un compte, tentatives simultanées | Plafond respecté côté serveur ; aucun dépassement concurrent | À vérifier |
| C09 | P0 | Renouvellement anticipé, expiration, grâce, suspension/réactivation | Périodes cohérentes ; reprise sans perte de données ; accès abonnement/support possible | À vérifier |
| C10 | P0 | Espace propriétaire et changement de ses paramètres | Hors facturation ; accès propriétaire conservé ; bootstrap temporaire retiré | À vérifier |
| C11 | P1 | Finance, charges, remboursements/annulation selon actions disponibles | Totaux et rapprochement des paiements vérifiés ; historique non réécrit | À vérifier |
| C12 | P1 | CRM, ticket, relance, notifications commerciales | Statuts, messages, priorités et compteurs cohérents ; chaque client ne voit que ses tickets | À vérifier |
| C13 | P1 | Pilotage : prévisions 3/6/12 mois, objectifs, fidélisation, risques, rentabilité | Données calculées, valeurs inconnues identifiées, scénarios distingués des résultats réels | À vérifier |
| T01 | P0 | Agents, organisations, dossiers, tâches, présences et congés | Création, recherche, édition, autorisations et compteurs correctement actualisés | À vérifier |
| T02 | P0 | Paie, fichiers, documents RH, évaluations, rapports, formations et recrutement | Calculs et workflows cohérents, exports autorisés, pièces privées, contrôle des accès aux ressources | À vérifier |
| T03 | P0 | Communication : message, lecture, modification, réaction, mention, vocal, ajout membre, pièces jointes | Historique conforme pour membres autorisés, notifications/non-lus, recherche médias/documents, isolation A/B | À vérifier |
| T04 | P1 | Sidebar réduite/ouverte, recherche de module, notifications réelles, formulaires et drawers | Navigation accessible, hiérarchie compacte, tooltips utiles, aucun débordement aux largeurs 375/768/1440 px ; rayon 6px 0 6px 0 | À vérifier |
| S01 | P1 | Supervision : première mesure puis intervalles, recherche et pagination | Latence et mémoire d'instance clairement qualifiées ; pas de zéro inventé avant collecte | À vérifier |
| S02 | P1 | Simuler incident et rétablissement avec fixture/données isolées | Historique conforme ; contrôle des limites et absence de contenu RH dans les journaux | À vérifier |
| S03 | P0 | Maintenance : brouillon ciblé A, publication, édition, démarrage, résolution, annulation | A seul voit la publication ciblée ; B ne voit ni brouillon ni annonce A ; audience verrouillée après publication | À vérifier |
| S04 | P1 | Annonce générale, note de version, historique, tickets techniques | Affichage clients, confirmation publication, lien CRM ; aucune interruption automatique | À vérifier |
| S05 | P1 | Rafraîchissement résumé annonces, ouverture de liste | Requête légère tant que replié ; titre urgent, compteur total, détails à l'ouverture | À vérifier |
| B01 | P0 | Créer sauvegarde d'essai chiffrée, télécharger et restaurer sur cible de test autorisée | Intégrité et périmètre confirmés ; aucun autre espace modifié ; jamais sur production | À vérifier |
| B02 | P0 | Plan de sauvegarde globale : récupération base + stockage privé + collections SaaS | Récupération démontrée sur cible de test autorisée ; sinon contrôle BLOQUÉ ; les exports RH seuls ne suffisent pas | À vérifier |
| P01 | P0 | Déployer le candidat dans la recette, vérifier health et ready | Liveness 200 et readiness 200 avec base dédiée ; absence d'erreurs bloquantes | À vérifier |
| P02 | P1 | Mesure performance en recette avec clients représentatifs, sans attaquer production | Latence P95, erreurs, RSS, connexions MongoDB et limites de l'offre consignées ; comparer au seuil de §5 | À vérifier |
| P03 | P0 | Contrôle de dépendances + typage + lint + tests + build candidat | Aucun défaut bloquant ; résultats complets ou statut BLOQUÉ | À vérifier |
| P04 | P0 | Retour arrière simulé en recette, dernier commit stable identifié | Procédure disponible et vérification de compatibilité données faite ; pas de restauration destructive automatique | À vérifier |

## 4. Cas commerciaux de référence

Catalogue initial prévu, **à vérifier dans le catalogue réellement enregistré** avant lancement : Essentiel 200 000 GNF / 8 comptes ; Professionnel 500 000 GNF / 20 ; Entreprise 1 000 000 GNF / 150 ; Grande entreprise 2 000 000 GNF / 300 (plafond initial modifiable). Tarifs mensuels HT selon la logique de calcul actuelle. Ne pas écraser les offres personnalisées ni les factures existantes pour réinitialiser le catalogue.

Politique de référence sans promotion : 1 % pour une durée >= 12 mois, 2 % pour la première souscription, cumul additif ; TVA paramétrée dans le code à 18 % du net HT. Les montants sont arrondis au franc et la politique réelle doit être confirmée dans l'interface. La conformité fiscale et les mentions légales de l'émetteur doivent être validées par le responsable avant émission de factures réelles.

| Exemple fictif | Brut HT GNF | Rabais GNF | Net HT GNF | TVA GNF | TTC GNF |
|---|---:|---:|---:|---:|---:|
| Essentiel, 12 mois, premier abonnement | 2 400 000 | 72 000 | 2 328 000 | 419 040 | 2 747 040 |
| Professionnel, 1 mois, premier abonnement | 500 000 | 10 000 | 490 000 | 88 200 | 578 200 |
| Professionnel, 1 mois, renouvellement sans promo | 500 000 | 0 | 500 000 | 90 000 | 590 000 |

Validation de la déclaration Mobile Money/virement manuelle : contrôler l'encaissement effectif et la référence auprès du moyen de règlement avant confirmation. Aucun connecteur de paiement automatique n'est supposé dans cette procédure.

## 5. Critères de mise en production

### Indicateurs proposés à calibrer en préproduction

- Aucun défaut P0, aucune fuite de données ni autorisation manquante ; pas de vulnérabilité critique/haute exploitable laissée sans résolution.
- Requêtes métier courantes : objectif initial P95 <= 1 s à charge représentative (hors démarrage à froid et exports volumineux, mesurés séparément) ; taux 5xx < 1 %. Mesurer durée, nombres de requêtes et hypothèses, pas uniquement un test isolé.
- RSS cible < 80 % de la limite effectivement connue ; aucune croissance continue inexpliquée, aucune saturation du pool. Si limite non mesurée, noter « inconnue ».
- Disponibilité externe et restauration : proposer RPO <= 24 h et RTO <= 4 h comme objectifs à valider et mesurer, non comme SLA garanti, particulièrement avec les offres gratuites. Ne pas promettre une capacité ou disponibilité contractuelle non mesurée.
- Conformité : identité de l'émetteur, mentions commerciales, modalités de règlement, politique de confidentialité, conditions d'utilisation, traitement des données et modalités de restitution/suppression contractualisées et examinées séparément.

Le propriétaire signe **GO** seulement si les P0 sont PASS ou, pour un écart strictement non critique et N/A, que la justification est documentée. Une fuite inter-entreprises, un défaut de licence autorisant des accès non prévus, une incohérence de paiement, une compilation non validée ou une restauration non démontrée ne peuvent pas être assimilées à PASS. Tout FAIL P0 ou contrôle essentiel BLOQUÉ = NO-GO.

## 6. Mise en production contrôlée (après GO)

1. Vérifier le commit candidat, la branche, le dernier commit stable et le mode de déploiement automatique Render. Éviter de déclencher une mise en production simplement en poussant une branche de travail.
2. Vérifier que le service cible est bien la production et que sa configuration serveur est distincte de la recette. Confirmer NODE_ENV, WEB_URL, MONGODB_URI, secrets JWT, compte SAAS_OPERATOR_ACCOUNTS, clés et stockage selon les guides. Ne pas afficher ou copier les valeurs. Ne changer ni clé de chiffrement ni identifiants de base sans plan de migration.
3. Conserver la valeur décidée de SAAS_ENABLE_NEW_TRIALS et vérifier l'état du libre-service commercial. N'activer les essais automatiques que sur décision du propriétaire. Confirmer que le bootstrap propriétaire temporaire a été retiré et le mot de passe changé.
4. Disposer d'un point de récupération indépendant et documenter la procédure de restauration. Les archives par entreprise ne couvrent pas automatiquement le catalogue, les factures SaaS, les historiques de maintenance ni toute la base.
5. Déployer uniquement le commit approuvé depuis Render, attendre la fin du déploiement et vérifier les logs. Le code prévoit /api/v1/health et /api/v1/ready ; vérifier les deux. Si le readiness répond correctement et que la configuration a été validée, utiliser le chemin de disponibilité selon le guide d'exploitation. Ne modifier aucun paramètre sans vérifier la cible.
6. Ouvrir l'interface normale et le compte propriétaire avec les comptes autorisés ; contrôles non destructifs : chargement, licence, état technique, navigation, absence d'erreur. Ne publier ni faire payer ni créer de données fictives en production.
7. Surveiller les premières heures puis 24 h : erreurs 5xx, p95, RSS, accès refusés, état base et sauvegardes. Informer le responsable en cas d'anomalie ; suivre le registre maintenance et le support CRM.
8. Ouvrir progressivement aux entreprises réelles, valider individuellement leur inscription, offre, contrat, mode de paiement, formation et référent. Pas d'annonce générale sans accord de publication.

## 7. Retour arrière et traitement d'incident

Déclencheurs : fuite de données, licence incorrectement ouverte, double facturation, indisponibilité prolongée, erreurs de build/démarrage, régression bloquante ou pression ressources persistante.

1. Stopper les nouvelles activations/publications et évaluer l'impact ; ne pas effacer de données ni supprimer les preuves.
2. Consigner l'heure UTC, le commit, symptômes et mesures expurgées. Prévenir le propriétaire ; si le service est indisponible, utiliser un canal de communication indépendant.
3. Examiner journaux Render/Atlas et préparer le retour au dernier commit effectivement stable. **Un rollback applicatif ne restaure pas MongoDB** : vérifier la compatibilité des données/index entre versions. Si incompatible, préparer correctif ciblé ou restauration séparée approuvée ; ne jamais déclencher de restauration destructive par défaut.
4. Lancer le rollback uniquement avec l'autorisation du propriétaire ; contrôler health, ready, accès et fonction touchée, sans test destructif en production.
5. Mettre à jour l'incident/maintenance, traiter les tickets, contrôler la reprise et figer un rapport de cause/résolution. Refaire la recette avant redéploiement.

## 8. Rythme d'exploitation proposé

| Fréquence | Contrôle |
|---|---|
| Quotidien | Vue technique, incidents, sauvegardes, demandes support, paiements déclarés et vérification des échéances |
| Hebdomadaire | Tickets prioritaires, rapprochement Mobile Money/virements, ressources Render/Atlas, entreprises à risque |
| Mensuel | Facturation et encaissements, charges, objectifs, capacité réelle, permissions opérateurs, calendrier de maintenance |
| Trimestriel | Exercice de restauration hors production, revue des accès et secrets, mise à jour de dépendances validée, revue des offres/SLA |
| À chaque livraison | Commits, recette, décision GO/NO-GO, communication de version, point de récupération et surveillance post-déploiement |

Les alertes du centre interne ne remplacent pas une sonde externe indépendante. Les notifications Render/Atlas et le destinataire d'astreinte restent à configurer et vérifier. Une procédure de sécurité et de confidentialité distincte doit couvrir les incidents et les demandes clients.

## 9. Visa de recette

- [ ] Responsable : ____________________
- [ ] Candidat / commit : ____________________
- [ ] Preuves consignées et exceptions motivées : ____________________
- [ ] GO / NO-GO : ____________________
- [ ] Date et heure UTC : ____________________

**État actuel : à exécuter.** La création de cette procédure ne modifie aucun secret ni aucune infrastructure et ne prouve pas le passage de la recette.
