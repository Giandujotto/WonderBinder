import { describe, expect, it } from '@jest/globals';
import { englishTokenQuery, italianTokenName } from '../catalog/tokenNames';

describe('Italian token names', () => {
  it('translates predefined tokens and roles', () => {
    expect(italianTokenName('Treasure')).toBe('Tesoro');
    expect(italianTokenName('Junk')).toBe('Ferraglia');
    expect(italianTokenName('Wicked')).toBe('Perfido');
    expect(italianTokenName('Monster // Sorcerer')).toBe('Mostro // Stregone');
  });

  it('builds names made of types the Italian way round', () => {
    expect(italianTokenName('Elf Warrior')).toBe('Guerriero Elfo');
    expect(italianTokenName('Zombie')).toBe('Zombie');
  });

  it('names emblems and dungeons', () => {
    expect(italianTokenName('Kaito Shizuki Emblem')).toBe('Emblema di Kaito Shizuki');
    expect(italianTokenName('Tomb of Annihilation')).toBe("Tomba dell'Annientamento");
  });

  it('leaves unknown names alone', () => {
    expect(italianTokenName('Galactus')).toBeUndefined();
  });

  it('turns Italian searches into English ones', () => {
    expect(englishTokenQuery('Tesoro')).toBe('Treasure');
    expect(englishTokenQuery('tesoro')).toBe('Treasure');
    expect(englishTokenQuery('Guerriero Elfo')?.split(' ').sort()).toEqual(['Elf', 'Warrior']);
    expect(englishTokenQuery('Emblema di Kaito')).toBe('kaito Emblem');
    expect(englishTokenQuery('Fulmine')).toBeNull();
  });
});
