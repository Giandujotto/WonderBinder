import type { SQLiteDatabase } from 'expo-sqlite';
import { cached, normalizeText, rankByName, MAX_RESULTS } from './cache';
import type { CardCatalogProvider, CatalogCard, CatalogPrinting } from './types';
import { ensureYugiohIndex, getYugiohIndexPrints, searchYugiohIndex } from './yugiohIndex';

/** Card images come from YGOPRODeck (English artwork, addressed by Konami passcode). */
const IMAGE_ROOT = 'https://images.ygoprodeck.com/images';
const LIVE_API = 'https://db.ygoprodeck.com/api/v7/cardinfo.php';

function images(id: string) {
  if (!/^\d+$/.test(id)) return {};
  return { imageUrl: `${IMAGE_ROOT}/cards/${id}.jpg`, thumbnailUrl: `${IMAGE_ROOT}/cards_small/${id}.jpg` };
}

// --- Live fallback (YGOPRODeck), used only until the local index is available ----------------

type LiveCard = {
  id: number;
  name: string;
  type?: string;
  race?: string;
  card_sets?: { set_name?: string; set_code?: string; set_rarity?: string }[];
};

async function liveSearch(query: string, language: 'it' | 'en', signal?: AbortSignal): Promise<LiveCard[]> {
  const params = new URLSearchParams({ fname: query, num: '20', offset: '0' });
  if (language === 'it') params.set('language', 'it');
  const response = await fetch(`${LIVE_API}?${params.toString()}`, { headers: { Accept: 'application/json' }, signal });
  if (response.status === 400 || response.status === 404) return []; // "No card matching your query".
  if (!response.ok) throw new Error(`YGOPRODeck non disponibile (${response.status}).`);
  return ((await response.json()) as { data?: LiveCard[] }).data ?? [];
}

const liveSets = new Map<string, LiveCard['card_sets']>();

async function liveCards(query: string, signal?: AbortSignal): Promise<CatalogCard[]> {
  const [italian, english] = await Promise.all([liveSearch(query, 'it', signal), liveSearch(query, 'en', signal)]);
  const byId = new Map<string, CatalogCard>();
  for (const card of english) {
    liveSets.set(String(card.id), card.card_sets);
    byId.set(String(card.id), {
      game: 'yugioh',
      externalId: String(card.id),
      name: card.name,
      nameEn: card.name,
      typeLine: [card.race, card.type].filter(Boolean).join(' / ') || undefined,
      ...images(String(card.id)),
    });
  }
  for (const card of italian) {
    const existing = byId.get(String(card.id));
    if (existing) Object.assign(existing, { name: card.name, nameIt: card.name });
    else byId.set(String(card.id), { game: 'yugioh', externalId: String(card.id), name: card.name, nameIt: card.name, ...images(String(card.id)) });
  }
  return [...byId.values()];
}

// --- Provider ------------------------------------------------------------------------------

/** Yu-Gi-Oh! via the nightly local index (English + Italian names), with a live fallback. */
export function createYugiohProvider(db: SQLiteDatabase): CardCatalogProvider {
  return {
    game: 'yugioh',
    source: 'ygo-index',
    label: 'Yu-Gi-Oh! card dump (MIT) · immagini YGOPRODeck',
    searchHint: 'Nome in italiano o inglese, es. Mago Nero o Dark Magician',
    async search(query, signal) {
      const trimmed = query.trim();
      if (await ensureYugiohIndex(db)) {
        const rows = await searchYugiohIndex(db, trimmed);
        return rows.map((row) => ({
          game: 'yugioh' as const,
          externalId: row.id,
          name: row.nameIt ?? row.nameEn,
          nameEn: row.nameEn,
          nameIt: row.nameIt ?? undefined,
          typeLine: row.typeLine ?? undefined,
          ...images(row.id),
        }));
      }
      return cached(`ygoprodeck:search:v2:${normalizeText(trimmed)}`, async () => rankByName(await liveCards(trimmed, signal), trimmed).slice(0, MAX_RESULTS));
    },
    async getPrintings(card) {
      // A scanned card arrives with a printing id ("passcode:set number:rarity").
      const passcode = yugiohPasscode(card.externalId);
      const prints = (await getYugiohIndexPrints(db, passcode).catch(() => [])).map((print) => ({
        setName: print.setName,
        setNumber: print.setNumber,
        rarity: print.rarity,
        language: print.language,
        released: print.released,
        art: print.art,
      }));
      const source = prints.length
        ? prints
        : (liveSets.get(passcode) ?? []).map((set) => ({
            setName: set.set_name ?? '',
            setNumber: set.set_code ?? '',
            rarity: set.set_rarity ?? '',
            language: 'en' as const,
            released: '',
            art: 1,
          }));
      // Same code and rarity with two artworks (Rarity Collection…): two versions, told apart by the label.
      const arts = new Map<string, Set<number>>();
      for (const print of source) {
        const key = `${print.setNumber}:${print.rarity}`;
        arts.set(key, (arts.get(key) ?? new Set()).add(print.art));
      }
      const printings: CatalogPrinting[] = source
        .filter((print) => print.setName)
        .map((print) => ({
          ...card,
          externalId: yugiohPrintingId(passcode, print.setNumber, print.rarity, print.art),
          language: print.language,
          name: print.language === 'en' ? card.nameEn ?? card.name : card.nameIt ?? card.name,
          setName: print.setName,
          setId: print.setName,
          setCode: print.setNumber.split('-')[0],
          setReleasedAt: print.released || undefined,
          collectorNumber: print.setNumber,
          collectorNumberLabel: print.setNumber,
          rarity: print.rarity || undefined,
          finishLabel: [
            print.rarity,
            print.language.toUpperCase(),
            // The alternate artwork is always named; the usual one only when both exist.
            print.art > 1 || (arts.get(`${print.setNumber}:${print.rarity}`)?.size ?? 0) > 1 ? artLabel(print.art) : null,
          ].filter(Boolean).join(' · '),
        }));
      return printings.length ? printings : [card];
    },
  };
}

/** Konami passcode of a saved printing id ("46986414:LOB-EN005:Ultra Rare" → "46986414"). */
/**
 * Printing id "passcode:set number:rarity", plus ":a2" for an alternate artwork. Ids of the usual
 * artwork stay as they were before artworks were tracked, so saved cards keep matching.
 */
export function yugiohPrintingId(passcode: string, setNumber: string, rarity: string, art = 1) {
  return `${passcode}:${setNumber}:${rarity}${art > 1 ? `:a${art}` : ''}`;
}

const artLabel = (art: number) => (art > 1 ? `Arte alternativa ${art}` : 'Arte originale');

export function yugiohPasscode(externalId: string) {
  return externalId.split(':')[0];
}
