import { describe, expect, it } from '@jest/globals';
import { pickOnePieceVersion, readDonName, readOnePieceName, sameDon } from '../catalog/onepieceVersions';
import type { CatalogPrinting } from '../catalog/types';
import { readOnePieceCode, readsAsOnePieceSpecial } from '../scanner/codes';
import { readStarPatch, STAR_LIKENESS, starLikeness } from '../scanner/star';

const line = (text: string, top = 500, left = 300, height = 12) => ({ text, top, left, height });

describe('One Piece code', () => {
  it('is read together with rarity, block number and SP', () => {
    expect(readOnePieceCode('OP01-024')).toBe('OP01-024');
    expect(readOnePieceCode('OP01-024 SR')).toBe('OP01-024');
    expect(readOnePieceCode('OP05-119SEC 2')).toBe('OP05-119');
    expect(readOnePieceCode('SP OP05-119 SEC')).toBe('OP05-119');
    expect(readOnePieceCode('SPOP05-119')).toBe('OP05-119');
    expect(readOnePieceCode('0P0I-O24 SR')).toBe('OP01-024');
    expect(readOnePieceCode('ST10-005 C')).toBe('ST10-005');
    expect(readOnePieceCode('P-001 P')).toBe('P-001');
    expect(readOnePieceCode('Straw Hat Crew')).toBeNull();
  });
  it('sees the SP box before the code', () => {
    const code = line('OP05-119 SEC');
    expect(readsAsOnePieceSpecial([code], line('SP OP05-119 SEC'))).toBe(true);
    expect(readsAsOnePieceSpecial([code, line('SP', 501, 270)], code)).toBe(true);
    expect(readsAsOnePieceSpecial([code, line('SP', 100, 270)], code)).toBe(false);
  });
});

describe('DON!! cards', () => {
  it('splits artwork and version', () => {
    expect(readDonName('DON!! Card')).toEqual({ name: 'DON!!', label: 'Normale' });
    expect(readDonName('DON!! Card (Luffy)')).toEqual({ name: 'DON!! (Luffy)', label: 'Normale' });
    expect(readDonName('DON!! Card (Luffy) (Gold)')).toEqual({ name: 'DON!! (Luffy)', label: 'Gold' });
    expect(readDonName('DON!! Card (Gold)')).toEqual({ name: 'DON!! (Gold)', label: 'Normale' });
    expect(readDonName('DON!! Card (Double Pack Set Vol. 11) (Impel Down)')).toEqual({ name: 'DON!! (Impel Down)', label: 'Double Pack Set Vol. 11' });
    expect(readDonName('DON!! Card (Tournament Pack Vol. 2) [Winner]')).toEqual({ name: 'DON!! (Tournament Pack Vol. 2)', label: 'Winner' });
    expect(readDonName('DON!! Card // Green Compass')).toEqual({ name: 'DON!! (Green Compass)', label: 'Normale' });
  });
  it('matches a marketplace name strictly', () => {
    const luffy = { name: 'DON!! (Luffy)' };
    expect(sameDon('DON!! Card (Luffy)', luffy)).toBe(true);
    expect(sameDon('DON!! Card (Luffy) Gold', luffy)).toBe(false);
    expect(sameDon('DON!! Card (Luffy) Gold', { name: 'DON!! (Luffy) (Gold)' })).toBe(true);
    expect(sameDon('DON!! Card (Gear 4 Luffy)', luffy)).toBe(false);
    expect(sameDon('Donquixote Doflamingo', { name: 'DON!! (Donquixote Doflamingo)' })).toBe(false);
  });
});

