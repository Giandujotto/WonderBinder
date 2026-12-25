import type { BinderCard, GameId } from '../db/cards';

/** How a format treats a card. "limited" and "semi" are Yu-Gi-Oh!'s one and two copies. */
export type Legality = 'legal' | 'not_legal' | 'banned' | 'restricted' | 'limited' | 'semi';

/** What a card does in play: its text, numbers and the formats it can be played in. */
export type CardData = {
  /** Same for every printing of the card: copies are counted by it. */
  identity: string;
  nameEn: string;
  /** Rules text, in Italian when the source has it. */
  text?: string;
  textLanguage?: 'it' | 'en';
  /** English type line, or the kind of card as the source names it ("fusion", "Leader", "Trainer"). */
  kind: string;
  /** Mana value, One Piece / Lorcana cost, Riftbound energy. */
  cost?: number;
  manaCost?: string;
  /** Yu-Gi-Oh! level, rank or link rating. */
  level?: number;
  /** Lines shown under the text: ["ATK", "2500"]. */
  stats?: [string, string][];
  attribute?: string;
  archetype?: string;
  /** Magic colour identity, Leader colours, inks, domains, Pokémon types. */
  colors?: string[];
  /** Lorcana: whether it can go to the inkwell. */
  inkwell?: boolean;
  legal?: Record<string, Legality>;
  /** Points the card costs in Yu-Gi-Oh! Genesys, when it costs any. */
  points?: number;
  /** One Piece codes that cannot be in the same deck. */
  notWith?: string[];
  /** Copies allowed when the card says otherwise; null for any number. */
  maxCopies?: number | null;
  /** Large picture, artwork alone, and the other face. */
  image?: string;
  art?: string;
  back?: string;
};

/** The digits of a Yu-Gi-Oh! id: "14558127:a2" and "14558127:RA01-IT001:…" are the same card. */
const passcode = (id: string) => id.split(':')[0];

/** Where a card's data is kept, or null for cards typed by hand. */
export function dataKeyOf(card: Pick<BinderCard, 'game' | 'externalId' | 'source' | 'collectorNumber' | 'name'>): string | null {
  if (!card.externalId || !card.source) return null;
  if (card.game === 'yugioh') return `yugioh:${passcode(card.externalId)}`;
  // One Piece: text and numbers belong to the code, shared by all its versions. DON!! cards have none.
  if (card.game === 'onepiece') return card.collectorNumber ? `onepiece:${card.collectorNumber}` : null;
  // Lorcana marks the Italian printing of a card: "69@it".
  return `${card.game}:${card.game === 'lorcana' ? card.externalId.replace(/@it$/, '') : card.externalId}`;
}

const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** "Charizard EX" (2012–2016) and "Charizard ex" are different Pokémon cards: only the case tells them. */
const nameKey = (game: GameId, name: string) => (game === 'pokemon' && /[\s-]EX$/.test(name) ? `${plain(name)} 2012` : plain(name));

/** The card itself, whatever its printing: used to count copies in decks and in the collection. */
export function identityOf(card: Pick<BinderCard, 'game' | 'name' | 'nameEn' | 'collectorNumber'>): string {
  if (card.game === 'onepiece' && card.collectorNumber) return `onepiece:${card.collectorNumber.toUpperCase()}`;
  return `${card.game}:${nameKey(card.game, card.nameEn ?? card.name)}`;
}

export const identityFor = (game: GameId, nameEn: string) => `${game}:${nameKey(game, nameEn)}`;
