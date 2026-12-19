import type { ScanResult } from './scanner/identify';

/**
 * Hands a scan result to the "Aggiungi carta" screen. The camera goes back to the form that opened
 * it (keeping what was typed) or replaces itself with a new form.
 */
let pendingScan: ScanResult | null = null;

export function setPendingScan(result: ScanResult) {
  pendingScan = result;
}

export function takePendingScan(): ScanResult | null {
  const result = pendingScan;
  pendingScan = null;
  return result;
}
