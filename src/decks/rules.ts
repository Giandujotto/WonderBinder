/** Deck rules, statistics and odds. Pure functions, without network or storage. */
import type { CardData } from '../catalog/cardData';
import type { GameId } from '../db/cards';

export type DeckFormat = { id: string; label: string };

/** The formats a collection can be checked against. */
export const FORMATS: Record<GameId, readonly DeckFormat[]> = {
  magic: [
    { id: 'commander', label: 'Commander' }, { id: 'standard', label: 'Standard' }, { id: 'pioneer', label: 'Pioneer' }, { id: 'modern', label: 'Modern' },
    { id: 'legacy', label: 'Legacy' }, { id: 'vintage', label: 'Vintage' }, { id: 'pauper', label: 'Pauper' },
  ],
  yugioh: [{ id: 'tcg', label: 'TCG' }, { id: 'ocg', label: 'OCG' }, { id: 'goat', label: 'GOAT' }, { id: 'genesys', label: 'Genesys' }],
  onepiece: [{ id: 'standard', label: 'Standard' }, { id: 'extra', label: 'Extra' }],
  pokemon: [{ id: 'standard', label: 'Standard' }, { id: 'expanded', label: 'Expanded' }],
  lorcana: [{ id: 'core', label: 'Core' }, { id: 'infinity', label: 'Infinity' }],
  riftbound: [{ id: 'constructed', label: 'Constructed' }],
};

/** Points a Genesys deck can spend; single events may choose another cap. */
export const GENESYS_CAP = 100;

export const formatLabel = (game: GameId, id: string | null) => FORMATS[game].find((format) => format.id === id)?.label;

/** What a section of a deck is for. Sections have free names: anything not recognised is part of the deck. */
export type Role = 'main' | 'commander' | 'side' | 'extra' | 'maybe';

export function roleOf(sectionName: string | null | undefined): Role {
  const name = (sectionName ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/\b(maybe|forse|idee|riserve|wishlist)/.test(name)) return 'maybe';
  if (/\b(comandant|commander)/.test(name)) return 'commander';
  if (/\bside|sideboard/.test(name)) return 'side';
  if (/\bextra\b/.test(name)) return 'extra';
  return 'main';
}

export type DeckCard = {
  /** Row in the binder. */
  id: number;
  name: string;
  /** The card whatever its printing (see cardData.identityOf). */
  identity: string;
  typeLine?: string | null;
  copies: number;
  role: Role;
  data?: CardData;
};

export type DeckProblem = { text: string; ids: number[] };
export type DeckReport = {
  problems: DeckProblem[];
  notes: string[];
  counts: { main: number; side: number; extra: number; commander: number };
  /** Genesys points spent; undefined in the other formats. */
  points?: number;
};

const copiesOf = (cards: DeckCard[]) => cards.reduce((sum, card) => sum + card.copies, 0);
const idsOf = (cards: DeckCard[]) => [...new Set(cards.map((card) => card.id))];
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Fusion, Synchro, Xyz and Link monsters, Pendulum ones included: always in the Extra Deck. */
export const isExtraDeck = (data: CardData | undefined) => /^(fusion|synchro|xyz|link)/i.test(data?.kind ?? '');

/** Things that are not part of the deck: tokens, skills, DON!! cards. */
function outsideDeck(game: GameId, card: DeckCard) {
  const kind = card.data?.kind ?? '';
  if (game === 'magic') return /\b(Token|Emblem|Dungeon)\b/.test(kind || (card.typeLine ?? ''));
  if (game === 'yugioh') return /^(token|skill)$/i.test(kind);
  if (game === 'onepiece') return /DON!!/i.test(`${card.typeLine ?? ''} ${card.name}`);
  if (game === 'riftbound') return /\bToken\b/.test(kind);
  return false;
}

