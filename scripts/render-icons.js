// Draws the WonderBinder icon (a fan of three cards, the front one foil with a sparkle) into PNG files.
// Usage: node scripts/render-icons.js assets
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };

/** Colour along a list of stops, t in 0..1. */
function ramp(stops, t) {
  t = clamp(t);
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) return lerp(hex(stops[i - 1][1]), hex(stops[i][1]), (t - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
  }
  return hex(stops[stops.length - 1][1]);
}

// --- Shapes ----------------------------------------------------------------------------------

const CW = 340, CH = 476, CR = 40;
const cards = [
  { cx: 512 - 170, cy: 540, angle: -17, top: '#A8E6D4', bottom: '#6FBFAA' }, // Magic teal
  { cx: 512 + 170, cy: 540, angle: 17, top: '#FBE39A', bottom: '#E8B95A' }, // Pokémon yellow
  { cx: 512, cy: 500, angle: -4, foil: true }, // front: foil
];

function local(x, y, card) {
  const a = (-card.angle * Math.PI) / 180;
  const dx = x - card.cx, dy = y - card.cy;
  return [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)];
}
/** Signed distance to a rounded rectangle centred at the origin. */
function sdRoundRect(px, py, hw, hh, r) {
  const qx = Math.abs(px) - hw + r, qy = Math.abs(py) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
/** Four-pointed sparkle (an astroid): <= 1 inside. */
const sparkle = (px, py, r) => Math.pow(Math.abs(px) / r, 2 / 3) + Math.pow(Math.abs(py) / r, 2 / 3);

// --- Painting --------------------------------------------------------------------------------

/** Paints one sample. Returns premultiplied [r, g, b, a] (0..255, a 0..1). */
function paint(x, y, { background, mono }) {
  let r = 0, g = 0, b = 0, a = 0;
  const over = (rgb, alpha) => {
    if (alpha <= 0) return;
    r = rgb[0] * alpha + r * (1 - alpha); g = rgb[1] * alpha + g * (1 - alpha); b = rgb[2] * alpha + b * (1 - alpha);
    a = alpha + a * (1 - alpha);
  };
  const erase = (alpha) => { r *= 1 - alpha; g *= 1 - alpha; b *= 1 - alpha; a *= 1 - alpha; };

  if (background) {
    // Deep ink with a violet glow behind the cards.
    const d = Math.hypot(x - 512, y - 430) / 720;
    over(ramp([[0, '#3A2D5C'], [0.55, '#1C1A2A'], [1, '#111217']], d), 1);
  }
  if (background === 'only') return [r, g, b, a];

  for (const card of cards) {
    const [lx, ly] = local(x, y, card);
    const d = sdRoundRect(lx, ly, CW / 2, CH / 2, CR);

    if (mono) {
      // Silhouette: a gap around each card, then the card.
      if (d < 18) erase(1);
      if (d < 0) over([255, 255, 255], 1);
      if (card.foil && sparkle(lx, ly + 10, 120) <= 1) erase(1);
      continue;
    }

    // Soft shadow below the card.
    const [sx, sy] = local(x, y - 26, card);
    const sd = sdRoundRect(sx, sy, CW / 2, CH / 2, CR);
    over([8, 6, 16], 0.5 * (1 - smooth(-20, 70, sd)));
    if (d > 0) continue;

    if (card.foil) {
      // Holographic foil: diagonal rainbow of the app's game colours.
      const t = (lx / CW + ly / CH) * 0.9 + 0.5;
      over(ramp([[0, '#9FE3D2'], [0.35, '#C7B2F0'], [0.65, '#F3A9CF'], [1, '#FFD98A']], t), 1);
      // A light sheen across the card.
      const band = Math.abs((lx - ly * 0.55) / 60 + 1.2);
      over([255, 255, 255], 0.28 * (1 - smooth(0, 1, band)));
      // Thin inner frame.
      const frame = sdRoundRect(lx, ly, CW / 2 - 22, CH / 2 - 22, CR - 16);
      over([255, 255, 255], 0.55 * (1 - smooth(1.5, 4, Math.abs(frame))));
      // Big sparkle with a glow, and a small one.
      const s = sparkle(lx, ly + 10, 125);
      over([255, 255, 255], 0.35 * (1 - smooth(0.6, 2.2, s)));
      over([255, 255, 255], s <= 1 ? 1 : 0);
      over([255, 255, 255], sparkle(lx + 92, ly + 132, 34) <= 1 ? 0.95 : 0);
      over([255, 255, 255], sparkle(lx - 96, ly - 128, 24) <= 1 ? 0.85 : 0);
    } else {
      over(lerp(hex(card.top), hex(card.bottom), clamp((ly + CH / 2) / CH)), 1);
      // Art window and text box, as on a real card.
      const art = sdRoundRect(lx, ly + 62, CW / 2 - 26, 128, 16);
      if (art < 0) over(lerp(hex(card.bottom), [20, 18, 30], 0.45), 1);
      const text = sdRoundRect(lx, ly - 150, CW / 2 - 26, 50, 12);
      if (text < 0) over([255, 255, 255], 0.35);
    }
    // Edge highlight.
    over([255, 255, 255], 0.35 * (1 - smooth(0, 3, Math.abs(d + 1.5))));
  }

  if (!mono) {
    // Sparkles around the fan.
    over([255, 240, 200], sparkle(x - 820, y - 215, 46) <= 1 ? 1 : 0);
    over([255, 255, 255], sparkle(x - 892, y - 318, 22) <= 1 ? 0.9 : 0);
    over([255, 255, 255], sparkle(x - 200, y - 190, 26) <= 1 ? 0.8 : 0);
  }
  return [r, g, b, a];
}

function render(size, { scale, ...options }) {
  const SS = 4;
  const data = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const u = ((px + (sx + 0.5) / SS) / size) * 1024, v = ((py + (sy + 0.5) / SS) / size) * 1024;
        const s = paint(512 + (u - 512) / scale, 512 + (v - 512) / scale, options);
        r += s[0]; g += s[1]; b += s[2]; a += s[3];
      }
      const i = (py * size + px) * 4;
      data[i] = a ? Math.round(r / a) : 0; data[i + 1] = a ? Math.round(g / a) : 0; data[i + 2] = a ? Math.round(b / a) : 0;
      data[i + 3] = Math.round((a / (SS * SS)) * 255);
    }
  }
  return png(size, data);
}

// --- PNG -------------------------------------------------------------------------------------

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf) => { let c = -1; for (const byte of buf) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, body) {
  const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
  const tb = Buffer.concat([Buffer.from(type), body]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(tb));
  return Buffer.concat([len, tb, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const out = process.argv[2];
const only = process.argv[3]; // optional: render a single file
const files = {
  'icon.png': [1024, { scale: 0.9, background: true }],
  'android-icon-foreground.png': [1024, { scale: 0.64, background: false }],
  'android-icon-background.png': [1024, { scale: 1, background: 'only' }],
  'android-icon-monochrome.png': [1024, { scale: 0.64, background: false, mono: true }],
  'splash-icon.png': [1024, { scale: 0.95, background: false }],
  'favicon.png': [48, { scale: 1.05, background: true }],
};
for (const [name, [size, options]] of Object.entries(files)) {
  if (only && only !== name) continue;
  const buffer = render(size, options);
  fs.writeFileSync(path.join(out, name), buffer);
  console.log(name, size, buffer.length, 'bytes');
}
