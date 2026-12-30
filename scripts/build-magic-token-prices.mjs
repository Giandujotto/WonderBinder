// Cardmarket prices of Magic tokens, emblems and dungeons, which Scryfall does not link to Cardmarket.
// Source: the product list and price guide Cardmarket publishes every day as files. Together they are
// about 50 MB, too much for a phone: here they become a small file, by Scryfall id.
//
//   node scripts/build-magic-token-prices.mjs <output.json>
//
// { "id": [trend, foil trend, 1 when the product is certainly this one] }
import { writeFile } from 'node:fs/promises';

const OUTPUT = process.argv[2] ?? 'magic-token-prices.json';
const DOWNLOADS = 'https://downloads.s3.cardmarket.com/productCatalog';
const API = 'https://api.scryfall.com';
const HEADERS = { 'User-Agent': 'WonderBinder/1.0 (token prices build script)', Accept: 'application/json' };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function get(url, body) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(url, { headers: { ...HEADERS, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) }).catch(() => null);
    if (response?.ok) return response.json();
    if (attempt === 5) throw new Error(`${response?.status ?? 'offline'} for ${url}`);
    await sleep(3000 * attempt);
  }
}
/** Every page of a Scryfall search; its search allows about two requests a second. */
async function search(q) {
  const found = [];
  let url = `${API}/cards/search?${new URLSearchParams({ q, unique: 'prints', order: 'set' })}`;
  while (url) {
    const page = await get(url);
    found.push(...page.data);
    url = page.has_more ? page.next_page : null;
    await sleep(500);
  }
  return found;
}

const [{ products }, { priceGuides }, { data: sets }, tokens] = await Promise.all([
  get(`${DOWNLOADS}/productList/products_singles_1.json`),
  get(`${DOWNLOADS}/priceGuide/price_guide_1.json`),
  get(`${API}/sets`),
  search('(t:token or t:emblem or t:dungeon) include:extras'),
]);
if (products.length < 100000 || priceGuides.length < 100000 || tokens.length < 2500) throw new Error('Unexpected lists');

const priceOf = new Map(priceGuides.map((row) => [row.idProduct, row]));
const productOf = new Map(products.map((product) => [product.idProduct, product]));
const parentOf = new Map(sets.map((set) => [set.code, set.parent_set_code ?? set.code]));

// The expansions Cardmarket files a set under, from the ordinary cards Scryfall does link. Asked by
// number, 15 a set: enough to see where the set is.
const parents = [...new Set(tokens.map((token) => parentOf.get(token.set) ?? token.set))];
const wanted = parents.flatMap((set) => Array.from({ length: 15 }, (_, index) => ({ set, collector_number: String(index * 7 + 1) })));
const expansionsOf = new Map(parents.map((set) => [set, new Map()]));
for (let start = 0; start < wanted.length; start += 75) {
  const page = await get(`${API}/cards/collection`, { identifiers: wanted.slice(start, start + 75) });
  for (const card of page.data) {
    const expansion = productOf.get(card.cardmarket_id)?.idExpansion;
    const votes = expansionsOf.get(card.set);
    if (expansion && votes) votes.set(expansion, (votes.get(expansion) ?? 0) + 1);
  }
  await sleep(500);
}

const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** "Goblin Token (R 1/1) // Dungeon of the Mad Mage" → its faces, with power and toughness when written. */
const facesOf = (name) => name.split(/\s+\/{1,2}\s+/).map((face) => ({
  name: plain(face.replace(/\(.*?\)/g, '').replace(/\bToken\b/, '')),
  size: face.match(/\(.*?([\d*]+\/[\d*]+).*?\)/)?.[1] ?? null,
}));
const byExpansion = new Map();
for (const product of products) {
  if (!byExpansion.has(product.idExpansion)) byExpansion.set(product.idExpansion, []);
  byExpansion.get(product.idExpansion).push({ id: product.idProduct, faces: facesOf(product.name) });
}
/**
 * Tokens are not with the cards of their set but in an expansion of extras, numbered close to it and
 * without a name in the files: it is the one that holds most of the tokens of the set.
 */
