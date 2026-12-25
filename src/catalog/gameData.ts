import type { SQLiteDatabase } from 'expo-sqlite';
import type { BinderCard } from '../db/cards';
import { REQUEST_HEADERS } from '../net';
import { inBatches } from './cache';
import { dataKeyOf, identityFor, type CardData, type Legality } from './cardData';
import { loadLorcana, lorcanaData } from './lorcana';
import { onePieceData } from './onepiece';
import { pokemonData } from './pokemon';
import { loadRiftbound, riftData } from './riftbound';
import { scryfallCollection, type ScryfallCard } from './scryfall';

/** Ban lists change a few times a year: asked again after three days. */
const MAX_AGE = 3 * 24 * 60 * 60 * 1000;

// --- Magic -----------------------------------------------------------------------------------------

const MAGIC_LEGALITY: Record<string, Legality> = { legal: 'legal', not_legal: 'not_legal', banned: 'banned', restricted: 'restricted' };
const NUMBER_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };

/** "A deck can have any number of cards named…" → null, "up to seven" → 7, otherwise undefined. */
export function magicCopies(typeLine: string, text: string): number | null | undefined {
  if (/\bBasic\b.*\bLand\b/.test(typeLine)) return null;
  if (/a deck can have any number of cards named/i.test(text)) return null;
  const limit = text.match(/a deck can have up to (\w+) cards named/i);
  return limit ? NUMBER_WORDS[limit[1].toLowerCase()] : undefined;
}

export function magicData(card: ScryfallCard): CardData {
  const faces = card.card_faces ?? [];
  const join = (values: (string | undefined)[]) => values.filter(Boolean).join('\n//\n') || undefined;
  const english = card.oracle_text ?? join(faces.map((face) => face.oracle_text));
  const printed = card.lang === 'it' ? card.printed_text ?? join(faces.map((face) => face.printed_text)) : undefined;
  const stats: [string, string][] = [];
  const front = card.power !== undefined || card.loyalty !== undefined ? card : faces[0] ?? card;
  if (front.power !== undefined) stats.push(['Forza/Cost.', `${front.power}/${front.toughness}`]);
  if (front.loyalty !== undefined) stats.push(['Fedeltà', front.loyalty]);
  const typeLine = card.type_line ?? faces[0]?.type_line ?? '';
  const copies = magicCopies(typeLine, english ?? '');
  const images = card.image_uris ?? faces[0]?.image_uris;
  return {
    identity: identityFor('magic', card.name),
    nameEn: card.name,
    text: printed ?? english,
    textLanguage: printed ? 'it' : 'en',
    kind: typeLine,
    cost: card.cmc,
    manaCost: card.mana_cost || faces.map((face) => face.mana_cost).filter(Boolean).join(' // ') || undefined,
    stats,
    colors: card.color_identity,
    legal: Object.fromEntries(Object.entries(card.legalities ?? {}).map(([format, value]) => [format, MAGIC_LEGALITY[value] ?? 'not_legal'])),
    ...(copies !== undefined ? { maxCopies: copies } : {}),
    image: images?.large ?? images?.normal,
    art: images?.art_crop,
    back: card.image_uris ? undefined : faces[1]?.image_uris?.large ?? faces[1]?.image_uris?.normal,
  };
}

// --- Yu-Gi-Oh! --------------------------------------------------------------------------------------

export type YgoCard = {
  id: number; name: string; desc?: string; type?: string; frameType?: string; race?: string;
  atk?: number | null; def?: number | null; level?: number | null; linkval?: number; attribute?: string; archetype?: string;
  banlist_info?: { ban_tcg?: string; ban_ocg?: string; ban_goat?: string };
  misc_info?: { formats?: string[]; genesys_points?: number }[];
  card_images?: { id: number; image_url?: string; image_url_cropped?: string }[];
};

const YGO_LEGALITY: Record<string, Legality> = { Forbidden: 'banned', Banned: 'banned', Limited: 'limited', 'Semi-Limited': 'semi' };

export function yugiohData(card: YgoCard, italian: YgoCard | undefined, id: string): CardData {
  const formats = card.misc_info?.[0]?.formats;
  const legality = (format: string, status: string | undefined): Legality =>
    (status && YGO_LEGALITY[status]) || (formats && !formats.includes(format) ? 'not_legal' : 'legal');
  // Genesys has no ban list: every TCG card, for its points, but Link and Pendulum monsters.
  // Without its points a card is not called legal: a missing number is not a zero.
  const points = card.misc_info?.[0]?.genesys_points;
  const genesys: Legality | undefined = /link|pendulum/.test(card.frameType ?? '') || (formats && !formats.includes('TCG')) ? 'not_legal' : points === undefined ? undefined : 'legal';
  const stats: [string, string][] = [];
  const value = (number: number | null | undefined) => (number === null || number === undefined || number < 0 ? '?' : String(number));
  const monster = card.atk !== undefined && card.atk !== null;
  if (card.level) stats.push([card.frameType?.startsWith('xyz') ? 'Rango' : 'Livello', String(card.level)]);
  if (card.linkval) stats.push(['Link', String(card.linkval)]);
  if (monster) stats.push(['ATK', value(card.atk)]);
  if (monster && !card.linkval) stats.push(['DEF', value(card.def)]);
  if (card.attribute) stats.push(['Attributo', card.attribute]);
  if (card.archetype) stats.push(['Archetipo', card.archetype]);
  const picture = card.card_images?.find((image) => String(image.id) === id) ?? card.card_images?.[0];
  const text = italian?.desc ?? card.desc;
  return {
    identity: identityFor('yugioh', card.name),
    nameEn: card.name,
    text: text?.replace(/\r\n/g, '\n'),
    textLanguage: italian?.desc ? 'it' : 'en',
    kind: card.frameType ?? '',
    level: card.level || card.linkval || undefined,
    stats,
    attribute: card.attribute,
    archetype: card.archetype,
    legal: {
      tcg: legality('TCG', card.banlist_info?.ban_tcg),
      ocg: legality('OCG', card.banlist_info?.ban_ocg),
      goat: legality('GOAT', card.banlist_info?.ban_goat),
      ...(genesys ? { genesys } : {}),
    },
    ...(points && genesys === 'legal' ? { points } : {}),
    image: picture?.image_url,
    art: picture?.image_url_cropped,
  };
}