/** Cards grouped by identity, all printings together. */
function byIdentity(cards: DeckCard[]): DeckCard[][] {
  const groups = new Map<string, DeckCard[]>();
  for (const card of cards) groups.set(card.identity, [...(groups.get(card.identity) ?? []), card]);
  return [...groups.values()];
}

const canCommand = (data: CardData) =>
  /can be your commander|può essere il tuo comandante/i.test(data.text ?? '')
  || (/\bLegendary\b/.test(data.kind) && (/\bCreature\b/.test(data.kind.split('//')[0]) || (/\b(Vehicle|Spacecraft)\b/.test(data.kind) && Boolean(data.stats?.some(([label]) => label === 'Forza/Cost.')))));

const isBasicPokemon = (data: CardData) => /^Pokemon Basic\b/.test(data.kind);

/** Checks a deck against a format: sizes, copies, banned cards and colours. */
export function checkDeck(game: GameId, format: string, all: DeckCard[]): DeckReport {
  const problems: DeckProblem[] = [];
  const notes: string[] = [];
  let points: number | undefined;
  const problem = (text: string, cards: DeckCard[] = []) => problems.push({ text, ids: idsOf(cards) });
  const label = formatLabel(game, format) ?? format;

  const outside = all.filter((card) => card.role !== 'maybe' && outsideDeck(game, card));
  const played = all.filter((card) => card.role !== 'maybe' && !outsideDeck(game, card));
  if (outside.length && game !== 'onepiece') notes.push(`${plural(copiesOf(outside), 'pedina non contata', 'pedine non contate')}.`);
  const unknown = played.filter((card) => !card.data);
  if (unknown.length) notes.push(`${plural(byIdentity(unknown).length, 'carta senza dati di gioco: controllala', 'carte senza dati di gioco: controllale')} a mano (${byIdentity(unknown).slice(0, 3).map(([card]) => card.name).join(', ')}${byIdentity(unknown).length > 3 ? '…' : ''}).`);

  const side = played.filter((card) => card.role === 'side');
  // Yu-Gi-Oh! monsters of the Extra Deck go there wherever they were put, except the Side Deck.
  const extra = game === 'yugioh' ? played.filter((card) => card.role !== 'side' && (isExtraDeck(card.data) || (card.role === 'extra' && !card.data))) : [];
  const commanders = game === 'magic' && format === 'commander' ? played.filter((card) => card.role === 'commander') : [];
  const main = played.filter((card) => card.role !== 'side' && !extra.includes(card) && !commanders.includes(card));
  const counts = { main: copiesOf(main), side: copiesOf(side), extra: copiesOf(extra), commander: copiesOf(commanders) };

  // Copies: main, extra and side together.
  const ordinary = game === 'yugioh' || game === 'riftbound' ? 3 : game === 'magic' && format === 'commander' ? 1 : 4;
  for (const cards of byIdentity(played)) {
    const { data, name } = cards[0];
    const copies = copiesOf(cards);
    const kind = data?.kind ?? '';
    const status = data?.legal?.[format];
    if (status === 'banned') { problem(`${name}: bandita in ${label}`, cards); continue; }
    if (status === 'not_legal') {
      // TCGdex says it of the single printing: a reprint in a newer set makes every copy playable.
      if (game === 'pokemon') notes.push(`${name}: questa stampa non è in ${label}. Va bene solo se esiste una ristampa più recente.`);
      else problem(`${name}: non giocabile in ${label}`, cards);
      if (game !== 'pokemon') continue;
    }
    // Leaders, legends, runes and battlefields have counts of their own.
    if (game === 'onepiece' && kind === 'Leader') continue;
    if (game === 'riftbound' && /^(Legend|Rune|Battlefield)/.test(kind)) continue;
    if (!data && /^(plains|island|swamp|mountain|forest|wastes|pianura|isola|palude|montagna|foresta)$/i.test(name)) continue;
    const own = data?.maxCopies;
    if (own === null) continue;
    const limit = status === 'limited' || status === 'restricted' ? 1 : status === 'semi' ? 2 : own ?? ordinary;
    if (copies > limit) {
      const why = status === 'limited' ? 'limitata' : status === 'semi' ? 'semi-limitata' : status === 'restricted' ? 'ristretta' : 'massimo';
      problem(`${name}: ${copies} copie, ${why === 'massimo' ? `massimo ${limit}` : `${why} a ${limit}`}`, cards);
    }
  }

  const size = (count: number, least: number, most: number | null, what: string) => {
    if (count < least) problem(`${what}: ${count} carte, ne ${least - count === 1 ? 'manca 1' : `mancano ${least - count}`} per arrivare a ${least}`);
    else if (most !== null && count > most) problem(`${what}: ${count} carte, ${count - most} di troppo (massimo ${most})`);
  };
  /** Cards with a colour outside the allowed ones. */
  const outOfColour = (cards: DeckCard[], allowed: string[], what: string) => {
    const wrong = cards.filter((card) => card.data?.colors?.some((color) => !allowed.includes(color)));
    if (wrong.length) problem(`${plural(byIdentity(wrong).length, 'carta fuori', 'carte fuori')} dai colori ${what}: ${byIdentity(wrong).slice(0, 4).map(([card]) => card.name).join(', ')}${byIdentity(wrong).length > 4 ? '…' : ''}`, wrong);
  };

  if (game === 'magic' && format === 'commander') {
    size(counts.main + counts.commander, 100, 100, 'Mazzo');
    if (!commanders.length) problem('Nessun comandante: mettilo in una sezione chiamata «Comandante»');
    else {
      const unfit = commanders.filter((card) => card.data && !canCommand(card.data) && !/\bBackground\b/.test(card.data.kind));
      if (unfit.length) problem(`${unfit.map((card) => card.name).join(', ')}: non può essere comandante`, unfit);
      if (counts.commander > 2) problem(`Comandanti: ${counts.commander}, al massimo 2`, commanders);
      else if (counts.commander === 2) notes.push('Due comandanti: controlla che abbiano Compagni, Amici per sempre o un Background.');
      if (commanders.every((card) => card.data)) outOfColour([...main, ...commanders], commanders.flatMap((card) => card.data?.colors ?? []), 'del comandante');
    }
  } else if (game === 'magic') {
    size(counts.main, 60, null, 'Mazzo');
    size(counts.side, 0, 15, 'Sideboard');
  } else if (game === 'yugioh') {
    size(counts.main, 40, 60, 'Main Deck');
    size(counts.extra, 0, 15, 'Extra Deck');
    size(counts.side, 0, 15, 'Side Deck');
    const misplaced = played.filter((card) => card.role === 'extra' && card.data && !isExtraDeck(card.data));
    if (misplaced.length) problem(`${misplaced.map((card) => card.name).join(', ')}: non va nell’Extra Deck`, misplaced);
    if (format === 'genesys') {
      const costly = played.filter((card) => card.data?.points);
      const spent = (cards: DeckCard[]) => cards.reduce((sum, card) => sum + (card.data?.points ?? 0) * card.copies, 0);
      points = spent(costly);
      if (points > GENESYS_CAP) problem(`Punti Genesys: ${points}, ${points - GENESYS_CAP} di troppo (massimo ${GENESYS_CAP})`, costly);
      const dearest = byIdentity(costly).sort((a, b) => spent(b) - spent(a));
      if (dearest.length) notes.push(`Punti: ${dearest.slice(0, 8).map((cards) => `${cards[0].name} ${spent(cards)}`).join(', ')}${dearest.length > 8 ? '…' : ''}.`);
      const unpriced = byIdentity(played.filter((card) => card.data && !card.data.legal?.genesys));
      if (unpriced.length) notes.push(`Punti non disponibili per ${unpriced.slice(0, 3).map(([card]) => card.name).join(', ')}${unpriced.length > 3 ? '…' : ''}: il totale può essere più alto.`);
      notes.push(`Il limite normale è ${GENESYS_CAP} punti, ma ogni torneo può sceglierne un altro.`);
    }
  } else if (game === 'onepiece') {
    const leaders = main.filter((card) => card.data?.kind === 'Leader');
    counts.main -= copiesOf(leaders);
    if (copiesOf(leaders) !== 1) problem(leaders.length ? `Leader: ${copiesOf(leaders)}, ne serve uno solo` : 'Manca il Leader', leaders);
    size(counts.main, 50, 50, 'Mazzo');
    if (leaders.length === 1 && leaders[0].data?.colors) {
      const allowed = leaders[0].data.colors;
      const wrong = main.filter((card) => card.data?.colors?.length && !card.data.colors.some((color) => allowed.includes(color)));
      if (wrong.length) problem(`${plural(byIdentity(wrong).length, 'carta di un colore', 'carte di un colore')} che il Leader non ha: ${byIdentity(wrong).slice(0, 4).map(([card]) => card.name).join(', ')}`, wrong);
    }
    const byCode = new Map(byIdentity(played).map((cards) => [cards[0].identity.replace(/^onepiece:/, ''), cards]));
    for (const [code, cards] of byCode) {
      // Each pair is said by both its cards: once is enough.
      for (const other of cards[0].data?.notWith ?? []) {
        const partner = byCode.get(other);
        if (partner && code < other) problem(`${cards[0].name} (${code}) e ${partner[0].name} (${other}): non possono stare nello stesso mazzo`, [...cards, ...partner]);
      }
    }
  } else if (game === 'pokemon') {
    size(counts.main, 60, 60, 'Mazzo');
    if (main.length && main.every((card) => card.data) && !main.some((card) => card.data && isBasicPokemon(card.data))) problem('Serve almeno un Pokémon Base');
    for (const [word, what] of [['ACE SPEC', 'ASSO TATTICO'], ['Radiant', 'Pokémon lucenti']] as const) {
      const cards = main.filter((card) => card.data?.kind.endsWith(word));
      if (copiesOf(cards) > 1) problem(`${what}: ${copiesOf(cards)}, al massimo 1 nel mazzo`, cards);
    }
  } else if (game === 'lorcana') {
    size(counts.main, 60, null, 'Mazzo');
    const inks = [...new Set(main.flatMap((card) => card.data?.colors ?? []))];
    if (inks.length > 2) problem(`Inchiostri: ${inks.length} (${inks.join(', ')}), al massimo 2`);
  } else {
    const kind = (word: string) => main.filter((card) => card.data?.kind.startsWith(word));
    const legends = kind('Legend');
    const runes = kind('Rune');
    const fields = kind('Battlefield');
    counts.main -= copiesOf([...legends, ...runes, ...fields]);
    if (copiesOf(legends) !== 1) problem(legends.length ? `Leggende: ${copiesOf(legends)}, ne serve una sola` : 'Manca la Leggenda', legends);
    size(counts.main, 40, null, 'Mazzo');
    size(copiesOf(runes), 12, 12, 'Rune');
    size(copiesOf(fields), 3, 3, 'Campi di battaglia');
    size(counts.side, 0, 8, 'Sideboard');
    const signature = main.filter((card) => card.data?.kind.endsWith('Signature'));
    if (copiesOf(signature) > 3) problem(`Carte Signature: ${copiesOf(signature)}, al massimo 3 in tutto`, signature);
    if (legends.length === 1 && legends[0].data?.colors) outOfColour([...main, ...side].filter((card) => !fields.includes(card)), legends[0].data.colors, 'della Leggenda');
    notes.push('La lista delle carte bandite di Riftbound non è disponibile: controllala sul sito ufficiale.');
  }
  return { problems, notes, counts, ...(points !== undefined ? { points } : {}) };
}