const REACH = 400;
const tokensOf = new Map();
for (const token of tokens) tokensOf.set(token.set, [...(tokensOf.get(token.set) ?? []), token]);
const nameOf = (token) => plain((token.card_faces?.[0] ?? token).name);
const facesIn = new Map([...byExpansion].map(([id, list]) => [id, new Set(list.flatMap((product) => product.faces.map((face) => face.name)))]));
const spread = new Map();
for (const names of facesIn.values()) for (const name of names) spread.set(name, (spread.get(name) ?? 0) + 1);
function extrasOf(set) {
  // Where Scryfall already links some of them, that is the place.
  const linked = new Map();
  for (const token of tokensOf.get(set)) {
    const id = productOf.get(token.cardmarket_id)?.idExpansion;
    if (id) linked.set(id, (linked.get(id) ?? 0) + 1);
  }
  const [known] = [...linked].sort((a, b) => b[1] - a[1]);
  if (known?.[1] >= 3) return known[0];
  const votes = expansionsOf.get(parentOf.get(set) ?? set);
  const [main] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (!main) return null;
  const names = [...new Set(tokensOf.get(set).map(nameOf))];
  // "Treasure" is everywhere, an emblem in one place: rare names count more.
  const weight = (name) => 1 / (spread.get(name) ?? 1);
  const all = names.reduce((sum, name) => sum + weight(name), 0);
  const scored = [...facesIn].filter(([id]) => Math.abs(id - main) <= REACH).map(([id, inside]) => {
    const shared = names.filter((name) => inside.has(name));
    return { id, share: shared.length / names.length, score: shared.reduce((sum, name) => sum + weight(name), 0) / all };
  }).filter(({ share }) => share >= 0.6);
  return scored.sort((a, b) => b.score - a.score || b.share - a.share || Math.abs(a.id - main) - Math.abs(b.id - main))[0]?.id ?? null;
}
const extras = new Map([...tokensOf.keys()].map((set) => [set, extrasOf(set)]));

/** Products that are another card: the oversized dungeons are listed beside the ordinary ones. */
const taken = new Set(tokens.map((token) => token.cardmarket_id).filter(Boolean));

const positive = (value) => (Number(value) > 0 ? Number(value) : null);
const trendOf = (row) => [positive(row?.trend) ?? positive(row?.avg), positive(row?.['trend-foil']) ?? positive(row?.['avg-foil'])];
const cheapest = (values) => values.reduce((least, value) => (value !== null && (least === null || value < least) ? value : least), null);

const result = {};
for (const token of tokens) {
  if (token.cardmarket_id) continue;
  const face = token.card_faces?.[0] ?? token;
  const name = plain(face.name);
  const size = face.power != null ? `${face.power}/${face.toughness}` : null;
  const same = (item) => item.name === name && (!size || !item.size || item.size === size);
  const found = (byExpansion.get(extras.get(token.set)) ?? []).filter((product) => !taken.has(product.id) && product.faces.some(same));
  // Sold alone and with several others on the back: the cheapest, since the back is not known.
  const read = found.map((product) => trendOf(priceOf.get(product.id))).filter(([normal, foil]) => normal !== null || foil !== null);
  if (read.length) result[token.id] = [cheapest(read.map(([price]) => price)), cheapest(read.map(([, price]) => price)), read.length === 1 ? 1 : 0];
}
const count = Object.keys(result).length;
if (count < 1000) throw new Error(`Only ${count} tokens with a price`);
await writeFile(OUTPUT, JSON.stringify({ updated: new Date().toISOString().slice(0, 10), prices: result }));
console.log(`${count} of ${tokens.filter((token) => !token.cardmarket_id).length} tokens with a price`);
for (const [set, number] of [['tafr', '20'], ['tafr', '21'], ['tafr', '22'], ['tneo', '18'], ['tneo', '17'], ['tdsk', '17'], ['tfdn', '24']]) {
  const token = tokens.find((item) => item.set === set && item.collector_number === number);
  if (token) console.log(set, number, token.name, JSON.stringify(result[token.id]));
}
