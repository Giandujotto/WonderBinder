import type { GameId } from '../db/cards';

export type CatalogCard = {
  game: GameId;
  externalId: string;
  /** Name shown in the UI: Italian when available. */
  name: string;
  nameEn?: string;
  nameIt?: string;
  /** Printed language of this printing, e.g. "it" or "en". */
  language?: string;
  setName?: string;
  setId?: string;
  setCode?: string;
  setReleasedAt?: string;
  collectorNumber?: string;
  collectorNumberLabel?: string;
  imageUrl?: string;
  /** Smaller image for result lists. Falls back to imageUrl. */
  thumbnailUrl?: string;
  rarity?: string;
  colors?: string[];
  typeLine?: string;
  printsSearchUrl?: string;
  finishLabel?: string;
  /** Magic: the illustrator, and whether the frame has no set code at the bottom. */
  artist?: string;
  oldFrame?: boolean;
  /** One Piece: price of this version on the US market, in dollars, and the day it was read. */
  marketUsd?: number;
  marketUsdDate?: string;
};

export type CatalogPrinting = CatalogCard;

export type SearchOptions = {
  /** Magic: also tokens, emblems, art cards, minigames, dungeons, stickers… */
  extras?: boolean;
};

/** Each game supplies its own catalog without changing the local binder model. */
export interface CardCatalogProvider {
  readonly game: GameId;
  /** Stable id saved with each card, e.g. "scryfall". */
  readonly source: string;
  /** Name shown in the attribution line. */
  readonly label: string;
  readonly searchHint: string;
  /** Optional: more results than usual for some searches. */
  resultLimit?(query: string): number | undefined;
  search(query: string, signal?: AbortSignal, options?: SearchOptions): Promise<CatalogCard[]>;
  getPrintings(card: CatalogCard, signal?: AbortSignal): Promise<CatalogPrinting[]>;
  /** Optional: fills in details (rarity, type, other-language name) for the chosen printing before saving. */
  resolve?(printing: CatalogPrinting, signal?: AbortSignal): Promise<CatalogPrinting>;
}
