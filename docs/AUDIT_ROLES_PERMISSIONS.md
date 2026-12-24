# Audit des habilitations — RH Plateforme
**Date : 24 décembre 2026** · **Périmètre : API, navigation et fichiers**

## Objectif
Le contrôle d'accès doit être fondé sur le rôle réel du compte authentifié, l'entreprise et le périmètre métier du dossier. L'interface ne remplace jamais la vérification serveur. Les fonctionnalités métier existantes sont conservées ; seuls les accès qui ne correspondent pas aux habilitations sont corrigés.

## Matrice d'accès aux pages
Les droits ci-dessous correspondent aux entrées du menu et aux URL privées. Les opérations à l'intérieur de chaque module restent soumises aux règles métier (périmètre, propriétaire, état et circuit d'approbation).

| Module | Admin | RH | Direction | Chef de service | Agent |
|---|---|---|---|---|---|
| Tableau de bord | Oui | Oui | Oui | Oui | Oui |
| Rapports | Oui | Oui | Direction | Service | Non |
| Organisation | Gestion | Lecture / suppression autorisée | Lecture | Lecture | Non |
| Agents et documents | Entreprise | Entreprise | Direction | Service | Non (page) |
| Utilisateurs | Gestion | Comptes autorisés | Non | Non | Non |
| Tous les fichiers | Entreprise | Périmètre RH | Non | Non | Non |
| Communications | Participant + supervision | Participant | Participant | Participant | Participant |
| Tâches | Selon règles métier | Selon règles métier | Direction | Service | Propres tâches |
| Feuilles de route | Selon règles métier | Selon règles métier | Direction | Service | Propres feuilles |
| Paie | Gestion | Gestion | Non | Non | Propres bulletins |
| Pointage | Entreprise | Entreprise | Direction | Service | Personnel |
| Congés et absences | Entreprise | Entreprise | Direction | Service | Personnel |
| Évaluations | Entreprise | Entreprise | Direction | Service | Personnel |
| Formations | Gestion | Gestion | Suivi direction | Suivi service | Personnel / catalogue |
| Recrutement | Gestion | Gestion | Non | Non | Non |
| Configuration | Gestion et publication | Sections RH autorisées | Lecture | Lecture | Non |
| Sauvegardes | Gestion | Non | Non | Non | Non |

Les modules désactivés dans la configuration publiée restent bloqués. Les lectures publiques de l'apparence de connexion et les endpoints auxiliaires nécessaires à un rôle ne suivent pas la matrice des pages : ils conservent leurs propres règles.

## Corrections
- Documents des agents : vérifier le dossier et le périmètre de direction/service avant consultation, aperçu, téléchargement ou modification.
- Registre des fichiers : calculer la visibilité après regroupement de toutes les références d'un même fichier. RH : lecture des documents agents, tâches, feuilles de route, évaluations, formations et recrutement. La suppression globale d'un justificatif de tâche/feuille, d'une pièce de discussion ou d'un élément d'identité visuelle est réservée à l'administrateur dans ce registre. Les droits propres aux modules ne changent pas.
- Exports et historique du registre : les RH consultent leurs propres opérations créées sous la nouvelle politique ; les exports et historiques anciens restent accessibles à l'administrateur. Recontrôler tous les identifiants de la sélection d'un export RH au téléchargement, y compris ceux du bilan CSV.
- Identité agent : utiliser le lien explicite User.agentId ou le lien historique Agent.userId. Ne plus associer un dossier à un compte uniquement sur la base de l'adresse e-mail. Le pointage conserve sa distinction entre lien fonctionnel et identité personnelle, sans recherche par e-mail seul.
- Routes privées : employer la même matrice que le menu, y compris fichiers et sauvegardes. Les accès déjà prévus aux feuilles de route personnelles, à l'organisation et aux sections de configuration sont rendus visibles aux rôles concernés.
- Registre de permissions : droits explicites pour communication, paie, formation, recrutement, fichiers, sauvegardes et suppression organisationnelle. Le contrôle de ressource dans chaque service reste indispensable.

## Vérifications et recette
Les tests automatisés utilisent des données simulées, sans base de production. Ils couvrent le cloisonnement de deux entreprises, le cloisonnement des directions et services, les comptes et rôles non autorisés, les fichiers partagés, la portée des historiques/exports, les liens agents et les URL du menu. La [recette locale d’Aurore et Horizon](RECETTE_AURORE_HORIZON.md) consigne les résultats sur MongoDB et dans Edge. Utiliser les scénarios suivants pour compléter la recette métier en préproduction.
1. Créer cinq comptes de test (admin, RH, direction, chef de service, agent) et deux directions contenant des services distincts.
2. Vérifier que chaque compte est lié à son agent actif dans Utilisateurs ; corriger les comptes historiques qui ne s'appuyaient que sur l'e-mail.
3. Tester chaque module avec des données factices, y compris les actions autorisées, les téléchargements, validations, suppressions et accès directs par URL.
4. Vérifier qu'une archive RH ne contient que des documents autorisés ; régénérer les anciens exports RH si besoin.
5. Vérifier que la désactivation d'un module bloque effectivement ses routes et son menu.

L'audit automatisé ne constitue pas un test d'intrusion exhaustif. Aucun changement de données n'est requis ni exécuté par ce correctif ; les comptes nécessitant un rattachement explicite sont à vérifier par l'administrateur.

Référence méthodologique : OWASP Authorization Cheat Sheet — https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
