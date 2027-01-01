# Documents contractuels SaaS

## Parcours propriétaire

Dans **SaaS > Entreprises**, ouvrir la fiche d'une entreprise cliente, puis **Documents contractuels**.

1. Créer un brouillon d'abonnement depuis un appel de paiement réel non annulé et non archivé, ou une convention VIP si l'entreprise bénéficie actuellement d'un accès VIP.
2. Saisir l'intitulé, les dates contractuelles, les représentants et les clauses adaptées au dossier. La fin est obligatoire pour un contrat d'abonnement ; une convention VIP peut être sans échéance.
3. Enregistrer, ouvrir le détail, télécharger le PDF de brouillon et vérifier l'identité des parties, les conditions tarifaires, la TVA enregistrée, les dates et les clauses.
4. Confirmer la relecture et publier. Le PDF porte la mention « Version communiquée — non signée ». Aucune signature électronique n'est effectuée.
5. Pour modifier un document publié, créer un avenant depuis l'icône correspondante : le document de référence reste intact. Pour retirer un document, fournir un motif interne. Un document retiré après publication reste visible dans l'historique client, avec la mention « Retiré ». Un brouillon retiré ne devient jamais visible côté client.

Les filtres couvrent les brouillons, les publications, les documents retirés, les contrats arrivant à échéance dans les 30 jours et les échéances dépassées. La recherche porte sur l'intitulé et la référence.

## Parcours entreprise cliente

Le compte administrateur peut ouvrir **Abonnement > Mes contrats et conventions** pour télécharger les seuls documents publiés pour son entreprise, y compris les archives retirées. Les collaborateurs non administrateurs n'accèdent pas à ces documents. Cette rubrique suit les droits d'accès existants au module Abonnement.

## Architecture et exploitation

- Collection `saas_contract_documents` séparée des factures, des simulations de paiement et des licences. Index créés au démarrage de l'API.
- Le propriétaire peut créer et modifier des brouillons. La publication et le retrait utilisent une révision atomique ; une source ou une identification modifiée oblige à enregistrer et relire le brouillon. Un document publié n'est pas réécrit.
- Toutes les lectures, modifications et téléchargements sont contrôlés côté serveur par entreprise authentifiée et rôle ; les motifs internes et le journal ne sont pas transmis au client.
- Données commerciales reprises de la facture existante (ou de la licence VIP). Les dates contractuelles peuvent différer des dates de licence ; elles ne modifient aucun droit. La génération PDF ne vaut ni signature, ni règlement, ni activation de licence. Les clauses restent sous la responsabilité du propriétaire.
- PDF généré à la demande, pagination des listes, chargement différé de l'interface ; aucun nouveau fournisseur externe ou dépendance à installer. Pas de nouvelle variable obligatoire : le PDF reprend `SAAS_RECEIPT_ISSUER`, `SAAS_ISSUER_NIF` et `SAAS_ISSUER_ADDRESS` lorsqu'elles sont renseignées.
- Les notifications automatiques d'échéance par courriel ou SMS ne sont pas activées ; les dates et filtres sont informatifs.

## Validation locale avant publication

```bash
npm run typecheck
npm exec --offline -- tsx --test apps/api/test/saas-*.test.ts apps/web/test/saas-*.test.ts
npm run build
```

Sur une base de préproduction, créer un contrat avec une facture réelle de test dédiée à la préproduction, vérifier le rendu du PDF, publier, se connecter comme administrateur de l'entreprise et contrôler sa présence, puis vérifier l'absence du document dans une seconde entreprise. Contrôler aussi un accès VIP et un retrait de brouillon. Ne pas réaliser de ces opérations sur des entreprises clients sans autorisation.
