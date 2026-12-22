import { describe, expect, it, jest } from '@jest/globals';
import type { CatalogCard } from '../catalog/types';
import type { ScanRead } from '../scanner/ocr';

const thief = (number: string, finishLabel: string): CatalogCard => ({
  game: 'magic', externalId: `thief-${number}`, name: 'Ladra di Successo', nameEn: 'Prosperous Thief', nameIt: 'Ladra di Successo',
  language: 'it', setCode: 'NEO', collectorNumber: number, finishLabel,
});
const mockPlain = thief('73', 'IT · Normale/Foil');
const mockShowcase = thief('336', 'IT · Normale/Foil · Variante');

jest.mock('../catalog/cache', () => ({ normalizeText: (value?: string | null) => (value ?? '').toLowerCase().trim() }));
jest.mock('../catalog/onepiece', () => ({}));
jest.mock('../catalog/pokemon', () => ({}));
jest.mock('../catalog/yugiohIndex', () => ({}));
jest.mock('../catalog/scryfall', () => ({
  scryfallSetCodes: async () => ['NEO', 'TNEO'],
  scryfallPrinting: async (_set: string, number: string) => ({ 73: mockPlain, 336: mockShowcase } as Record<string, unknown>)[number] ?? null,
  scryfallFuzzyName: async () => mockPlain,
  scryfallProvider: { getPrintings: async () => [mockPlain, mockShowcase] },
}));

// eslint-disable-next-line import/first -- after the mocks.
import { identifyCard } from '../scanner/identify';
// eslint-disable-next-line import/first -- after the mocks.
import { moveCopy, readRank, type ScannedCard } from '../scanner/session';

const read = (...texts: string[]) => ({ lines: texts.map((text, i) => ({ text, top: i * 14, left: 10, height: 12 })) }) as ScanRead;

describe('Magic versions in the same set', () => {
  it('takes the exact version when the number is read', async () => {
    const result = await identifyCard({} as never, 'magic', read('Ladra di Successo', '336 U', 'NEO • IT'));
    expect(result).toMatchObject({ card: { collectorNumber: '336' }, confirm: false });
    expect(result.kind === 'card' && readRank(result)).toBe(2);
  });
  it('says it is a guess when the number is missing and the set has more versions', async () => {
    const result = await identifyCard({} as never, 'magic', read('Ladra di Successo', 'NEO • IT'));
    expect(result).toMatchObject({ card: { collectorNumber: '73' }, guessed: true, checkVersion: true });
    expect(result.kind === 'card' && readRank(result)).toBe(1);
  });
});

describe('moving a copy to the right printing', () => {
  const item = (key: string, quantity: number): ScannedCard => ({ key, card: mockPlain, via: 'code', quantity });
  const list = (cards: ScannedCard[]) => cards.map((card) => `${card.key}x${card.quantity}`);
  it('replaces a single copy without adding one', () => {
    expect(list(moveCopy([item('other', 1), item('73', 1)], '73', item('336', 1)))).toEqual(['336x1', 'otherx1']);
  });
  it('joins copies already there and leaves the others', () => {
    expect(list(moveCopy([item('73', 2), item('336', 1)], '73', item('336', 1)))).toEqual(['336x2', '73x1']);
  });
  it('keeps the quantity when the guess was right, and drops the warning', () => {
    const [card] = moveCopy([{ ...item('73', 2), guessed: true, checkVersion: true }], '73', item('73', 1));
    expect(card).toMatchObject({ key: '73', quantity: 2 });
    expect(card.checkVersion).toBeUndefined();
  });
});
