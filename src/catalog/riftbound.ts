import { cachedKeep, inBatches, normalizeText, rankByName } from './cache';
import { identityFor, type CardData } from './cardData';
import type { CardCatalogProvider, CatalogCard, CatalogPrinting } from './types';

/** Riftcodex: free, keyless Riftbound card API (https://riftcodex.com). Cards are in English: no Italian edition exists. */
const ROOT = 'https://api.riftcodex.com';
const DAY = 24 * 60 * 60 * 1000;
const PAGE = 100;

export type RiftSourceCard = {
  name: string; riftbound_id: string; collector_number: number;
  attributes?: { energy?: number | null; might?: number | null; power?: number | null };
  classification: { type: string; supertype?: string | null; rarity?: string; domain?: string[] };
  text?: { plain?: string | null };
  set: { set_id: string; label: string };
  media?: { image_url?: string };
  tags?: string[];
  metadata?: { clean_name?: string | null; alternate_art?: boolean; overnumbered?: boolean; signature?: boolean };
};
export type RiftCard = {
  id: string; name: string; label: string; number: string; code: string; total: string;
  set: string; setName: string; released?: string;
  type: string; supertype?: string; rarity?: string; domains: string[]; tags: string[];
  energy?: number; might?: number; power?: number; text?: string; image?: string;
};
type RiftSet = { set_id: string; name: string; published_on?: string; cardmarket_id?: string | string[] | null };

/** Version words at the end of a name: "Vi - Piltover Enforcer (Signature)". */
const VERSION_LABELS: Record<string, string> = { 'Alternate Art': 'Arte alternativa', Overnumbered: 'Fuori numerazione', Signature: 'Firmata' };

/** "ogn-066a-298" → number "066a", total "298"; "ven-r03" → number "R03" without a total. */
export function readRiftId(id: string) {
  const [set, number = '', total = ''] = id.toLowerCase().split('-');
  return { set: set.toUpperCase(), number: /^[a-z]/.test(number) ? number.toUpperCase() : number, total };
}

/** "Shen - Scourge of Shadows" and "Shen, Scourge of Shadows" are the same card, written in two ways. */
export const riftName = (name: string) => name.replace(/\s+\([^()]*\)$/, '').replace(/^([^,]+?) - /, '$1, ').trim();

/** The catalog without repeated records: some sets list each card twice, once unfinished. */
export function buildRiftCards(source: RiftSourceCard[], sets: RiftSet[]): RiftCard[] {
  const released = new Map(sets.map((set) => [set.set_id, set.published_on?.slice(0, 10)]));
  const cards = new Map<string, RiftCard>();
  // Finished records first.
  for (const item of [...source].sort((a, b) => Number(!a.metadata?.clean_name) - Number(!b.metadata?.clean_name))) {
    const { number, total } = readRiftId(item.riftbound_id);
    const tag = item.name.match(/\(([^()]*)\)$/)?.[1];
    const label = tag ? VERSION_LABELS[tag] ?? tag
      : /\*$/.test(number) ? 'Firmata' : /\d[a-z]$/.test(number) ? 'Arte alternativa' : item.metadata?.overnumbered ? 'Fuori numerazione' : 'Normale';
    const promo = tag && !VERSION_LABELS[tag] ? `:${normalizeText(tag).replace(/[^a-z0-9]+/g, '-')}` : '';
    const id = `${item.riftbound_id.toLowerCase()}${promo}`;
    if (cards.has(id)) continue;
    const text = item.text?.plain?.replace(/:rb_(?:energy_)?(\w+):/g, (_, word: string) => `[${word.replace(/^rune_/, '').replace(/_/g, ' ')}]`).trim();
    cards.set(id, {
      id, label, number, total,
      code: item.riftbound_id.toUpperCase(),
      name: riftName(item.name),
      set: item.set.set_id,
      setName: item.set.label,
      released: released.get(item.set.set_id),
      type: item.classification.type,
      supertype: item.classification.supertype ?? undefined,
      rarity: item.classification.rarity,
      domains: item.classification.domain ?? [],
      tags: item.tags ?? [],
      energy: item.attributes?.energy ?? undefined,
      might: item.attributes?.might ?? undefined,
      power: item.attributes?.power ?? undefined,
      text: text || undefined,
      image: item.media?.image_url,
    });
  }
  return [...cards.values()];
}

