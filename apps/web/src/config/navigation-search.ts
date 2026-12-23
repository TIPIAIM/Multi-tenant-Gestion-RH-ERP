import type { NavigationGroup } from "./navigation";

/** French labels plus familiar RH terminology. Only the already-authorized menu is searched. */
const moduleAliases: Readonly<Record<string, string>> = {
  "/dashboard": "accueil statistiques synthèse dashboard indicateurs",
  "/reports": "rapport statistiques reporting bilan export",
  "/organisation": "organisation organigramme structure département service équipe",
  "/agents": "agent personnel employé salarié collaborateur effectif rh",
  "/users": "utilisateur compte accès profil membre",
  "/files": "fichier document dossier pièce pdf archive",
  "/piece-transfers": "communication message messagerie discussion conversation chat échange transfert pièce vocal",
  "/tasks": "tâche activité travail action mission suivi todo",
  "/roadmaps": "feuille de route roadmap planning plan objectif mission projet",
  "/payroll": "paie salaire paiement rémunération bulletin",
  "/attendance": "pointage présence présence horaire arrivée départ attendance",
  "/leaves": "congé absence permission repos demande leave",
  "/evaluations": "évaluation performance entretien appréciation notation",
  "/trainings": "formation cours compétence apprentissage training",
  "/recruitment": "recrutement candidature candidat emploi poste embauche",
  "/settings": "configuration paramètre réglage administration préférence sécurité settings",
  "/backups": "sauvegarde backup restauration export copie",
};

export function normalizeNavigationSearch(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("fr").replace(/œ/g, "oe").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function relevance(label: string, path: string, group: string, query: string): number {
  const name = normalizeNavigationSearch(label);
  const aliases = normalizeNavigationSearch(`${moduleAliases[path] ?? ""} ${path}`);
  const category = normalizeNavigationSearch(group);
  const terms = query.split(" ").filter(Boolean);
  if (!terms.every(term => name.includes(term) || aliases.includes(term) || category.includes(term))) return 0;
  if (name === query) return 100;
  if (name.startsWith(query)) return 85;
  if (name.includes(query)) return 70;
  if (terms.every(term => name.split(" ").some(word => word.startsWith(term)))) return 60;
  if (terms.every(term => aliases.split(" ").some(word => word.startsWith(term)))) return 45;
  if (terms.every(term => name.includes(term) || aliases.includes(term))) return 35;
  return 15;
}

/** Keep category context, rank matching modules and never introduce an item absent from input. */
export function searchNavigationGroups(groups: readonly NavigationGroup[], input: string): NavigationGroup[] {
  const query = normalizeNavigationSearch(input);
  if (!query) return groups.map(group => ({ ...group, items: [...group.items] }));
  return groups.map((group, index) => {
    const matches = group.items.map((item, order) => ({ item, order, score: relevance(item.label, item.to, group.label, query) }))
      .filter(match => match.score > 0).sort((a, b) => b.score - a.score || a.order - b.order);
    return { label: group.label, items: matches.map(match => match.item), score: matches[0]?.score ?? 0, index };
  }).filter(group => group.items.length).sort((a, b) => b.score - a.score || a.index - b.index).map(({ label, items }) => ({ label, items }));
}