/** With format=genesys every card is still returned, and its points are filled in. */
export async function ygoCards(ids: string[], italian: boolean): Promise<YgoCard[]> {
  const response = await fetch(`https://db.ygoprodeck.com/api/v7/cardinfo.php?id=${ids.join(',')}${italian ? '&language=it' : '&misc=yes&format=genesys'}`, { headers: { Accept: 'application/json', ...REQUEST_HEADERS } });
  // 400: none of these cards exists (in Italian).
  if (response.status === 400) return [];
  if (!response.ok) throw new Error(`YGOPRODeck ${response.status}`);
  return ((await response.json()) as { data?: YgoCard[] }).data ?? [];
}

// --- Loading ----------------------------------------------------------------------------------------

/** Reads the data of some cards of one game from its source, by the id after the colon. */
async function fetchData(game: string, ids: string[]): Promise<Record<string, CardData>> {
  const result: Record<string, CardData> = {};
  if (game === 'magic') {
    for (const card of await scryfallCollection(ids.map((id) => ({ id })))) result[card.id] = magicData(card);
  } else if (game === 'yugioh') {
    const numeric = ids.filter((id) => /^\d+$/.test(id));
    if (!numeric.length) return result;
    const [english, italian] = await Promise.all([ygoCards(numeric, false), ygoCards(numeric, true).catch(() => [])]);
    // A card answers to the ids of all its artworks.
    const has = (card: YgoCard, id: string) => String(card.id) === id || Boolean(card.card_images?.some((image) => String(image.id) === id));
    for (const id of numeric) {
      const card = english.find((item) => has(item, id));
      if (card) result[id] = yugiohData(card, italian.find((item) => has(item, id)), id);
    }
  } else if (game === 'onepiece') {
    for (const id of ids) { const data = await onePieceData(id); if (data) result[id] = data; }
  } else if (game === 'lorcana') {
    const { byId } = await loadLorcana();
    for (const id of ids) { const entry = byId.get(id); if (entry) result[id] = lorcanaData(entry); }
  } else if (game === 'riftbound') {
    const { byId } = await loadRiftbound();
    for (const id of ids) { const card = byId.get(id); if (card) result[id] = riftData(card); }
  } else if (game === 'pokemon') {
    await inBatches(ids, 4, async (id) => { const data = await pokemonData(id); if (data) result[id] = data; });
  }
  return result;
}

type Stored = { data: CardData; updatedAt: number };

async function readStored(db: SQLiteDatabase, keys: string[]): Promise<Map<string, Stored>> {
  const found = new Map<string, Stored>();
  for (let start = 0; start < keys.length; start += 200) {
    const chunk = keys.slice(start, start + 200);
    const rows = await db.getAllAsync<{ id: string; data: string; updated_at: number }>(
      `SELECT id, data, updated_at FROM card_data WHERE id IN (${chunk.map(() => '?').join(',')})`, ...chunk,
    );
    for (const row of rows) found.set(row.id, { data: JSON.parse(row.data) as CardData, updatedAt: row.updated_at });
  }
  return found;
}

/** Data already on the phone, without asking the network. */
export async function storedGameData(db: SQLiteDatabase, cards: Pick<BinderCard, 'game' | 'externalId' | 'source' | 'collectorNumber' | 'name'>[]) {
  const keys = [...new Set(cards.map(dataKeyOf).filter((key): key is string => Boolean(key)))];
  return new Map([...await readStored(db, keys)].map(([key, value]) => [key, value.data]));
}

/**
 * Data of the cards, by dataKeyOf. What is missing or old is asked again; when a source does not
 * answer the copy on the phone is used, and cards without one are simply not in the result.
 */
export async function loadGameData(db: SQLiteDatabase, cards: Pick<BinderCard, 'game' | 'externalId' | 'source' | 'collectorNumber' | 'name'>[]): Promise<Map<string, CardData>> {
  const keys = [...new Set(cards.map(dataKeyOf).filter((key): key is string => Boolean(key)))];
  const stored = await readStored(db, keys);
  const result = new Map([...stored].map(([key, value]) => [key, value.data]));
  const now = Date.now();
  const byGame = new Map<string, string[]>();
  for (const key of keys) {
    const hit = stored.get(key);
    if (hit && now - hit.updatedAt < MAX_AGE) continue;
    const separator = key.indexOf(':');
    const game = key.slice(0, separator);
    byGame.set(game, [...(byGame.get(game) ?? []), key.slice(separator + 1)]);
  }
  const chunks = [...byGame].flatMap(([game, ids]) => {
    const size = game === 'magic' ? 75 : 50;
    return Array.from({ length: Math.ceil(ids.length / size) }, (_, index) => ({ game, ids: ids.slice(index * size, (index + 1) * size) }));
  });
  // Two groups at a time; one that fails does not lose the others.
  await inBatches(chunks, 2, async ({ game, ids }) => {
    const fresh = await fetchData(game, ids);
    for (const [id, data] of Object.entries(fresh)) {
      const key = `${game}:${id}`;
      result.set(key, data);
      await db.runAsync('INSERT INTO card_data (id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at', key, JSON.stringify(data), now);
    }
  });
  return result;
}