async function requestJson<T>(path: string): Promise<T> {
  const response = await fetch(`${ROOT}${path}`, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Riftcodex non disponibile (${response.status}).`);
  return response.json() as Promise<T>;
}

type Catalog = { all: RiftCard[]; byId: Map<string, RiftCard>; byName: Map<string, RiftCard[]>; sets: RiftSet[] };
let catalogPromise: Promise<Catalog> | undefined;
export function loadRiftbound(): Promise<Catalog> {
  catalogPromise ??= (async () => {
    const { cards, sets } = await cachedKeep('riftbound:v1', async () => {
      const [first, setPage] = await Promise.all([
        requestJson<{ items: RiftSourceCard[]; pages: number }>(`/cards?size=${PAGE}&page=1`),
        requestJson<{ items: RiftSet[] }>('/sets'),
      ]);
      const pages: RiftSourceCard[][] = [first.items];
      let failed = false;
      await inBatches(Array.from({ length: Math.max(0, first.pages - 1) }, (_, index) => index + 2), 5, async (page) => {
        try {
          pages[page - 1] = (await requestJson<{ items: RiftSourceCard[] }>(`/cards?size=${PAGE}&page=${page}`)).items;
        } catch {
          failed = true;
        }
      });
      // An incomplete list would hide cards for days.
      if (failed) throw new Error('Riftcodex non disponibile.');
      return { cards: buildRiftCards(pages.flat(), setPage.items), sets: setPage.items };
    }, 3 * DAY, true);
    const catalog: Catalog = { all: cards, byId: new Map(), byName: new Map(), sets };
    for (const card of cards) {
      catalog.byId.set(card.id, card);
      const key = normalizeText(card.name);
      catalog.byName.set(key, [...(catalog.byName.get(key) ?? []), card]);
    }
    return catalog;
  })().catch((error: unknown) => {
    catalogPromise = undefined;
    throw error;
  });
  return catalogPromise;
}

const numberLabel = (card: RiftCard) => `${card.set}-${card.number.toUpperCase()}${card.total ? `/${card.total}` : ''}`;

export function riftPrinting(card: RiftCard): CatalogPrinting {
  return {
    game: 'riftbound',
    externalId: card.id,
    name: card.label === 'Normale' ? card.name : `${card.name} (${card.label})`,
    nameEn: card.name,
    language: 'en',
    setName: card.setName,
    setId: card.set,
    setCode: card.set,
    setReleasedAt: card.released,
    collectorNumber: numberLabel(card),
    collectorNumberLabel: numberLabel(card),
    imageUrl: card.image,
    thumbnailUrl: card.image ? `${card.image}${card.image.includes('?') ? '&' : '?'}w=240` : undefined,
    rarity: card.rarity,
    colors: card.domains,
    typeLine: [card.supertype === 'Champion' ? 'Champion' : card.type, card.tags.join('/')].filter(Boolean).join(' · '),
    finishLabel: card.label,
  };
}

/** The versions behind a printed code. `mark` is what follows the number: "a" for alternate art, "*" for signed. */
export async function riftByCode(set: string, number: string, mark: string, total: string): Promise<{ printing: CatalogPrinting; alike: number } | null> {
  const { all } = await loadRiftbound();
  // Promos reuse the code of the card they reprint: they are listed apart, under their own set.
  const base = Number(number);
  const siblings = all.filter((card) => card.set === set && card.total === total && Number(card.number.replace(/\D/g, '')) === base && /^\d/.test(card.number));
  const exact = siblings.filter((card) => card.number.replace(/\d/g, '') === mark.toLowerCase());
  const found = exact[0] ?? siblings[0];
  return found ? { printing: riftPrinting(found), alike: siblings.length } : null;
}

export async function riftSetCodes(): Promise<string[]> {
  return [...new Set((await loadRiftbound()).all.map((card) => card.set))];
}

/** Printings of the card with this exact name ("Jinx, Rebel"), ordinary version of the latest set first. */
export async function riftByName(name: string): Promise<CatalogPrinting[]> {
  const cards = (await loadRiftbound()).byName.get(normalizeText(riftName(name))) ?? [];
  return [...cards].sort((a, b) => Number(a.label !== 'Normale') - Number(b.label !== 'Normale') || (b.released ?? '').localeCompare(a.released ?? '')).map(riftPrinting);
}

export function riftData(card: RiftCard): CardData {
  const stats: [string, string][] = [];
  if (card.energy !== undefined) stats.push(['Energia', String(card.energy)]);
  if (card.power !== undefined) stats.push(['Potere', String(card.power)]);
  if (card.might !== undefined) stats.push(['Possanza', String(card.might)]);
  return {
    identity: identityFor('riftbound', card.name),
    nameEn: card.name,
    text: card.text,
    textLanguage: 'en',
    kind: [card.type, card.supertype].filter(Boolean).join(' '),
    cost: card.energy,
    stats,
    colors: card.domains.filter((domain) => domain !== 'Colorless'),
    image: card.image,
  };
}

export const riftboundProvider: CardCatalogProvider = {
  game: 'riftbound',
  source: 'riftcodex',
  label: 'Riftcodex',
  searchHint: 'Nome inglese o codice, es. Jinx o OGN-066',
  async search(query, signal): Promise<CatalogCard[]> {
    const wanted = normalizeText(query);
    if (wanted.length < 2) return [];
    const { byName } = await loadRiftbound();
    if (signal?.aborted) return [];
    const words = wanted.split(/[\s,-]+/).filter(Boolean);
    const code = wanted.match(/^([a-z]{2,3})[\s-]*([a-z]{0,2}\d{1,3}[a-z*]?)/);
    const cards: CatalogCard[] = [];
    for (const [name, entries] of byName) {
      const byCode = code ? entries.find((card) => card.set.toLowerCase() === code[1] && card.number.toLowerCase().replace(/^0+/, '') === code[2].replace(/^0+/, '')) : undefined;
      if (!byCode && !words.every((word) => name.includes(word))) continue;
      const shown = byCode ?? [...entries].reverse().find((card) => card.label === 'Normale') ?? entries[0];
      cards.push({ ...riftPrinting(shown), name: byCode ? riftPrinting(shown).name : shown.name });
    }
    return rankByName(cards, query).slice(0, 40);
  },
  resultLimit: () => 40,
  async getPrintings(card) {
    const { byId, byName } = await loadRiftbound();
    const name = byId.get(card.externalId)?.name ?? card.nameEn ?? card.name;
    const printings = (byName.get(normalizeText(riftName(name))) ?? []).map(riftPrinting);
    return printings.length ? printings : [card];
  },
};
