# Étape 5 — Recette de la version candidate

## Périmètre de la recette locale — 26 décembre 2026

La présente recette complète les vérifications antérieures décrites dans [RECETTE_AURORE_HORIZON.md](RECETTE_AURORE_HORIZON.md). Elle ne constitue pas une validation de déploiement ou une attestation de sécurité exhaustive.

### Contrôles automatisés

- 64 tests automatisés exécutés avec succès : authentification, isolation HTTP entre deux entreprises simulées, politiques de rôles, sauvegardes, téléchargements, communications, recherche, export et journal.
- Couverture ajoutée pour les deux catégories de documents RH : listes filtrées par entreprise et compte, refus de création par les autres rôles, tentative de téléchargement et de partage entre entreprises.
- Vérification du déclenchement du middleware d'audit en réponse HTTP et de l'absence de données sensibles du corps ou de la requête dans l'événement.
- Lint frontend : correction des quatre erreurs de structure React et de dix avertissements de hooks précédemment constatés.
- Normalisation commune des chemins de modules pour les titres, permissions et notifications, notamment les URL comportant des majuscules ou une barre finale.

### Recette dans Edge, API locale entièrement fictive

| Scénario | Résultat observé |
| --- | --- |
| Connexion administrateur fictif | Tableau de bord accessible |
| Journal : liste, filtre par module et page suivante | Conformes |
| Journal à 375, 768 et 1440 px | Aucun débordement horizontal du document ; 44 px pour l'action mobile contrôlée |
| Carte du journal et formulaire document | Rayon asymétrique 6 px / 0 px vérifié dans les styles calculés |
| Formulaire certificat à 375, 768 et 1440 px | Aucun débordement horizontal du document |
| Préparation du certificat et aperçu PDF | Aperçu fictif affiché dans la page |
| Validation du document | Action désactivée jusqu'à confirmation ; registre actualisé ensuite |
| Recherche mobile d'un module | Filtrage et navigation vers Attestations |
| Déconnexion puis connexion d'un agent fictif | Conformes |
| Accès direct au journal par l'agent | Redirection vers le tableau de bord |
| Certificats en tant qu'agent | Registre accessible, formulaire de création et partage absents |
| Clic sur l'icône Journal depuis le menu réduit, après correction | Ouverture du journal et non d'un autre module |
| Accès à `/CERTIFICATS/`, après correction | En-tête et contenu affichent Certificats |
| Formulaire document à 375 px après correction | Champ et action de formulaire mesurés à 44 px, page sans débordement |

Deux anomalies ont été identifiées pendant cette recette : le titre d'en-tête était incorrect pour une URL non canonique, et l'agrandissement automatique au survol d'une ligne du menu pouvait déplacer les liens sous le pointeur. Le titre utilise désormais la même normalisation que l'autorisation. L'aperçu au survol est déclenché depuis le logo, et les icônes du menu restent cliquables à leur position initiale ; les commandes explicites de déploiement et de recherche sont conservées.

## Rejouer les contrôles

À la racine du projet :

```bash
npm run check
```

Cette commande enchaîne le contrôle TypeScript, le lint web, tous les tests automatisés et le build.

Pour rejouer les vérifications d'interface **sans accéder à MongoDB ou Cloudinary**, compiler le frontend avec une API relative (Git Bash) :

```bash
VITE_API_URL=/api/v1 npm run build
npm run recette:ui
```

Sous PowerShell, utiliser `$env:VITE_API_URL='/api/v1'` avant le build, puis retirer cette variable de la session lorsque le test est terminé. Le serveur de recette affiche une adresse loopback et un port aléatoire. Il n'est pas destiné à être publié ; il conserve des données fictives en mémoire uniquement et interdit les connexions externes depuis la page.

Se connecter seulement avec `admin@recette.invalid` ou `agent@recette.invalid`, avec le mot de passe **fictif** `fictional-password`. Ne jamais y saisir de données ou identifiants réels. Arrêter le serveur par Ctrl+C après la recette. Les scénarios non simulés retournent volontairement une erreur ; ce serveur n'est pas un substitut à l'API métier.

## Points de validation avant un déploiement définitif

Les contrôles de cette étape n'ont pas utilisé de base ou de documents de production.

- [ ] Refaire les tests de création et modification des données sur un environnement de préproduction de deux entreprises, avec les cinq rôles chacun.
- [ ] Vérifier l'écriture et la restitution effective du journal sur MongoDB, y compris les index et la durée de conservation choisie.
- [ ] Tester un PDF réellement généré et signé avec des données et une signature exclusivement de test, sa mise en mémoire privée, son téléchargement et son partage. Le PDF fictif de cette recette ne vaut pas validation de Cloudinary.
- [ ] Rejouer les envois de messages, vocaux, tags, réactions et pièces dans Communication, puis les modifications de messages et l'ajout de participants, sur deux comptes de test distincts.
- [ ] Tester les exports PDF/Word et ZIP et une restauration de sauvegarde dans l'infrastructure cible, sans écraser la production.
- [ ] Refaire la recette visuelle sur les modules restants et sur des appareils mobiles réels, y compris Safari.
- [ ] Vérifier les dépendances auprès du registre avec `npm audit` et `npm audit --omit=dev` avant le push.
- [ ] Valider la configuration Render et MongoDB Atlas, puis pousser uniquement le commit candidat validé.

