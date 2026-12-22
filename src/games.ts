import { useSyncExternalStore } from 'react';
import Storage from 'expo-sqlite/kv-store';
import { GAMES, type GameId, type GameLook } from './db/cards';

const HIDDEN_KEY = 'settings:hiddenGames';

/** Pokémon has a working binder, but it is on hold: out of the app until it is finished. Its cards stay saved. */
const ON_HOLD: readonly GameId[] = ['pokemon'];

/** The games that can be collected now. */
export const READY_GAMES = GAMES.filter((game) => !ON_HOLD.includes(game.id));

/** Announced games: shown as "coming soon" and not selectable. */
export const COMING_SOON: (GameLook & { id: string })[] = [
  ...GAMES.filter((game) => ON_HOLD.includes(game.id)),
  { id: 'lorcana', label: 'Lorcana', fullLabel: 'Disney Lorcana', shortLabel: 'LOR', color: '#8DB8F0', surface: '#1C2738', border: '#2F4563', symbol: '❖' },
];

/** `hidden`: games out of the app, on hold or switched off. `chosen`: the user has picked the games at least once. */
type GameSettings = { hidden: ReadonlySet<GameId>; chosen: boolean };

/** Null until read from the device. */
let settings: GameSettings | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(off: readonly GameId[], chosen: boolean) {
  // At least one game stays on, whatever was saved.
  const valid = off.filter((id) => !ON_HOLD.includes(id));
  settings = { hidden: new Set([...ON_HOLD, ...(valid.length < READY_GAMES.length ? valid : [])]), chosen };
  listeners.forEach((listener) => listener());
}

function load() {
  loading ??= Storage.getItem(HIDDEN_KEY)
    .then((stored) => {
      const ids = stored ? (JSON.parse(stored) as unknown) : [];
      publish(GAMES.map((game) => game.id).filter((id) => Array.isArray(ids) && ids.includes(id)), stored !== null);
    })
    // Unreadable setting: every game on, without asking again.
    .catch(() => publish([], true));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  load();
  return () => { listeners.delete(listener); };
}

const snapshot = () => settings;

/** The game settings, or null while they are being read. */
export function useGameSettings() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** The games out of the app, or null while the setting is being read. Their cards stay in the database. */
export function useHiddenGames() {
  return useGameSettings()?.hidden ?? null;
}

/** Saves which games are shown. False when none is left: at least one stays on. */
export async function chooseGames(visible: readonly GameId[]): Promise<boolean> {
  const off = READY_GAMES.map((game) => game.id).filter((id) => !visible.includes(id));
  if (off.length >= READY_GAMES.length) return false;
  publish(off, true);
  // Games on hold are not saved as switched off: they appear by themselves once ready.
  await Storage.setItem(HIDDEN_KEY, JSON.stringify(off));
  return true;
}

/** Shows or hides one game in the whole app. */
export function setGameVisible(id: GameId, visible: boolean): Promise<boolean> {
  const shown = READY_GAMES.map((game) => game.id).filter((other) => (other === id ? visible : !settings?.hidden.has(other)));
  return chooseGames(shown);
}
