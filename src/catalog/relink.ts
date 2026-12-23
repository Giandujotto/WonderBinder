import type { BinderCard } from '../db/cards';
import { normalizeText } from './cache';
import { bestPrinting, sameNumber } from './save';
import type { CardCatalogProvider, CatalogPrinting } from './types';

/**
 * The catalog printing of a card saved without its catalog id (typed by hand, or by the first versions
 * of the app). Only when name, set and number all agree: otherwise the card stays as it was written.
 */
export async function findPrinting(card: BinderCard, provider: CardCatalogProvider): Promise<CatalogPrinting | null> {
  if (!card.collectorNumber) return null;
  const names = new Set([card.name, card.nameEn, card.nameIt].filter(Boolean).map((name) => normalizeText(name)));
  const isNamed = (name: string | undefined) => Boolean(name) && names.has(normalizeText(name));
  const found = (await provider.search(card.nameEn ?? card.name)).find((item) => isNamed(item.name) || isNamed(item.nameEn) || isNamed(item.nameIt));
  if (!found) return null;
  // The number of these games names the set too ("LOB-IT001", "OP01-001").
  const numberIsEnough = card.game === 'yugioh' || card.game === 'onepiece';
  const printings = (await provider.getPrintings(found)).filter((printing) => sameNumber(printing.collectorNumberLabel ?? printing.collectorNumber, card.collectorNumber)
    && (card.setName ? normalizeText(printing.setName) === normalizeText(card.setName) || card.game === 'yugioh' : numberIsEnough));
  if (!printings.length) return null;
  // Without a saved language, the one the name is written in.
  const italian = printings.some((printing) => printing.nameIt && normalizeText(printing.nameIt) === normalizeText(card.name) && normalizeText(printing.nameEn) !== normalizeText(card.name));
  return bestPrinting(card.game, printings, {
    game: card.game, externalId: '', name: card.name, setName: printings[0].setName, collectorNumber: card.collectorNumber,
    rarity: card.rarity ?? undefined, language: card.language ?? (italian ? 'it' : 'en'),
  }) ?? null;
}
