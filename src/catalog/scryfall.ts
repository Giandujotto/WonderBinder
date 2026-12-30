import { cached, cachedKeep, normalizeText, rankByName, MAX_RESULTS } from './cache';
import { scryfallFetch } from './scryfallQueue';
import type { CardCatalogProvider, CatalogCard, CatalogPrinting } from './types';
import { englishTokenQuery, italianTokenName } from './tokenNames';

const API_ROOT = 'https://api.scryfall.com';

type ScryfallImages = { normal?: string; small?: string; large?: string; art_crop?: string };
type ScryfallFace = { name?: string; type_line?: string; mana_cost?: string; oracle_text?: string; printed_text?: string; power?: string; toughness?: string; loyalty?: string };
type ScryfallCard = {
  id: string;
  oracle_id?: string;
  lang: string;
  name: string;
  printed_name?: string;
  printed_type_line?: string;
  type_line?: string;
  set_name?: string;
  set_id?: string;
  set?: string;
  released_at?: string;
  collector_number?: string;
  cardmarket_id?: number;
  frame?: string;
  artist?: string;
  image_uris?: ScryfallImages;
  card_faces?: (ScryfallFace & { image_uris?: ScryfallImages })[];
  cmc?: number;
  mana_cost?: string;
  oracle_text?: string;
  printed_text?: string;
  power?: string;
  toughness?: string;
  loyalty?: string;
  legalities?: Record<string, string>;
  rarity?: string;
  layout?: string;
  color_identity?: string[];
  finishes?: string[];
  frame_effects?: string[];
  promo_types?: string[];
  prices?: { eur?: string | null; eur_foil?: string | null };
  purchase_uris?: { cardmarket?: string };
};

export type { ScryfallCard };

type SearchPage = { data?: ScryfallCard[]; total_cards?: number; has_more?: boolean; next_page?: string };

const RARITIES: Record<string, string> = {
  common: 'Comune',
  uncommon: 'Non comune',
  rare: 'Rara',
  mythic: 'Rara mitica',
  special: 'Speciale',
  bonus: 'Bonus',
};

const FINISHES: Record<string, string> = { nonfoil: 'Normale', foil: 'Foil', etched: 'Etched' };

async function requestJson(url: string, signal?: AbortSignal): Promise<SearchPage | null> {
  const response = await scryfallFetch(url, { signal });
  if (response.status === 404) return null; // Scryfall answers 404 when a search has no results.
  if (!response.ok) throw new Error(`Scryfall non disponibile (${response.status}).`);
  return response.json() as Promise<SearchPage>;
}

