/**
 * CardTrader's expansions for a set of our catalogs. The two name many sets differently, and one of our
 * sets can be split there ("Aetherdrift" and "Aetherdrift Collectors"). Pure, so it can be tested.
 */
import { findExpansion, isTokenSet, normalize } from './offers';

type Expansion = { name?: unknown; code?: unknown };
/** Our set name, and the expansions to look in, in order. "$1" is the first group of the expression. */
type Alias = [RegExp, ...string[]];

const YUGIOH: Alias[] = [
  [/^2014 Mega-Tin Mega Pack$/, '2014 Mega-Tins Mega-Pack'],
  [/^(\d{4}) Mega-Pack Tin$/, '$1 Mega-Tin Mega Pack'],
  [/^Legendary Collection (\d): .+ Mega Pack$/, 'Legendary Collection $1: Mega Pack'],
  [/^Dark Revelation Volume (\d)$/, 'Dark Revelation $1'],
  [/^Duelist Pack: Yusei (\d)$/, 'Duelist Pack: Yusei Fudo $1'],
  [/^Premium Gold: Return of the Bling$/, 'Premium Gold 2'],
  [/^Premium Pack \(TCG\)$/, 'Premium Pack 1'],
  [/^Gold Series: Haunted Mine$/, 'Gold Series 5: Haunted Mine'],
  [/^Speed Duel Starter Decks: Ultimate Predators$/, 'Starter Deck: Ultimate Predators'],
  [/^Starter Deck: Yu-Gi-Oh! 5D's 2009$/, 'Starter Deck: 2009'],
  [/^Starter Deck 2006$/, 'Starter Deck: GX 2006'],
  [/^Space-Time Showdown Power-Up Pack$/, 'Super Starter: Space-Time Showdown'],
  [/^Super Starter Power-Up Pack$/, 'Super Starter: V for Victory'],
  [/^Noble Knights of the Round Table Power-Up Pack$/, 'Noble Knights of the Round Table Box Set'],
  [/^Master Collection Volume (\d)$/, 'Master Collection Vol. $1'],
  [/^McDonald's Promotional Cards$/, "McDonald's Promo Pack 1"],
  [/^McDonald's Promotional Cards 2$/, "McDonald's Promo Pack 2"],
  [/^Collectible Tins (?:Exclusive )?(\d{4})\b/, "Collector's Tins $1"],
  [/^(\d{4}) Collectible Tins\b/, "Collector's Tins $1"],
  [/^The Lost Art Promotion\b/, 'Lost Art Promos'],
  [/^Duelist League 2010\b/, 'Duelist League 09'],
  [/^Duelist League 2 participation/, 'Duelist League 11'],
  [/^Duelist League 3 participation/, 'Duelist League 12'],
  [/^Mattel Action Figure promotional cards: Series (\d)$/, 'Mattel Action Figure Serie $1'],
  [/^Yu-Gi-Oh! Championship Series \d{4}/, 'Yu-Gi-Oh! Championship Series Prize Cards'],
  [/^Shonen Jump Championship \d{4}/, 'Shonen Jump Championship Series'],
  [/Shonen Jump|^(?:WSJ )?Jump Pack/, 'Shonen Jump Magazine'],
  [/^Yu-Gi-Oh! GX Volume \d+/, 'GX Manga Promos'],
  [/^Yu-Gi-Oh! 5D's Volume \d+/, "5D's Manga Promos"],
  [/^Yu-Gi-Oh! ZEXAL Volume \d+/, 'ZEXAL Manga Promos'],
  [/^Yu-Gi-Oh! ARC-V Volume \d+/, 'ARC-V Manga Promos'],
  [/^Yu-Gi-Oh! R Volume \d+/, 'R Comic Book Promos'],
  [/^Yu-Gi-Oh! The Official Magazine\b/, 'Yu-Gi-Oh! The Official Magazine Promos'],
  [/^Yu-Gi-Oh! 5D's World Championship 20\d\d: (.+) promotional cards$/, "5D's $1 Promotional Cards"],
  [/^Yu-Gi-Oh! ZEXAL World Duel Carnival\b/, 'ZEXAL World Duel Carnival Promos'],
  [/^Yu-Gi-Oh! 5D's Wheelie Breakers\b/, "Yu-Gi-Oh! 5D's Wheelie Breakers Promos"],
  [/^Yu-Gi-Oh! The Falsebound Kingdom\b/, 'The Falsebound Kingdom Promos'],
  [/^Yu-Gi-Oh! Reshef of Destruction\b/, 'Reshef of Destruction Promos'],
  [/^Yu-Gi-Oh! Legacy of the Duelist: Link Evolution\b/, 'Legacy of the Duelist: Link Evolution Promos'],
  [/^Yu-Gi-Oh! .*World Championship Tournament (\d{4})\b/, 'World Championship $1'],
];

const MAGIC: Alias[] = [
  [/^The Lord of the Rings: Tales of Middle-earth$/, 'The Lord of the Rings', 'The Lord of the Rings Collectors', 'The Lord of the Rings Holiday Release', 'The Lord of the Rings: Holiday Release Collectors'],
  [/^Tales of Middle-earth Promos$/, 'The Lord of the Rings Promos', 'The Lord of the Rings Prerelease'],
  [/^Tales of Middle-earth Commander$/, 'Commander: The Lord of the Rings'],
  [/^New Capenna Commander$/, 'Commander: Streets of New Capenna'],
  [/^New Capenna Commander Promos$/, 'Commander: Streets of New Capenna Promos'],
  [/^Neon Dynasty Commander$/, 'Commander: Kamigawa Neon Dynasty'],
  [/^(Crimson Vow|Midnight Hunt) Commander$/, 'Commander: Innistrad $1'],
  [/^Forgotten Realms Commander$/, 'Commander: Adventures in the Forgotten Realms'],
  [/^Warhammer 40,000 Commander$/, 'Universes Beyond: Warhammer 40,000'],
  [/^Teenage Mutant Ninja Turtles Eternal$/, 'Commander: Teenage Mutant Ninja Turtles'],
  [/^Commander 2011$/, 'Commander'],
  [/^Commander 2020$/, 'Commander: Ikoria'],
  [/^Commander 2021$/, 'Commander: Strixhaven'],
  [/^Battle for Baldur's Gate Promos$/, "Commander Legends: Battle for Baldur's Gate Promos", "Commander Legends: Battle for Baldur's Gate Prerelease"],
  [/^Strixhaven Mystical Archive$/, 'Mystical Archive', 'Mystical Archive: Japanese alternate-art'],
  [/^Modern Horizons ([12]) Timeshifts$/, 'Modern Horizons $1: Timeshifted'],
  [/^Mystery Booster Playtest Cards/, 'Mystery Booster: Convention Edition Playtest Cards'],
  [/^Mythic Edition$/, 'Guilds of Ravnica: Mythic Edition', 'Ravnica Allegiance: Mythic Edition', 'War of the Spark: Mythic Edition'],
  [/^RNA Guild Kit$/, 'Ravnica Allegiance: Guild Kits'],
  [/^GRN Ravnica Weekend$/, 'Guilds of Ravnica Promos'],
  [/^RNA Ravnica Weekend$/, 'Ravnica Allegiance Promos'],
  [/^M20 Promo Packs$/, 'Core Set 2020 Promos'],
  [/^Year of the (?:Tiger|Ox) (\d{4})$/, '$1 Lunar New Year'],
  [/^Magic Player Rewards \d{4}$/, 'Player Rewards Promos'],
  [/^Arena League \d{4}$/, 'Arena League Promos'],
  [/^Duels of the Planeswalkers \d{4} Promos$/, 'Duels of the Planeswalkers Promos'],
  [/^30th Anniversary (?:History|Play|Misc) Promos$/, '30th Anniversary Promos'],
  [/^Chronicles Foreign Black Border$/, 'Chronicles Japanese'],
  [/^Fourth Edition Foreign Black Border$/, 'Fourth Edition Black Bordered'],
  // Older sets have no "Promos" there, only the prerelease cards.
  [/^(.+) Promos$/, '$1 Promos', '$1 Prerelease'],
];

const POKEMON: Alias[] = [
  [/^Arceus$/, 'Platinum Arceus'],
  [/^Unseen Forces Unown Collection$/, 'Unown sub-set Unseen Forces'],
  [/^Radiant Collection$/, 'Radiant Collection Legendary Treasure'],
  [/^McDonald's Collection 2021$/, "McDonald's Collection 25th Anniversary"],
  [/^McDonald's Collection (2022|2023)$/, "McDonald's Match Battle $1"],
  [/^McDonald's Collection 2024$/, "McDonald's Dragon Discovery"],
  [/^SVP Black Star Promos$/, 'SV Black Star Promos'],
  [/^(Scarlet & Violet|Mega Evolution) Energy$/, '$1 Energies'],
];

const RIFTBOUND: Alias[] = [
  [/^Riftbound Judge Promotional Cards$/, 'Judge Promos'],
  [/^Riftbound Organized Play Promotional Cards$/, 'Organized Play'],
  [/^Riftbound Promotional Cards$/, 'Promos'],
];

const ALIASES: Record<string, Alias[]> = { yugioh: YUGIOH, magic: MAGIC, pokemon: POKEMON, riftbound: RIFTBOUND };

/** The expansions that can hold a card of this set, the likeliest first; empty when none is known. */
export function expansionsFor<T extends Expansion>(game: string, expansions: T[], setName: string): T[] {
  const named = (name: string) => expansions.find((item) => normalize(item.name) === normalize(name));
  const found: T[] = [];
  const add = (item: T | undefined) => { if (item && !found.includes(item)) found.push(item); };

  const alias = (ALIASES[game] ?? []).find(([pattern]) => pattern.test(setName));
  if (alias) {
    const [pattern, ...targets] = alias;
    const groups = setName.match(pattern) ?? [];
    for (const target of targets) add(named(target.replace('$1', groups[1] ?? '')));
  }
  if (!found.length) add(findExpansion(expansions, setName));
  if (game === 'magic') {
    // Borderless, extended art and the like are in the set for us, in an expansion of their own there.
    for (const item of [...found]) {
      add(named(`${String(item.name)} Collectors`));
      if (/ Promos$/.test(String(item.name))) add(named(String(item.name).replace(/ Promos$/, ' Prerelease')));
    }
    // The promos numbered after the set (M21 #278, IKO #275) are apart there, those of every set together.
    if (found.length && !isTokenSet(setName)) {
      add(named(`${String(found[0].name)} Promos`));
      add(named('Buy a Box'));
    }
  }
  return found;
}
