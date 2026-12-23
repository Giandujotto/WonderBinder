import type { SQLiteDatabase } from 'expo-sqlite';
import { dataKeyOf, identityOf, type CardData } from '../catalog/cardData';
import { listCards, type BinderCard, type GameId } from '../db/cards';
import { listGroupContents, listGroups, listSections, MAIN_SECTION, type CardGroup, type GroupSection } from '../db/groups';
import { usedElsewhere } from './import';
import { allocateOwned, ownedByIdentity } from './owned';
import { roleOf, type DeckCard, type Role } from './rules';

/** One card of one section of a deck, with the copies owned (any printing). */
export type DeckRow = { key: string; card: BinderCard; sectionId: number; role: Role; copies: number; owned: number };

/** Copies owned of each row of a collection; maybe lists come last, they do not take copies from the deck. */
export function deckRows(cards: BinderCard[], contents: ReadonlyMap<number, ReadonlyMap<number, number>> | undefined, sections: GroupSection[]): DeckRow[] {
  const byId = new Map(cards.map((card) => [card.id, card]));
  const names = new Map(sections.map((section) => [section.id, section.name]));
  const rows = [...contents ?? []].flatMap(([sectionId, list]) => [...list].flatMap(([cardId, copies]) => {
    const card = byId.get(cardId);
    if (!card) return [];
    return [{ key: `${cardId}@${sectionId}`, card, sectionId, copies, role: sectionId === MAIN_SECTION ? 'main' as Role : roleOf(names.get(sectionId)) }];
  })).sort((a, b) => Number(a.role === 'maybe') - Number(b.role === 'maybe'));
  const owned = allocateOwned(
    rows.map((row) => ({ key: row.key, identity: identityOf(row.card), copies: row.copies, ownPrinting: row.card.quantity })),
    ownedByIdentity(cards.map((card) => ({ identity: identityOf(card), quantity: card.quantity }))),
  );
  return rows.map((row) => ({ ...row, owned: owned.get(row.key) ?? 0 }));
}

export type LoadedDeck = {
  group: CardGroup;
  rows: DeckRow[];
  /** Cards of this deck with not enough copies once those of the other decks are taken out. */
  shared: { name: string; needed: number; owned: number; uses: { name: string; copies: number }[] }[];
};

export async function loadDeck(db: SQLiteDatabase, game: GameId, groupId: number): Promise<LoadedDeck | null> {
  const [cards, groups, sections, contents] = await Promise.all([listCards(db, game, true), listGroups(db, game), listSections(db, game), listGroupContents(db, game)]);
  const group = groups.find((item) => item.id === groupId);
  if (!group) return null;
  const rows = deckRows(cards, contents.get(groupId), sections.filter((section) => section.groupId === groupId));
  const maybe = new Set(sections.filter((section) => roleOf(section.name) === 'maybe').map((section) => section.id));
  const elsewhere = usedElsewhere(cards, groups, contents, groupId, (id) => maybe.has(id));
  const owned = ownedByIdentity(cards.map((card) => ({ identity: identityOf(card), quantity: card.quantity })));
  const needed = new Map<string, { name: string; copies: number }>();
  for (const row of rows) {
    if (row.role === 'maybe') continue;
    const id = identityOf(row.card);
    needed.set(id, { name: row.card.name, copies: (needed.get(id)?.copies ?? 0) + row.copies });
  }
  const shared = [...needed].flatMap(([id, { name, copies }]) => {
    const uses = elsewhere.get(id);
    const have = owned.get(id) ?? 0;
    // Copies simply not owned are in the shopping list already.
    if (!uses || have === 0) return [];
    return copies + uses.reduce((sum, use) => sum + use.copies, 0) > have ? [{ name, needed: copies, owned: have, uses }] : [];
  });
  return { group, rows, shared };
}

export function toDeckCards(rows: DeckRow[], data: ReadonlyMap<string, CardData>): DeckCard[] {
  return rows.map((row) => {
    const key = dataKeyOf(row.card);
    return { id: row.card.id, name: row.card.name, identity: identityOf(row.card), typeLine: row.card.typeLine, copies: row.copies, role: row.role, data: key ? data.get(key) : undefined };
  });
}
