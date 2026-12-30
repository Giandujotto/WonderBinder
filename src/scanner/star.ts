/**
 * One Piece alternate arts print a small star above the rarity box, right of the card code. The OCR
 * does not read it, so it is looked for in the pixels next to the code. Pure functions: the camera
 * only hands over a small grey patch.
 */

import { isInArea, type Area } from './ocr';

/**
 * The patch, measured in widths of one character of the code, from the right end of the code
 * (x to the right) and its middle line (y downwards). The star is centred at about (1.4, -1.5).
 */
export const PATCH = { left: 0, top: -3, step: 0.1, size: 29 } as const;

const STAR_X = 1.4;
const STAR_Y = -1.5;
/** How far from its usual place the star is searched: the hand moves between the read and the frame. */
const REACH = 0.5;
const RADII = [0.55, 0.65, 0.75];
/** Below this likeness (1 = a perfect star) the patch holds something else. */
export const STAR_LIKENESS = 0.72;

/** Whether a point is inside a five-pointed star of radius 1 with a point upwards. */
function inStar(x: number, y: number) {
  const radius = Math.hypot(x, y);
  if (radius > 1) return false;
  const sector = (2 * Math.PI) / 5;
  let angle = Math.atan2(x, -y) % sector;
  if (angle < 0) angle += sector;
  if (angle > sector / 2) angle = sector - angle;
  // Edge from the tip (radius 1, angle 0) to the inner corner (radius 0.382, angle 36°).
  const innerX = 0.382 * Math.cos(sector / 2);
  const innerY = 0.382 * Math.sin(sector / 2);
  const px = radius * Math.cos(angle);
  const py = radius * Math.sin(angle);
  return (innerX - 1) * py - innerY * (px - 1) >= 0;
}

type Template = { dx: number; dy: number; value: number }[];
/** Star and the ring around it, as offsets in patch steps, with zero mean and unit length. */
const templates: Template[] = RADII.map((radius) => {
  const points: Template = [];
  const reach = Math.ceil((radius * 1.35) / PATCH.step);
  for (let dy = -reach; dy <= reach; dy += 1) {
    for (let dx = -reach; dx <= reach; dx += 1) {
      const x = (dx * PATCH.step) / radius;
      const y = (dy * PATCH.step) / radius;
      if (Math.hypot(x, y) > 1.35) continue;
      // Softened edge: the star is only a few pixels wide in the video.
      let inside = 0;
      for (const sx of [-0.1, 0.1]) for (const sy of [-0.1, 0.1]) if (inStar(x + sx, y + sy)) inside += 1;
      points.push({ dx, dy, value: inside / 4 });
    }
  }
  const mean = points.reduce((sum, point) => sum + point.value, 0) / points.length;
  const norm = Math.sqrt(points.reduce((sum, point) => sum + (point.value - mean) ** 2, 0));
  return points.map((point) => ({ ...point, value: (point.value - mean) / norm }));
});

/** Likeness of the patch to a card with the star, 0 to 1, whatever the colours. */
export function starLikeness(patch: ArrayLike<number>): number {
  const { size, step, left, top } = PATCH;
  if (patch.length !== size * size) return 0;
  const centerX = Math.round((STAR_X - left) / step);
  const centerY = Math.round((STAR_Y - top) / step);
  const reach = Math.round(REACH / step);
  let best = 0;
  for (const template of templates) {
    for (let oy = -reach; oy <= reach; oy += 1) {
      for (let ox = -reach; ox <= reach; ox += 1) {
        let sum = 0;
        let squares = 0;
        let product = 0;
        let count = 0;
        for (const { dx, dy, value } of template) {
          const x = centerX + ox + dx;
          const y = centerY + oy + dy;
          if (x < 0 || y < 0 || x >= size || y >= size) continue;
          const grey = patch[y * size + x];
          sum += grey;
          squares += grey * grey;
          product += grey * value;
          count += 1;
        }
        if (count < template.length * 0.95) continue;
        const spread = Math.sqrt(Math.max(0, squares - (sum * sum) / count));
        // A flat area has no star, only noise.
        if (spread < 8 * Math.sqrt(count)) continue;
        best = Math.max(best, Math.abs(product / spread));
      }
    }
  }
  return best;
}

/** The parts of a camera frame and of the text read on it that are needed here. */
type PixelFrame = {
  width: number; height: number; bytesPerRow: number; orientation: string; pixelFormat: string;
  isPlanar: boolean; hasPixelBuffer: boolean; getPixelBuffer(): ArrayBuffer;
};
type ReadText = { blocks: { lines: { elements: { elementText: string; elementCornerPoints?: { x: number; y: number }[] }[] }[] }[] };

/**
 * Grey pixels right of a One Piece code, where alternate arts print a star, following the tilt of
 * the code. Null when there is no code or the pixels cannot be read.
 */
export function readStarPatch(frame: PixelFrame, text: ReadText, area: Area | null = null): number[] | null {
  'worklet';
  const { left, top, step, size } = PATCH;
  let corners: { x: number; y: number }[] | undefined;
  let length = 0;
  for (const block of text.blocks) {
    for (const line of block.lines) {
      for (const element of line.elements) {
        // Only the code alone: its right end is the reference point.
        const point = element.elementCornerPoints?.[0];
        if (/^((OP|0P|ST|EB|PRB)[0-9OI]{2}|P)[-–—][0-9OISB]{3}$/i.test(element.elementText) && (!point || isInArea(point.x, point.y, area))) {
          corners = element.elementCornerPoints;
          length = element.elementText.length;
        }
      }
    }
  }
  if (!corners || corners.length !== 4 || frame.isPlanar || !frame.hasPixelBuffer) return null;
  const format = frame.pixelFormat;
  if (format !== 'rgb-rgba-8-bit' && format !== 'rgb-bgra-8-bit') return null;
  // Corners go clockwise from the top left of the text.
  const [tl, tr, br, bl] = corners;
  const originX = (tr.x + br.x) / 2;
  const originY = (tr.y + br.y) / 2;
  // One character along the code; "down" is the same length, at a right angle.
  const ux = (originX - (tl.x + bl.x) / 2) / length;
  const uy = (originY - (tl.y + bl.y) / 2) / length;
  const pixels = new Uint8Array(frame.getPixelBuffer());
  const stride = frame.bytesPerRow;
  const { width, height, orientation } = frame;
  const patch: number[] = [];
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      const along = left + column * step;
      const down = top + row * step;
      const x = Math.round(originX + along * ux - down * uy);
      const y = Math.round(originY + along * uy + down * ux);
      // The text is in upright coordinates, the buffer in the sensor's.
      const bx = orientation === 'left' ? y : orientation === 'right' ? width - 1 - y : orientation === 'down' ? width - 1 - x : x;
      const by = orientation === 'left' ? height - 1 - x : orientation === 'right' ? x : orientation === 'down' ? height - 1 - y : y;
      if (bx < 0 || by < 0 || bx >= width || by >= height) return null;
      const at = by * stride + bx * 4;
      // Green weighs most and sits in the same place in both formats.
      patch.push((pixels[at] + 2 * pixels[at + 1] + pixels[at + 2]) / 4);
    }
  }
  return patch;
}
