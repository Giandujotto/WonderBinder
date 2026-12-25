import { afterEach, describe, expect, it, jest } from '@jest/globals';
import type { CardData } from '../catalog/cardData';
import { yugiohData, type YgoCard } from '../catalog/gameData';
import bundled from '../catalog/onepieceRules.json';
import { onePieceLegality, onePieceRules, standardBlock, type OnePieceRules } from '../catalog/onepieceRules';
import { checkDeck, deckStats, legalityMark, type DeckCard } from '../decks/rules';
import { gameFacets, inkwellOf, NO_FILTERS, passesGameFilters, strengthOf } from '../screens/gameFilters';

jest.mock('expo-sqlite', () => ({}));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItem: async () => null, setItem: async () => undefined } }));
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));

let next = 1;
const data = (kind: string, extra: Partial<CardData> = {}): CardData => ({ identity: '', nameEn: '', kind, ...extra });
const card = (name: string, copies: number, cardData: CardData, code = name): DeckCard => ({ id: next++, name, identity: `onepiece:${code}`, copies, role: 'main', data: cardData });
const texts = (report: { problems: { text: string }[] }) => report.problems.map((problem) => problem.text).join('\n');

describe('One Piece formats', () => {
  const day = new Date(2026, 11, 25);
  const rules: OnePieceRules = { checked: '2026-12-25', effective: '2026-11-27', banned: ['OP06-047', 'OP01-009'], restricted: ['OP09-001'], pairs: [['EB05-001', 'OP13-001'], ['EB05-001', 'OP01-002']], blocks: { 1: 'OP01-001 OP01-002 OP01-009', 2: 'OP06-047', 4: 'OP09-001', 99: 'OP01-016' } };
  it('moves the Standard block every April', () => {
    expect([new Date(2026, 2, 31), new Date(2026, 3, 1), new Date(2027, 2, 31), new Date(2027, 3, 1), new Date(2029, 2, 31), new Date(2029, 3, 1)].map(standardBlock)).toEqual([1, 2, 2, 3, 4, 5]);
  });
  it('reads blocks, bans and pairs', () => {
    expect(onePieceLegality(rules, 'OP01-001', day).legal).toEqual({ standard: 'not_legal', extra: 'legal' });
    expect(onePieceLegality(rules, 'OP01-016', day).legal).toEqual({ standard: 'legal', extra: 'legal' });
    expect(onePieceLegality(rules, 'OP01-009', day).legal).toEqual({ standard: 'banned', extra: 'banned' });
    expect(onePieceLegality(rules, 'OP09-001', day).legal).toEqual({ standard: 'restricted', extra: 'restricted' });
    expect(onePieceLegality(rules, 'OP99-001', day).legal).toEqual({ standard: 'legal', extra: 'legal' });
    expect(onePieceLegality(rules, 'eb05-001', day).notWith).toEqual(['OP13-001', 'OP01-002']);
    expect(onePieceLegality(rules, 'OP01-016', day).notWith).toBeUndefined();
  });
  it('comes with the official list', () => {
    expect(onePieceLegality(bundled, 'OP06-086', day).legal).toEqual({ standard: 'banned', extra: 'banned' });
    expect(onePieceLegality(bundled, 'OP01-025', day).legal).toEqual({ standard: 'not_legal', extra: 'legal' });
    expect(onePieceLegality(bundled, 'OP01-016', day).legal?.standard).toBe('legal');
    expect(onePieceLegality(bundled, 'ST06-008', day).legal?.standard).toBe('legal');
  });
  it('checks a deck, naming a pair once', () => {
    const of = (kind: string, code: string, extra: Partial<CardData> = {}) => data(kind, { colors: ['Red'], ...onePieceLegality(rules, code, day), ...extra });
    const filler = Array.from({ length: 12 }, (_, index) => card(`F${index}`, 4, of('Character', `OP15-0${index + 10}`, { stats: [['Counter', '1000']] }), `OP15-0${index + 10}`));
    const deck = [card('Bonney', 1, of('Leader', 'EB05-001'), 'EB05-001'), ...filler, card('Luffy', 2, of('Character', 'OP13-001'), 'OP13-001')];
    expect(texts(checkDeck('onepiece', 'standard', deck))).toBe('Bonney (EB05-001) e Luffy (OP13-001): non possono stare nello stesso mazzo');
    const old = [card('Leader', 1, of('Leader', 'OP15-001'), 'OP15-001'), ...filler, card('Zoro', 1, of('Character', 'OP01-001'), 'OP01-001'), card('Pudding', 1, of('Character', 'OP06-047'), 'OP06-047')];
    expect(texts(checkDeck('onepiece', 'standard', old))).toBe('Zoro: non giocabile in Standard\nPudding: bandita in Standard');
    expect(texts(checkDeck('onepiece', 'extra', old))).toBe('Pudding: bandita in Extra');
    expect(deckStats('onepiece', old).counter).toEqual({ total: 48000, cards: 48 });
    expect(deckStats('magic', []).counter).toBeNull();
  });
  describe('published file', () => {
    const realFetch = globalThis.fetch;
    afterEach(() => { globalThis.fetch = realFetch; });
    const answer = (body: unknown) => { globalThis.fetch = jest.fn(async () => ({ ok: true, json: async () => body })) as unknown as typeof fetch; };
    it('is ignored when broken or older, used when newer', async () => {
      answer({ hello: 1 });
      expect(await onePieceRules()).toBe(bundled);
      answer({ ...rules, checked: '2099-01-01' });
      expect((await onePieceRules()).checked).toBe('2099-01-01');
    });
  });
});

