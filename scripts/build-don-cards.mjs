// Writes src/catalog/donCards.json: the DON!! cards OPTCG API lacks, from TCGCSV (a free daily copy of
// TCGplayer's catalog). Run it when a new set comes out: node scripts/build-don-cards.mjs
import { writeFileSync } from 'node:fs';

const HEADERS = { 'User-Agent': 'WonderBinder/1.0', Accept: 'application/json' };
const read = async (url) => {
  const response = await fetch(url, { headers: HEADERS });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.json();
};
const plain = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, '');
const setKey = (code) => code.toUpperCase().replace(/^([A-Z]+)-(?=\d)/, '$1');

const [sets, dons, { results: groups }] = await Promise.all([
  read('https://optcgapi.com/api/allSets/'), read('https://optcgapi.com/api/allDonCards/'), read('https://tcgcsv.com/tcgplayer/68/groups'),
]);
const setOf = new Map(sets.map((set) => [setKey(set.set_id), set]));
// Each card of the live list stands for one card here, so two alike in different sets both stay.
const known = dons.map((don) => ({ name: plain(don.card_name), full: plain(don.optcg_don_name ?? ''), set: plain(don.set_name ?? ''), don }));

/** The name the live list gives the set, so both kinds sit together. */
const liveName = new Map(dons.filter((don) => don.set_name).map((don) => [plain(don.set_name), don.set_name]));
const extra = [];
for (let start = 0; start < groups.length; start += 4) {
  const chunk = groups.slice(start, start + 4);
  const lists = await Promise.all(chunk.map((group) => read(`https://tcgcsv.com/tcgplayer/68/${group.groupId}/products`)));
  chunk.forEach((group, index) => {
    for (const product of lists[index].results.filter((item) => /^don!!/i.test(item.name))) {
      const code = group.abbreviation ?? '';
      const promo = code === 'OP-PR' || code === 'OP-DD';
      const set = setOf.get(setKey(code));
      const plainSet = plain(set?.set_name ?? group.name.replace(/^[^:]*: /, ''));
      const at = known.findIndex((item) => item.name === plain(product.name) && (item.set ? item.set === plainSet || (promo && item.set.includes('promotion')) || plain(group.name).includes(item.set) : item.full.includes(plainSet)));
      if (at >= 0) {
        const [{ don }] = known.splice(at, 1);
        // Listed there without a picture: only the picture is needed.
        if (!don.card_image) extra.push({ card_name: don.card_name, set_name: don.set_name ?? '', set_id: don.set_id ?? '', card_image: product.imageUrl.replace('_200w', '_in_1000x1000'), thumbnail: product.imageUrl });
        continue;
      }
      const early = code.endsWith(' PRE');
      const setName = promo ? 'One Piece Promotion Cards' : set?.set_name ?? group.name.replace(/^[A-Z]+-\d+: /, '');
      extra.push({
        // "DON!! Card Pack Vol. 2" names the pack the card came in.
        card_name: /^DON!! Card Pack/i.test(product.name) ? `DON!! Card (${product.name})` : product.name,
        set_name: liveName.get(plain(setName)) ?? setName,
        set_id: promo ? 'P' : set?.set_id ?? code.replace(' PRE', '').replace(/^([A-Z]+)(?=\d)/, '$1-'),
        card_image: product.imageUrl.replace('_200w', '_in_1000x1000'),
        thumbnail: product.imageUrl,
        ...(early ? { card_name: `${product.name} (Super Pre-Release)` } : {}),
      });
    }
  });
}
extra.sort((a, b) => a.set_id.localeCompare(b.set_id) || a.card_name.localeCompare(b.card_name));
if (extra.length > 400) throw new Error(`Too many (${extra.length}): the two lists no longer match`);
writeFileSync(new URL('../src/catalog/donCards.json', import.meta.url), `${JSON.stringify(extra, null, 1)}\n`);
console.log(`${dons.length} in OPTCG API, ${extra.length} added`);
