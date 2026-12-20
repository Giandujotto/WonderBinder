import { REQUEST_HEADERS } from '../net';
import { cached, normalizeText, rankByName } from './cache';
import type { CardCatalogProvider, CatalogCard, CatalogPrinting } from './types';

const API_ROOT = 'https://api.scryfall.com';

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
  image_uris?: { normal?: string; small?: string };
  card_faces?: { image_uris?: { normal?: string; small?: string } }[];
  rarity?: string;
  color_identity?: string[];
  finishes?: string[];
  frame_effects?: string[];
  promo_types?: string[];
  prices?: { eur?: string | null; eur_foil?: string | null };
  purchase_uris?: { cardmarket?: string };
};

export type { ScryfallCard };

type SearchPage = { data?: ScryfallCard[]; has_more?: boolean; next_page?: string };

const RARITIES: Record<string, string> = {
  common: 'Comune',
  uncommon: 'Non comune',
  rare: 'Rara',
  mythic: 'Rara mitica',
  special: 'Speciale',
  bonus: 'Bonus',
};

const FINISHES: Record<string, string> = { nonfoil: 'Normale', foil: 'Foil', etched: 'Etched' };

let lastRequestAt = 0;

/** Scryfall asks for 50–100 ms between requests and an identifying User-Agent. */
async function requestJson(url: string, signal?: AbortSignal): Promise<SearchPage | null> {
  const wait = Math.max(0, 100 - (Date.now() - lastRequestAt));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  lastRequestAt = Date.now();
  const headers: Record<string, string> = { Accept: 'application/json', ...REQUEST_HEADERS };
  const response = await fetch(url, { headers, signal });
  if (response.status === 404) return null; // Scryfall answers 404 when a search has no results.
  if (!response.ok) throw new Error(`Scryfall non disponibile (${response.status}).`);
  return response.json() as Promise<SearchPage>;
}

/** Up to 75 cards per request, by id or by set code and collector number. */
export async function scryfallCollection(identifiers: ({ id: string } | { set: string; collector_number: string })[]): Promise<ScryfallCard[]> {
  const found: ScryfallCard[] = [];
  for (let start = 0; start < identifiers.length; start += 75) {
    const wait = Math.max(0, 100 - (Date.now() - lastRequestAt));
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    lastRequestAt = Date.now();
    const response = await fetch(`${API_ROOT}/cards/collection`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...REQUEST_HEADERS },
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

function mapCard(card: ScryfallCard): CatalogCard {
  const image = card.image_uris ?? card.card_faces?.[0]?.image_uris;
  const finishes = (card.finishes ?? []).map((finish) => FINISHES[finish] ?? finish).join('/');
  const special = (card.frame_effects ?? []).some((effect) => ['showcase', 'extendedart', 'borderless', 'etched'].includes(effect))
    ? 'Variante'
    : undefined;
  const finish = [card.lang.toUpperCase(), finishes, special].filter(Boolean).join(' · ');
  const italian = card.lang === 'it' ? card.printed_name ?? undefined : undefined;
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
  };
}

/**
 * One exact printing from the code printed at the bottom of modern cards ("DMU • IT", "0123").
 * Tries the printed language first, then any language of that set and number.
 */
export async function scryfallPrinting(setCode: string, number: string, lang?: string): Promise<CatalogCard | null> {
  const base = `${API_ROOT}/cards/${encodeURIComponent(setCode.toLowerCase())}/${encodeURIComponent(number)}`;
  for (const url of lang ? [`${base}/${lang.toLowerCase()}`, base] : [base]) {
    const card = (await requestJson(url).catch(() => null)) as ScryfallCard | null;
    if (card?.id) return mapCard(card);
  }
  return null;
}

/** Every Scryfall set code (upper case), to check a set code read by the scanner. Kept a week. */
export function scryfallSetCodes(): Promise<string[]> {
  return cached('scryfall:sets:v1', async () => {
    const page = (await requestJson(`${API_ROOT}/sets`)) as unknown as { data?: { code: string }[] } | null;
    return (page?.data ?? []).map((set) => set.code.toUpperCase());
  }, 7 * 24 * 60 * 60 * 1000);
}

/** Scryfall's typo-tolerant lookup of an English card name. */
export async function scryfallFuzzyName(name: string): Promise<CatalogCard | null> {
  const card = (await requestJson(`${API_ROOT}/cards/named?${new URLSearchParams({ fuzzy: name }).toString()}`).catch(() => null)) as ScryfallCard | null;
  return card?.id ? mapCard(card) : null;
}

/** Magic via Scryfall: searches Italian and English names together and merges them per card. */
export const scryfallProvider: CardCatalogProvider = {
  game: 'magic',
  source: 'scryfall',
  label: 'Scryfall',
  searchHint: 'Nome in italiano o inglese, es. Fulmine o Lightning Bolt',
  search(query, signal) {
    const trimmed = query.trim();
    return cached(`scryfall:search:v2:${normalizeText(trimmed)}`, async () => {
      const [italian, english] = await Promise.all([
        requestJson(searchUrl(`lang:it ${trimmed}`, 'cards'), signal),
        requestJson(searchUrl(trimmed, 'cards'), signal),
      ]);
      const byOracle = new Map<string, CatalogCard>();
      for (const card of [...(italian?.data ?? []), ...(english?.data ?? [])]) {
        const mapped = mapCard(card);
        const key = card.oracle_id ?? card.id;
        const existing = byOracle.get(key);
        if (!existing) byOracle.set(key, mapped);
        else if (!existing.nameIt && mapped.nameIt) existing.nameIt = mapped.nameIt;
      }
      return rankByName([...byOracle.values()], trimmed).slice(0, 20);
    });
  },
  async getPrintings(card, signal) {
    // A card reopened from the binder only has its Scryfall id: look up the oracle id first.
    const oracleId = card.printsSearchUrl
      ?? ((await requestJson(`${API_ROOT}/cards/${encodeURIComponent(card.externalId)}`, signal).catch(() => null)) as ScryfallCard | null)?.oracle_id;
    if (!oracleId) return [card];
    return cached(`scryfall:prints:v2:${oracleId}`, async () => {
      const printings: CatalogPrinting[] = [];
      let url: string | undefined = searchUrl(`oracleid:${oracleId} (lang:it or lang:en)`, 'prints');
      while (url && printings.length < 400) {
        const page: SearchPage | null = await requestJson(url, signal);
        printings.push(...(page?.data ?? []).map(mapCard));
        url = page?.has_more ? page.next_page : undefined;
      }
      const nameIt = printings.find((printing) => printing.nameIt)?.nameIt ?? card.nameIt;
      return (printings.length ? printings : [card]).map((printing) => ({ ...printing, nameIt: printing.nameIt ?? nameIt }));
    });
  },
};