/** The mark shown on a card of a deck with a format, or null when it is simply legal. */
export function legalityMark(data: CardData | undefined, format: string | null): { label: string; severe: boolean } | null {
  switch (format ? data?.legal?.[format] : undefined) {
    case 'banned': return { label: 'BANDITA', severe: true };
    case 'not_legal': return { label: 'NON LEGALE', severe: true };
    case 'restricted':
    case 'limited': return { label: 'LIM. 1', severe: false };
    case 'semi': return { label: 'LIM. 2', severe: false };
    default: return format === 'genesys' && data?.points ? { label: `${data.points} PT`, severe: false } : null;
  }
}

// --- Statistics -------------------------------------------------------------------------------------

export type Bar = { label: string; count: number };
export type DeckStats = { curveLabel: string; curve: Bar[]; average: number | null; colors: Bar[]; kinds: Bar[]; counter: { total: number; cards: number } | null };

const CURVE_LABELS: Record<GameId, string> = { magic: 'Curva di mana', yugioh: 'Livelli e ranghi', onepiece: 'Costi', pokemon: 'Costi', lorcana: 'Curva dell’inchiostro', riftbound: 'Costi in energia' };
const COLOR_LABELS: Record<string, string> = {
  W: 'Bianco', U: 'Blu', B: 'Nero', R: 'Rosso', G: 'Verde', Red: 'Rosso', Green: 'Verde', Blue: 'Blu', Purple: 'Viola', Black: 'Nero', Yellow: 'Giallo',
  Amber: 'Ambra', Amethyst: 'Ametista', Emerald: 'Smeraldo', Ruby: 'Rubino', Sapphire: 'Zaffiro', Steel: 'Acciaio',
  Fire: 'Fuoco', Water: 'Acqua', Grass: 'Erba', Lightning: 'Lampo', Psychic: 'Psico', Fighting: 'Lotta', Darkness: 'Oscurità', Metal: 'Metallo', Fairy: 'Folletto', Dragon: 'Drago', Colorless: 'Incolore',
  Fury: 'Furia', Calm: 'Calma', Mind: 'Mente', Body: 'Corpo', Chaos: 'Caos', Order: 'Ordine',
};
export const colorLabel = (color: string) => COLOR_LABELS[color] ?? color;

