import { describe, expect, it, jest } from '@jest/globals';
import type { CatalogCard } from '../catalog/types';
import { areaInImage, isInArea, type ScanRead } from '../scanner/ocr';

const mockCard = (name: string, setCode: string, collectorNumber: string, setReleasedAt = '2024-01-12', extra: Partial<CatalogCard> = {}): CatalogCard => ({
  game: 'magic', externalId: `${setCode}-${collectorNumber}-${extra.language ?? 'en'}`, name, nameEn: name, language: 'en', setCode, collectorNumber, setReleasedAt, ...extra,
});
jest.mock('../catalog/cache', () => ({ normalizeText: (value?: string | null) => (value ?? '').toLowerCase().trim() }));
jest.mock('../catalog/onepiece', () => ({}));
jest.mock('../catalog/pokemon', () => ({}));
jest.mock('../catalog/yugiohIndex', () => ({}));
jest.mock('../catalog/scryfall', () => ({
  scryfallSetCodes: async () => ['RVR', 'USG', '4ED'],
  scryfallPrinting: async (set: string, number: string, lang: string) => (set === 'USG' && lang === 'it' ? mockCard('Abbondanza', 'USG', number, '1998-10-12', { language: 'it', nameEn: 'Abundance', nameIt: 'Abbondanza' }) : null),
  scryfallByNumber: async (number: string) => ({
    448: [{ card: mockCard('Aetherize', 'RVR', '448'), artist: 'Alexandre Honoré' }, { card: mockCard('Ambitious Farmhand', 'INR', '448'), artist: 'Bryan Sola' }],
    229: [{ card: mockCard('Abundance', 'USG', '229', '1998-10-12'), artist: 'Rebecca Guay' }, { card: mockCard('Abbondanza', 'USG', '229', '1998-10-12', { language: 'it', nameEn: 'Abundance', nameIt: 'Abbondanza' }), artist: 'Rebecca Guay', text: 'Se stai per pescare una carta, puoi invece scegliere terra o non terra e rivelare carte dal tuo grimorio.' }, { card: mockCard('Ancestral Mask', 'MMQ', '229', '1999-10-04'), artist: 'Massimiliano Frezzato' }],
    143: [{ card: mockCard('Megrim', '8ED', '143'), artist: 'Same Artist' }, { card: mockCard('Spellbinder', 'DST', '143'), artist: 'Same Artist' }],
  } as Record<string, unknown>)[number] ?? [],
  scryfallFuzzyName: async (name: string) => (/aladdin/i.test(name) ? mockCard("Aladdin's Lamp", 'ME4', '183', '2011-01-10') : null),
  scryfallProvider: { getPrintings: async () => [mockCard("Aladdin's Lamp", 'ME4', '183', '2011-01-10'), mockCard("Aladdin's Lamp", '4ED', '291', '1995-04-01'), mockCard("Aladdin's Lamp", '3ED', '230', '1994-04-01')] },
}));

// eslint-disable-next-line import/first -- after the mocks.
import { readMagicOldFrame } from '../scanner/codes';
// eslint-disable-next-line import/first -- after the mocks.
import { identifyCard } from '../scanner/identify';

const lines = (...texts: string[]) => texts.map((text, i) => ({ text, top: i * 30, left: 10, height: 12 + (i ? 0 : 8) }));
const scan = (...texts: string[]) => identifyCard({} as never, 'magic', { lines: lines(...texts).map((line, i) => ({ ...line, top: i * 14 })) } as ScanRead);

