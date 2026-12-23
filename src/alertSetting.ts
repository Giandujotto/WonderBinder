import Storage from 'expo-sqlite/kv-store';

export const ALERT_KEY = 'settings:priceAlert';
/** How much a price has to rise for an alert; `fall` is the matching loss. */
export const ALERT_LEVELS = [
  { percent: 30, label: '+30%', fall: 'quasi un quarto' },
  { percent: 50, label: '+50%', fall: 'un terzo' },
  { percent: 100, label: 'Raddoppio', fall: 'la metà' },
];
const DEFAULT = 50;

export async function getAlertPercent(): Promise<number> {
  const saved = Number(await Storage.getItem(ALERT_KEY).catch(() => null));
  return ALERT_LEVELS.some((level) => level.percent === saved) ? saved : DEFAULT;
}

export async function setAlertPercent(percent: number): Promise<void> {
  await Storage.setItem(ALERT_KEY, String(percent));
}
