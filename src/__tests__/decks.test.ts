import { describe, expect, it, jest } from '@jest/globals';
import { identityFor, type CardData } from '../catalog/cardData';
import { allocateOwned, ownedByIdentity } from '../decks/owned';
import { deckListText, parseDeckList, ydkText } from '../decks/list';
import { chanceOfOne, checkDeck, deckStats, drawPile, legalityMark, roleOf, shuffled, type DeckCard } from '../decks/rules';
import { dayOf, priceChanges, valueByDay } from '../db/history';

jest.mock('expo-sqlite', () => ({}));
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));

let next = 1;
const data = (kind: string, extra: Partial<CardData> = {}): CardData => ({ identity: '', nameEn: '', kind, ...extra });
const card = (name: string, copies: number, cardData?: CardData, role: DeckCard['role'] = 'main'): DeckCard => ({ id: next++, name, identity: name.toLowerCase(), copies, role, data: cardData });
const texts = (report: { problems: { text: string }[] }) => report.problems.map((problem) => problem.text).join('\n');

describe('sections', () => {
  it('reads what a section is for from its name', () => {
    expect(['Comandante', 'COMANDANTI', 'Commander', 'Side list', 'Sideboard', 'Extra Deck', 'Maybe list', 'Forse', 'Terre', null].map(roleOf))
      .toEqual(['commander', 'commander', 'commander', 'side', 'side', 'extra', 'maybe', 'maybe', 'main', 'main']);
  });
});

describe('Magic', () => {
  const legal = { modern: 'legal', vintage: 'legal', commander: 'legal' } as const;
  const bolt = data('Instant', { legal, colors: ['R'], cost: 1 });
  const mountain = data('Basic Land — Mountain', { legal, colors: ['R'], maxCopies: null });
  it('accepts a legal deck', () => {
    const deck = [...Array.from({ length: 9 }, (_, i) => card(`Spell ${i}`, 4, bolt)), card('Mountain', 24, mountain)];
    expect(checkDeck('magic', 'modern', deck).problems).toEqual([]);
  });
  it('finds size, copies, banned and restricted cards', () => {
    const report = checkDeck('magic', 'vintage', [card('Bolt', 5, bolt), card('Lotus', 2, data('Artifact', { legal: { vintage: 'restricted' } })), card('Ante', 1, data('Sorcery', { legal: { vintage: 'banned' } })), card('Mountain', 10, mountain)]);
    expect(texts(report)).toMatch(/Bolt: 5 copie, massimo 4/);
    expect(texts(report)).toMatch(/Lotus: 2 copie, ristretta a 1/);
    expect(texts(report)).toMatch(/Ante: bandita in Vintage/);
    expect(texts(report)).toMatch(/18 carte|mancano 42/);
  });
  it('counts copies over main and side, whatever the printing', () => {
    const report = checkDeck('magic', 'modern', [card('Bolt', 3, bolt), card('Bolt', 2, bolt, 'side'), card('Mountain', 60, mountain)]);
    expect(texts(report)).toBe('Bolt: 5 copie, massimo 4');
  });
  it('checks Commander', () => {
    const krenko = data('Legendary Creature — Goblin', { legal, colors: ['R'] });
    const ok = [card('Krenko', 1, krenko, 'commander'), card('Mountain', 99, mountain)];
    expect(checkDeck('magic', 'commander', ok).problems).toEqual([]);
    expect(texts(checkDeck('magic', 'commander', [card('Mountain', 100, mountain)]))).toMatch(/Nessun comandante/);
    const bad = [card('Krenko', 1, krenko, 'commander'), card('Mountain', 96, mountain), card('Bolt', 2, bolt), card('Counterspell', 1, data('Instant', { legal, colors: ['U'] }))];
    expect(texts(checkDeck('magic', 'commander', bad))).toMatch(/Bolt: 2 copie, massimo 1/);
    expect(texts(checkDeck('magic', 'commander', bad))).toMatch(/fuori dai colori del comandante: Counterspell/);
    expect(texts(checkDeck('magic', 'commander', [card('Bolt', 1, bolt, 'commander'), card('Mountain', 99, mountain)]))).toMatch(/non può essere comandante/);
  });
  it('respects cards with their own limit, and does not count maybe and tokens', () => {
    const report = checkDeck('magic', 'modern', [card('Rats', 30, data('Creature', { legal, maxCopies: null })), card('Dwarves', 7, data('Creature', { legal, maxCopies: 7 })), card('Mountain', 23, mountain), card('Goblin', 9, data('Token Creature')), card('Idea', 9, bolt, 'maybe')]);
    expect(report.problems).toEqual([]);
    expect(report.counts.main).toBe(60);
  });
  it('says which cards it could not check', () => {
    expect(checkDeck('magic', 'modern', [card('Mountain', 59, mountain), card('Mystery', 1)]).notes.join()).toMatch(/Mystery/);
  });
});

