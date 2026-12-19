import type { SQLiteDatabase } from 'expo-sqlite';

export const GAMES = [
  { id: 'magic', label: 'Magic', shortLabel: 'MTG', color: '#9ABBB2', surface: '#303A3A', border: '#485754', symbol: '✦' },
  { id: 'yugioh', label: 'Yu-Gi-Oh!', shortLabel: 'YGO', color: '#B9A8D2', surface: '#373341', border: '#554B61', symbol: '◇' },
  { id: 'onepiece', label: 'One Piece', shortLabel: 'OP', color: '#D29B91', surface: '#3D3334', border: '#5E4A49', symbol: '☠' },
  { id: 'pokemon', label: 'Pokémon', shortLabel: 'POK', color: '#D1B276', surface: '#3B372F', border: '#5B5140', symbol: '◉' },
] as const;

export type GameId = (typeof GAMES)[number]['id'];

export type BinderCard = {
  id: number;
  game: GameId;
  name: string;
  setName: string | null;
  collectorNumber: string | null;
  rarity: string | null;
  colors: string[] | null;
  typeLine: string | null;
  quantity: number;
  condition: string;
  purchasePrice: number | null;
  marketValue: number | null;
  imageUri: string | null;
  createdAt: string;
};

export type NewCard = Omit<BinderCard, 'id' | 'createdAt'>;

type CardRow = {
  id: number;
  game: GameId;
  name: string;
  set_name: string | null;
  collector_number: string | null;
  rarity: string | null;
  color_identity: string | null;
  type_line: string | null;
  quantity: number;
  condition: string;
  purchase_price: number | null;
  market_value: number | null;
  image_uri: string | null;
  created_at: string;
};

function mapCard(row: CardRow): BinderCard {
  return {
    id: row.id,
    game: row.game,
    name: row.name,
    setName: row.set_name,
    collectorNumber: row.collector_number,
    rarity: row.rarity,
    colors: row.color_identity ? JSON.parse(row.color_identity) as string[] : null,
    typeLine: row.type_line,
    quantity: row.quantity,
    condition: row.condition,
    purchasePrice: row.purchase_price,
    marketValue: row.market_value,
    imageUri: row.image_uri,
    createdAt: row.created_at,
  };
}

export async function initializeDatabase(db: SQLiteDatabase) {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      game TEXT NOT NULL,
      name TEXT NOT NULL,
      set_name TEXT,
      collector_number TEXT,
      rarity TEXT,
      color_identity TEXT,
      type_line TEXT,
      quantity INTEGER NOT NULL DEFAULT 1,
      condition TEXT NOT NULL DEFAULT 'Near Mint',
      purchase_price REAL,
      market_value REAL,
      image_uri TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS cards_game_index ON cards(game);
  `);
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(cards)');
  const existingColumns = new Set(columns.map((column) => column.name));
  for (const [name, definition] of [
    ['rarity', 'TEXT'],
    ['color_identity', 'TEXT'],
    ['type_line', 'TEXT'],
  ]) {
    if (!existingColumns.has(name)) await db.execAsync(`ALTER TABLE cards ADD COLUMN ${name} ${definition}`);
  }
}

export async function listCards(db: SQLiteDatabase): Promise<BinderCard[]> {
  const rows = await db.getAllAsync<CardRow>('SELECT * FROM cards ORDER BY created_at DESC, id DESC');
  return rows.map(mapCard);
}

export async function addCard(db: SQLiteDatabase, card: NewCard): Promise<void> {
  await db.runAsync(
    `INSERT INTO cards (
      game, name, set_name, collector_number, rarity, color_identity, type_line, quantity, condition,
      purchase_price, market_value, image_uri
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)` ,
    card.game,
    card.name.trim(),
    card.setName,
    card.collectorNumber,
    card.rarity,
    card.colors ? JSON.stringify(card.colors) : null,
    card.typeLine,
    card.quantity,
    card.condition,
    card.purchasePrice,
    card.marketValue,
    card.imageUri,
  );
}

export async function updateCard(db: SQLiteDatabase, card: BinderCard): Promise<void> {
  await db.runAsync(
    `UPDATE cards SET
      game = ?, name = ?, set_name = ?, collector_number = ?, rarity = ?, color_identity = ?,
      type_line = ?, quantity = ?, condition = ?, purchase_price = ?, market_value = ?, image_uri = ?
    WHERE id = ?`,
    card.game,
    card.name.trim(),
    card.setName,
    card.collectorNumber,
    card.rarity,
    card.colors ? JSON.stringify(card.colors) : null,
    card.typeLine,
    card.quantity,
    card.condition,
    card.purchasePrice,
    card.marketValue,
    card.imageUri,
    card.id,
  );
}

export async function removeCard(db: SQLiteDatabase, id: number): Promise<void> {
  await db.runAsync('DELETE FROM cards WHERE id = ?', id);
}
