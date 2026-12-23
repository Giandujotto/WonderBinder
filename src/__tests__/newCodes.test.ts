import { describe, expect, it } from '@jest/globals';
import { readLorcanaCode, readPokemonCodes, readRiftCode } from '../scanner/codes';

const lines = (...texts: string[]) => texts.map((text, index) => ({ text, top: index * 100, left: 0, height: 20 }));
const codes = new Set(['SVI', 'MEW', 'SVP', 'PAL']);
const pokemon = (...texts: string[]) => readPokemonCodes(lines(...texts), codes)[0];

describe('Pokémon codes', () => {
  it('reads set, language and number of recent cards, letters and digits swapped too', () => {
    expect(pokemon('Pikachu', 'G SVI IT 025/198')).toMatchObject({ set: 'SVI', language: 'it', number: '25', total: 198 });
    expect(pokemon('Pikachu', 'G 5VI 1T O25/I98')).toMatchObject({ set: 'SVI', language: 'it', number: '25', total: 198 });
  });
  it('reads older cards by number and total', () => {
    expect(pokemon('Charizard', '4/102')).toMatchObject({ number: '4', total: 102, set: undefined });
  });
  it('reads special numbers with an S read as 5', () => {
    expect(pokemon('Froakie', '5V11/SV94')).toMatchObject({ number: 'SV11', total: 94 });
    expect(pokemon('Mew', 'TG12/TG30')).toMatchObject({ number: 'TG12', total: 30 });
  });
  it('reads promos', () => {
    expect(pokemon('Lugia', '5WSH069')).toMatchObject({ number: 'SWSH69', prefix: 'SWSH' });
    expect(pokemon('Mew', 'SVP IT 053')).toMatchObject({ set: 'SVP', number: '53' });
  });
  it('does not see codes in the text', () => {
    expect(pokemon('Attacco 120', 'Debolezza x2')).toBeUndefined();
  });
});

describe('Lorcana codes', () => {
  it('reads ordinary, promo and Quest cards', () => {
    expect(readLorcanaCode('14/204 • IT • 3')).toMatchObject({ number: '14', total: '204', language: 'it', set: '3' });
    expect(readLorcanaCode('I4/2O4 IT 3')).toMatchObject({ number: '14', total: '204', language: 'it' });
    expect(readLorcanaCode('26/P2 • EN • 7')).toMatchObject({ number: '26', total: 'P2' });
    expect(readLorcanaCode('4/31 EN Q1')).toMatchObject({ number: '4', total: '31', set: 'Q1' });
    expect(readLorcanaCode('1 TFC • EN • 5/P1')).toMatchObject({ number: '5', total: 'P1' });
  });
  it('ignores short fractions in the text', () => expect(readLorcanaCode('7/10')).toBeNull());
});

describe('Riftbound codes', () => {
  it('reads version marks and misread sets', () => {
    expect(readRiftCode('OGN • 066a/298', ['OGN', 'SFD'])).toMatchObject({ set: 'OGN', number: '066', mark: 'a', total: '298' });
    expect(readRiftCode('0GN • 3OO*/298', ['OGN', 'SFD'])).toMatchObject({ set: 'OGN', number: '300', mark: '*' });
    expect(readRiftCode('ABC 123/298', ['OGN'])).toBeNull();
  });
});
