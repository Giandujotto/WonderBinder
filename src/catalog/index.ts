import { useMemo } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import type { GameId } from '../db/cards';
import { lorcanaCardId, lorcanaProvider } from './lorcana';
import { artOf } from './offers';
import { onepieceProvider } from './onepiece';
import { pokemonCardId, pokemonProvider } from './pokemon';
import { riftboundProvider } from './riftbound';
import { scryfallProvider } from './scryfall';
import type { CardCatalogProvider } from './types';
import { createYugiohProvider, yugiohPasscode } from './yugioh';

/** One free, keyless catalog per game. */
export function useCatalogProviders(): Record<GameId, CardCatalogProvider> {
  const db = useSQLiteContext();
  return useMemo(() => ({
    magic: scryfallProvider,
    yugioh: createYugiohProvider(db),
    onepiece: onepieceProvider,
    pokemon: pokemonProvider,
    lorcana: lorcanaProvider,
    riftbound: riftboundProvider,
  }), [db]);
}

/**
 * Catalog id to store for a chosen printing. Yu-Gi-Oh!: the passcode, plus the artwork when it is an
 * alternate one; set number and rarity have their own columns.
 */
export function storedExternalId(game: GameId, externalId: string) {
  if (game === 'yugioh') return `${yugiohPasscode(externalId)}${artOf(externalId) > 1 ? `:a${artOf(externalId)}` : ''}`;
  if (game === 'pokemon') return pokemonCardId(externalId);
  if (game === 'lorcana') return lorcanaCardId(externalId);
  return externalId;
}
