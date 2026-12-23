export type EmojiCategory = "FACES" | "GESTURES" | "HEARTS" | "NATURE" | "FOOD" | "OBJECTS" | "SYMBOLS";
export type EmojiEntry = { emoji: string; label: string; keywords: string; category: EmojiCategory };
type Item = readonly [string, string, string?];
const category = (kind: EmojiCategory, items: readonly Item[]): EmojiEntry[] => items.map(([emoji, label, keywords = ""]) => ({ emoji, label, keywords, category: kind }));

// Native Unicode characters, not remote stickers or proprietary artwork.
export const COMMUNICATION_EMOJIS: readonly EmojiEntry[] = [
  ...category("FACES", [
    ["😀", "Grand sourire", "happy smile heureux"], ["😃", "Joie"], ["😄", "Sourire joyeux"], ["😁", "Sourire radieux"], ["😆", "Éclat de rire"], ["😂", "Larmes de rire", "lol laugh mdr"], ["🤣", "Mort de rire", "rofl mdr"], ["😊", "Sourire timide"], ["🙂", "Petit sourire"], ["😉", "Clin d’œil", "wink"], ["😍", "Adoration", "love amour"], ["🥰", "Affection"], ["😘", "Bisou"], ["😋", "Délicieux"], ["😎", "Lunettes de soleil", "cool"], ["🤔", "Réflexion", "penser question"], ["🤨", "Doute"], ["😐", "Neutre"], ["😌", "Soulagement"], ["😅", "Rire gêné"], ["😮", "Surprise"], ["😯", "Étonné"], ["🥳", "Fête", "anniversaire celebration"], ["😴", "Sommeil"], ["😇", "Ange"], ["😢", "Tristesse"], ["😭", "Pleurs"], ["😔", "Déception"], ["😠", "Colère"], ["😬", "Gêne"], ["😱", "Peur"], ["🤩", "Émerveillé"], ["🙏", "Merci et prière", "thanks please gratitude"],
  ]),
  ...category("GESTURES", [
    ["👍", "J’aime", "like pouce accord ok"], ["👎", "Je n’aime pas", "dislike"], ["👏", "Bravo", "applaudissements clap"], ["🙌", "Félicitations"], ["🤝", "Poignée de main", "accord partenaire handshake"], ["✋", "Main levée"], ["👋", "Bonjour", "salut hello au revoir"], ["👌", "Parfait", "ok"], ["✌️", "Paix", "victoire"], ["🤞", "Bonne chance"], ["💪", "Force", "courage muscle"], ["✊", "Poing"], ["☝️", "Attention"], ["👉", "À droite"], ["👈", "À gauche"], ["👇", "En bas"], ["👆", "En haut"], ["🫶", "Mains en cœur", "amour solidarité"],
  ]),
  ...category("HEARTS", [
    ["❤️", "Cœur rouge", "coeur amour love"], ["💚", "Cœur vert"], ["💙", "Cœur bleu"], ["💛", "Cœur jaune"], ["🤍", "Cœur blanc"], ["🖤", "Cœur noir"], ["💜", "Cœur violet"], ["💖", "Cœur scintillant"], ["💕", "Deux cœurs"], ["💔", "Cœur brisé"], ["✨", "Étincelles"], ["🌟", "Étoile"], ["🔥", "Feu", "top fire"],
  ]),
  ...category("NATURE", [
    ["🌿", "Feuille"], ["🌳", "Arbre"], ["🌴", "Palmier"], ["🌺", "Hibiscus"], ["🌹", "Rose"], ["🌻", "Tournesol"], ["☀️", "Soleil"], ["🌙", "Lune"], ["🌧️", "Pluie"], ["🌈", "Arc-en-ciel"], ["🐶", "Chien"], ["🐱", "Chat"], ["🦋", "Papillon"], ["🕊️", "Colombe"], ["🌍", "Globe", "afrique monde"],
  ]),
  ...category("FOOD", [
    ["☕", "Café", "coffee pause"], ["🍵", "Thé"], ["🥤", "Boisson"], ["💧", "Eau"], ["🍎", "Pomme"], ["🍌", "Banane"], ["🥭", "Mangue"], ["🍊", "Orange"], ["🍚", "Riz"], ["🍽️", "Repas"], ["🎂", "Gâteau", "anniversaire"], ["🍫", "Chocolat"],
  ]),
  ...category("OBJECTS", [
    ["📄", "Document", "papier fichier"], ["📁", "Dossier"], ["📎", "Trombone", "pièce jointe"], ["📌", "Épingler", "pin"], ["📅", "Calendrier", "date rendez-vous"], ["⏰", "Réveil", "heure"], ["📞", "Téléphone", "appel"], ["💻", "Ordinateur"], ["📱", "Portable"], ["📷", "Photo", "image camera"], ["🎤", "Microphone", "vocal"], ["✉️", "Courrier"], ["📝", "Note"], ["📚", "Livres"], ["💼", "Travail", "professionnel bureau"], ["🔑", "Clé"], ["🔒", "Verrou", "confidentiel sécurité"], ["⚖️", "Balance de justice", "droit avocat"], ["🏆", "Trophée"], ["🎉", "Confettis", "fête bravo"], ["🎁", "Cadeau"], ["🚗", "Voiture"], ["✈️", "Avion"],
  ]),
  ...category("SYMBOLS", [
    ["✅", "Validé", "check approuvé terminé ok"], ["❌", "Refusé", "non erreur"], ["⚠️", "Attention", "warning"], ["❗", "Important", "urgent"], ["❓", "Question"], ["💯", "Cent pour cent", "100"], ["⭐", "Étoile"], ["🔔", "Notification"], ["🔗", "Lien"], ["➡️", "Suivant"], ["⬅️", "Retour"], ["🔴", "Rouge"], ["🟢", "Vert"], ["🟡", "Jaune"], ["🇬🇳", "Guinée", "drapeau flag"],
  ]),
];

const fold = (text: string) => text.toLocaleLowerCase("fr").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/œ/g, "oe");
export function searchCommunicationEmojis(query: string, entries = COMMUNICATION_EMOJIS): EmojiEntry[] {
  const tokens = fold(query.trim()).split(/\s+/).filter(Boolean);
  return entries.filter(entry => { const haystack = fold(`${entry.emoji} ${entry.label} ${entry.keywords}`); return tokens.every(token => haystack.includes(token)); });
}

export function rememberCommunicationEmoji(recent: readonly string[], emoji: string): string[] {
  return [emoji, ...recent.filter(value => value !== emoji)].filter(value => COMMUNICATION_EMOJIS.some(entry => entry.emoji === value)).slice(0, 24);
}

export function insertCommunicationEmoji(body: string, emoji: string, start: number, end: number, max = 4000): { body: string; caret: number } | null {
  const from = Math.max(0, Math.min(start, end, body.length));
  const to = Math.max(from, Math.min(Math.max(start, end), body.length));
  if (body.length - (to - from) + emoji.length > max) return null;
  return { body: body.slice(0, from) + emoji + body.slice(to), caret: from + emoji.length };
}