/** The one kind a card is counted under. */
export function mainKind(game: GameId, data: CardData): string {
  const kind = data.kind.split('//')[0];
  if (game === 'magic') {
    for (const [word, label] of [['Land', 'Terre'], ['Creature', 'Creature'], ['Planeswalker', 'Planeswalker'], ['Battle', 'Battaglie'], ['Instant', 'Istantanei'], ['Sorcery', 'Stregonerie'], ['Artifact', 'Artefatti'], ['Enchantment', 'Incantesimi']]) if (kind.includes(word)) return label;
    return 'Altro';
  }
  if (game === 'yugioh') return kind === 'spell' ? 'Magie' : kind === 'trap' ? 'Trappole' : 'Mostri';
  const word = kind.split(' ')[0];
  return ({ Pokemon: 'Pokémon', Trainer: 'Allenatore', Energy: 'Energie', Character: 'Personaggi', Action: 'Azioni', Item: 'Oggetti', Location: 'Luoghi', Event: 'Eventi', Stage: 'Luoghi', Unit: 'Unità', Spell: 'Magie', Gear: 'Equipaggiamenti', Rune: 'Rune', Battlefield: 'Campi di battaglia', Legend: 'Leggenda' } as Record<string, string>)[word] ?? word;
}

export function deckStats(game: GameId, all: DeckCard[]): DeckStats {
  const cards = all.filter((card) => card.data && card.role !== 'side' && card.role !== 'maybe' && !outsideDeck(game, card));
  const tally = (entries: [string, number][]) => {
    const map = new Map<string, number>();
    for (const [label, count] of entries) map.set(label, (map.get(label) ?? 0) + count);
    return [...map].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
  };
  const costs = cards.flatMap((card) => {
    const data = card.data as CardData;
    // Lands have no cost to count; a Leader or a Legend is not drawn.
    if (/\bLand\b/.test(data.kind) || /^(Leader|Legend|Rune|Battlefield)/.test(data.kind)) return [];
    const value = game === 'yugioh' ? data.level : data.cost;
    return value === undefined ? [] : [{ value: Math.floor(value), copies: card.copies }];
  });
  const highest = Math.min(game === 'yugioh' ? 12 : 10, Math.max(0, ...costs.map((item) => item.value)));
  const lowest = Math.min(game === 'yugioh' ? 12 : 1, ...costs.map((item) => item.value));
  const cap = game === 'yugioh' ? 12 : game === 'magic' ? 7 : 10;
  const curve = costs.length
    ? Array.from({ length: Math.min(highest, cap) - Math.max(0, lowest) + 1 }, (_, index) => {
      const value = Math.max(0, lowest) + index;
      const last = value === cap && highest > cap;
      return { label: last ? `${value}+` : String(value), count: costs.filter((item) => (last ? item.value >= value : item.value === value)).reduce((sum, item) => sum + item.copies, 0) };
    })
    : [];
  const counters = cards.map((card) => ({ copies: card.copies, value: Number(card.data?.stats?.find(([label]) => label === 'Counter')?.[1] ?? 0) || 0 })).filter((item) => item.value > 0);
  const total = costs.reduce((sum, item) => sum + item.copies, 0);
  return {
    curveLabel: CURVE_LABELS[game],
    curve,
    average: total ? costs.reduce((sum, item) => sum + item.value * item.copies, 0) / total : null,
    colors: game === 'yugioh'
      ? tally(cards.filter((card) => card.data?.attribute && !/^(spell|trap)$/.test(card.data.kind)).map((card) => [card.data?.attribute as string, card.copies]))
      : tally(cards.flatMap((card) => (card.data?.colors ?? []).map((color) => [colorLabel(color), card.copies] as [string, number]))),
    kinds: tally(cards.map((card) => [mainKind(game, card.data as CardData), card.copies])),
    counter: game === 'onepiece' && cards.length ? { total: counters.reduce((sum, item) => sum + item.value * item.copies, 0), cards: counters.reduce((sum, item) => sum + item.copies, 0) } : null,
  };
}

