import { useEffect, useState } from 'react';
import type { GameId } from '../db/cards';
import { loadLorcana } from './lorcana';
import { allOnePiecePrintings } from './onepiece';
import { pokemonSets } from './pokemon';
import { loadRiftbound } from './riftbound';
import { scryfallSetMarks } from './scryfall';

/** What goes next to the name of a set: its code and, for Magic, its symbol (an SVG in one colour). */
export type SetMark = { code: string; icon?: string };
export type SetMarks = ReadonlyMap<string, SetMark>;

const NONE: SetMarks = new Map();

async function load(game: GameId): Promise<SetMarks> {
  const marks = new Map<string, SetMark>();
  const add = (name: string | undefined, code: string | undefined, icon?: string) => {
    if (name && code && !marks.has(name)) marks.set(name, { code: code.toUpperCase(), ...(icon ? { icon } : {}) });
  };
  if (game === 'magic') for (const set of await scryfallSetMarks()) add(set.name, set.code, set.icon);
  if (game === 'pokemon') for (const set of await pokemonSets()) add(set.name, set.code || set.id);
  if (game === 'onepiece') for (const card of await allOnePiecePrintings()) if (card.setId !== 'promo') add(card.setName, card.setCode);
  if (game === 'lorcana') for (const { set } of (await loadLorcana()).byId.values()) add(set.name, set.code);
  if (game === 'riftbound') for (const card of (await loadRiftbound()).all) add(card.setName, card.set);
  // Yu-Gi-Oh!: every card number starts with the code of its set.
  return marks;
}

const loaded = new Map<GameId, Promise<SetMarks>>();

/** Codes and symbols by set name, as saved with the cards; empty until read, or offline. */
export function useSetMarks(game: GameId): SetMarks {
  const [marks, setMarks] = useState<{ game: GameId; marks: SetMarks } | null>(null);
  useEffect(() => {
    let active = true;
    let request = loaded.get(game);
    if (!request) {
      request = load(game);
      loaded.set(game, request);
      request.catch(() => loaded.delete(game));
    }
    request.then((found) => { if (active) setMarks({ game, marks: found }); }).catch(() => undefined);
    return () => { active = false; };
  }, [game]);
  return marks?.game === game ? marks.marks : NONE;
}

/** The code of a set, unless the number of the card already starts with it ("OP01-024", "RA01-IT043"). */
export function codeBeside(code: string | undefined, number: string | null | undefined): string | undefined {
  const plain = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code && !(number && /^[A-Z]/i.test(number) && plain(number).startsWith(plain(code))) ? code : undefined;
}

/** Code of a printing's set: the one printed on the cards when known, none for promos without a set. */
export const codeOfSet = (marks: SetMarks, printing: { setName?: string; setCode?: string; setId?: string }) =>
  marks.get(printing.setName ?? '')?.code ?? (printing.setId === 'promo' ? undefined : printing.setCode?.toUpperCase());

/** "Kamigawa: Neon Dynasty (NEO)". */
export const withCode = (name: string, code: string | undefined) => (code ? `${name} (${code})` : name);
