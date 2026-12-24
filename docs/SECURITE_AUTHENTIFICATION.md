# Sécurité de l'authentification — RH Plateforme

## Changements

- Limitation des connexions à 8 tentatives par adresse IP et adresse e-mail sur 15 minutes, 30 par e-mail et 60 par IP ; au plus 8 opérations de connexion simultanées par processus. Les changements de mot de passe sont limités à 8 par compte sur 15 minutes. Les réponses HTTP 429 incluent `Retry-After`. Les rejets sont journalisés sans identifiant, jeton ou mot de passe, avec limitation des journaux.
- Les quotas sont en mémoire, bornés et perdus au redémarrage. Ils couvrent l'instance Render actuelle ; avant de déployer plusieurs instances, prévoir un limiteur partagé (Redis ou passerelle/WAF) et vérifier la topologie du proxy de confiance. Le plafond par e-mail peut temporairement retarder une connexion légitime en cas de nombreuses tentatives.
- Les révocations administratives, désactivations et changements de mot de passe sont vérifiés sur le serveur. Un numéro de version d'authentification invalide les anciens jetons lorsqu'un mot de passe est changé ou un compte désactivé. Les anciens comptes et jetons sans version sont traités comme ayant la version 0. Les dates d'expiration et de révocation sont contrôlées à l'accès comme au renouvellement.
- La durée absolue d'une session est limitée à sept jours depuis sa création, sans modifier les durées JWT/cookies déjà configurées. Un utilisateur dont la session a dépassé cette limite devra se reconnecter. Il ne s'agit pas d'une fermeture automatique après inactivité de quelques minutes.
- Les nouveaux mots de passe doivent contenir au moins 12 caractères et au plus 72 octets UTF-8 (limite de bcrypt). La saisie des anciens mots de passe reste possible. Les mots de passe temporaires générés côté serveur utilisent le générateur cryptographique de Node.js et comportent 20 caractères.
- L'indicateur `mustChangePassword` empêche l'accès aux fonctionnalités métier tant que le mot de passe n'a pas été changé. Un compte concerné peut consulter son propre profil, les informations publiques de son espace, modifier son mot de passe et se déconnecter. L'interface le redirige vers le formulaire. Les autres utilisateurs disposent de l'action « Modifier le mot de passe » dans le menu de profil.
- Un gestionnaire RH ne peut plus créer, promouvoir, modifier, désactiver, réinitialiser ou révoquer les sessions d'un administrateur du tenant. Les autres actions autorisées du module Utilisateurs restent disponibles. Les requêtes d'écriture provenant d'une origine non approuvée sont rejetées sur l'ensemble de l'API.

## Validation et déploiement

Depuis la racine du projet :

```bash
npm run typecheck
npm run build
npm run test:auth --workspace=@fades/api
npm run test:tenant-isolation --workspace=@fades/api
```

Les tests locaux utilisent des comptes et sessions simulés, sans base de production. Après déploiement, tester avec des comptes fictifs : connexion valide, changement obligatoire de mot de passe, accès refusé pendant ce changement, session révoquée sur un autre navigateur et maintien de l'isolation des entreprises. Ne pas provoquer de blocage volontaire sur les comptes d'administrateurs réels. Contrôler les événements `auth_rate_limited` dans les journaux Render. Ne pas changer les secrets JWT de production dans le cadre de cette mise à jour.

L'authentification multifacteur, les tests de pénétration en environnement dédié, l'audit exhaustif des permissions métier et le limiteur distribué constituent des étapes supplémentaires non incluses dans cette modification. Les sauvegardes restent désactivées jusqu'à leur activation explicite.
