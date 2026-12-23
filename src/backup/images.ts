import { Directory, File, Paths } from 'expo-file-system';
import type { SQLiteDatabase } from 'expo-sqlite';
import { inBatches } from '../catalog/cache';
import { bestPrinting, catalogImage, storedCatalogCard } from '../catalog/save';
import { mapCard, scryfallCollection } from '../catalog/scryfall';
import type { CardCatalogProvider, CatalogPrinting } from '../catalog/types';
import { listCards, setCardImage, type BinderCard, type GameId } from '../db/cards';

const FOLDER = 'card-photos';

/** The picture a restored card gets on this phone: its saved file when still here, or its web address. */
export function restoredImage(uri: string | null): string | null {
  if (!uri) return null;
  if (/^https:\/\//.test(uri)) return uri;
  const name = uri.split('/').pop() ?? '';
  if (!uri.startsWith('file:') || !/^[\w-]+\.\w+$/.test(name)) return null;
  const file = new File(Paths.document, FOLDER, name);
  return file.exists ? file.uri : null;
}

/** Deletes the saved pictures that no card uses after a restore. */
export async function deleteUnusedImages(db: SQLiteDatabase): Promise<void> {
  const directory = new Directory(Paths.document, FOLDER);
  if (!directory.exists) return;
  const used = new Set((await listCards(db, undefined, true)).map((card) => card.imageUri?.split('/').pop()));
  for (const item of directory.list()) if (item instanceof File && !used.has(item.name)) item.delete();
}

/** Cards from a catalog left without a picture. */
export async function cardsWithoutImage(db: SQLiteDatabase): Promise<BinderCard[]> {
  return (await listCards(db, undefined, true)).filter((card) => !card.imageUri && storedCatalogCard(card));
}

/** Finds the pictures of those cards again in the catalogs. Returns how many are still missing. */
export async function downloadMissingImages(db: SQLiteDatabase, providers: Record<GameId, CardCatalogProvider>, onProgress: (done: number, total: number) => void): Promise<number> {
  const cards = await cardsWithoutImage(db);
  // Scryfall answers for 75 cards at once.
  const magic = cards.filter((card) => card.game === 'magic').map((card) => ({ id: card.externalId as string }));
  const known = new Map<string, CatalogPrinting>((magic.length ? await scryfallCollection(magic).catch(() => []) : []).map((card) => [card.id, mapCard(card)]));
  let done = 0;
  let missing = 0;
  await inBatches(cards, 3, async (card) => {
    try {
      const wanted = storedCatalogCard(card);
      if (!wanted) return;
      const printing = (card.game === 'magic' ? known.get(wanted.externalId) : undefined)
        ?? bestPrinting(card.game, await providers[card.game].getPrintings(wanted), wanted);
      const image = printing ? await catalogImage(printing) : null;
      if (image) await setCardImage(db, card.id, image);
      else missing += 1;
    } catch {
      missing += 1;
    } finally {
      done += 1;
      onProgress(done, cards.length);
    }
  });
  return missing;
}
