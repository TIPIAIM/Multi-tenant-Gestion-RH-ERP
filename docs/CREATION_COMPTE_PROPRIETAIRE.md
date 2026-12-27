# Première création du compte propriétaire SaaS

Le propriétaire utilise désormais un compte nominatif dans l'espace **Administration SaaS**, identifié par le slug réservé `saas-proprietaire`. Cet espace interne n'est pas une entreprise cliente : il ne reçoit ni licence payante ni essai, et ses données ne sont pas celles des autres entreprises. Il n'existe aucun mot de passe ni compte propriétaire par défaut.

## Étape 1 — Préparation hors ligne

Depuis le dossier racine du projet, dans **votre propre terminal PowerShell ou VS Code** (sans redirection ni transcription de la sortie), exécuter :

```bash
npm run saas:prepare-owner
```

Saisir votre nom complet et l'adresse email professionnelle destinée à votre connexion propriétaire. La commande n'accède ni à Atlas ni à Render. Elle génère :

- `SAAS_OPERATOR_ACCOUNTS` : les deux identifiants techniques du futur compte, séparés par `:` ;
- `SAAS_OWNER_BOOTSTRAP` : une ligne JSON contenant le nom, l'email, les mêmes identifiants et le hash bcrypt du mot de passe ;
- un **mot de passe temporaire aléatoire**, à conserver en privé et à changer immédiatement à la première connexion.

Ne pas partager la sortie du terminal ni en faire une capture d'écran pour l'envoyer. Ne pas copier ces valeurs dans Git, dans la conversation, dans le frontend ou dans un fichier partagé. Conserver le mot de passe temporaire dans un gestionnaire de mots de passe. Ne pas relancer la préparation après création du compte : les nouveaux identifiants seraient différents.

## Étape 2 — Création du compte sur Render

1. Vérifier et déployer la version de l'API et de l'interface qui comporte ce mécanisme. Sans cette version, les nouvelles variables ne créeront pas le compte.
2. Dans Render, ouvrir le service **API/backend**, puis **Environment**. Ajouter `SAAS_OPERATOR_ACCOUNTS` et `SAAS_OWNER_BOOTSTRAP` en copiant chaque valeur générée dans le champ Value correspondant. Le JSON doit rester sur une seule ligne, tel qu'affiché. Si des opérateurs de confiance sont déjà configurés, conserver leurs paires et ajouter celle du propriétaire séparée par une virgule.
3. Garder `SAAS_ENABLE_NEW_TRIALS=false` (ou ne pas ajouter cette variable) pendant la mise en service. Enregistrer et redéployer l'API. Si la dernière version est déjà compilée, l'option Save and deploy suffit.
4. Dans les journaux de Render, vérifier le message `[SaaS] Compte propriétaire initialisé`. Si un message d'échec apparaît, ne supprimer aucune entreprise, ne modifier aucun utilisateur existant : examiner la configuration et la connexion Atlas. Le processus refuse les collisions et ne réinitialise pas de compte existant. Aucun identifiant de connexion ou hash n'est affiché dans les logs du serveur.

La création est transactionnelle : espace, utilisateur et événement de création sont enregistrés ensemble. Le compte est marqué comme espace interne hors facturation. Le démarrage ordinaire de l'ERP ne dépend pas de la présence de la configuration de création. Si elle est erronée, la création est refusée et le serveur continue son démarrage normal, sans modifier les autres comptes.

## Étape 3 — Première connexion et nettoyage

1. Se déconnecter d'un éventuel compte client, puis ouvrir l'adresse de votre **interface web** suivie de `/login?tenant=saas-proprietaire`.
2. Utiliser l'email choisi et le mot de passe temporaire généré. Le changement du mot de passe est obligatoire à la première connexion. Conserver le nouveau mot de passe dans votre gestionnaire privé.
3. Vérifier l'indication **Propriétaire SaaS** dans la barre latérale, puis accéder à **Commercial → Administration SaaS**. La vue d'ensemble est réservée à l'opérateur ; un administrateur ordinaire ne voit que son propre abonnement.
4. Dans Render, supprimer **uniquement** `SAAS_OWNER_BOOTSTRAP` et redéployer. Conserver `SAAS_OPERATOR_ACCOUNTS` qui reste la liste nominative d'autorisation côté API. Ne pas activer les essais gratuits avant d'avoir vérifié les offres et les droits commerciaux.

La suppression de la variable de création ne supprime pas le compte. Un redémarrage avec la même configuration de création ne change ni le mot de passe ni les droits du compte : seul le compte déjà créé par ce mécanisme peut être reconnu. Un compte dont le mot de passe a été perdu ne doit pas être récupéré en relançant la création ; utiliser une procédure de récupération administrée après vérification d'identité.

## Contrôles avant commercialisation

- Vérifier la connexion réelle, le changement du mot de passe et la présence de l'espace propriétaire ; vérifier un redémarrage sans perte du compte.
- Tester un compte client fictif : aucun accès à l'administration SaaS centrale et aucune attribution du statut propriétaire par l'inscription publique.
- Vérifier que l'espace interne reste protégé contre toute attribution de licence ou facturation, même après modification de la liste des opérateurs.
- Les tests automatisés sont effectués hors production ; ils ne remplacent pas la validation de la transaction réelle sur Atlas et la vérification visuelle sur Render.
