import { describe, expect, it } from '@jest/globals';
import { expansionsFor } from '../catalog/setAliases';

const list = (...names: string[]) => names.map((name) => ({ name }));
const names = (game: string, sets: { name: string }[], set: string) => expansionsFor(game, sets, set).map((item) => item.name);

describe('expansionsFor', () => {
  const yugioh = list('2014 Mega-Tins', '2014 Mega-Tins Mega-Pack', '2025 Mega-Tin Mega Pack', "Legendary Collection 4: Joey's World", 'Legendary Collection 4: Mega Pack', 'Dark Revelation 2',
    'Premium Gold', 'Premium Gold 2', 'Duelist Pack: Yusei Fudo', 'Duelist Pack: Yusei Fudo 2', "Collector's Tins 2012", 'Phantom Nightmare', 'Structure Deck: The Dark Emperor');
  it.each([
    ['2025 Mega-Pack Tin', '2025 Mega-Tin Mega Pack'],
    ['2014 Mega-Tin Mega Pack', '2014 Mega-Tins Mega-Pack'],
    ["Legendary Collection 4: Joey's World Mega Pack", 'Legendary Collection 4: Mega Pack'],
    ['Dark Revelation Volume 2', 'Dark Revelation 2'],
    ['Premium Gold: Return of the Bling', 'Premium Gold 2'],
    ['Duelist Pack: Yusei 2', 'Duelist Pack: Yusei Fudo 2'],
    ['Collectible Tins 2012 Wave 2.5', "Collector's Tins 2012"],
    ['Phantom Nightmare', 'Phantom Nightmare'],
    ['The Dark Emperor Structure Deck', 'Structure Deck: The Dark Emperor'],
  ])('Yu-Gi-Oh!: %s', (ours, theirs) => expect(names('yugioh', yugioh, ours)).toEqual([theirs]));

  const magic = list('Commander', 'Legends', 'Commander: Innistrad Crimson Vow', 'Commander: Innistrad Crimson Vow Collectors', 'Commander: Aetherdrift', 'Aetherdrift', 'Aetherdrift Collectors',
    'Aetherdrift Promos', 'Aetherdrift Prerelease', 'Ixalan', 'Ixalan Prerelease', 'Mystical Archive', 'Secrets of Strixhaven Mystical Archive', 'The Lord of the Rings', 'The Lord of the Rings Collectors');
  it.each([
    ['Aetherdrift', ['Aetherdrift', 'Aetherdrift Collectors', 'Aetherdrift Promos']],
    ['Aetherdrift Tokens', ['Aetherdrift', 'Aetherdrift Collectors']],
    ['Aetherdrift Commander', ['Commander: Aetherdrift']],
    ['Aetherdrift Promos', ['Aetherdrift Promos', 'Aetherdrift Prerelease']],
    ['Ixalan Promos', ['Ixalan Prerelease']],
    ['Crimson Vow Commander', ['Commander: Innistrad Crimson Vow', 'Commander: Innistrad Crimson Vow Collectors']],
    ['Commander 2011', ['Commander']],
    ['Strixhaven Mystical Archive', ['Mystical Archive']],
    ['The Lord of the Rings: Tales of Middle-earth', ['The Lord of the Rings', 'The Lord of the Rings Collectors']],
    // Not the first expansion that shares a common word.
    ['Darkhold Destiny Commander', []],
    ['Marvel Legends Series Inserts', []],
  ])('Magic: %s', (ours, theirs) => expect(names('magic', magic, ours)).toEqual(theirs));

  it('Pokémon and Riftbound', () => {
    expect(names('pokemon', list('Advent of Arceus', 'Platinum Arceus'), 'Arceus')).toEqual(['Platinum Arceus']);
    expect(names('riftbound', list('Judge Promos', 'Promos'), 'Riftbound Judge Promotional Cards')).toEqual(['Judge Promos']);
  });
});

it('looks for Magic promos numbered after the set among the Buy a Box ones, last', () => {
  expect(names('magic', list('Buy a Box', 'Core Set 2021', 'Core Set 2021 Collectors'), 'Core Set 2021')).toEqual(['Core Set 2021', 'Core Set 2021 Collectors', 'Buy a Box']);
  expect(names('magic', list('Buy a Box'), 'Unknown Set')).toEqual([]);
});