/** Up to 75 cards per request, by id, by set code and collector number, or by English name. */
export async function scryfallCollection(identifiers: ({ id: string } | { set: string; collector_number: string } | { name: string })[]): Promise<ScryfallCard[]> {
  const found: ScryfallCard[] = [];
  for (let start = 0; start < identifiers.length; start += 75) {
    const response = await scryfallFetch(`${API_ROOT}/cards/collection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifiers: identifiers.slice(start, start + 75) }),
    });
    if (!response.ok) throw new Error(`Scryfall non disponibile (${response.status}).`);
    found.push(...(((await response.json()) as { data?: ScryfallCard[] }).data ?? []));
  }
  return found;
}

function searchUrl(query: string, unique: 'cards' | 'prints') {
  const params = new URLSearchParams({ q: query, unique, order: 'released', dir: 'desc' });
  return `${API_ROOT}/cards/search?${params.toString()}`;
}

/** Stamped promos look like the set card except for the stamp, which OCR cannot read. */
function promoLabel(types: string[]) {
  if (types.includes('prerelease')) return 'Promo prerelease (data)';
  if (types.includes('promopack')) return 'Promo pack (timbro)';
  if (types.includes('stamped')) return 'Promo (timbro)';
  return undefined;
}

/** Frames without the set code at the bottom, those of the "retro" reprints included. */
const OLD_FRAMES = new Set(['1993', '1997', '2003']);

export function mapCard(card: ScryfallCard): CatalogCard {
  const image = card.image_uris ?? card.card_faces?.[0]?.image_uris;
  const finishes = (card.finishes ?? []).map((finish) => FINISHES[finish] ?? finish).join('/');
  const special = (card.frame_effects ?? []).some((effect) => ['showcase', 'extendedart', 'borderless', 'etched'].includes(effect))
    ? 'Variante'
    : undefined;
  const promo = promoLabel(card.promo_types ?? []);
  const finish = [card.lang.toUpperCase(), finishes, special, promo].filter(Boolean).join(' · ');
  // Tokens, emblems and dungeons exist only in English: their Italian name comes from our own table.
  const extra = /\b(Token|Emblem|Dungeon)\b/.test(card.type_line ?? '') || ['token', 'double_faced_token', 'emblem'].includes(card.layout ?? '');
  const italian = card.lang === 'it' ? card.printed_name ?? undefined : extra ? italianTokenName(card.name) : undefined;
  return {
    game: 'magic',
    externalId: card.id,
    name: italian ?? card.name,
    nameEn: card.name,
    nameIt: italian,
    language: card.lang,
    setName: card.set_name,
    setId: card.set_id,
    setCode: card.set?.toUpperCase(),
    setReleasedAt: card.released_at,
    collectorNumber: card.collector_number,
    imageUrl: image?.normal ?? image?.small,
    thumbnailUrl: image?.small ?? image?.normal,
    rarity: card.rarity ? RARITIES[card.rarity] ?? card.rarity : undefined,
    colors: card.color_identity,
    typeLine: (card.lang === 'it' ? card.printed_type_line : undefined) ?? card.type_line,
    printsSearchUrl: card.oracle_id,
    finishLabel: finish || undefined,
    artist: card.artist,
    oldFrame: OLD_FRAMES.has(card.frame ?? '') || undefined,
  };
}

/**
 * One exact printing from the code printed at the bottom of modern cards ("DMU • IT", "0123").
 * Tries the printed language first, then any language of that set and number.
 */
export async function scryfallPrinting(setCode: string, number: string, lang?: string): Promise<CatalogCard | null> {
  const base = `${API_ROOT}/cards/${encodeURIComponent(setCode.toLowerCase())}/${encodeURIComponent(number)}`;
  for (const url of lang ? [`${base}/${lang.toLowerCase()}`, base] : [base]) {
    const card = (await requestJson(url)) as ScryfallCard | null;
    if (card?.id) return mapCard(card);
  }
  return null;
}

/**
 * Cards with a number printed in a year, for the frames without a set code at the bottom (until 2014, and
 * the "retro" ones of today): they say only copyright year, number and artist. The copyright can be of
 * the year before the release.
 */
export async function scryfallByNumber(number: string, year: number): Promise<{ card: CatalogCard; artist?: string; text?: string }[]> {
  const page = await requestJson(searchUrl(`cn:${number} (year=${year} or year=${year + 1}) (frame:1993 or frame:1997 or frame:2003) (lang:en or lang:it)`, 'prints'));
  return (page?.data ?? []).filter((card) => card.collector_number === number).map((card) => {
    const faces = card.card_faces ?? [card];
    return { card: mapCard(card), artist: card.artist, text: faces.map((face) => face.printed_text ?? face.oracle_text ?? '').join('\n') };
  });
}

export type ScryfallSetMark = { code: string; name: string; icon: string };
/** Code and symbol of every set. */
export function scryfallSetMarks(): Promise<ScryfallSetMark[]> {
  return cachedKeep('scryfall:setMarks:v1', async () => {
    const page = (await requestJson(`${API_ROOT}/sets`)) as unknown as { data?: { code: string; name: string; icon_svg_uri: string }[] } | null;
    if (!page?.data?.length) throw new Error('Scryfall non disponibile.');
    return page.data.map((set) => ({ code: set.code.toUpperCase(), name: set.name, icon: set.icon_svg_uri }));
  }, 7 * 24 * 60 * 60 * 1000);
}

/** Every Scryfall set code (upper case), to check a set code read by the scanner. Kept a week. */
export function scryfallSetCodes(): Promise<string[]> {
  return cached('scryfall:sets:v1', async () => {
    const page = (await requestJson(`${API_ROOT}/sets`)) as unknown as { data?: { code: string }[] } | null;
    return (page?.data ?? []).map((set) => set.code.toUpperCase());
  }, 7 * 24 * 60 * 60 * 1000);
}

/** Scryfall's typo-tolerant name lookup; with a set it also matches printed names ("Ombra dai Mille Volti"). */
export async function scryfallFuzzyName(name: string, setCode?: string): Promise<CatalogCard | null> {
  const params = new URLSearchParams({ fuzzy: name });
  if (setCode) params.set('set', setCode.toLowerCase());
  const card = (await requestJson(`${API_ROOT}/cards/named?${params.toString()}`)) as ScryfallCard | null;
  return card?.id ? mapCard(card) : null;
}

/** Magic via Scryfall: searches Italian and English names together and merges them per card. */
export const scryfallProvider: CardCatalogProvider = {
  game: 'magic',
  source: 'scryfall',
  label: 'Scryfall',
  searchHint: 'Nome in italiano o inglese, es. Fulmine o Lightning Bolt',
  search(query, signal, options) {
    const trimmed = query.trim();
    const extras = options?.extras === true;
    return cached(`scryfall:search:v6:${extras ? 'extras:' : ''}${normalizeText(trimmed)}`, async () => {
      const include = extras ? ' include:extras' : '';
      // Italian token names ("Tesoro", "Guerriero Elfo") become the English ones Scryfall knows.
      const translated = extras ? englishTokenQuery(trimmed) : null;
      const [italian, english, tokens] = await Promise.all([
        requestJson(searchUrl(`lang:it ${trimmed}${include}`, 'cards'), signal),
        requestJson(searchUrl(`${trimmed}${include}`, 'cards'), signal),
        translated ? requestJson(searchUrl(`${translated} include:extras`, 'cards'), signal) : Promise.resolve(null),
      ]);
      // Art cards, tokens and the like exist only in English: look them up by the English names found.
      let related: SearchPage | null = null;
      if (extras) {
        // The closest Italian matches, not the newest: "Fulmine" before "Fulmine Spinato".
        const closest = rankByName((italian?.data ?? []).map((card) => ({ name: card.printed_name ?? card.name, nameEn: card.name })), trimmed);
        const names = [...new Set(closest.map((card) => card.nameEn.split(' // ')[0]))].slice(0, 3);
        if (names.length) {
          const byName = names.map((name) => `"${name.replace(/"/g, '')}"`).join(' or ');
          related = await requestJson(searchUrl(`(${byName}) (layout:art_series or t:token or t:emblem) include:extras`, 'cards'), signal).catch(() => null);
        }
      }
      // More than one page: the card with exactly this name may be on another one.
      const exact = (page: SearchPage | null, lang: string) => (page?.has_more
        ? requestJson(searchUrl(`${lang}!"${trimmed.replace(/"/g, '')}"${include}`, 'cards'), signal).catch(() => null) : null);
      const [exactIt, exactEn] = await Promise.all([exact(italian, 'lang:it '), exact(english, '')]);
      const italianByEnglish = new Map((italian?.data ?? []).map((card) => [card.name, card.printed_name ?? card.name]));
      const byOracle = new Map<string, CatalogCard>();
      for (const card of [...(exactIt?.data ?? []), ...(exactEn?.data ?? []), ...(italian?.data ?? []), ...(tokens?.data ?? []), ...(english?.data ?? []), ...(related?.data ?? [])]) {
        const mapped = mapCard(card);
        if (card.layout === 'art_series') {
          // "Lightning Bolt // Lightning Bolt" is the art card of Fulmine: named so, it sits next to the card.
          const base = card.name.split(' // ')[0];
          const italianName = italianByEnglish.get(base);
          mapped.name = `${italianName ?? base} (carta arte)`;
          mapped.nameIt = italianName ? mapped.name : undefined;
        }
        const key = card.oracle_id ?? card.id;
        const existing = byOracle.get(key);
        if (!existing) byOracle.set(key, mapped);
        else if (!existing.nameIt && mapped.nameIt) existing.nameIt = mapped.nameIt;
      }
      // Each art card right after its card.
      const ranked = rankByName([...byOracle.values()], trimmed);
      const art = ranked.filter((card) => card.name.endsWith(' (carta arte)'));
      const ordered = ranked.filter((card) => !art.includes(card));
      for (const card of art) {
        const base = card.nameEn?.split(' // ')[0];
        const at = ordered.findIndex((other) => other.nameEn === base);
        ordered.splice(at >= 0 ? at + 1 : ordered.length, 0, card);
      }
      return ordered.slice(0, MAX_RESULTS);
    });
  },
  async getPrintings(card, signal) {
    // A card reopened from the binder only has its Scryfall id: look up the oracle id first.
    const oracleId = card.printsSearchUrl
      ?? ((await requestJson(`${API_ROOT}/cards/${encodeURIComponent(card.externalId)}`, signal).catch(() => null)) as ScryfallCard | null)?.oracle_id;
    if (!oracleId) return [card];
    return cached(`scryfall:prints:v4:${oracleId}`, async () => {
      // Basic lands have over 1200 printings: the other pages are asked together, not one after the other.
      const url = searchUrl(`oracleid:${oracleId} (lang:it or lang:en)`, 'prints');
      const first = await requestJson(url, signal);
      const size = first?.data?.length ?? 0;
      const pages = first?.has_more && size ? Math.ceil((first.total_cards ?? 0) / size) : 1;
      const others = await Promise.all(Array.from({ length: pages - 1 }, (_, index) => requestJson(`${url}&page=${index + 2}`, signal)));
      const printings: CatalogPrinting[] = [first, ...others].flatMap((page) => (page?.data ?? []).map(mapCard));
      const nameIt = printings.find((printing) => printing.nameIt)?.nameIt ?? card.nameIt;
      return (printings.length ? printings : [card]).map((printing) => ({ ...printing, nameIt: printing.nameIt ?? nameIt }));
    });
  },
};
