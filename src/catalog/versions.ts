import type { GameId } from '../db/cards';
import type { CatalogPrinting } from './types';

/** Games where a copy is foil or not. For Yu-Gi-Oh! the rarity says it, for One Piece the version. */
export const hasFinish = (game: GameId) => game !== 'yugioh' && game !== 'onepiece';

/**
 * Versions of a card inside one set, with the language left out: the language is chosen apart,
 * so an Italian and an English printing of the same version are one choice.
 */
export type CardVersion = { key: string; label: string; printings: CatalogPrinting[] };

/** "MAMS-IT040" → "MAMS-040", "LAVD-ITL06" → "LAVD-L06": Yu-Gi-Oh! numbers carry the region of the language. */
export function numberWithoutLanguage(number: string | undefined) {
  return (number ?? '').replace(/^([A-Z0-9]{2,5})-(?:EN|IT|DE|FR|SP|PT|JP|JA|AE|KR|E|G|F|S|P|I)(?=[A-Z]?\d)/i, '$1-');
}

/** The finish label without the language part, e.g. "IT · Foil" → "Foil". */
export function finishWithoutLanguage(printing: CatalogPrinting) {
  const language = printing.language?.toUpperCase();
  return (printing.finishLabel ?? '').split(' · ').filter((part) => part && part !== language).join(' · ');
}

export function versionKeyOf(printing: CatalogPrinting) {
  // Magic: the number is the version. Scryfall marks "Variante" on the English printing only.
  if (printing.game === 'magic' && printing.collectorNumber) return `${printing.collectorNumber}|`;
  return `${numberWithoutLanguage(printing.collectorNumberLabel ?? printing.collectorNumber)}|${finishWithoutLanguage(printing)}`;
}

function versionLabel(printing: CatalogPrinting) {
  const raw = printing.collectorNumberLabel ?? printing.collectorNumber;
  const number = raw ? (printing.collectorNumberLabel ? numberWithoutLanguage(raw) : `#${raw}`) : '';
  return [number, finishWithoutLanguage(printing)].filter(Boolean).join(' · ') || 'Versione unica';
}

/** Groups the printings of one set into versions, by number (catalog order within the same number). */
export function versionsOf(printings: CatalogPrinting[]): CardVersion[] {
  const versions = new Map<string, CardVersion>();
  for (const printing of printings) {
    const key = versionKeyOf(printing);
    const version = versions.get(key);
    if (version) {
      version.printings.push(printing);
      // The most detailed label of the languages.
      const label = versionLabel(printing);
      if (label.length > version.label.length) version.label = label;
    } else versions.set(key, { key, label: versionLabel(printing), printings: [printing] });
  }
  const numberOfKey = (key: string) => key.split('|')[0];
  return [...versions.values()].sort((x, y) => numberOfKey(x.key).localeCompare(numberOfKey(y.key), undefined, { numeric: true }));
}

/** The printing of a version in the chosen language, else English, else the first one. */
export function printingInLanguage(printings: CatalogPrinting[], language: string | null | undefined) {
  return printings.find((p) => p.language === language) ?? printings.find((p) => p.language === 'en') ?? printings[0];
}

/**
 * The only finish a Magic printing exists in, from its label ("Foil" for prerelease promos):
 * true when it is foil only, false when it is non-foil only, null when both exist or it is unknown.
 */
export function onlyFoil(printing: CatalogPrinting | undefined): boolean | null {
  const part = printing?.finishLabel?.split(' · ').find((item) => /^(Normale|Foil|Etched)(\/(Normale|Foil|Etched))*$/.test(item));
  if (!part) return null;
  const finishes = part.split('/');
  if (finishes.includes('Normale')) return finishes.length === 1 ? false : null;
  return true;
}
