import { describe, expect, it } from '@jest/globals';
import { numberWithoutLanguage, onlyFoil, printingInLanguage, versionsOf } from '../catalog/versions';
import type { CatalogPrinting } from '../catalog/types';

const ygo = (id: string, number: string, language: string, finish: string): CatalogPrinting => ({
  game: 'yugioh', externalId: id, name: 'X', language, setName: 'Rarity Collection', collectorNumber: number, collectorNumberLabel: number, finishLabel: finish,
});

describe('card versions', () => {
  it('drops the Yu-Gi-Oh! region from the number', () => {
    expect(numberWithoutLanguage('MAMS-IT040')).toBe('MAMS-040');
    expect(numberWithoutLanguage('LOB-005')).toBe('LOB-005');
    expect(numberWithoutLanguage('LAVD-ITL06')).toBe('LAVD-L06');
    expect(numberWithoutLanguage('SDK-E001')).toBe('SDK-001');
  });

  it('groups languages of one version and keeps rarities and artworks apart', () => {
    const versions = versionsOf([
      ygo('a', 'RA01-IT001', 'it', 'Super Rare · IT'),
      ygo('b', 'RA01-EN001', 'en', 'Super Rare · EN'),
      ygo('c', 'RA01-EN001', 'en', 'Secret Rare · EN'),
      ygo('d', 'RA01-EN001', 'en', 'Secret Rare · EN · Arte alternativa 2'),
    ]);
    expect(versions.map((v) => v.label)).toEqual(['RA01-001 · Super Rare', 'RA01-001 · Secret Rare', 'RA01-001 · Secret Rare · Arte alternativa 2']);
    expect(versions[0].printings.map((p) => p.externalId)).toEqual(['a', 'b']);
  });

  it('picks the chosen language, else English', () => {
    const printings = [ygo('a', 'RA01-IT001', 'it', 'IT'), ygo('b', 'RA01-EN001', 'en', 'EN')];
    expect(printingInLanguage(printings, 'it')?.externalId).toBe('a');
    expect(printingInLanguage(printings, 'de')?.externalId).toBe('b');
  });

  it('reads a single finish from the label', () => {
    const magic = (finishLabel: string): CatalogPrinting => ({ game: 'magic', externalId: 'x', name: 'X', finishLabel });
    expect(onlyFoil(magic('EN · Foil · Promo prerelease (data)'))).toBe(true);
    expect(onlyFoil(magic('IT · Normale'))).toBe(false);
    expect(onlyFoil(magic('IT · Normale/Foil'))).toBeNull();
    expect(onlyFoil(undefined)).toBeNull();
  });
});

describe('Magic versions', () => {
  it('keeps one version per number when only the English printing is marked', () => {
    const base = { game: 'magic' as const, name: 'Prosperous Thief', setCode: 'NEO', collectorNumber: '336' };
    const versions = versionsOf([
      { ...base, externalId: 'it', language: 'it', finishLabel: 'IT · Normale/Foil' },
      { ...base, externalId: 'en', language: 'en', finishLabel: 'EN · Normale/Foil · Variante' },
    ]);
    expect(versions).toHaveLength(1);
    expect(versions[0].label).toBe('#336 · Normale/Foil · Variante');
  });
});
