/**
 * Writes the One Piece deck rules the app checks decks with: banned cards, restricted cards, banned
 * pairs and the block number of every card code, which decides what Standard allows.
 * Source: the official site (rules/restriction, rules/blockicon-card and the card list).
 *
 *   node scripts/build-onepiece-rules.mjs [output.json]
 *
 * Stops with an error, writing nothing, when a page no longer looks as expected.
 */
import { writeFile } from 'node:fs/promises';

const SITE = 'https://en.onepiece-cardgame.com';
const OUTPUT = process.argv[2] ?? 'src/catalog/onepieceRules.json';
const CODE = /\b(?:OP|EB|ST|PRB)\d{2}-\d{3}\b|\bP-\d{3}\b/g;
/** Block "X": always allowed in Standard. */
const ALWAYS = 99;

async function page(path) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(`${SITE}${path}`, { headers: { 'User-Agent': 'WonderBinder rules builder' }, signal: AbortSignal.timeout(40_000) });
      if (!response.ok) throw new Error(`${response.status}`);
      return await response.text();
    } catch (error) {
      if (attempt === 3) throw new Error(`${path}: ${error.message}`);
    }
  }
}
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const codesIn = (html) => [...new Set(text(html).match(CODE) ?? [])];

function readRestrictions(html) {
  const start = html.indexOf('Cards with Active Restrictions');
  if (start < 0) throw new Error('Ban list: "Cards with Active Restrictions" not found');
  const active = html.slice(start);
  const section = (title, next) => {
    const from = active.indexOf(`>${title}<`);
    if (from < 0) throw new Error(`Ban list: "${title}" not found`);
    const to = next ? active.indexOf(`>${next}<`, from) : active.indexOf('opcg-button-list', from);
    if (to < 0) throw new Error(`Ban list: the end of "${title}" was not found`);
    return active.slice(from, to);
  };
  const banned = codesIn(section('Banned Cards', 'Restricted Cards'));
  const restricted = codesIn(section('Restricted Cards', 'Banned Pair Cards'));
  // One <ul> for each pair.
  const pairs = [...section('Banned Pair Cards').matchAll(/<ul>([\s\S]*?)<\/ul>/g)].map((match) => codesIn(match[1]));
  if (pairs.some((pair) => pair.length !== 2)) throw new Error(`Ban list: a pair does not have two cards: ${JSON.stringify(pairs)}`);
  const effective = text(html).match(/effective from ([A-Z][a-z]+ \d{1,2}, \d{4})/)?.[1];
  if (!effective) throw new Error('Ban list: date not found');
  return { effective: new Date(`${effective} UTC`).toISOString().slice(0, 10), banned, restricted, pairs };
}

async function readBlocks() {
  const first = await page('/cardlist/');
  const series = [...new Set([...first.matchAll(/<option value="(569\d+)"/g)].map((match) => match[1]))];
  if (series.length < 50) throw new Error(`Card list: only ${series.length} series`);
  const best = new Map();
  let next = 0;
  const worker = async () => {
    while (next < series.length) {
      const id = series[next++];
      const html = await page(`/cardlist/?series=${id}`);
      const cards = html.split('<dl class="modalCol" id="').slice(1);
      if (!cards.length) throw new Error(`Card list: series ${id} is empty`);
      for (const card of cards) {
        const code = card.match(/^[^"]+/)[0].replace(/_.*$/, '');
        const block = card.match(/Block(?:<br[^>]*>)?\s*icon<\/h3>\s*([^<]*)</)?.[1].trim();
        // The newest printing decides for all the others.
        const number = block === 'X' ? ALWAYS : Number(block);
        if (number > 0) best.set(code, Math.max(best.get(code) ?? 0, number));
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return best;
}

const [restrictions, overrides, best] = await Promise.all([page('/rules/restriction.html').then(readRestrictions), page('/rules/blockicon-card.html'), readBlocks()]);

// Codes the site moves to another block whatever is printed on them.
const always = overrides.indexOf('Cards Generally Permitted in Standard Regulation');
const fixed = overrides.indexOf('Cards Eligible for Use Under Block Number');
const reprinted = overrides.indexOf('Updated Block Number and cards that have been reprinted');
if (always < 0 || fixed < always || reprinted < fixed) throw new Error('Block numbers: the page has changed');
const circled = '①②③④⑤⑥⑦⑧⑨'.indexOf(text(overrides.slice(fixed, reprinted)).match(/Block Number\s*([①-⑨])/)?.[1] ?? '-') + 1;
if (!circled) throw new Error('Block numbers: number not found');
for (const code of codesIn(overrides.slice(fixed, reprinted))) best.set(code, Math.max(best.get(code) ?? 0, circled));
for (const code of codesIn(overrides.slice(always, fixed))) best.set(code, ALWAYS);
if (best.size < 2000) throw new Error(`Card list: only ${best.size} cards`);

const blocks = {};
for (const [code, block] of [...best].sort(([a], [b]) => a.localeCompare(b))) (blocks[block] ??= []).push(code);
await writeFile(OUTPUT, `${JSON.stringify({ checked: new Date().toISOString().slice(0, 10), ...restrictions, blocks: Object.fromEntries(Object.entries(blocks).map(([block, codes]) => [block, codes.join(' ')])) }, null, 1)}\n`);
console.log(`${restrictions.banned.length} banned, ${restrictions.restricted.length} restricted, ${restrictions.pairs.length} pairs from ${restrictions.effective}; ${best.size} cards:`, Object.fromEntries(Object.entries(blocks).map(([block, codes]) => [block, codes.length])));
