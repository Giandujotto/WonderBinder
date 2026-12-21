import { useEffect } from 'react';
import type { OcrLine } from './ocr';

export const ZOOM_FACTORS = [1, 1.5, 2] as const;

/** The browser has no live text recognition: the scanner says so and suggests the search. */
export function useScannerPermission() {
  return { granted: true, request: async () => true };
}

export function LiveScanner({ onUnavailable }: {
  active: boolean;
  torch: boolean;
  zoomStep: number;
  onLines: (lines: OcrLine[]) => void;
  onReady?: () => void;
  onUnavailable?: () => void;
}) {
  useEffect(() => { onUnavailable?.(); }, [onUnavailable]);
  return null;
}
