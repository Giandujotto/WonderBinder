/** Deck lists as text: read from what other sites export, and written the same way. Pure functions. */
import type { GameId } from '../db/cards';
import type { Role } from './rules';

export type ListLine = {
  copies: number;
  role: Role;
  /** Name as written, without set and number. */
  name?: string;
  /** One Piece, Riftbound or Pokémon code: "OP01-024", "OGN-066", "SVI 25". */
  code?: string;
  /** Yu-Gi-Oh! passcode, from .ydk files. */
  passcode?: string;
  text: string;
};
export type ParsedList = { lines: ListLine[]; unread: string[] };

const HEADERS: [RegExp, Role][] = [
  [/^(maybe ?board|maybe ?list|maybe|forse|considering)$/, 'maybe'],
  [/^(commanders?|comandant[ei])$/, 'commander'],
  [/^(side ?board|side ?deck|side ?list|side)$/, 'side'],
  [/^(extra ?deck|extra)$/, 'extra'],
  [/^(deck|main ?deck|main|main ?board|mazzo|mazzo principale|principale|leader|legend|leggenda|champion|battlefields?|runes?|rune pool|monsters?|mostri|spells?|magie|traps?|trappole|creatures?|creature|lands?|terre|planeswalkers?|artifacts?|enchantments?|instants?|sorcer(y|ies)|characters?|events?|stages?|pokemon|trainers?|energy|actions?|items?|locations?|songs?|units?|gears?|companion)$/, 'main'],
];

const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** "Sideboard (15):", "== Extra Deck ==", "Pokémon: 12" → the section it opens. */
function headerRole(line: string): Role | null {
  const text = fold(line).replace(/^[=\-#/*[\]\s]+|[=\-*[\]\s]+$/g, '').replace(/\s*[:(-]?\s*\d*\s*(cards?|carte)?\s*\)?\s*:?$/, '').trim();
  return HEADERS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

const CODES: Partial<Record<GameId, RegExp>> = {
  onepiece: /\b((?:OP|ST|EB|PRB)\d{2}-\d{3}|P-\d{3})\b/i,
  riftbound: /\b([A-Z]{3}-\d{3}[a-z*]?)(?:\/\d{3})?/i,
  pokemon: /\s([A-Z]{2,3}(?:-[A-Z]{2})?\s(?:[A-Z]{0,4})\d{1,3})$/,
};

export function parseDeckList(game: GameId, text: string): ParsedList {
  const lines: ListLine[] = [];
  const unread: string[] = [];
  let role: Role = 'main';
  const add = (line: ListLine) => {
    const same = lines.find((other) => other.role === line.role && other.passcode === line.passcode && other.code === line.code && fold(other.name ?? '') === fold(line.name ?? ''));
    if (same) same.copies += line.copies;
    else lines.push(line);
  };
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    // .ydk files: "#main", "#extra", "!side", then one passcode per copy.
    if (/^#created/i.test(line)) continue;
    if (/^[#!](main|extra|side)$/i.test(line)) { role = line.slice(1).toLowerCase() as Role; continue; }
    if (game === 'yugioh' && /^\d{4,10}$/.test(line)) { add({ copies: 1, role, passcode: String(Number(line)), text: line }); continue; }
    const header = headerRole(line);
    // "2 Forest" is a card, "Lands (24)" and "Deck" are not.
    if (header && !/^\d+\s*x?\s+\S/i.test(line)) { role = header; continue; }
    if (/^(#|\/\/|total cards|name\b|about$)/i.test(line)) continue;
    let rest = line;
    let own = role;
    if (/^SB:/i.test(rest)) { own = 'side'; rest = rest.replace(/^SB:\s*/i, ''); }
    // "4 Name", "4x Name", "4xOP01-024", "Name x4".
    let copies = 1;
    const before = rest.match(/^(\d{1,3})\s*[x×]?\s*(?=\D)/i);
    const after = before ? null : rest.match(/\s+[x×](\d{1,3})$/i);
    if (before && /^(\d{1,3})(\s|[x×])/i.test(rest)) { copies = Number(before[1]); rest = rest.slice(before[0].length); }
    else if (after) { copies = Number(after[1]); rest = rest.slice(0, after.index); }
    if (/\*CMDR\*/i.test(rest)) own = 'commander';
    rest = rest.replace(/\*[A-Z]+\*/gi, '').trim();
    const code = rest.match(CODES[game] ?? /$^/)?.[1]?.toUpperCase();
    if (code) rest = rest.replace(CODES[game] as RegExp, ' ').replace(/^[\s\-–|]+|[\s\-–|]+$|\(\s*\)|\[\s*\]/g, '').trim();
    // "Lightning Bolt (2XM) 117", "Lightning Bolt [2XM]", "… #117".
    const name = rest.replace(/\s+#\d+\S*$/, '').replace(/\s+[([][A-Z0-9_-]{2,6}[)\]]\s*[A-Z]{0,4}-?\d*[a-z★†]?\s*(\[[^\]]*\])?$/i, '').trim();
    if (!copies || copies > 250 || (!code && !/\p{L}/u.test(name))) { unread.push(line); continue; }
    add({ copies, role: own, name: name || undefined, code, text: line });
  }
  return { lines, unread };
}

export type ExportCard = { copies: number; role: Role; nameEn: string; code?: string | null; passcode?: string | null };

const HEADINGS: Record<Role, string> = { commander: 'Commander', main: 'Deck', extra: 'Extra Deck', side: 'Sideboard', maybe: 'Maybeboard' };

/** A list other sites and apps read: "4 Lightning Bolt", with English names and One Piece codes. */
export function deckListText(game: GameId, cards: ExportCard[]): string {
  return (['commander', 'main', 'extra', 'side', 'maybe'] as Role[]).flatMap((role) => {
    const inRole = cards.filter((card) => card.role === role && card.copies > 0);
    if (!inRole.length) return [];
    return [[HEADINGS[role], ...inRole.map((card) => (game === 'onepiece' && card.code ? `${card.copies}x${card.code} ${card.nameEn}` : `${card.copies} ${card.nameEn}`))].join('\n')];
  }).join('\n\n');
}

/** A .ydk list, or null when a card has no passcode. */
export function ydkText(cards: ExportCard[]): string | null {
  const wanted = cards.filter((card) => card.role !== 'maybe');
  if (!wanted.length || wanted.some((card) => !/^\d+$/.test(card.passcode ?? ''))) return null;
  const part = (roles: Role[]) => wanted.filter((card) => roles.includes(card.role)).flatMap((card) => Array.from({ length: card.copies }, () => card.passcode as string));
  return ['#created by WonderBinder', '#main', ...part(['main', 'commander']), '#extra', ...part(['extra']), '!side', ...part(['side'])].join('\n');
}
