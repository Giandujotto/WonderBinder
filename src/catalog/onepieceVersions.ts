/**
 * Versions of a One Piece card: the catalog writes them in the card name, "Shanks (Parallel) (Manga)".
 * Pure functions, so they can be tested on their own.
 */
import type { CatalogPrinting } from './types';

/** Name tags that say the version; every other tag is an alias that belongs to the name ("Mr.2 (Bentham)"). */
const VERSION_TAG = /alternate|parallel|manga|^SPR?$|^TR$|reprint|foil|full art|dash pack|box topper|wanted|art$|^gold|^silver|^gem$|signature|stamp|heroine leader|yabuki/i;
const ALIASES = /^(Bentham|Galdino|Daz\.? ?Bonez|Zala|Mikita|Marianne|Babe|Drophy|Grandma Nyon|Brownbeard|Navy)$/i;
const NUMBER_TAG = /^(\d+|(OP|ST|EB|PRB)\d+(-\d+)?|P-\d+)$/i;

const translate = (tag: string) => {
  if (/^(alternate art|parallel)$/i.test(tag)) return 'Arte alternativa';
  if (/^spr?$/i.test(tag)) return 'SP';
  if (/^reprint$/i.test(tag)) return 'Ristampa';
  if (/^wanted poster$/i.test(tag)) return 'Wanted';
  return tag;
};

/** "Shanks (120) (Parallel) (Manga)" → name "Shanks", label "Arte alternativa · Manga". */
export function readOnePieceName(raw: string, imageId: string, promo = false): { name: string; label: string } {
  const labels: string[] = [];
  const name = raw
    .replace(/\s*\(([^()]*)\)/g, (whole, tag: string) => {
      if (NUMBER_TAG.test(tag)) return '';
      if (ALIASES.test(tag) || (!promo && !VERSION_TAG.test(tag))) return whole;
      const label = translate(tag);
      if (!labels.includes(label)) labels.push(label);
      return '';
    })
    .replace(/\s+-\s+(?:(?:OP|ST|EB|PRB)\d+|P)-\d+/i, '')
    .trim();
  if (!labels.length) labels.push(promo ? 'Promo' : /_p/i.test(imageId) ? 'Variante' : /_r/i.test(imageId) ? 'Ristampa' : 'Normale');
  return { name, label: labels.join(' · ') };
}

/**
 * DON!! cards have no code: the artwork is written in the name, "DON!! Card (Luffy) (Gold)" →
 * name "DON!! (Luffy)", label "Gold". The plain card is just "DON!!".
 */
export function readDonName(raw: string): { name: string; label: string } {
  const tags = [
    ...raw.replace(/[([].*$/, '').split('//').slice(1),
    ...[...raw.matchAll(/[([]([^()[\]]*)[)\]]/g)].map((match) => match[1]),
  ].map((tag) => tag.trim()).filter(Boolean);
  // "(Double Pack Set Vol. 11) (Impel Down)": the artwork can come after the product it was in.
  const artwork = tags.length > 1 && /\b(pack|set)\b/i.test(tags[0]) && !/^winner$/i.test(tags[1]) ? 1 : 0;
  const subject = tags[artwork];
  const label = tags.filter((_, index) => index !== artwork).join(' · ');
  return { name: subject ? `DON!! (${subject})` : 'DON!!', label: label || 'Normale' };
}

export const isDonName = (name: string | undefined | null) => /^DON!!/i.test(name ?? '');

/**
 * Whether a marketplace name ("DON!! Card (Luffy) (Gold)", version included) is this DON!! card.
 * Strict on purpose: "Gear 4 Luffy" is not "Luffy", and Gold copies cost far more than ordinary ones.
 */
export function sameDon(offered: string, card: { name: string; nameEn?: string | null }): boolean {
  if (!isDonName(offered.trim())) return false;
  const words = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/don!!/g, ' ').replace(/non-?\s?foil/g, ' ').replace(/[^a-z0-9]+/g, ' ').replace(/\b(card|normale)\b/g, ' ').split(' ').filter(Boolean).sort().join(' ');
  return words(offered) === words(card.name);
}

/** A different artwork from the ordinary card, from a version label or a saved card's name. */
export const isAlternateLabel = (label: string | undefined | null) =>
  /arte alternativa|alternate|alt art|parallel|manga|\bSPR?\b|wanted|variante/i.test(label ?? '');
const isSpecial = (printing: CatalogPrinting) => /\bSP\b/.test(printing.finishLabel ?? '');
/** The star next to the rarity was introduced with OP-04: earlier alternate arts do not have it. */
const isBeforeStar = (printing: CatalogPrinting) => /^OP-?0[1-3]$/i.test(printing.setCode ?? '');

/** What the scanner saw next to the code; `star` is null when it could not look. */
export type OnePieceMarks = { star: boolean | null; special: boolean; /** The box next to the code, when read. */ rarity?: string | null };

/**
 * The version that agrees with the marks printed on the card. `certain` is false when other
 * versions look the same to the scanner (reprints, old alternate arts, manga…).
 */
export function pickOnePieceVersion(printings: CatalogPrinting[], marks: OnePieceMarks): { printing: CatalogPrinting; certain: boolean } | null {
  if (!printings.length) return null;
  const alternate = (p: CatalogPrinting) => isAlternateLabel(p.finishLabel) && !isSpecial(p);
  let candidates: CatalogPrinting[] = [];
  if (marks.special) candidates = printings.filter(isSpecial);
  else if (marks.star) {
    candidates = printings.filter((p) => alternate(p) && !isBeforeStar(p));
    if (!candidates.length) candidates = printings.filter(alternate);
  }
  let seen = candidates.length > 0;
  if (!seen) candidates = printings.filter((p) => !isAlternateLabel(p.finishLabel));
  if (!candidates.length) candidates = printings;
  // "TR" is printed in a rarity of its own; the others rarely change, and SP cards are listed with either.
  const sameRarity = marks.rarity && !marks.special ? candidates.filter((p) => p.rarity === marks.rarity) : [];
  if (sameRarity.length) {
    candidates = sameRarity;
    if (marks.rarity === 'TR') seen = true;
  }
  // The set in the code comes first, then the simplest version (plain "Arte alternativa" before manga).
  const code = (value: string | undefined) => (value ?? '').replace(/-/g, '').toUpperCase();
  const own = (p: CatalogPrinting) => code(p.setCode) === (p.collectorNumber ?? '').split('-')[0].toUpperCase();
  const rank = (p: CatalogPrinting) => (own(p) ? 0 : 100) + (p.finishLabel === 'Normale' || p.finishLabel === 'Arte alternativa' ? 0 : 10) + (p.finishLabel?.split(' · ').length ?? 1);
  const printing = [...candidates].sort((a, b) => rank(a) - rank(b))[0];
  return { printing, certain: printings.length === 1 || (seen && candidates.length === 1) };
}
