import type { SQLiteDatabase } from 'expo-sqlite';
import type { BinderCard, GameId } from '../db/cards';
import { cachedKeep } from './cache';
import { loadLorcana } from './lorcana';
import { allOnePiecePrintings } from './onepiece';
import { pokemonCardId, pokemonNumberKey, pokemonSets } from './pokemon';
import { loadRiftbound } from './riftbound';
import { scryfallFetch } from './scryfallQueue';
import { ensureYugiohIndex } from './yugiohIndex';

/** A card of a set: its number, the name and a small picture when the source has one. */
export type SetCard = { number: string; name: string; imageUrl?: string };
export type SetProgress = {
  key: string;
  name: string;
  released?: string;
  /** Cards of the numbered set, without secret and special versions; 0 when a set has no end (promos, The List). */
  total: number;
  numbers: Set<string>;
  /** Different numbers owned, within the total. */
  owned: Set<string>;
  /** Different owned cards of the set beyond its numbering. */
  extras: number;
};

const WEEK = 7 * 24 * 60 * 60 * 1000;
const plain = (value: string) => String(Number(value));

// --- Magic -----------------------------------------------------------------------------------------

type ScryfallSet = { code: string; name: string; set_type?: string; released_at?: string; card_count: number; printed_size?: number };

const magicSets = () => cachedKeep('scryfall:setSizes:v2', async () => {
  const response = await scryfallFetch('https://api.scryfall.com/sets');
  if (!response.ok) throw new Error(`Scryfall ${response.status}`);
  const { data } = (await response.json()) as { data: ScryfallSet[] };
  return data.map(({ code, name, set_type, released_at, card_count, printed_size }) => ({ code, name, set_type, released_at, card_count, printed_size }));
}, WEEK);

/** Series that keep growing: there is nothing to complete. */
const isOpenEnded = (set: ScryfallSet) => /^(promo|box|token|memorabilia|minigame)$/.test(set.set_type ?? '') || set.code === 'plst';

const magicSetCards = (code: string) => cachedKeep(`scryfall:setCards:${code}`, async () => {
  const cards: SetCard[] = [];
  let url: string | undefined = `https://api.scryfall.com/cards/search?order=set&unique=prints&q=${encodeURIComponent(`set:${code} include:extras`)}`;
  while (url) {
    const response: Response = await scryfallFetch(url);
    if (!response.ok) throw new Error(`Scryfall ${response.status}`);
    const page = (await response.json()) as { data: { name: string; collector_number: string; image_uris?: { small?: string }; card_faces?: { image_uris?: { small?: string } }[] }[]; has_more: boolean; next_page?: string };
    for (const card of page.data) cards.push({ number: card.collector_number, name: card.name, imageUrl: card.image_uris?.small ?? card.card_faces?.[0]?.image_uris?.small });
    url = page.has_more ? page.next_page : undefined;
  }
  return cards;
}, WEEK);

// --- Which set and number a saved card has ------------------------------------------------------------

/** Yu-Gi-Oh! "RA01-IT043" → set "RA01", number "43"; old "LOB-I000" and "MRD-060" too. */
export function yugiohNumber(code: string | null | undefined): { set: string; number: string } | null {
  const match = (code ?? '').toUpperCase().match(/^([A-Z0-9]+)-([A-Z]*?)([A-Z]?\d+)$/);
  if (!match) return null;
  // The language letters go, those of a numbering of its own ("ENS12") stay.
  const [, set, letters, digits] = match;
  const rest = `${letters}${digits}`.replace(/^(IT|EN|FR|DE|SP|PT|AE|[IEFGSP](?=\d))/, '');
  return { set, number: rest.replace(/^([A-Z]*)0+(?=\d)/, '$1') };
}

/** The set of a card by a key of its own, or null when unknown (cards typed by hand). */
export function setOf(card: Pick<BinderCard, 'game' | 'externalId' | 'setName' | 'collectorNumber'>): { key: string; number: string } | null {
  const number = card.collectorNumber ?? '';
  switch (card.game) {
    case 'magic': return card.setName && number ? { key: card.setName, number } : null;
    case 'yugioh': { const code = yugiohNumber(number); return code ? { key: code.set, number: code.number } : null; }
    case 'onepiece': { const match = number.toUpperCase().match(/^([A-Z]+\d*)-(\d+)$/); return match ? { key: match[1], number: plain(match[2]) } : null; }
    case 'pokemon': {
      const id = card.externalId ? pokemonCardId(card.externalId) : '';
      const at = id.lastIndexOf('-');
      return at > 0 ? { key: id.slice(0, at), number: pokemonNumberKey(id.slice(at + 1)) } : null;
    }
    // The catalogs of these two tell the set from the id.
    default: return card.externalId ? { key: '', number: card.externalId } : null;
  }
}

type SetInfo = {
  key: string; name: string; released?: string; numbers: string[]; cards?: SetCard[];
  /** Special versions with a number of their own → the number of the ordinary card. */
  sameAs?: Map<string, string>;
};
const range = (total: number) => Array.from({ length: total }, (_, index) => String(index + 1));