## Compteurs de notifications des modules (26/12/2026)

- Les badges métier affichent les événements non lus produits par les actions HTTP réussies d'un autre utilisateur (création, modification, soumission, décision, validation, etc. selon le module), après contrôle des droits et des fonctionnalités publiées.
- Les notifications de communication gardent leur compteur de messages non lus. Pour un agent, le badge Tâches reprend le centre de notifications personnelles (une tâche distincte, même avec plusieurs avis). Pour la gestion, Tâches affiche les activités du périmètre autorisé.
- Les événements métier sont conservés 90 jours ; chaque compte possède son propre repère de lecture par entreprise et par module. « Tout marquer comme lu » ne marque que les événements présents au moment de la consultation. Les opérations ayant un périmètre non identifiable dans le résultat serveur ne sont exposées qu'aux gestionnaires globaux autorisés.
- Les notifications métier se rafraîchissent toutes les 10 secondes en onglet actif, au retour sur la fenêtre et à la reconnexion. Les avis de tâches personnels suivent en plus les événements SSE existants et le rafraîchissement de secours.
- Les compteurs n'inventent pas d'historique avant la mise en service ; le journal de sécurité conserve son rôle distinct. Les mutations internes hors HTTP ne sont pas ajoutées au flux générique. En cas de panne de stockage, l'opération métier n'est pas bloquée et un avertissement est journalisé (l'avis générique peut manquer).
- Tests : registre des actions, échecs/lectures/aperçus sans avis, périmètres et droits, isolation des entreprises et des marqueurs de lecture, événement postérieur à un ancien repère, tâches distinctes.

Pour une recette avec les données fictives du menu (sans MongoDB ni Cloudinary), compiler le web avec VITE_API_URL=/api/v1 puis lancer la fixture avec RECETTE_NOTIFICATIONS=1. Les comptes et les données sont exclusivement fictifs.

Résultat local : npm run check terminé (71 tests réussis, contrôle TypeScript, lint et build réussis). Recette navigateur : badges Agents/Tâches/Rapports/Attestations visibles, en menu ouvert et réduit ; Attestations 2 → zéro après lecture → 1 après nouvel événement sans recharger ; session Agent indépendante avec 3 avis Attestations, 2 avis de tâche pour 1 tâche distincte. La fixture n'implémente pas le contenu de la fiche tâche : cette consultation complète reste à vérifier sur une entreprise de test connectée. Aucune donnée réelle ni mise en production effectuée.

## Recette finale — supervision et maintenance

La recette commerciale locale (npm run recette:saas lorsqu'autorisé) simule désormais les cinq vues de Supervision et le cycle de Maintenance en mémoire. Les métriques, incidents, annonces et entreprises affichés par cette fixture sont exclusivement fictifs. Le dossier [RECETTE_LANCEMENT_SAAS.md](RECETTE_LANCEMENT_SAAS.md) contient la grille P0/P1, les montants de référence, la procédure GO/NO-GO, le retour arrière et le rythme d'exploitation.

Parcours manuels proposés :
1. Propriétaire fictif : ouvrir Supervision, changer de vue, filtrer et actualiser. Les sauvegardes de la fixture ne sont pas configurées ; aucune archive n'est créée.
2. Maintenance : créer un brouillon (ou consulter ceux préchargés), publier vers toutes les entreprises ou A/B fictives, modifier le contenu, démarrer/résoudre une intervention ou annuler. Vérifier les dates, états et l'historique.
3. Admin de l'entreprise A : ouvrir Informations de service. Compteur, annonce générale et annonce ciblée A sont consultables ; brouillon et annonce réservée à B ne doivent jamais apparaître. Se reconnecter comme propriétaire pour effectuer une nouvelle publication. Les changements sont effacés au redémarrage.
4. Le compte propriétaire et A sont simulés ; la fixture fournit un destinataire B mais ne dispose pas d'un véritable second environnement authentifié. Ce scénario n'établit donc pas l'isolation de MongoDB. Les anomalies techniques y sont vides ; ouvrir et traiter des tickets réels requiert la préproduction isolée. Les liens CRM/finances non simulés continuent de signaler les limites de la fixture.

La procédure n'a pas été exécutée sur l'infrastructure réelle et ne constitue pas une autorisation de déploiement.
