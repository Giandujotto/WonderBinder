import type { CardData } from '../catalog/cardData';
import type { GameId } from '../db/cards';
import { FORMATS } from '../decks/rules';

/** Filters on what a card does in play, on its price and on how it is used. "all" switches one off. */
export type GameFilters = { cost: string; attribute: string; archetype: string; legality: string; price: string; use: string };
export const NO_FILTERS: GameFilters = { cost: 'all', attribute: 'all', archetype: 'all', legality: 'all', price: 'all', use: 'all' };

export const COST_LABEL: Record<GameId, string> = { magic: 'Valore di mana', yugioh: 'Livello, rango o Link', onepiece: 'Costo', pokemon: 'Costo', lorcana: 'Costo', riftbound: 'Energia' };

export const PRICE_BANDS = [
  { value: 'low', label: 'Sotto € 1', test: (price: number) => price < 1 },
  { value: 'mid', label: '€ 1–5', test: (price: number) => price >= 1 && price < 5 },
  { value: 'high', label: '€ 5–20', test: (price: number) => price >= 5 && price < 20 },
  { value: 'top', label: 'Oltre € 20', test: (price: number) => price >= 20 },
];
export const USES = [{ value: 'spare', label: 'Doppioni' }, { value: 'used', label: 'In una raccolta' }, { value: 'free', label: 'In nessuna raccolta' }];

/** The number a card is filtered by: level for Yu-Gi-Oh!, cost for the others (not for lands). */
export function costOf(game: GameId, data: CardData | undefined): string | null {
  if (!data) return null;
  if (game === 'magic' && /\bLand\b/.test(data.kind)) return null;
  const value = game === 'yugioh' ? data.level : data.cost;
  return value === undefined ? null : String(value);
}

/** "Modern · legale", "TCG · limitata"… for every format of the game. */
export function legalityLabels(game: GameId, data: CardData | undefined): string[] {
  if (!data?.legal) return [];
  return FORMATS[game].flatMap((format) => {
    switch (data.legal?.[format.id]) {
      case 'legal': return [`${format.label} · giocabile`];
      case 'limited':
      case 'restricted': return [`${format.label} · giocabile`, `${format.label} · limitata a 1`];
      case 'semi': return [`${format.label} · giocabile`, `${format.label} · limitata a 2`];
      case 'banned': return [`${format.label} · bandita`];
      default: return [];
    }
  });
}

/** Whether a card passes the filters; one without the data asked for does not. */
export function passesGameFilters(game: GameId, filters: GameFilters, item: { data?: CardData; price?: number | null; quantity: number; inCollection: boolean }): boolean {
  const { data } = item;
  return (filters.cost === 'all' || costOf(game, data) === filters.cost)
    && (filters.attribute === 'all' || data?.attribute === filters.attribute)
    && (filters.archetype === 'all' || data?.archetype === filters.archetype)
    && (filters.legality === 'all' || legalityLabels(game, data).includes(filters.legality))
    && (filters.price === 'all' || (item.price != null && Boolean(PRICE_BANDS.find((band) => band.value === filters.price)?.test(item.price))))
    && (filters.use === 'all' || (filters.use === 'spare' ? item.quantity > 1 : item.inCollection === (filters.use === 'used')));
}

/** The values present among the cards, in order, with how many cards have each. */
export function gameFacets(game: GameId, all: (CardData | undefined)[]) {
  const count = (read: (data: CardData) => (string | null | undefined)[]) => {
    const map = new Map<string, number>();
    for (const data of all) if (data) for (const value of read(data)) if (value) map.set(value, (map.get(value) ?? 0) + 1);
    return map;
  };
  const sorted = (map: Map<string, number>) => [...map.keys()].sort((a, b) => a.localeCompare(b, 'it', { numeric: true }));
  const maps = { cost: count((data) => [costOf(game, data)]), attribute: count((data) => [data.attribute]), archetype: count((data) => [data.archetype]), legality: count((data) => legalityLabels(game, data)) };
  return { counts: maps, cost: sorted(maps.cost), attribute: sorted(maps.attribute), archetype: sorted(maps.archetype), legality: [...maps.legality.keys()].sort() };
}
