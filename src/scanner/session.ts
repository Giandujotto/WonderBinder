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
};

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