describe('Yu-Gi-Oh!', () => {
  const legal = { tcg: 'legal' } as const;
  const monster = data('effect', { legal, level: 4, attribute: 'DARK' });
  const filler = Array.from({ length: 13 }, (_, i) => card(`M${i}`, 3, monster));
  it('puts extra deck monsters where they belong', () => {
    const report = checkDeck('yugioh', 'tcg', [...filler, card('One', 1, monster), card('Dragon', 2, data('synchro', { legal })), card('Pend', 1, data('xyz_pendulum', { legal })), card('Link', 3, data('link', { legal }), 'extra')]);
    expect(report.problems).toEqual([]);
    expect(report.counts).toMatchObject({ main: 40, extra: 6 });
  });
  it('applies the ban list', () => {
    const report = checkDeck('yugioh', 'tcg', [...filler, card('Pot', 1, data('spell', { legal: { tcg: 'banned' } })), card('Ash', 2, data('effect', { legal: { tcg: 'limited' } })), card('Semi', 3, data('trap', { legal: { tcg: 'semi' } })), card('Four', 4, monster)]);
    expect(texts(report)).toBe('Pot: bandita in TCG\nAsh: 2 copie, limitata a 1\nSemi: 3 copie, semi-limitata a 2\nFour: 4 copie, massimo 3');
  });
  it('marks cards', () => {
    expect(legalityMark(data('', { legal: { tcg: 'banned' } }), 'tcg')).toEqual({ label: 'BANDITA', severe: true });
    expect(legalityMark(data('', { legal: { tcg: 'semi' } }), 'tcg')?.label).toBe('LIM. 2');
    expect(legalityMark(monster, 'tcg')).toBeNull();
    expect(legalityMark(monster, null)).toBeNull();
  });
});

describe('the other games', () => {
  it('One Piece: Leader, fifty cards, colours', () => {
    const leader = card('Zoro', 1, data('Leader', { colors: ['Red'] }));
    const deck = [leader, ...Array.from({ length: 12 }, (_, i) => card(`C${i}`, 4, data('Character', { colors: ['Red'] }))), card('Last', 2, data('Event', { colors: ['Red'] }))];
    expect(checkDeck('onepiece', 'standard', deck).problems).toEqual([]);
    expect(texts(checkDeck('onepiece', 'standard', [...deck.slice(1), card('Nami', 1, data('Character', { colors: ['Blue'] }))]))).toMatch(/Manca il Leader/);
    expect(texts(checkDeck('onepiece', 'standard', [leader, card('Nami', 4, data('Character', { colors: ['Blue'] }))]))).toMatch(/Leader non ha: Nami/);
  });
  it('Pokémon: sixty cards, a Basic, free basic energy', () => {
    const energy = card('Fire Energy', 56, data('Energy Basic', { maxCopies: null }));
    expect(checkDeck('pokemon', 'standard', [energy, card('Pikachu', 4, data('Pokemon Basic'))]).problems).toEqual([]);
    expect(texts(checkDeck('pokemon', 'standard', [energy, card('Raichu', 4, data('Pokemon Stage1'))]))).toMatch(/Pokémon Base/);
  });
  it('Lorcana: two inks', () => {
    const inks = ['Amber', 'Ruby', 'Steel'].map((ink, i) => card(`L${i}`, 4, data('Character', { colors: [ink] })));
    expect(texts(checkDeck('lorcana', 'core', inks))).toMatch(/Inchiostri: 3/);
  });
  it('Riftbound: legend, runes, battlefields', () => {
    const deck = [card('Jinx', 1, data('Legend', { colors: ['Fury'] })), card('Rune', 12, data('Rune Basic', { colors: ['Fury'] })), ...[1, 2, 3].map((i) => card(`B${i}`, 1, data('Battlefield'))), ...Array.from({ length: 13 }, (_, i) => card(`U${i}`, 3, data('Unit', { colors: ['Fury'] }))), card('U', 1, data('Unit Champion', { colors: ['Fury'] }))];
    expect(checkDeck('riftbound', 'constructed', deck).problems).toEqual([]);
    expect(checkDeck('riftbound', 'constructed', deck).counts.main).toBe(40);
  });
  it('never fails on an empty deck', () => {
    for (const game of ['magic', 'yugioh', 'onepiece', 'pokemon', 'lorcana', 'riftbound'] as const) {
      expect(checkDeck(game, 'standard', []).problems.length).toBeGreaterThan(0);
      expect(deckStats(game, []).curve).toEqual([]);
    }
  });
});

