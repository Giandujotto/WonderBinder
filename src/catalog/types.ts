import type { GameId } from '../db/cards';

export type CatalogCard = {
  game: GameId;
  externalId: string;
  name: string;
  setName?: string;
  setId?: string;
  setCode?: string;
  setReleasedAt?: string;
  collectorNumber?: string;
  collectorNumberLabel?: string;
  imageUrl?: string;
  rarity?: string;
  colors?: string[];
  typeLine?: string;
  printsSearchUrl?: string;
  finishLabel?: string;
  prices?: Record<string, number | null>;
};

export type CatalogPrinting = CatalogCard;

/** Each game can supply its own catalog without changing the local binder model. */
export interface CardCatalogProvider {
  readonly game: GameId;
  search(query: string, signal?: AbortSignal): Promise<CatalogCard[]>;
  getPrintings(card: CatalogCard, signal?: AbortSignal): Promise<CatalogPrinting[]>;
}

/** Price sources are separate because catalog data and marketplace access differ. */
export interface CardPriceProvider {
  readonly name: string;
  getPrice(card: CatalogCard, currency: string): Promise<number | null>;
}
