import { describe, expect, it } from '@jest/globals';
import { typesOf } from '../catalog/cardTypes';

describe('typesOf', () => {
  it('splits Magic types from subtypes, in Italian', () => {
    expect(typesOf({ game: 'magic', typeLine: 'Creature — Zombie Wizard' })).toEqual({ types: ['Creatura'], subtypes: ['Zombie', 'Wizard'] });
    expect(typesOf({ game: 'magic', typeLine: 'Creatura Leggendaria — Elfo Druido' })).toEqual({ types: ['Creatura', 'Leggendario'], subtypes: ['Elfo', 'Druido'] });
    expect(typesOf({ game: 'magic', typeLine: 'Instant' })).toEqual({ types: ['Istantaneo'], subtypes: [] });
  });

  it('reads both faces of a double-faced Magic card', () => {
    expect(typesOf({ game: 'magic', typeLine: 'Creature — Human Werewolf // Creature — Werewolf' }))
      .toEqual({ types: ['Creatura'], subtypes: ['Human', 'Werewolf'] });
  });

  it('reads One Piece kind and families', () => {
    expect(typesOf({ game: 'onepiece', typeLine: 'Character · Straw Hat Crew/Supernovas' }))
      .toEqual({ types: ['Character'], subtypes: ['Straw Hat Crew', 'Supernovas'] });
  });

  it('reads Yu-Gi-Oh! monsters from the index and from the live API, and Spells/Traps', () => {
    expect(typesOf({ game: 'yugioh', typeLine: 'Spellcaster / Fusion / Effect' })).toEqual({ types: ['Fusione', 'Effetto'], subtypes: ['Spellcaster'] });
    expect(typesOf({ game: 'yugioh', typeLine: 'Dragon / Effect Monster' })).toEqual({ types: ['Effetto'], subtypes: ['Dragon'] });
    expect(typesOf({ game: 'yugioh', typeLine: 'Quick-Play' })).toEqual({ types: ['Rapida'], subtypes: [] });
  });

  it('handles missing type lines', () => {
    expect(typesOf({ game: 'pokemon', typeLine: null })).toEqual({ types: [], subtypes: [] });
  });
});
