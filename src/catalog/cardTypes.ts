import type { BinderCard } from '../db/cards';

/** Magic card types and supertypes in Italian, so English and Italian copies end up under the same entry. */
const MAGIC_TYPES: Record<string, string> = {
  Creature: 'Creatura', Instant: 'Istantaneo', Sorcery: 'Stregoneria', Artifact: 'Artefatto', Enchantment: 'Incantesimo',
  Land: 'Terra', Planeswalker: 'Planeswalker', Battle: 'Battaglia', Kindred: 'Tribale', Tribal: 'Tribale', Tribale: 'Tribale',
  Legendary: 'Leggendario', Leggendaria: 'Leggendario', Basic: 'Base', Snow: 'Innevato', Innevata: 'Innevato',
  World: 'Mondo', Token: 'Pedina', Conspiracy: 'Cospirazione', Dungeon: 'Dungeon',
};

/** Yu-Gi-Oh! monster kinds and Spell/Trap icons, in Italian. */
const YUGIOH_TYPES: Record<string, string> = {
  Effect: 'Effetto', Normal: 'Normale', Fusion: 'Fusione', Ritual: 'Rituale', Synchro: 'Synchro', Xyz: 'Xyz', Link: 'Link',
  Pendulum: 'Pendulum', Flip: 'Scoperta', Tuner: 'Tuner', Union: 'Unione', Spirit: 'Spirito', Gemini: 'Gemello', Toon: 'Toon',
  Continuous: 'Continua', 'Quick-Play': 'Rapida', Equip: 'Equipaggiamento', Field: 'Terreno', Counter: 'Contro',
  Spell: 'Magia', Trap: 'Trappola', Monster: 'Mostro',
};

const split = (text: string | undefined, separator: RegExp) => text?.split(separator).map((value) => value.trim()).filter(Boolean) ?? [];

/**
 * A card's main types ("Creatura", "Istantaneo", "Leader") and subtypes ("Zombie", "Straw Hat Crew", "Dragon"),
 * read from its type line the way each game writes it.
 */
export function typesOf(card: Pick<BinderCard, 'game' | 'typeLine'>): { types: string[]; subtypes: string[] } {
  const line = card.typeLine;
  if (!line) return { types: [], subtypes: [] };
  switch (card.game) {
    case 'magic': {
      // "Creature — Zombie Wizard", or both faces: "Creature — Human // Creature — Werewolf".
      const types: string[] = [];
      const subtypes: string[] = [];
      for (const face of line.split('//')) {
        const [left, right] = face.split(/—|–| - /);
        types.push(...split(left, /\s+/).map((word) => MAGIC_TYPES[word] ?? word));
        subtypes.push(...split(right, /\s+/));
      }
      return { types: [...new Set(types)], subtypes: [...new Set(subtypes)] };
    }
    case 'onepiece': {
      // "Character · Straw Hat Crew/Supernovas"
      const [kind, ...rest] = line.split('·');
      return { types: split(kind, /\//), subtypes: split(rest.join('·'), /\//) };
    }
    case 'yugioh': {
      // Monsters: "Spellcaster / Fusion / Effect" (or "… / Effect Monster"); Spells and Traps: "Continuous".
      const parts = split(line, /\//).map((part) => part.replace(/\s+(Monster|Card)$/, ''));
      const translate = (part: string) => YUGIOH_TYPES[part] ?? part;
      return parts.length > 1
        ? { types: parts.slice(1).map(translate), subtypes: [parts[0]] }
        : { types: parts.map(translate), subtypes: [] };
    }
    default: {
      // Pokémon: "Pokemon · Stage1 · Fire"
      const [kind, stage] = split(line, /·/);
      return { types: kind ? [kind] : [], subtypes: stage ? [stage] : [] };
    }
  }
}