describe('One Piece versions', () => {
  it('splits the version from the name', () => {
    expect(readOnePieceName('Shanks (Parallel) (Manga) (Alternate Art)', 'OP01-120_p2')).toEqual({ name: 'Shanks', label: 'Arte alternativa · Manga' });
    expect(readOnePieceName('Monkey.D.Luffy (024)', 'OP01-024')).toEqual({ name: 'Monkey.D.Luffy', label: 'Normale' });
    expect(readOnePieceName('Mr.2.Bon.Kurei (Bentham)', 'OP01-084')).toEqual({ name: 'Mr.2.Bon.Kurei (Bentham)', label: 'Normale' });
    expect(readOnePieceName('Nami - OP01-016 (Treasure Cup)', 'OP01-016', true)).toEqual({ name: 'Nami', label: 'Treasure Cup' });
  });

  const print = (id: string, setCode: string, finishLabel: string): CatalogPrinting => ({ game: 'onepiece', externalId: id, name: 'x', setCode, collectorNumber: 'OP05-119', finishLabel });
  const all = [print('base', 'OP-05', 'Normale'), print('alt', 'OP-05', 'Arte alternativa'), print('manga', 'OP-05', 'Arte alternativa · Manga'), print('sp', 'OP-11', 'SP'), print('re', 'PRB-01', 'Ristampa')];
  it('follows star and SP', () => {
    expect(pickOnePieceVersion(all, { star: true, special: false })).toMatchObject({ printing: { externalId: 'alt' }, certain: false });
    expect(pickOnePieceVersion(all, { star: true, special: true })).toMatchObject({ printing: { externalId: 'sp' }, certain: true });
    expect(pickOnePieceVersion(all, { star: false, special: false })).toMatchObject({ printing: { externalId: 'base' }, certain: false });
    expect(pickOnePieceVersion(all.slice(0, 2), { star: true, special: false })).toMatchObject({ printing: { externalId: 'alt' }, certain: true });
    expect(pickOnePieceVersion(all.slice(0, 1), { star: null, special: false })?.certain).toBe(true);
    expect(pickOnePieceVersion([], { star: null, special: false })).toBeNull();
  });
});

describe('star next to the code', () => {
  /** A sideways camera frame (as phones give it) of a tilted code, with or without the star. */
  const frameWith = (shape: 'star' | 'none', orientation: 'left' | 'right' | 'up') => {
    const tilt = 0.08;
    const char = 12;
    const upright = { width: 300, height: 400 };
    const cos = Math.cos(tilt);
    const sin = Math.sin(tilt);
    const end = { x: 200, y: 300 };
    const at = (u: number, v: number) => ({ x: end.x + char * (u * cos - v * sin), y: end.y + char * (u * sin + v * cos) });
    const star = at(1.45, -1.45);
    const sideways = orientation !== 'up';
    const width = sideways ? upright.height : upright.width;
    const height = sideways ? upright.width : upright.height;
    const bytesPerRow = width * 4 + 32;
    const pixels = new Uint8Array(bytesPerRow * height).fill(90);
    for (let y = 0; y < upright.height; y += 1) for (let x = 0; x < upright.width; x += 1) {
      const dx = (x - star.x) / (0.65 * char);
      const dy = (y - star.y) / (0.65 * char);
      const angle = Math.atan2(dx, -dy) - tilt;
      const sector = (2 * Math.PI) / 5;
      const folded = Math.abs(((angle % sector) + sector * 1.5) % sector - sector / 2);
      const edge = Math.sin(Math.PI / 10) / Math.sin(Math.PI - Math.PI / 10 - folded);
      const limit = shape === 'star' ? edge : 0;
      if (Math.hypot(dx, dy) >= limit) continue;
      const bx = orientation === 'left' ? y : orientation === 'right' ? width - 1 - y : x;
      const by = orientation === 'left' ? height - 1 - x : orientation === 'right' ? x : y;
      pixels.fill(230, by * bytesPerRow + bx * 4, by * bytesPerRow + bx * 4 + 4);
    }
    const text = { blocks: [{ lines: [{ elements: [{ elementText: 'OP05-119', elementCornerPoints: [at(-8, -0.7), at(0, -0.7), at(0, 0.7), at(-8, 0.7)] }] }] }] };
    return readStarPatch({ width, height, bytesPerRow, orientation, pixelFormat: 'rgb-rgba-8-bit', isPlanar: false, hasPixelBuffer: true, getPixelBuffer: () => pixels.buffer }, text);
  };
  it('is found in every orientation, and not in its absence', () => {
    for (const orientation of ['left', 'right', 'up'] as const) {
      expect(starLikeness(frameWith('star', orientation)!)).toBeGreaterThan(STAR_LIKENESS);
      expect(starLikeness(frameWith('none', orientation)!)).toBeLessThan(STAR_LIKENESS);
    }
  });
});
