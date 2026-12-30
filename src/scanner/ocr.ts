/** A line of text read on the card: its text and where it sits in the frame (upright, in pixels). */
export type OcrLine = { text: string; top: number; left: number; height: number };

/**
 * What was read in one frame. `star` holds grey pixels next to a One Piece code (see star.ts), or is
 * missing when no code was found in the frame.
 */
export type ScanRead = { lines: OcrLine[]; star?: number[] | null };

export type Area = { left: number; top: number; right: number; bottom: number };

/**
 * How far outside the drawn frame text still counts, in parts of the frame. The most below: the codes are
 * at the bottom edge, and a card held a little too close goes past it. Beyond, there are the cards next to it.
 */
const MARGIN = { side: 0.08, top: 0.08, bottom: 0.12 };

/** The frame drawn on the screen, in pixels of the upright camera image, which fills the screen and is cut at the sides. */
export function areaInImage(frame: Area, screen: { width: number; height: number }, image: { width: number; height: number }): Area {
  'worklet';
  const scale = Math.max(screen.width / image.width, screen.height / image.height);
  const offsetX = (screen.width - image.width * scale) / 2;
  const offsetY = (screen.height - image.height * scale) / 2;
  const width = frame.right - frame.left;
  const height = frame.bottom - frame.top;
  return {
    left: (frame.left - width * MARGIN.side - offsetX) / scale,
    right: (frame.right + width * MARGIN.side - offsetX) / scale,
    top: (frame.top - height * MARGIN.top - offsetY) / scale,
    bottom: (frame.bottom + height * MARGIN.bottom - offsetY) / scale,
  };
}

/** Whether a point, the centre of a text, is in the area; everything is without an area. */
export function isInArea(x: number, y: number, area: Area | null): boolean {
  'worklet';
  return !area || (x >= area.left && x <= area.right && y >= area.top && y <= area.bottom);
}
