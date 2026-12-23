import { useRef, useState, type KeyboardEvent } from "react";
import { AtSign, Briefcase, Clock3, Coffee, Hand, Heart, Leaf, Search, Smile, Sparkles, X } from "lucide-react";
import { COMMUNICATION_EMOJIS, rememberCommunicationEmoji, searchCommunicationEmojis, type EmojiCategory } from "./communication-emoji-data";
import "./communication-emoji-picker.css";

type Category = EmojiCategory | "RECENT";
const categories = [
  { id: "RECENT", title: "Récents", icon: Clock3 }, { id: "FACES", title: "Visages", icon: Smile }, { id: "GESTURES", title: "Gestes", icon: Hand }, { id: "HEARTS", title: "Cœurs", icon: Heart }, { id: "NATURE", title: "Nature", icon: Leaf }, { id: "FOOD", title: "Repas", icon: Coffee }, { id: "OBJECTS", title: "Objets", icon: Briefcase }, { id: "SYMBOLS", title: "Symboles", icon: Sparkles },
] as const;

function readRecent(key?: string): string[] {
  if (!key) return [];
  try {
    const list: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(list) ? [...new Set(list.filter((value): value is string => typeof value === "string" && COMMUNICATION_EMOJIS.some(entry => entry.emoji === value)))].slice(0, 24) : [];
  } catch { return []; }
}

export default function CommunicationEmojiPicker({ userId, disabled, onSelect, onMention, onClose }: { userId?: string; disabled?: boolean; onSelect: (emoji: string) => boolean; onMention: () => void; onClose: () => void }) {
  const key = userId ? `communication-emoji-recent:${userId}` : undefined;
  const [recent, setRecent] = useState(() => readRecent(key));
  const [category, setCategory] = useState<Category>(() => recent.length ? "RECENT" : "FACES");
  const [search, setSearch] = useState("");
  const [focusIndex, setFocusIndex] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const items = search.trim() ? searchCommunicationEmojis(search) : category === "RECENT" ? recent.flatMap(emoji => COMMUNICATION_EMOJIS.filter(entry => entry.emoji === emoji)) : COMMUNICATION_EMOJIS.filter(entry => entry.category === category);
  function select(emoji: string) {
    if (disabled || !onSelect(emoji)) return;
    const updated = rememberCommunicationEmoji(recent, emoji);
    setRecent(updated);
    if (key) { try { localStorage.setItem(key, JSON.stringify(updated)); } catch { /* Private browsing or disabled storage. */ } }
  }
  function focusItem(index: number) {
    const buttons = Array.from(grid.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const next = Math.max(0, Math.min(index, buttons.length - 1));
    setFocusIndex(next); buttons[next]?.focus();
  }
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    const buttons = Array.from(grid.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const index = button ? buttons.indexOf(button) : -1;
    if (index < 0) return;
    const columns = Math.max(1, grid.current ? getComputedStyle(grid.current).gridTemplateColumns.split(/\s+/).length : 1);
    const offset = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : event.key === "ArrowDown" ? columns : event.key === "ArrowUp" ? -columns : 0;
    if (offset || event.key === "Home" || event.key === "End") { event.preventDefault(); focusItem(event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : index + offset); }
  }
  return <section className="communication-emoji-picker communication-emoji-panel" aria-label="Sélecteur d’emojis" onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (search) { setSearch(""); setFocusIndex(0); input.current?.focus(); } else onClose(); } }}>
    <div className="communication-emoji-toolbar">
      <label className="communication-emoji-search"><Search size={15}/><input ref={input} value={search} placeholder="Rechercher un emoji" aria-label="Rechercher un emoji" maxLength={60} onChange={event => { setSearch(event.target.value); setFocusIndex(0); }} onKeyDown={event => { if (event.key === "ArrowDown" && items.length) { event.preventDefault(); focusItem(0); } if (event.key === "Enter") event.preventDefault(); }}/>{search && <button type="button" aria-label="Effacer" title="Effacer" onClick={() => { setSearch(""); setFocusIndex(0); input.current?.focus(); }}><X size={14}/></button>}</label>
      <button type="button" className="communication-emoji-tool" aria-label="Mentionner un participant" title="Mentionner" onClick={onMention}><AtSign size={17}/></button>
      <button type="button" className="communication-emoji-tool" aria-label="Fermer les emojis" title="Fermer" onClick={onClose}><X size={17}/></button>
    </div>
    <nav className="communication-emoji-categories" aria-label="Catégories d’emojis">{categories.map(item => <button type="button" key={item.id} aria-label={item.title} title={item.title} aria-pressed={!search.trim() && category === item.id} onClick={() => { setSearch(""); setCategory(item.id); setFocusIndex(0); grid.current?.scrollTo({ top: 0 }); }}><item.icon size={16}/></button>)}</nav>
    <div className="communication-emoji-category-label" aria-live="polite">{search.trim() ? `${items.length} résultat${items.length !== 1 ? "s" : ""}` : categories.find(item => item.id === category)?.title}</div>
    {items.length ? <div ref={grid} className="communication-emoji-grid" onKeyDown={navigate}>{items.map((item, index) => <button key={item.emoji} type="button" tabIndex={index === Math.min(focusIndex, items.length - 1) ? 0 : -1} onFocus={() => setFocusIndex(index)} aria-label={item.label} title={item.label} disabled={disabled} onClick={() => select(item.emoji)}>{item.emoji}</button>)}</div> : <div className="communication-emoji-empty">{search.trim() ? "Aucun emoji correspondant." : "Vos emojis récents apparaîtront ici."}</div>}
  </section>;
}
