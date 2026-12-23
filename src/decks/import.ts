import type { SQLiteDatabase } from 'expo-sqlite';
import { inBatches, normalizeText } from '../catalog/cache';
import { identityFor, identityOf } from '../catalog/cardData';
import { catalogFields } from '../catalog/save';
import { pokemonInSet, pokemonSets } from '../catalog/pokemon';
import { mapCard, scryfallCollection } from '../catalog/scryfall';
import type { CardCatalogProvider, CatalogCard } from '../catalog/types';
import { ygoCards } from '../catalog/gameData';
import { ensureYugiohIndex, findYugiohIdsByName, getYugiohIndexCard } from '../catalog/yugiohIndex';
import { addWantedCard, listCards, type BinderCard, type GameId } from '../db/cards';
import { createSection, listSections, MAIN_SECTION, setGroupQuantity } from '../db/groups';
import type { ListLine } from './list';
import { roleOf, type Role } from './rules';

const passcodeOf = (card: BinderCard) => (card.game === 'yugioh' ? card.externalId?.split(':')[0] : undefined);
const codeKey = (value: string | null | undefined) => (value ?? '').toUpperCase().split('/')[0].replace(/[\s-]+0*/g, '-');

/** The rows of the binder a line can mean, owned ones first. */
export function rowsFor(line: ListLine, cards: BinderCard[]): BinderCard[] {
  const name = normalizeText(line.name);
  const rows = cards.filter((card) => {
    if (line.passcode) return passcodeOf(card) === line.passcode;
    if (line.code && card.game !== 'pokemon') return codeKey(card.collectorNumber) === codeKey(line.code);
    if (card.game === 'pokemon') return [card.name, card.nameEn, card.nameIt].some((value) => value && identityFor('pokemon', value) === identityFor('pokemon', line.name ?? ''));
    return [card.name, card.nameEn, card.nameIt].some((value) => {
      const own = normalizeText(value);
      // Two-faced cards are often listed by the front alone.
      return own === name || own.split(' // ')[0] === name;
    });
  });
  return rows.sort((a, b) => b.quantity - a.quantity);
}

/** Looks the cards of the lines up in the catalog. Lines not found are missing from the result; `offline` when a source did not answer. */
async function findInCatalog(db: SQLiteDatabase, game: GameId, lines: ListLine[], provider: CardCatalogProvider): Promise<{ found: Map<ListLine, CatalogCard>; offline: boolean }> {
  const found = new Map<ListLine, CatalogCard>();
  let offline = false;
  if (game === 'magic') {
    const front = (line: ListLine) => (line.name ?? '').split(/\s*\/\/?\s*/)[0];
    const cards = await scryfallCollection(lines.map((line) => ({ name: front(line) }))).catch(() => { offline = true; return []; });
    for (const line of lines) {
      const card = cards.find((item) => normalizeText(item.name.split(' // ')[0]) === normalizeText(front(line)) || normalizeText(item.name) === normalizeText(line.name));
      if (card) found.set(line, mapCard(card));
    }
  }
  if (lines.some((line) => line.passcode)) await ensureYugiohIndex(db);
  const lookUp = async (line: ListLine) => {
    if (line.passcode) {
      // Alternate artworks have a passcode of their own, which only the source knows.
      const card = await getYugiohIndexCard(db, line.passcode)
        ?? await ygoCards([line.passcode], false).then(async ([other]) => (other ? await getYugiohIndexCard(db, (await findYugiohIdsByName(db, other.name))[0] ?? String(other.id)) ?? { id: String(other.id), nameEn: other.name, nameIt: null, typeLine: other.type ?? null } : null));
      if (card) found.set(line, { game, externalId: card.id, name: card.nameIt ?? card.nameEn, nameEn: card.nameEn, nameIt: card.nameIt ?? undefined, typeLine: card.typeLine ?? undefined, imageUrl: `https://images.ygoprodeck.com/images/cards/${card.id}.jpg` });
      return;
    }
    if (game === 'pokemon' && line.code) {
      // "MEW 4": the exact printing, unless the list uses a code this catalog does not know.
      const [setCode, number] = [line.code.slice(0, line.code.lastIndexOf(' ')), line.code.slice(line.code.lastIndexOf(' ') + 1)];
      for (const set of (await pokemonSets()).filter((item) => item.code === setCode)) {
        const match = await pokemonInSet(set, number, 'it');
        if (match) { found.set(line, match.card); return; }
      }
    }
    const query = line.code && game !== 'pokemon' ? line.code : line.name;
    if (!query) return;
    const results = await provider.search(query);
    const name = normalizeText(line.name);
    const match = line.code && game !== 'pokemon'
      ? results.find((card) => codeKey(card.collectorNumber) === codeKey(line.code))
      : results.find((card) => [card.name, card.nameEn, card.nameIt].some((value) => value && (game === 'pokemon' ? identityFor(game, value) === identityFor(game, line.name ?? '') : normalizeText(value) === name)));
    if (match) found.set(line, match);
  };
  await inBatches(lines.filter((line) => !found.has(line)), 3, (line) => lookUp(line).catch(() => { offline = true; }));
  return { found, offline };
}

