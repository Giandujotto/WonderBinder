import type { CatalogCard } from '../catalog/types';
import type { GameId } from '../db/cards';

/** A card found by the continuous scanner, before the user reviews it. */
export type ScannedCard = {
  key: string;
  card: CatalogCard;
  via: 'code' | 'name';
  quantity: number;
  /** Corrections already made in the review, kept when the user goes back to scan more. */
  condition?: string;
  language?: string | null;
  foil?: boolean;
  /** The card exists in other versions the scanner cannot rule out: the review asks to check. */
  checkVersion?: boolean;
  /** Magic: set and name were read but not the number, and the set has other versions. */
  guessed?: boolean;
};

/** How precise a read is: only the name (0), name and set (1), the exact printing (2). */
export const readRank = (read: { via: 'code' | 'name'; guessed?: boolean }) => (read.via === 'name' ? 0 : read.guessed ? 1 : 2);

/** One copy of `fromKey` turns out to be `to`: it moves there, any other copies stay where they are. */
export function moveCopy(cards: ScannedCard[], fromKey: string, to: ScannedCard): ScannedCard[] {
  const from = cards.find((item) => item.key === fromKey);
  if (fromKey === to.key) return cards.map((item) => (item === from ? { ...to, condition: item.condition, quantity: item.quantity } : item));
  const target = cards.find((item) => item.key === to.key);
  const rest = cards
    .filter((item) => item !== target)
    .map((item) => (item === from ? { ...item, quantity: item.quantity - 1 } : item))
    .filter((item) => item.quantity > 0);
  return [target ? { ...target, quantity: target.quantity + 1 } : { ...to, condition: from?.condition, quantity: 1 }, ...rest];
}

/** Hands the scanned cards between the camera and the review screen (both ways). */
let pending: { game: GameId; cards: ScannedCard[] } | null = null;

export function setScannedCards(game: GameId, cards: ScannedCard[]) {
  pending = { game, cards };
}

/** Reads the hand-off without clearing it (React may run state initializers twice). */
export function peekScannedCards(): { game: GameId; cards: ScannedCard[] } | null {
  return pending;
}

export function clearScannedCards() {
  pending = null;
}
