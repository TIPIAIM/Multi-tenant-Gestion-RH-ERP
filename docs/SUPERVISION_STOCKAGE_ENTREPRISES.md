# Supervision des ressources par entreprise

## Utilisation

Depuis le compte propriétaire SaaS : **Supervision → Stockage → Mesurer**. La collecte est lancée en arrière-plan ; l'écran indique séparément les états et dates de MongoDB et Cloudinary. Les recherches et tris ne déclenchent pas de nouveau calcul. Les classements et lignes clientes permettent d'ouvrir la fiche entreprise. L'espace interne du propriétaire est identifié et exclu des classements clients, mais inclus dans la mesure de la plateforme.

## Mesures et périmètre

- **MongoDB** : somme des octets BSON des enregistrements des collections des modèles Mongoose chargés, attribués à leur `tenantId` (ObjectId ou chaîne), et de la fiche entreprise elle-même. Les collections GridFS `rhBackupFiles.files` et `rhBackupFiles.chunks` sont incluses avec attribution par métadonnée du fichier ; les archives et blocs orphelins sont signalés dans le non-attribué. Le nombre d'enregistrements comprend les blocs GridFS. Les pièces du support SaaS dans MongoDB sont déjà comprises dans leur taille BSON. Les collections communes et les propriétaires inconnus restent non attribués. Lorsque `dbStats` est autorisé, les volumes physiques, les index et les données de la base entière s'affichent séparément.
- **Cloudinary** : inventaire Admin API des fichiers originaux sous `fades-rh/` et `rh-platform/tenants/`, dans les couples de types utilisés par l'application (raw/private, image/private, image/authenticated, image/upload). Le rattachement utilise uniquement le segment exact du slug ou de l'identifiant d'entreprise. Les fichiers présents sans référence dans MongoDB restent comptés ; les répétitions d'un identifiant dans l'inventaire sont dédupliquées. Les identifiants inconnus sont inclus dans le non-attribué. Aucun fichier n'est téléchargé.
- Les deux chiffres ne représentent pas la RAM, le quota facturé ni le stockage physique par tenant. Les index et la compression MongoDB ne sont pas répartissables exactement par entreprise. Les transformations, sauvegardes, crédits et autres namespaces Cloudinary ne sont pas évalués. Les vues, collections MongoDB non enregistrées par l'application, liens externes et fichiers locaux ne sont pas inclus dans ces deux mesures. Les statistiques globales de MongoDB peuvent englober un périmètre plus large que le registre des modèles.
- Les relevés ne sont pas transactionnels : les ajouts et suppressions concomitants peuvent intervenir pendant la collecte. Aucun quota ou blocage automatique n'est déclenché.

## Protection de Render et des fournisseurs

Une collecte par instance, au maximum une fois toutes les 15 minutes. Les sources sont parcourues séquentiellement, avec des plafonds de 2 000 entreprises, 100 collections, 3 000 groupes par collection, 60 pages Cloudinary de 500 éléments au maximum (appels répartis sur les huit scopes), durée cible maximale de 120 secondes par source, et délais de requêtes de 8 secondes. Une collecte partielle ou dépassant ces limites n'est pas publiée comme complète : la dernière mesure réussie reste visible avec son état et sa date. Pas de téléchargement, pas de scan lors d'un GET répété, pas de tâche automatique sur le compte gratuit.

Le dernier relevé terminé et son délai de rafraîchissement sont conservés dans une unique fiche MongoDB `saasresourceusagesnapshots` (maximum 4 Mio), rechargée au premier accès propriétaire après un redémarrage. En cas d'échec de l'enregistrement, l'écran le signale : le résultat reste dans la mémoire de l'instance. Une montée en charge sur plusieurs réplicas Render nécessitera un verrou et un cache partagés entre instances ; ne pas multiplier les collectes simultanées.

## Sécurité

Les routes `/api/v1/saas/platform/supervision/resources` (GET) et `/api/v1/saas/platform/supervision/resources/refresh` (POST) nécessitent un opérateur SaaS authentifié et un espace interne propriétaire. Ni un administrateur tenant ni un opérateur délégué externe ne peut lire ni déclencher la collecte. Aucun filtre de collection, namespace ou tenant arbitraire n'est accepté. Les réponses et snapshots ne contiennent ni contenu de pièces, ni identifiant public de fichier, ni URL, ni mot de passe, ni clé de fournisseur. Aucune nouvelle variable d'environnement : les identifiants Cloudinary existants servent uniquement aux appels Admin API sur le serveur.

## Recette avant production

1. Sur la préproduction, associer deux entreprises et déposer des pièces RH, des pièces de communication (y compris un fichier partagé), des photos, un logo et des sauvegardes.
2. Lancer la mesure, vérifier le statut de chaque source et comparer quelques tailles aux documents correspondants et à l'inventaire Cloudinary. Vérifier le classement et le non-attribué.
3. Vérifier le stockage GridFS, les index globaux si le rôle Atlas autorise `dbStats`, et la distinction entre 0 (mesuré) et — (indisponible).
4. Déclencher une seconde collecte immédiatement : le délai est conservé. Redémarrer l'instance : la dernière mesure durable doit être relue. Un test de panne d'une source doit conserver la mesure précédente et afficher son état dégradé.
5. Vérifier les droits avec un client et un opérateur délégué, puis l'interface en largeur mobile et les liens vers les fiches entreprise.

Les tests automatisés utilisent des résultats simulés ; ils ne consomment aucune donnée ni aucun quota des services de production.