describe('statistics and draws', () => {
  it('counts the curve without lands', () => {
    const stats = deckStats('magic', [card('A', 4, data('Instant', { cost: 1, colors: ['R'] })), card('B', 2, data('Creature', { cost: 9, colors: ['R', 'G'] })), card('L', 20, data('Basic Land'))]);
    expect(stats.curve).toEqual([{ label: '1', count: 4 }, ...['2', '3', '4', '5', '6'].map((label) => ({ label, count: 0 })), { label: '7+', count: 2 }]);
    expect(stats.colors).toEqual([{ label: 'Rosso', count: 6 }, { label: 'Verde', count: 2 }]);
    expect(stats.kinds[0]).toEqual({ label: 'Terre', count: 20 });
  });
  it('computes the odds', () => {
    expect(chanceOfOne(40, 3, 5)).toBeCloseTo(0.3376, 3);
    expect(chanceOfOne(60, 4, 7)).toBeCloseTo(0.3995, 3);
    expect(chanceOfOne(5, 5, 1)).toBe(1);
    expect(chanceOfOne(0, 1, 1)).toBe(0);
    expect(chanceOfOne(10, 0, 5)).toBe(0);
  });
  it('shuffles every copy and leaves out what is not drawn', () => {
    const pile = drawPile('yugioh', [card('A', 3, data('effect')), card('X', 1, data('xyz')), card('S', 2, data('spell'), 'side')]);
    expect(shuffled(pile).map((item) => item.name)).toEqual(['A', 'A', 'A']);
  });
});

describe('deck lists', () => {
  it('reads Magic lists of different sites', () => {
    const list = parseDeckList('magic', 'Commander\n1 Krenko, Mob Boss (DDT) 52\n\nDeck\n4 Lightning Bolt (2XM) 117\n4x Fire // Ice\n2 Forest\nSideboard\n2 Smash to Smithereens *F*\nSB: 1 Pyroblast\n1x Sol Ring [C21] #12');
    expect(list.unread).toEqual([]);
    expect(list.lines.map((line) => [line.copies, line.name, line.role])).toEqual([
      [1, 'Krenko, Mob Boss', 'commander'], [4, 'Lightning Bolt', 'main'], [4, 'Fire // Ice', 'main'], [2, 'Forest', 'main'],
      [2, 'Smash to Smithereens', 'side'], [1, 'Pyroblast', 'side'], [1, 'Sol Ring', 'side'],
    ]);
  });
  it('reads ydk files', () => {
    const list = parseDeckList('yugioh', '#created by me\n#main\n46986414\n46986414\n#extra\n01861629\n!side\n14558127\n');
    expect(list.lines.map((line) => [line.copies, line.passcode, line.role])).toEqual([[2, '46986414', 'main'], [1, '1861629', 'extra'], [1, '14558127', 'side']]);
  });
  it('reads names that start with a number', () => {
    expect(parseDeckList('yugioh', '3 7 Colored Fish\n2x "A" Cell Breeding Device').lines.map((line) => [line.copies, line.name])).toEqual([[3, '7 Colored Fish'], [2, '"A" Cell Breeding Device']]);
  });
  it('reads One Piece, Riftbound and Pokémon codes', () => {
    expect(parseDeckList('onepiece', '1xOP01-001\n4xOP01-024\n4 Nami OP01-016').lines.map((line) => [line.copies, line.code])).toEqual([[1, 'OP01-001'], [4, 'OP01-024'], [4, 'OP01-016']]);
    expect(parseDeckList('riftbound', '3 Jinx, Rebel (OGN-202/298)').lines[0]).toMatchObject({ copies: 3, code: 'OGN-202', name: 'Jinx, Rebel' });
    const pokemon = parseDeckList('pokemon', 'Pokémon: 4\n4 Charmander MEW 4\nTrainer: 2\n2 Boss’s Orders PAL 172\n\nTotal Cards: 6');
    expect(pokemon.lines.map((line) => [line.copies, line.name, line.code])).toEqual([[4, 'Charmander', 'MEW 4'], [2, 'Boss’s Orders', 'PAL 172']]);
  });
  it('reports what it does not understand and survives rubbish', () => {
    expect(parseDeckList('magic', '???\n4 Bolt\n\n12345').unread).toEqual(['???', '12345']);
    expect(parseDeckList('magic', '').lines).toEqual([]);
  });
  it('reads back what it writes', () => {
    const cards = [{ copies: 1, role: 'commander' as const, nameEn: 'Krenko, Mob Boss' }, { copies: 4, role: 'main' as const, nameEn: 'Fire // Ice' }, { copies: 2, role: 'side' as const, nameEn: 'Pyroblast' }, { copies: 1, role: 'maybe' as const, nameEn: 'Shock' }];
    expect(parseDeckList('magic', deckListText('magic', cards)).lines.map((line) => ({ copies: line.copies, role: line.role, nameEn: line.name }))).toEqual(cards);
    const ydk = ydkText([{ copies: 2, role: 'main', nameEn: 'x', passcode: '46986414' }, { copies: 1, role: 'extra', nameEn: 'y', passcode: '1861629' }]);
    expect(parseDeckList('yugioh', ydk ?? '').lines.map((line) => line.copies)).toEqual([2, 1]);
    expect(ydkText([{ copies: 1, role: 'main', nameEn: 'x' }])).toBeNull();
  });
});