const SECTION_NAMES: Partial<Record<Role, string>> = { commander: 'Comandante', side: 'Side', extra: 'Extra Deck', maybe: 'Maybe list' };

export type ImportResult = { copies: number; notFound: string[]; offline: boolean };

/**
 * Puts a list into a collection: cards of the binder first, the others as cards still to get.
 * Sections are made when the list has them; a card already there takes the copies of the list.
 */
export async function importDeckList(db: SQLiteDatabase, game: GameId, groupId: number, lines: ListLine[], provider: CardCatalogProvider): Promise<ImportResult> {
  const cards = await listCards(db, game, true);
  const known = new Map(lines.map((line) => [line, rowsFor(line, cards)]));
  const missing = lines.filter((line) => !known.get(line)?.length);
  const { found: catalog, offline } = missing.length ? await findInCatalog(db, game, missing, provider) : { found: new Map<ListLine, CatalogCard>(), offline: false };
  const sections = new Map((await listSections(db, game)).filter((section) => section.groupId === groupId).map((section) => [roleOf(section.name), section.id]));
  const notFound: string[] = [];
  /** Copies by section and card: two lines can end on the same card. */
  const wanted = new Map<string, { sectionId: number; cardId: number; copies: number }>();
  /** Owned copies not yet given to a line. */
  const left = new Map(cards.map((card) => [card.id, card.quantity]));
  let copies = 0;
  for (const line of lines) {
    let rows = known.get(line) ?? [];
    if (!rows.length) {
      const card = catalog.get(line);
      if (!card) { notFound.push(line.text); continue; }
      const id = await addWantedCard(db, {
        ...catalogFields(game, provider, card), quantity: 0, condition: 'Near Mint', foil: false, purchasePrice: null, marketValue: null, imageUri: card.imageUrl ?? null,
      });
      rows = [{ id, quantity: 0 } as BinderCard];
    }
    let sectionId = MAIN_SECTION;
    const name = SECTION_NAMES[line.role];
    if (name) {
      sectionId = sections.get(line.role) ?? await createSection(db, groupId, name);
      sections.set(line.role, sectionId);
    }
    const put = (cardId: number, count: number) => {
      const key = `${sectionId}:${cardId}`;
      wanted.set(key, { sectionId, cardId, copies: (wanted.get(key)?.copies ?? 0) + count });
    };
    let rest = line.copies;
    copies += rest;
    // Every owned printing gives what it has; what is missing stays on the first.
    for (const row of rows) {
      const given = Math.min(rest, left.get(row.id) ?? 0);
      if (!given) continue;
      left.set(row.id, (left.get(row.id) ?? 0) - given);
      put(row.id, given);
      rest -= given;
    }
    if (rest) put(rows[0].id, rest);
  }
  for (const { sectionId, cardId, copies: count } of wanted.values()) await setGroupQuantity(db, groupId, cardId, count, sectionId);
  return { copies, notFound, offline };
}

/** Copies of each card (any printing) used by the other decks of a game: identity → deck names and copies. */
export function usedElsewhere(
  cards: BinderCard[],
  groups: { id: number; name: string; format: string | null }[],
  contents: ReadonlyMap<number, ReadonlyMap<number, ReadonlyMap<number, number>>>,
  exceptId: number,
  isMaybe: (sectionId: number) => boolean,
): Map<string, { name: string; copies: number }[]> {
  const byId = new Map(cards.map((card) => [card.id, card]));
  const result = new Map<string, { name: string; copies: number }[]>();
  for (const group of groups) {
    if (group.id === exceptId || !group.format) continue;
    for (const [sectionId, list] of contents.get(group.id) ?? []) {
      if (isMaybe(sectionId)) continue;
      for (const [cardId, copies] of list) {
        const card = byId.get(cardId);
        if (!card) continue;
        const uses = result.get(identityOf(card)) ?? [];
        const same = uses.find((use) => use.name === group.name);
        if (same) same.copies += copies;
        else uses.push({ name: group.name, copies });
        result.set(identityOf(card), uses);
      }
    }
  }
  return result;
}
