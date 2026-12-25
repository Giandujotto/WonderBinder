import type { CardData } from '../catalog/cardData';
import type { GameId } from '../db/cards';
import { FORMATS } from '../decks/rules';

/** Filters on what a card does in play, on its price and on how it is used. "all" switches one off. */
export type GameFilters = { cost: string; counter: string; power: string; atk: string; def: string; inkwell: string; attribute: string; archetype: string; legality: string; price: string; use: string };
export const NO_FILTERS: GameFilters = { cost: 'all', counter: 'all', power: 'all', atk: 'all', def: 'all', inkwell: 'all', attribute: 'all', archetype: 'all', legality: 'all', price: 'all', use: 'all' };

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

/** The counter of a One Piece character, "0" for one without; null for the other cards, which never have it. */
export function counterOf(game: GameId, data: CardData | undefined): string | null {
  if (game !== 'onepiece' || data?.kind !== 'Character') return null;
  return data.stats?.find(([label]) => label === 'Counter')?.[1] ?? '0';
}

const statOf = (data: CardData | undefined, label: string) => data?.stats?.find(([name]) => name === label)?.[1] ?? null;

/** The power of a One Piece Leader or character. */
export const powerOf = (game: GameId, data: CardData | undefined) => (game === 'onepiece' ? statOf(data, 'Potenza') : null);

/** Yu-Gi-Oh! has too many different values for a button each: they are grouped. "?" is a value of its own. */
export const STRENGTHS = [
  { value: '?', label: '?' }, { value: '0', label: 'Sotto 1000' }, { value: '1000', label: '1000–1999' }, { value: '2000', label: '2000–2499' }, { value: '2500', label: '2500–2999' }, { value: '3000', label: '3000 e più' },
];
export function strengthOf(game: GameId, data: CardData | undefined, stat: 'ATK' | 'DEF'): string | null {
  const value = game === 'yugioh' ? statOf(data, stat) : null;
  if (value === null || value === '?') return value;
  return [...STRENGTHS].reverse().find((band) => Number(value) >= Number(band.value))?.value ?? null;
}

/** Whether a Lorcana card can go to the inkwell. */
export const inkwellOf = (game: GameId, data: CardData | undefined) => (game !== 'lorcana' || data?.inkwell === undefined ? null : data.inkwell ? 'yes' : 'no');

/** "Modern · legale", "TCG · limitata"… for every format of the game. */
export function legalityLabels(game: GameId, data: CardData | undefined): string[] {
  if (!data?.legal) return [];
  return FORMATS[game].flatMap((format) => {
    switch (data.legal?.[format.id]) {
      case 'legal': return [`${format.label} · giocabile`, ...(format.id === 'genesys' ? [`${format.label} · ${data.points ? 'costa punti' : 'zero punti'}`] : [])];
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
    && (filters.counter === 'all' || counterOf(game, data) === filters.counter)
    && (filters.power === 'all' || powerOf(game, data) === filters.power)
    && (filters.atk === 'all' || strengthOf(game, data, 'ATK') === filters.atk)
    && (filters.def === 'all' || strengthOf(game, data, 'DEF') === filters.def)
    && (filters.inkwell === 'all' || inkwellOf(game, data) === filters.inkwell)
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
  const maps = { cost: count((data) => [costOf(game, data)]), counter: count((data) => [counterOf(game, data)]), power: count((data) => [powerOf(game, data)]), atk: count((data) => [strengthOf(game, data, 'ATK')]), def: count((data) => [strengthOf(game, data, 'DEF')]), inkwell: count((data) => [inkwellOf(game, data)]), attribute: count((data) => [data.attribute]), archetype: count((data) => [data.archetype]), legality: count((data) => legalityLabels(game, data)) };
  return { counts: maps, cost: sorted(maps.cost), counter: sorted(maps.counter), power: sorted(maps.power), atk: STRENGTHS.filter((band) => maps.atk.has(band.value)), def: STRENGTHS.filter((band) => maps.def.has(band.value)), inkwell: [{ value: 'yes', label: 'Sì' }, { value: 'no', label: 'No' }].filter((item) => maps.inkwell.has(item.value)), attribute: sorted(maps.attribute), archetype: sorted(maps.archetype), legality: [...maps.legality.keys()].sort() };
}
