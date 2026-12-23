import { getGame, LANGUAGES, type BinderCard } from '../db/cards';

const HEADINGS = ['Gioco', 'Nome', 'Nome inglese', 'Set', 'Numero', 'Rarità', 'Lingua', 'Condizione', 'Foil', 'Copie', 'Ultimo prezzo (€)', 'Totale (€)', 'Raccolte', 'Aggiunta il'];

/** Text Excel would read as a formula ("+2 Mace") or as a date or number ("4/12", "007"). */
const MISREAD = /^[=+\-@\t]|^\d+[/-]\d+$|^0\d+$|^\d+E\d+$/i;

function cell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  // Italian Excel: decimal comma, and so semicolons between the cells.
  if (typeof value === 'number') return String(value).replace('.', ',');
  const quote = (content: string) => `"${content.replace(/"/g, '""')}"`;
  if (MISREAD.test(value)) return quote(`=${quote(value)}`);
  return /[";\r\n]/.test(value) ? quote(value) : value;
}

const money = (value: number) => Math.round(value * 100) / 100;

/** The owned cards as a table for Excel. `prices`: last price saved for a copy; `groupsOf`: collections of a card. */
export function cardsCsv(cards: BinderCard[], prices: ReadonlyMap<number, number>, groupsOf: ReadonlyMap<number, readonly string[]>): string {
  const rows = cards.filter((card) => card.quantity > 0).map((card) => {
    const price = prices.get(card.id);
    return [
      getGame(card.game).label, card.name, card.nameEn, card.setName, card.collectorNumber, card.rarity,
      LANGUAGES.find((language) => language.id === card.language)?.label ?? card.language, card.condition, card.foil ? 'Sì' : 'No', card.quantity,
      price === undefined ? null : money(price), price === undefined ? null : money(price * card.quantity),
      (groupsOf.get(card.id) ?? []).join(', '), card.createdAt.slice(0, 10).split('-').reverse().join('/'),
    ].map(cell).join(';');
  });
  // The mark in front makes Excel read the accents.
  return `\uFEFF${[HEADINGS.join(';'), ...rows].join('\r\n')}\r\n`;
}
