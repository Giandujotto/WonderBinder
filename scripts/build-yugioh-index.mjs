// Builds the compact Yu-Gi-Oh! search index the app downloads (English + Italian names and printings).
// Source: nightly dump from https://github.com/SantiagoRivera92/excavate-database-process (MIT).
//
// Usage: node scripts/build-yugioh-index.mjs <datadump.json | URL> <output.json>
import { readFile, writeFile } from 'node:fs/promises';

const DEFAULT_SOURCE = 'https://github.com/SantiagoRivera92/excavate-database-process/releases/latest/download/datadump.json';
const [, , input = DEFAULT_SOURCE, output = 'ygo-index.json'] = process.argv;

async function loadDump(source) {
  if (/^https?:/.test(source)) {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`Download failed: ${response.status}`);
    return response.json();
  }
  return JSON.parse(await readFile(source, 'utf8'));
}

const dump = await loadDump(input);
const cards = Array.isArray(dump) ? dump : dump.cards;
if (!Array.isArray(cards) || cards.length < 1000) throw new Error('Unexpected dump format');

const sets = [];
const setIndex = new Map();
const rarities = [];
const rarityIndex = new Map();

function intern(list, index, value) {
  if (!index.has(value)) {
    index.set(value, list.length);
    list.push(value);
  }
  return index.get(value);
}

const rows = [];
for (const card of cards) {
  const en = card.name?.en;
  if (!en) continue;
  const id = card.card_id ? String(card.card_id) : card.konami_id ? `k${card.konami_id}` : null;
  if (!id) continue;
  const prints = [];
  for (const [lang, flag] of [['en', 0], ['it', 1]]) {
    for (const print of card.sets?.[lang] ?? []) {
      if (!print.set_number || !print.set_name) continue;
      const setKey = `${print.set_name}\u0000${print.print_date ?? ''}`;
      if (!setIndex.has(setKey)) {
        setIndex.set(setKey, sets.length);
        sets.push([print.set_name, print.print_date ?? '']);
      }
      // Fifth element only for alternate artworks ("art_id" 2, 3…): older apps ignore it.
      const art = Number(print.art_id) > 1 ? Number(print.art_id) : null;
      prints.push(art ? [print.set_number, setIndex.get(setKey), intern(rarities, rarityIndex, print.rarity ?? ''), flag, art]
        : [print.set_number, setIndex.get(setKey), intern(rarities, rarityIndex, print.rarity ?? ''), flag]);
    }
  }
  rows.push([id, en, card.name?.it ?? null, card.typeline ?? card.card_type ?? null, prints]);
}

const index = {
  version: 1,
  generatedAt: new Date().toISOString(),
  source: 'excavate-database-process (MIT) · images: YGOPRODeck',
  sets,
  rarities,
  cards: rows,
};
await writeFile(output, JSON.stringify(index));
const withItalian = rows.filter((row) => row[2]).length;
console.log(`Wrote ${output}: ${rows.length} cards (${withItalian} with Italian name), ${sets.length} sets.`);