describe('Yu-Gi-Oh! Genesys', () => {
  const read = (frameType: string, points?: number, formats = ['TCG', 'OCG'], ban?: string): CardData =>
    yugiohData({ id: 1, name: 'X', frameType, atk: 2500, def: -1, misc_info: [{ formats, genesys_points: points }], banlist_info: ban ? { ban_tcg: ban } : undefined } as YgoCard, undefined, '1');
  it('ignores the ban list and leaves out Link, Pendulum and unreleased cards', () => {
    expect(read('effect', 30, undefined, 'Forbidden')).toMatchObject({ legal: { tcg: 'banned', genesys: 'legal' }, points: 30 });
    expect(['link', 'xyz_pendulum', 'effect_pendulum'].map((frame) => read(frame).legal?.genesys)).toEqual(['not_legal', 'not_legal', 'not_legal']);
    expect(read('effect', 0, ['OCG']).legal?.genesys).toBe('not_legal');
    expect(read('effect', 0).points).toBeUndefined();
    expect(read('effect').legal?.genesys).toBeUndefined();
  });
  it('adds up main, extra and side', () => {
    const free = read('effect', 0);
    const deck = [...Array.from({ length: 13 }, (_, index) => card(`M${index}`, 3, free)), card('Ash', 3, read('effect', 18)), { ...card('Synchro', 1, read('synchro', 40)), role: 'side' as const }];
    const fine = checkDeck('yugioh', 'genesys', deck);
    expect(fine.points).toBe(94);
    expect(fine.problems).toEqual([]);
    const over = checkDeck('yugioh', 'genesys', [...deck, card('Pot', 1, read('spell', 7)), { ...card('Idea', 1, read('spell', 90)), role: 'maybe' as const }]);
    expect(texts(over)).toBe('Punti Genesys: 101, 1 di troppo (massimo 100)');
    expect(checkDeck('yugioh', 'genesys', [...deck, card('New', 1, read('effect'))]).notes.join()).toMatch(/Punti non disponibili per New/);
    expect(checkDeck('yugioh', 'tcg', deck).points).toBeUndefined();
    expect(legalityMark(read('effect', 18), 'genesys')).toEqual({ label: '18 PT', severe: false });
    expect(legalityMark(free, 'genesys')).toBeNull();
  });
});

describe('new filters', () => {
  const pass = (game: 'yugioh' | 'onepiece' | 'lorcana', filters: object, cardData: CardData) => passesGameFilters(game, { ...NO_FILTERS, ...filters }, { data: cardData, quantity: 1, inCollection: false });
  it('groups ATK and DEF, "?" and 0 included', () => {
    const monster = (atk: string) => data('effect', { stats: [['ATK', atk]] });
    expect(['0', '999', '1000', '2000', '2500', '3000', '5000', '?'].map((atk) => strengthOf('yugioh', monster(atk), 'ATK'))).toEqual(['0', '0', '1000', '2000', '2500', '3000', '3000', '?']);
    expect(strengthOf('yugioh', data('spell'), 'ATK')).toBeNull();
    expect(pass('yugioh', { atk: '2500' }, monster('2800'))).toBe(true);
    expect(pass('yugioh', { def: '2500' }, monster('2800'))).toBe(false);
  });
  it('filters power and inkwell, and shows only what is there', () => {
    const leader = data('Leader', { stats: [['Potenza', '5000']] });
    expect(pass('onepiece', { power: '5000' }, leader)).toBe(true);
    expect(pass('onepiece', { power: '6000' }, leader)).toBe(false);
    expect([true, false, undefined].map((inkwell) => inkwellOf('lorcana', data('Character', { inkwell })))).toEqual(['yes', 'no', null]);
    expect(pass('lorcana', { inkwell: 'no' }, data('Character', { inkwell: true }))).toBe(false);
    expect(gameFacets('onepiece', [leader])).toMatchObject({ power: ['5000'], atk: [], def: [], inkwell: [] });
  });
});
