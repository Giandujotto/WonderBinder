import { cachedKeep } from './cache';
import type { CardData, Legality } from './cardData';
import { ONEPIECE_RULES_URL } from './config';
import bundled from './onepieceRules.json';

/** The official banned and restricted cards, and the block of each code: scripts/build-onepiece-rules.mjs. */
export type OnePieceRules = {
  /** Day the official pages were read, and day the ban list took effect. */
  checked: string;
  effective: string;
  banned: string[];
  restricted: string[];
  pairs: string[][];
  /** Codes, separated by spaces, by the highest block they were printed in. 99 is block "X". */
  blocks: Record<string, string>;
};

/**
 * The lowest block Standard allows on a day: 2 from April 2026, one more every April. (The site says
 * block 4 is legal until March 2029.)
 */
export function standardBlock(day: Date): number {
  const season = day.getMonth() >= 3 ? day.getFullYear() : day.getFullYear() - 1;
  return Math.max(1, season - 2024);
}

/** How the two formats treat a card code. A code not in the list is newer than it: playable. */
export function onePieceLegality(rules: OnePieceRules, code: string, day = new Date()): Pick<CardData, 'legal' | 'notWith'> {
  const id = code.toUpperCase();
  const block = Object.keys(rules.blocks).find((key) => ` ${rules.blocks[key]} `.includes(` ${id} `));
  const extra: Legality = rules.banned.includes(id) ? 'banned' : rules.restricted.includes(id) ? 'restricted' : 'legal';
  const notWith = rules.pairs.filter((pair) => pair.includes(id)).flatMap((pair) => pair.filter((other) => other !== id));
  return {
    legal: { standard: extra !== 'banned' && block && Number(block) < standardBlock(day) ? 'not_legal' : extra, extra },
    ...(notWith.length ? { notWith } : {}),
  };
}

const isRules = (value: unknown): value is OnePieceRules => {
  const rules = value as OnePieceRules | null;
  return typeof rules?.checked === 'string' && Array.isArray(rules.banned) && Array.isArray(rules.restricted) && Array.isArray(rules.pairs) && typeof rules.blocks === 'object' && rules.blocks !== null;
};

/** The published rules, or those that came with the app when these are newer or the network is missing. */
export async function onePieceRules(): Promise<OnePieceRules> {
  try {
    const published = await cachedKeep('onepiece:rules', async () => {
      const response = await fetch(ONEPIECE_RULES_URL, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`One Piece rules ${response.status}`);
      const rules: unknown = await response.json();
      if (!isRules(rules)) throw new Error('One Piece rules: unexpected file');
      return rules;
    });
    return published.checked >= bundled.checked ? published : bundled;
  } catch {
    return bundled;
  }
}
