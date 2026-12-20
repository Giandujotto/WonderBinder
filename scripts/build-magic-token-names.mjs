// Builds src/catalog/magicTokenNames.json: Italian names for Magic tokens, emblems, dungeons and
// designations. Scryfall has no Italian prints of these, so the app translates them itself.
//
//   node scripts/build-magic-token-names.mjs
//
// Sources, by priority:
//   1. MANUAL below (dungeons, designations: from the Italian rules and wiki).
//   2. The Italian print of a real card with the same name (tokens that copy a card, planeswalkers of emblems).
//   3. scripts/data/magic-token-names-wiki.json (Italian Magic wiki, CC BY-SA).
//   4. Card types used in token names: the wiki's spelling, else the subtype on an Italian card on
//      Scryfall. Names made only of types ("Elf Warrior") are translated at run time from these.
// Rerun it when new sets add token names or subtypes.
import { readFileSync, writeFileSync } from 'node:fs';

const API = 'https://api.scryfall.com';
const HEADERS = { 'User-Agent': 'WonderBinder/1.0 (token names build script)', Accept: 'application/json' };
const OUT = new URL('../src/catalog/magicTokenNames.json', import.meta.url);
const WIKI = JSON.parse(readFileSync(new URL('./data/magic-token-names-wiki.json', import.meta.url), 'utf8')).names;

const MANUAL = {
  'Dungeon of the Mad Mage': 'Dungeon del Mago Folle',
  'Lost Mine of Phandelver': 'Miniera Perduta di Phandelver',
  'Tomb of Annihilation': "Tomba dell'Annientamento",
  Undercity: 'Sottocittà',
  "City's Blessing": 'Benedizione della Città',
  'The Initiative': 'Iniziativa',
  'The Monarch': 'Monarca',
  'The Ring': "L'Anello",
  'The Ring Tempts You': "L'Anello ti tenta",
  Emblem: 'Emblema',
  Copy: 'Copia',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let last = 0;
async function get(url) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    // Scryfall's search allows about two requests a second.
    const wait = Math.max(0, 550 - (Date.now() - last));
    if (wait) await sleep(wait);
    last = Date.now();
    const response = await fetch(url, { headers: HEADERS });
    if (response.status === 429) {
      await sleep(1000 * (Number(response.headers.get('retry-after')) || 5 * (attempt + 1)));
      continue;
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`${response.status} for ${url}`);
    return response.json();
  }
  throw new Error(`Rate limited: ${url}`);
}
const search = (q, unique = 'prints') => get(`${API}/cards/search?${new URLSearchParams({ q, unique, order: 'released', dir: 'desc' })}`);
const faces = (card) => card.card_faces ?? [card];

// --- Token names -----------------------------------------------------------------------------
const tokenNames = new Set();
let url = `${API}/cards/search?${new URLSearchParams({ q: '(t:token or t:emblem or t:dungeon) include:extras', unique: 'cards' })}`;
while (url) {
  const page = await get(url);
  for (const card of page?.data ?? []) for (const face of faces(card)) tokenNames.add(face.name);
  url = page?.has_more ? page.next_page : null;
}

// --- 4. Types used in token names ----------------------------------------------------------
const allTypes = [];
for (const catalog of ['creature-types', 'artifact-types', 'enchantment-types', 'land-types']) allTypes.push(...(await get(`${API}/catalog/${catalog}`)).data);
const used = allTypes.filter((type) => [...tokenNames].some((name) => new RegExp(`\\b${type.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(name)));
const types = {};
for (const type of used) {
  if (WIKI[type]) { types[type] = WIKI[type]; continue; }
  const page = await search(`lang:it t:"${type}"`);
  for (const card of page?.data ?? []) {
    const english = faces(card).map((face) => face.type_line ?? card.type_line);
    const italian = (card.printed_type_line ?? '').split(' // ');
    const index = english.findIndex((line) => (line ?? '').split('—')[1]?.trim() === type);
    const printed = index >= 0 ? italian[index]?.split('—')[1]?.trim() : undefined;
    if (printed) { types[type] = printed; break; }
  }
}
console.log(`${tokenNames.size} token names, ${used.length} types used, ${Object.keys(types).length} translated`);

const typeNames = Object.keys(types).sort((a, b) => b.length - a.length);
const onlyTypes = (name) => {
  let rest = name;
  for (const type of typeNames) rest = rest.replace(new RegExp(`\\b${type.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), '');
  return rest.replace(/[\s,'-]/g, '') === '';
};

const names = { ...MANUAL };
for (const name of [...tokenNames].sort()) {
  if (names[name]) continue;
  const emblem = name.match(/^(.*) Emblem$/);
  if (emblem) {
    // "Kaito Shizuki Emblem" → "Emblema di Kaito Shizuki", with the planeswalker's Italian name.
    const page = await search(`lang:it !"${emblem[1]}" -t:emblem`);
    names[name] = `Emblema di ${page?.data?.[0]?.printed_name ?? emblem[1]}`;
    continue;
  }
  if (WIKI[name] && !onlyTypes(name)) { names[name] = WIKI[name]; continue; }
  if (onlyTypes(name)) {
    // Built from the types at run time, unless the wiki spells it differently.
    if (WIKI[name] && name.includes(' ')) names[name] = WIKI[name];
    continue;
  }
  const page = await search(`lang:it !"${name}" -t:token -t:emblem`);
  const printed = page?.data?.[0]?.printed_name;
  if (printed) names[name] = printed;
}

writeFileSync(OUT, `${JSON.stringify({ types, names }, null, 0)}\n`);
console.log(`Wrote ${Object.keys(types).length} types and ${Object.keys(names).length} names to ${OUT.pathname}`);