const yugiohSetCards = async (db: SQLiteDatabase, set: string): Promise<{ name: string; released?: string; cards: SetCard[] }> => {
  const rows = await db.getAllAsync<{ set_number: string; set_name: string; released: string | null; id: string; name_en: string; name_it: string | null }>(
    `SELECT p.set_number, p.set_name, p.released, c.id, c.name_en, c.name_it FROM ygo_prints p JOIN ygo_cards c ON c.id = p.card_id
     WHERE p.set_number >= ? AND p.set_number < ? ORDER BY p.language = 'it' DESC, p.set_number`,
    `${set}-`, `${set}.`,
  );
  const cards = new Map<string, SetCard>();
  for (const row of rows) {
    const number = yugiohNumber(row.set_number)?.number;
    if (number && !cards.has(number)) {
      cards.set(number, { number, name: row.name_it ?? row.name_en, imageUrl: /^\d+$/.test(row.id) ? `https://images.ygoprodeck.com/images/cards_small/${row.id}.jpg` : undefined });
    }
  }
  return { name: rows[0]?.set_name ?? set, released: rows[0]?.released ?? undefined, cards: [...cards.values()] };
};

/** The numbered cards of the wanted sets. Sets a source does not know are left out. */
async function loadSets(db: SQLiteDatabase, game: GameId, keys: string[]): Promise<SetInfo[]> {
  if (game === 'magic') {
    const sets = await magicSets();
    const found: SetInfo[] = [];
    // One at a time: Scryfall limits the requests per second.
    for (const key of keys) {
      const set = sets.find((item) => item.name === key);
      if (!set) continue;
      const info = { key, name: set.name, released: set.released_at };
      if (isOpenEnded(set)) { found.push({ ...info, numbers: [] }); continue; }
      if (set.printed_size) { found.push({ ...info, numbers: range(set.printed_size) }); continue; }
      // Without a printed size the special versions are told by their name: the first number is the card.
      const cards = await magicSetCards(set.code).catch(() => []);
      const first = new Map<string, string>();
      const sameAs = new Map<string, string>();
      for (const card of cards) {
        if (!first.has(card.name)) first.set(card.name, card.number);
        sameAs.set(card.number, first.get(card.name) ?? card.number);
      }
      found.push({ ...info, numbers: [...first.values()], sameAs });
    }
    return found;
  }
  if (game === 'pokemon') {
    const sets = await pokemonSets();
    return keys.flatMap((key) => {
      const set = sets.find((item) => item.id === key);
      if (!set) return [];
      const prefix = set.prefixes.find((value) => /^(TG|GG|SV|RC|SWSH|SM|XY|BW|HGSS|DP)$/.test(value) && /(tg|gg|p)$|^sma$/.test(key)) ?? '';
      return [{ key, name: set.name, released: set.released, numbers: range(set.official).map((number) => `${prefix}${number}`) }];
    });
  }
  if (game === 'yugioh') {
    await ensureYugiohIndex(db);
    return (await Promise.all(keys.map(async (key) => ({ key, ...await yugiohSetCards(db, key) }))))
      .filter((set) => set.cards.length).map((set) => ({ ...set, numbers: set.cards.map((card) => card.number) }));
  }
  if (game === 'onepiece') {
    const wanted = new Set(keys);
    const sets = new Map<string, SetInfo & { cards: SetCard[] }>();
    for (const printing of await allOnePiecePrintings()) {
      const code = setOf({ game, externalId: null, setName: null, collectorNumber: printing.collectorNumber ?? null });
      if (!code || !wanted.has(code.key)) continue;
      const set = sets.get(code.key) ?? { key: code.key, name: code.key === 'P' ? 'Promo' : `${code.key} · ${printing.setName ?? ''}`, numbers: [], cards: [] };
      if (!set.numbers.includes(code.number)) {
        set.numbers.push(code.number);
        set.cards.push({ number: code.number, name: printing.nameEn ?? printing.name, imageUrl: printing.thumbnailUrl ?? printing.imageUrl });
      }
      sets.set(code.key, set);
    }
    return [...sets.values()];
  }
  return [];
}

/** Lorcana and Riftbound: the catalog on the phone already has every card, by id. */
async function catalogSets(game: 'lorcana' | 'riftbound') {
  const numbered = new Map<string, { set: string; number: string; name: string; imageUrl?: string; setName: string; released?: string; inSet: boolean }>();
  if (game === 'lorcana') {
    for (const [id, entry] of (await loadLorcana()).byId) {
      const [number, total] = entry.card.fullIdentifier.split(/[/\s]/);
      const inSet = /^\d+[a-z]?$/.test(number) && /^\d+$/.test(total ?? '') && parseInt(number, 10) <= Number(total);
      numbered.set(id, { set: entry.set.code, number: String(parseInt(number, 10)), name: entry.it?.fullName ?? entry.card.fullName, imageUrl: entry.it?.images?.thumbnail ?? entry.card.images?.thumbnail, setName: entry.set.name, released: entry.set.released, inSet });
    }
  } else {
    for (const [id, card] of (await loadRiftbound()).byId) {
      const inSet = !/^(OPP|PR|JDG)$/.test(card.set) && /^\d+$/.test(card.number) && card.label === 'Normale' && (!card.total || Number(card.number) <= Number(card.total));
      numbered.set(id, { set: card.set, number: plain(card.number.replace(/\D/g, '') || '0'), name: card.name, imageUrl: card.image, setName: card.setName, released: card.released, inSet });
    }
  }
  return numbered;
}

