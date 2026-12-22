import { describe, expect, it } from '@jest/globals';
import { collectorNumbers, nameMatches, readMagicExtraKind, readMagicSetLine, readsAsToken, lookAlikeKey, matchYugiohSet, matchYugiohTail, readOnePieceCode, readYugiohCodes } from '../scanner/codes';
import type { OcrLine } from '../scanner/ocr';

const line = (text: string, top: number, left = 10, height = 12): OcrLine => ({ text, top, left, height });

describe('Magic', () => {
  it('reads set and language from the bottom-left line', () => {
    expect(readMagicSetLine('DMU • IT  Artist Name')).toEqual({ set: 'DMU', language: 'it', foil: false, matched: 'DMU • IT' });
    expect(readMagicSetLine('M21 · EN')?.language).toBe('en');
    expect(readMagicSetLine('MH3 1T')?.language).toBe('it');
    expect(readMagicSetLine('Lightning Bolt')).toBeNull();
  });

  it('reads foil from the star in place of the dot', () => {
    expect(readMagicSetLine('DMU ★ IT  Artist Name')).toMatchObject({ set: 'DMU', language: 'it', foil: true });
    expect(readMagicSetLine('NEO * EN')?.foil).toBe(true);
    expect(readMagicSetLine('NEO • EN')?.foil).toBe(false);
  });

  it('takes the collector number from the line above the set code', () => {
    const setLine = line('DMU • IT', 500);
    const lines = [line('Creatura — Elfo', 300), line('2/2', 470, 300), line('0123 C', 486), setLine];
    expect(collectorNumbers(lines, setLine, 'DMU • IT')).toEqual(['123']);
  });

  it('reads "123/269" as number 123 and fixes look-alike digits', () => {
    const setLine = line('M21 • EN', 500);
    expect(collectorNumbers([line('l23/274 R', 486), setLine], setLine, 'M21 • EN')).toEqual(['123']);
    expect(collectorNumbers([line('O45 U', 486), setLine], setLine, 'M21 • EN')).toEqual(['45']);
  });

  it('ignores numbers far from the set line, such as power and toughness', () => {
    const setLine = line('DMU • IT', 500);
    expect(collectorNumbers([line('4/4', 200, 300), line('0099 R', 486), setLine], setLine, 'DMU • IT')).toEqual(['99']);
  });
});

describe('Magic tokens and emblems', () => {
  const text = (...values: string[]) => values.map((value) => ({ text: value }));
  it('reads the code of an emblem, as printed on the card', () => {
    expect(readMagicSetLine('NEO • IT  Yongjae Choi')).toMatchObject({ set: 'NEO', language: 'it' });
  });
  it('spots emblems and tokens from the type line', () => {
    expect(readMagicExtraKind(text('Kaito Shizuki', 'Emblema', 'Ogniqualvolta una creatura'))).toBe('emblem');
    expect(readMagicExtraKind(text('Zombie', 'Pedina Creatura — Zombie'))).toBe('token');
    expect(readMagicExtraKind(text('Spirit', 'Token Creature — Spirit'))).toBe('token');
  });
  it('reads the T or E after the number as a token or emblem', () => {
    const setLine = line('AFR • IT', 500);
    expect(readsAsToken([line('015/019 T', 486), setLine], setLine, 'AFR • IT')).toBe(true);
    expect(readsAsToken([line('018/019 E', 486), setLine], setLine, 'AFR • IT')).toBe(true);
    expect(readsAsToken([line('0123 C', 486), setLine], setLine, 'AFR • IT')).toBe(false);
    expect(readsAsToken([line('0099 R', 486), setLine], setLine, 'AFR • IT')).toBe(false);
  });

  it('ignores rules text that mentions tokens', () => {
    expect(readMagicExtraKind(text('Fulmine', 'Istantaneo', 'Crea una pedina Zombie 2/2.'))).toBeNull();
  });
});

describe('Yu-Gi-Oh!', () => {
  it('reads set, region, number and language', () => {
    expect(readYugiohCodes('MAMS-IT040')[0]).toMatchObject({ set: 'MAMS', region: 'IT', number: '040', language: 'it' });
    expect(readYugiohCodes('LOB-005')[0]).toMatchObject({ set: 'LOB', region: '', number: '005', language: undefined });
    expect(readYugiohCodes('MAMS - EN O4O')[0]?.number).toBe('040');
    expect(readYugiohCodes('co-linkata quando questo effetto')).toEqual([]);
  });
  it('finds the real code behind OCR mistakes', () => {
    const sets = ['RA01', 'RA02', 'BLMR', 'GEIM', 'DIFO', 'LAVD', 'LOB'];
    const byLook = new Map(sets.map((set) => [lookAlikeKey(set), set]));
    const tails = ['EN043', 'IT043', 'IT048', 'ITS02', 'ITL23', '005'];
    const real = (text: string) => {
      for (const code of readYugiohCodes(text)) {
        const set = matchYugiohSet(code.set, new Set(sets), byLook);
        const tail = set && matchYugiohTail(code, tails);
        if (tail) return `${set}-${tail}`;
      }
      return null;
    };
    for (const text of ['RA01-IT043', 'RAO1-IT043', 'RA0I-IT043', 'RAOI-ITO43', 'RA01-1T043', 'RA01-lT043', 'RA01 IT043', 'RA01-IT043 LINK', 'K RA01-IT043', 'LINK-3 RA01-IT043']) expect(real(text)).toBe('RA01-IT043');
    expect(real('GE1M-IT043')).toBe('GEIM-IT043');
    expect(real('DIF0-IT043')).toBe('DIFO-IT043');
    expect(real('LAVD-ITS02')).toBe('LAVD-ITS02');
    expect(real('LAVD-ITL23')).toBe('LAVD-ITL23');
    expect(real('LOB-005 LINK')).toBe('LOB-005');
    expect(real('RA01-DE043')).toBe('RA01-IT043');
    expect(real('XXXX-IT043')).toBeNull();
    expect(real('RA01-IT999')).toBeNull();
  });
});

describe('One Piece', () => {
  it('reads the card code, also with O read for 0', () => {
    expect(readOnePieceCode('OP01-024')).toBe('OP01-024');
    expect(readOnePieceCode('OPO1-O24')).toBe('OP01-024');
    expect(readOnePieceCode('ST10 - 005')).toBe('ST10-005');
    expect(readOnePieceCode('Monkey D. Luffy')).toBeNull();
  });
});

describe('nameMatches', () => {
  const kotose = { name: 'Kotose, il Ragno Silenzioso', nameEn: 'Kotose, the Silent Spider', nameIt: 'Kotose, il Ragno Silenzioso' };
  it('accepts small OCR mistakes', () => {
    expect(nameMatches(kotose, 'Kotcse, il Ragno Silenzioso')).toBe(true);
    expect(nameMatches(kotose, 'Kotose, il Ragno')).toBe(true);
  });
  it('rejects a different card', () => {
    expect(nameMatches({ name: 'Tameshi, Architetto della Realtà', nameEn: 'Tameshi, Reality Architect' }, 'Ombra dai Mille Volti')).toBe(false);
  });
});