describe('readMagicOldFrame', () => {
  it.each([
    ['Illus. Alexandre Honoré', '™ & © 2024 Wizards of the Coast 448', { year: 2024, number: '448', artist: 'Alexandre Honoré' }],
    ['Illus. Rebecca Guay', '©1993-1998 Wizards of the Coast, Inc. 229/350', { year: 1998, number: '229', artist: 'Rebecca Guay' }],
    ['lllus. Mark Tedin', '© 1995 Wizards of the Coast, Inc. All rights reserved.', { year: 1995, artist: 'Mark Tedin' }],
    ['Illus. Rebecca Guay', 'Cl 993—109S Wizards of the Coast,. Inc. 229/350', { number: '229', artist: 'Rebecca Guay' }],
    ['Illus. Daren Bader', '1993-2901 Wizards of the Coast, Inc. 115/350', { number: '115', artist: 'Daren Bader' }],
    ['Sam Wood', '™ & © 1993–2003 Wizards of the Coast, Inc. 143/306', { year: 2003, number: '143', artist: 'Sam Wood' }],
  ])('reads %s / %s', (credit, owner, expected) => {
    expect(readMagicOldFrame(lines('Name', 'Some rules text.', credit, owner).map((line, i) => ({ ...line, top: i * 14 })))).toEqual(expected);
  });

  it('does not take power and toughness for the number, and takes a number split from the line', () => {
    const owner = { text: '© 2021 Wizards of the Coast', top: 100, left: 40, height: 10 };
    expect(readMagicOldFrame([owner, { text: '2/2', top: 98, left: 200, height: 11 }])?.number).toBeUndefined();
    expect(readMagicOldFrame([owner, { text: '409', top: 100, left: 180, height: 10 }])?.number).toBe('409');
  });
});

describe('scanning old and retro frames', () => {
  it('finds the printing from number, year and artist when the name is unreadable', async () => {
    expect(await scan('cthcrizc', 'Instant', 'Illus. Alexandre Honore', '& © 2024 Wizards of the Coast 448')).toMatchObject({ via: 'code', confirm: true, card: { name: 'Aetherize', setCode: 'RVR' } });
  });
  it('is sure when the name agrees too', async () => {
    expect(await scan('Aetherize', 'Illus. Alexandre Honore', '& © 2024 Wizards of the Coast 448')).toMatchObject({ confirm: false, card: { setCode: 'RVR' } });
  });
  it('recognizes an Italian copy', async () => {
    expect(await scan('Abbondanza', 'Illus. Rebecca Guay', '©1993-1998 Wizards of the Coast, Inc. 229/350')).toMatchObject({ language: 'it', confirm: false, card: { nameIt: 'Abbondanza', setCode: 'USG' } });
  });
  it('recognizes a card from its rules text when name and artist are unreadable', async () => {
    expect(await scan('Ahhnndcnzc', 'Se stai per pescare una carta, puoi invece', 'scegliere terra o non terra e rivelare carte', '©1993-1998 Wizards of the Coast, Inc. 229/350')).toMatchObject({ language: 'it', card: { nameIt: 'Abbondanza', setCode: 'USG' } });
  });
  it('gives nothing when two cards fit equally or none does', async () => {
    expect((await scan('xqzzt', 'Same Artist', '© 1993-2003 Wizards of the Coast, Inc. 143/306')).kind).toBe('query');
    expect((await scan('xqzzt', 'Illus. Nobody Known', '© 2024 Wizards of the Coast 448')).kind).toBe('query');
  });
  it('uses name and number when the year is unreadable', async () => {
    expect(await scan("Aladdin's Lamp", 'Illus. Mark Tedin', '1993-2901 Wizards of the Coast, Inc. 230/350')).toMatchObject({ guessed: true, card: { setCode: '3ED' } });
  });
  it('before the numbers, takes the set of the year, as a guess', async () => {
    expect(await scan("Aladdin's Lamp", 'Illus. Mark Tedin', '© 1995 Wizards of the Coast, Inc. All rights reserved.')).toMatchObject({ guessed: true, checkVersion: false, card: { setCode: '4ED' } });
  });
});

describe('text around the frame', () => {
  const screen = { width: 360, height: 800 };
  const image = { width: 1440, height: 1920 };
  const area = areaInImage({ left: 65, top: 150, right: 295, bottom: 472 }, screen, image);
  // The image fills the height: 2.4 pixels a point, cut at the sides.
  const at = (x: number, y: number) => isInArea(720 + (x - 180) * 2.4, y * 2.4, area);
  it('keeps the card in the frame, a little larger too, and leaves out the ones beside it', () => {
    expect([at(180, 160), at(80, 465), at(80, 500), at(290, 465)]).toEqual([true, true, true, true]);
    expect([at(180, 110), at(30, 300), at(340, 300), at(180, 530)]).toEqual([false, false, false, false]);
    expect(isInArea(0, 0, null)).toBe(true);
  });
});
