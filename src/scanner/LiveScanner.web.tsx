import { useEffect } from 'react';
import type { ScanRead } from './ocr';

export const ZOOM_FACTORS = [1, 1.5, 2] as const;

/** The browser has no live text recognition: the scanner says so and suggests the search. */
export function useScannerPermission() {
  return { granted: true, refused: false, request: async () => undefined };
}

export function LiveScanner({ onUnavailable }: {
  active: boolean;
  torch: boolean;
  zoomStep: number;
  findStar?: boolean;
  frameArea: unknown;
  onRead: (read: ScanRead) => void;
  onReady?: () => void;
  onUnavailable?: () => void;
}) {
  useEffect(() => { onUnavailable?.(); }, [onUnavailable]);
  return null;
}
