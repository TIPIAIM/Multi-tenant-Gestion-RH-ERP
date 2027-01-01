# Centre de sécurité du propriétaire

Dans la console SaaS, ouvrir **Sécurité** depuis le menu ou le raccourci du tableau de bord propriétaire. Trois espaces, chargés uniquement à la demande :

- **Sessions** : sessions non expirées et non révoquées, comptes et entreprises, recherche, filtre d'entreprise et déconnexion d'un seul appareil avec motif et confirmation. Le dernier renouvellement n'est pas une preuve de présence en ligne. Les sessions des autres opérateurs protégés ne sont pas administrables ; la session actuelle du propriétaire est protégée de la déconnexion à distance. Un utilisateur peut se reconnecter s'il reste autorisé. Pour une interdiction durable, utiliser le blocage individuel ou global de la fiche entreprise.
- **Journal** : connexions réussies, refusées, changements de famille navigateur/système, signaux de limitation et actions de sécurité. Les tentatives non attribuables ne sont pas imputées à une entreprise. Les signaux sont indicatifs, pas des preuves d'intrusion. Une limite atteinte est enregistrée au maximum une fois par minute par processus. Une alerte indique les groupes ayant au moins cinq refus en quinze minutes. Le journal commence à la mise en service : aucune donnée antérieure n'est fabriquée. Conservation de 30 jours (expiration MongoDB asynchrone). Collecte bornée et non bloquante, possibilité de données manquantes en cas de saturation ou panne. Aucun mot de passe, code d'authentification, IP brute ou chaîne complète d'agent utilisateur n'est rendu par le centre. Les journaux métier et d'audit existants sont indépendants.
- **Mon compte** : double authentification facultative du propriétaire (TOTP et codes de secours), sans service externe ni SMS. Les comptes non inscrits continuent de se connecter normalement. L'activation et la désactivation exigent le mot de passe actuel, une preuve de possession et une confirmation ; elles révoquent les sessions du compte et incrémentent sa version d'authentification. Les codes TOTP déjà utilisés sont refusés, et les codes de secours sont consommés atomiquement.

## Configuration préalable de la double authentification

Générer **une fois**, dans un terminal local privé, une clé aléatoire de 32 octets :

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Copier le résultat dans `AUTH_MFA_ENCRYPTION_KEY` dans `apps/api/.env` et/ou les variables serveur Render. Cette valeur doit comporter 64 caractères hexadécimaux. Ne pas utiliser de valeur d'exemple ou une variable `VITE_`. Ne jamais publier ni enregistrer la clé dans Git, une capture ou un journal. Les serveurs accédant à une même base doivent utiliser la même clé. Une préproduction isolée doit avoir une clé différente.

L'activation est bloquée quand la clé est absente ou invalide, y compris en développement (le local pourrait partager la base de production). Les connexions des comptes sans 2FA restent disponibles. Conserver la clé de façon sécurisée et ne pas la remplacer arbitrairement : les clés TOTP enregistrées sont chiffrées et liées au compte. En cas de perte de la clé serveur, les codes de secours valides restent utilisables. Garder au moins deux codes de secours permettra, si nécessaire, une connexion puis une désactivation sécurisée avant réinscription. Ne pas activer la 2FA sans avoir conservé les codes de secours. Aucun changement de secret JWT n'est nécessaire.

## Recette isolée de préproduction

1. Se connecter avec un compte sans 2FA ; confirmer que les modules habituels restent utilisables.
2. Ouvrir une seconde session de test sur un autre appareil ou profil navigateur, la retrouver dans le centre, puis la révoquer. Son prochain accès au serveur doit échouer ; la session principale reste disponible.
3. Vérifier les événements après une connexion réussie et un refus de connexion sur une entreprise fictive. Les compteurs et les filtres doivent être cohérents.
4. Avec une clé serveur dédiée à la préproduction, configurer l'application d'authentification avec la clé manuelle, enregistrer les huit codes de secours et confirmer l'activation. Attendre un nouveau code de 30 secondes après la déconnexion. Tester connexion avec code correct, refus d'un code incorrect, impossibilité de rejouer un code de secours et désactivation avec un nouveau code.
5. Vérifier sur mobile et ordinateur la navigation, les infobulles, les confirmations et l'accessibilité des champs. Confirmer le contrôle de type et la compilation avant tout déploiement.

Ne pas effectuer la recette sur les comptes réels ou la base de production sans accord et sans sauvegarde sécurisée des moyens de récupération. Les tests automatisés utilisent des données simulées et ne contactent pas Atlas.
