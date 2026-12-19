import { useMemo } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import type { GameId } from '../db/cards';
import { onepieceProvider } from './onepiece';
import { pokemonProvider } from './pokemon';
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
  }), [db]);
}

/** Catalog id to store for a chosen printing. */
export function storedExternalId(game: GameId, externalId: string) {
  return game === 'yugioh' ? yugiohPasscode(externalId) : externalId;
}
