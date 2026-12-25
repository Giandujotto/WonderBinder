import { describe, expect, it, jest } from '@jest/globals';
import { searchWords } from '../catalog/cache';
import { onepieceProvider } from '../catalog/onepiece';
import { lookAlikeKey, matchYugiohSet, matchYugiohTail, readYugiohCodes } from '../scanner/codes';

jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined } }));

const TAILS: Record<string, string[]> = { CHIM: ['IT001', 'IT004', 'ITSE4', 'ENSE4'], IOC: ['EN001', 'SE3'], BPRO: ['ITSP1', 'IT001'], BLAR: ['EN10K', 'IT10K'], RA01: ['IT043'] };
const SETS = new Set(Object.keys(TAILS));
const LOOKS = new Map([...SETS].map((set) => [lookAlikeKey(set), set]));
function read(text: string) {
  for (const code of readYugiohCodes(text)) {
    const set = matchYugiohSet(code.set, SETS, LOOKS);
    const tail = set && matchYugiohTail(code, TAILS[set]);
    if (tail) return `${set}-${tail}`;
  }
  return null;
}

describe('Yu-Gi-Oh! Special Edition and promo numbers', () => {
  it.each([
    ['CHIM-ITSE4', 'CHIM-ITSE4'], ['CHIM-IT5E4', 'CHIM-ITSE4'], ['CHIM-1TSE4', 'CHIM-ITSE4'], ['IOC-SE3', 'IOC-SE3'],
    ['BPRO-ITSP1', 'BPRO-ITSP1'], ['BLAR-IT10K', 'BLAR-IT10K'], ['CHIM-IT004', 'CHIM-IT004'], ['RA01-IT043', 'RA01-IT043'],
  ])('%s', (text, code) => expect(read(text)).toBe(code));
  it('does not guess when the special number is not in the set', () => expect(read('RA01-ITSE4')).toBeNull());
});

describe('search words', () => {
  it('ignores punctuation', () => {
    expect(searchWords('Blue-Eyes  White')).toEqual(['blue', 'eyes', 'white']);
    expect(searchWords('Monkey.D.Luffy')).toEqual(['monkey', 'd', 'luffy']);
    expect(searchWords(' -- ')).toEqual([]);
  });
  it('finds One Piece names without the dots, and codes only as written', async () => {
    const card = (card_set_id: string, card_name: string) => ({ card_set_id, card_name, card_image_id: card_set_id, set_id: 'OP-01', set_name: 'Romance Dawn', rarity: 'C' });
    globalThis.fetch = (async (url: string) => {
      const body = /allSets\/$/.test(url) ? [{ set_id: 'OP-01', set_name: 'Romance Dawn' }] : /sets\//.test(url) ? [card('OP01-003', 'Monkey.D.Luffy'), card('OP01-001', 'Roronoa Zoro')] : [];
      return { ok: true, status: 200, json: async () => body };
    }) as unknown as typeof fetch;
    expect((await onepieceProvider.search('monkey d luffy')).map((item) => item.collectorNumber)).toEqual(['OP01-003']);
    expect((await onepieceProvider.search('OP01-001')).map((item) => item.collectorNumber)).toEqual(['OP01-001']);
  });
});