const catalogId = (game: GameId, externalId: string) => (game === 'lorcana' ? externalId.replace(/@it$/, '') : externalId);

/** How much of each set the binder holds, for the sets with at least one card. */
export async function loadSetProgress(db: SQLiteDatabase, game: GameId, cards: BinderCard[]): Promise<SetProgress[]> {
  const progress = new Map<string, SetProgress>();
  if (game === 'lorcana' || game === 'riftbound') {
    const catalog = await catalogSets(game);
    const beyond = new Map<string, Set<string>>();
    for (const card of cards) {
      const entry = card.externalId ? catalog.get(catalogId(game, card.externalId)) : undefined;
      if (!entry) continue;
      const set = progress.get(entry.set) ?? { key: entry.set, name: entry.setName, released: entry.released, total: 0, numbers: new Set<string>(), owned: new Set<string>(), extras: 0 };
      if (entry.inSet) set.owned.add(entry.number);
      else beyond.set(entry.set, (beyond.get(entry.set) ?? new Set()).add(catalogId(game, card.externalId as string)));
      progress.set(entry.set, set);
    }
    const totals = new Map<string, Set<string>>();
    for (const entry of catalog.values()) if (entry.inSet && progress.has(entry.set)) totals.set(entry.set, (totals.get(entry.set) ?? new Set()).add(entry.number));
    for (const set of progress.values()) { set.numbers = totals.get(set.key) ?? new Set(); set.total = set.numbers.size; set.extras = beyond.get(set.key)?.size ?? 0; }
  } else {
    const held = new Map<string, Set<string>>();
    for (const card of cards) {
      const place = setOf(card);
      if (place) held.set(place.key, (held.get(place.key) ?? new Set()).add(place.number));
    }
    for (const set of await loadSets(db, game, [...held.keys()])) {
      const numbers = new Set(set.numbers);
      const mine = [...new Set([...held.get(set.key) ?? []].map((number) => set.sameAs?.get(number) ?? number))];
      const owned = new Set(mine.filter((number) => numbers.has(number)));
      progress.set(set.key, { key: set.key, name: set.name, released: set.released, total: numbers.size, numbers, owned, extras: mine.length - owned.size });
    }
  }
  return [...progress.values()].sort((a, b) => (b.total ? b.owned.size / b.total : 0) - (a.total ? a.owned.size / a.total : 0) || a.name.localeCompare(b.name));
}

const byNumber = (a: SetCard, b: SetCard) => a.number.localeCompare(b.number, 'it', { numeric: true });

/** The numbered cards of a set that are not in the binder. */
export async function loadMissingCards(db: SQLiteDatabase, game: GameId, set: SetProgress): Promise<SetCard[]> {
  let cards: SetCard[];
  if (!set.total) return [];
  if (game === 'lorcana' || game === 'riftbound') {
    const found = new Map<string, SetCard>();
    for (const entry of (await catalogSets(game)).values()) if (entry.set === set.key && entry.inSet && !found.has(entry.number)) found.set(entry.number, entry);
    cards = [...found.values()].map(({ number, name, imageUrl }) => ({ number, name, imageUrl }));
  } else if (game === 'magic') {
    const code = (await magicSets()).find((item) => item.name === set.key)?.code;
    cards = code ? await magicSetCards(code) : [];
  } else if (game === 'pokemon') {
    cards = await cachedKeep(`tcgdex:setCards:${set.key}`, async () => {
      const read = async (language: string) => {
        const response = await fetch(`https://api.tcgdex.net/v2/${language}/sets/${encodeURIComponent(set.key)}`);
        return response.ok ? ((await response.json()) as { cards?: { localId: string; name: string; image?: string }[] }).cards ?? [] : [];
      };
      const [italian, english] = await Promise.all([read('it'), read('en')]);
      if (!italian.length && !english.length) throw new Error('TCGdex non risponde');
      const names = new Map([...english, ...italian].map((card) => [pokemonNumberKey(card.localId), card]));
      return [...names].map(([number, card]) => ({ number, name: card.name, imageUrl: card.image ? `${card.image}/low.webp` : undefined }));
    }, WEEK);
  } else {
    cards = (await loadSets(db, game, [set.key]))[0]?.cards ?? [];
  }
  return cards.filter((card) => set.numbers.has(card.number) && !set.owned.has(card.number)).sort(byNumber);
}