describe('owned copies', () => {
  it('uses any printing, its own first, and never twice', () => {
    const owned = ownedByIdentity([{ identity: 'bolt', quantity: 3 }, { identity: 'bolt', quantity: 1 }]);
    const result = allocateOwned([{ key: '1@0', identity: 'bolt', copies: 4, ownPrinting: 3 }, { key: '2@5', identity: 'bolt', copies: 2, ownPrinting: 1 }], owned);
    expect([result.get('1@0'), result.get('2@5')]).toEqual([3, 1]);
  });
  it('splits one printing between two sections', () => {
    const result = allocateOwned([{ key: '1@0', identity: 'a', copies: 2, ownPrinting: 3 }, { key: '1@5', identity: 'a', copies: 2, ownPrinting: 3 }], new Map([['a', 3]]));
    expect([result.get('1@0'), result.get('1@5')]).toEqual([2, 1]);
  });
});

describe('price history', () => {
  it('sums the games day by day', () => {
    const points = [{ day: '2026-01-01', game: 'magic' as const, value: 10, copies: 1 }, { day: '2026-01-01', game: 'yugioh' as const, value: 5, copies: 1 }, { day: '2026-01-02', game: 'magic' as const, value: 12, copies: 1 }];
    expect(valueByDay(points, new Set(['magic', 'yugioh']), '2026-01-01')).toEqual([{ day: '2026-01-01', value: 15 }, { day: '2026-01-02', value: 17 }]);
    expect(valueByDay(points, new Set(['magic']), '2026-01-02')).toEqual([{ day: '2026-01-02', value: 12 }]);
  });
  it('compares with the price of that day', () => {
    const points = [[1, '2026-01-01', 1], [1, '2026-02-01', 2], [1, '2026-03-01', 5], [2, '2026-01-01', 3]].map(([cardId, day, price]) => ({ cardId: cardId as number, day: day as string, price: price as number }));
    expect(priceChanges(points, '2026-02-15')).toEqual([{ cardId: 1, from: 2, to: 5, difference: 3 }]);
  });
  it('uses the local date', () => expect(dayOf(new Date(2026, 0, 5, 0, 30))).toBe('2026-01-05'));
});

describe('Pokémon names', () => {
  it('tells "EX" from "ex", which are different cards', () => {
    expect(identityFor('pokemon', 'Charizard EX')).not.toBe(identityFor('pokemon', 'Charizard ex'));
    expect(identityFor('pokemon', 'Charizard-ex')).toBe(identityFor('pokemon', 'Charizard ex'));
    expect(identityFor('magic', 'Fire // Ice')).toBe('magic:fire ice');
  });
});
