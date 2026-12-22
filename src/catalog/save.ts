import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import type { BinderCard, GameId, NewCard } from '../db/cards';
import { REQUEST_HEADERS } from '../net';
import { storedExternalId } from './index';
import type { CardCatalogProvider, CatalogCard, CatalogPrinting } from './types';

/** Keeps a copy of the catalog image on the device, so the binder works offline. */
export async function saveImageLocally(uri: string, prefix: string): Promise<string> {
  if (Platform.OS === 'web') return uri;
  const directory = new Directory(Paths.document, 'card-photos');
  if (!directory.exists) directory.create({ intermediates: true });
  const extension = uri.split('?')[0].match(/\.(jpe?g|png|webp)$/i)?.[0] ?? '.jpg';
  const target = new File(directory, `${prefix}-${Date.now()}-${Math.round(Math.random() * 1e6)}${extension}`);
  await File.downloadFileAsync(uri, target, { headers: REQUEST_HEADERS });
  return target.uri;
}

/** Saved image of a printing; the remote URL if the download fails. */
export async function catalogImage(printing: CatalogPrinting): Promise<string | null> {
  if (!printing.imageUrl) return null;
  return saveImageLocally(printing.imageUrl, 'catalog').catch((error) => {
    console.warn('Unable to cache catalog image locally', error);
    return printing.imageUrl ?? null;
  });
}

/** Binder fields that come from the catalog printing. */
export function catalogFields(game: GameId, provider: CardCatalogProvider, chosen: CatalogPrinting): Omit<NewCard, 'quantity' | 'condition' | 'foil' | 'imageUri' | 'purchasePrice' | 'marketValue'> {
  return {
    game,
    name: chosen.nameIt ?? chosen.name,
    nameEn: chosen.nameEn ?? null,
    nameIt: chosen.nameIt ?? null,
    externalId: storedExternalId(game, chosen.externalId),
    source: provider.source,
    language: chosen.language ?? null,
    setName: chosen.setName ?? null,
    collectorNumber: chosen.collectorNumberLabel ?? chosen.collectorNumber ?? null,
    rarity: chosen.rarity ?? null,
    colors: game === 'magic' || game === 'onepiece' ? chosen.colors ?? null : null,
    typeLine: chosen.typeLine ?? null,
  };
}

/** A binder card as a catalog card, so its set and version can be chosen again from the catalog. */
export function storedCatalogCard(card: BinderCard): CatalogCard | null {
  if (!card.source || !card.externalId) return null;
  return {
    game: card.game,
    externalId: card.externalId,
    name: card.name,
    nameEn: card.nameEn ?? undefined,
    nameIt: card.nameIt ?? undefined,
    language: card.language ?? undefined,
    setName: card.setName ?? undefined,
    collectorNumber: card.collectorNumber ?? undefined,
    collectorNumberLabel: card.collectorNumber ?? undefined,
    rarity: card.rarity ?? undefined,
    colors: card.colors ?? undefined,
    typeLine: card.typeLine ?? undefined,
    imageUrl: card.imageUri ?? undefined,
  };
}

/** Same collector number, ignoring the language letters of Yu-Gi-Oh! codes ("MAMS-IT040" = "MAMS-EN040"). */
export function sameNumber(a: string | undefined | null, b: string | undefined | null) {
  const key = (value: string) => value.toUpperCase().replace(/-([A-Z]{1,2})(?=\d)/, '-').split('/')[0].replace(/^0+/, '');
  return Boolean(a && b && key(a) === key(b));
}

/** The printing that best matches a card: same id, then same number, rarity (Yu-Gi-Oh!) and language. */
export function bestPrinting(game: GameId, printings: CatalogPrinting[], wanted: CatalogCard): CatalogPrinting | undefined {
  const wantedId = storedExternalId(game, wanted.externalId);
  const wantedNumber = wanted.collectorNumberLabel ?? wanted.collectorNumber;
  let best: CatalogPrinting | undefined;
  let bestScore = -1;
  for (const printing of printings) {
    // One Piece image ids repeat across sets: the id alone does not say which printing was saved.
    const sameSet = game !== 'onepiece' || !wanted.setName || printing.setName === wanted.setName;
    const sameSetNumber = sameNumber(printing.collectorNumberLabel ?? printing.collectorNumber, wantedNumber) && printing.setName === wanted.setName;
    // Yu-Gi-Oh! prints many rarities under one number, and a saved card's id does not carry the rarity.
    const sameRarity = game === 'yugioh' && sameSetNumber && Boolean(wanted.rarity) && printing.rarity === wanted.rarity;
    const score = (printing.externalId === wanted.externalId && sameSet ? 8 : 0)
      + (storedExternalId(game, printing.externalId) === wantedId ? 4 : 0)
      + (sameSetNumber ? 2 : 0)
      + (sameRarity ? 3 : 0)
      + (wanted.language && printing.language === wanted.language ? 1 : 0)
      + (!wanted.language && printing.language === 'it' ? 0.5 : 0);
    if (score > bestScore) { best = printing; bestScore = score; }
  }
  return best;
}