// --- Drawing ----------------------------------------------------------------------------------------

/** The cards that are shuffled: no commander, Leader, Legend, runes, Extra or Side Deck. */
export function drawPile(game: GameId, all: DeckCard[]): DeckCard[] {
  return all.filter((card) => card.role === 'main' && !outsideDeck(game, card) && !(game === 'yugioh' && isExtraDeck(card.data))
    && !(game === 'onepiece' && card.data?.kind === 'Leader') && !(game === 'riftbound' && /^(Legend|Rune|Battlefield)/.test(card.data?.kind ?? '')));
}

export const HAND_SIZE: Record<GameId, number> = { magic: 7, yugioh: 5, onepiece: 5, pokemon: 7, lorcana: 7, riftbound: 4 };

/** A shuffled deck, one entry per copy. */
export function shuffled(pile: DeckCard[], random: () => number = Math.random): DeckCard[] {
  const cards = pile.flatMap((card) => Array.from({ length: card.copies }, () => card));
  for (let index = cards.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [cards[index], cards[other]] = [cards[other], cards[index]];
  }
  return cards;
}

/** Chance of seeing at least one of `copies` cards among the first `drawn` of a deck of `size`. */
export function chanceOfOne(size: number, copies: number, drawn: number): number {
  if (size <= 0 || copies <= 0 || drawn <= 0) return 0;
  if (copies + drawn > size) return 1;
  let none = 1;
  for (let index = 0; index < drawn; index += 1) none *= (size - copies - index) / (size - index);
  return 1 - none;
}
