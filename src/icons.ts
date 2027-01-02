// Icons, drawn here pixel by pixel. Each is a white shape whose alpha carries the shading; the tree tints it.

export const ICON_FOLDER = 1;
export const ICON_FOLDER_OPEN = 2;
export const ICON_FILE = 3;
export const ICON_TEXT = 4;
export const ICON_IMAGE = 5;
export const ICON_CHEVRON = 6;
export const ICON_SEARCH = 7;
export const ICON_CLOSE = 8;
export const ICON_EYE = 9;
export const ICON_CHECK = 10;
export const ICON_CHANGES = 11;

// Shapes are described on a 16 x 16 grid as signed distances (negative inside).
function box(u: number, v: number, x: number, y: number, w: number, h: number, r: number): number {
  const qx = Math.abs(u - (x + w / 2)) - (w / 2 - r);
  const qy = Math.abs(v - (y + h / 2)) - (h / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function segment(u: number, v: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(u - ax - dx * t, v - ay - dy * t);
}

const SQRT2 = Math.SQRT2;

/** Alpha (0..1) of one icon at a point of the grid; k is device pixels per grid unit. */
function shade(kind: number, u: number, v: number, k: number): number {
  const fill = (d: number) => Math.max(0, Math.min(1, 0.5 - d * k));
  const rim = (d: number, t: number) => fill(d) * (1 - fill(d + t));
  if (kind === ICON_FOLDER || kind === ICON_FOLDER_OPEN) {
    const back = Math.min(box(u, v, 1.5, 2.5, 6.5, 5, 1.3), box(u, v, 1.5, 4.5, 13, 9, 1.6));
    if (kind === ICON_FOLDER) return fill(back);
    return Math.max(fill(back) * 0.45, fill(box(u, v, 1.5, 7.2, 13, 6.3, 1.6)));
  }
  if (kind === ICON_FILE || kind === ICON_TEXT) {
    const cut = (u - v - 8) / SQRT2;
    const page = Math.max(box(u, v, 3, 1.5, 10, 13, 1.5), cut);
    let a = Math.max(fill(page) * 0.26, rim(page, 1.1));
    a = Math.max(a, fill(Math.max(9.5 - u, v - 5, cut)) * 0.8);
    if (kind === ICON_TEXT) {
      a = Math.max(a, fill(box(u, v, 5.5, 7.4, 5, 1.1, 0.5)) * 0.9, fill(box(u, v, 5.5, 10, 5, 1.1, 0.5)) * 0.9);
    }
    return a;
  }
  if (kind === ICON_IMAGE) {
    const frame = box(u, v, 1.5, 2.5, 13, 11, 1.8);
    const hills = Math.min((8.6 + Math.abs(u - 5.8) * 0.9 - v) / 1.35, (6.9 + Math.abs(u - 10.4) - v) / SQRT2);
    let a = Math.max(fill(frame) * 0.2, rim(frame, 1.1));
    a = Math.max(a, fill(Math.max(hills, frame + 1.1)) * 0.85);
    return Math.max(a, fill(Math.hypot(u - 4.9, v - 5.9) - 1.15));
  }
  if (kind === ICON_CHEVRON) {
    return fill(Math.min(segment(u, v, 5.2, 6.6, 8, 9.4), segment(u, v, 8, 9.4, 10.8, 6.6)) - 0.7);
  }
  if (kind === ICON_SEARCH) {
    return Math.max(fill(Math.abs(Math.hypot(u - 7, v - 7) - 4) - 0.7), fill(segment(u, v, 10.2, 10.2, 13.4, 13.4) - 0.8));
  }
  if (kind === ICON_CLOSE) {
    return fill(Math.min(segment(u, v, 4.8, 4.8, 11.2, 11.2), segment(u, v, 11.2, 4.8, 4.8, 11.2)) - 0.65);
  }
  if (kind === ICON_CHECK) {
    return fill(Math.min(segment(u, v, 4.2, 8.4, 6.9, 11.1), segment(u, v, 6.9, 11.1, 11.9, 5.2)) - 0.85);
  }
  if (kind === ICON_CHANGES) {
    // What was put in and what was taken out: a plus over a minus.
    const plus = Math.min(segment(u, v, 8, 2.6, 8, 8.6), segment(u, v, 5, 5.6, 11, 5.6));
    return fill(Math.min(plus, segment(u, v, 5, 12.2, 11, 12.2)) - 0.7);
  }
  if (kind === ICON_EYE) {
    // An eye: the outline where two circles overlap, and a pupil.
    const lens = Math.max(Math.hypot(u - 8, v - 12.6) - 7.9, Math.hypot(u - 8, v - 3.4) - 7.9);
    return Math.max(rim(lens, 1.25), fill(Math.hypot(u - 8, v - 8) - 1.9));
  }
  return 0;
}

/** Premultiplied RGBA of one icon, `size` pixels square with `pad` empty pixels on every side. */
export function iconPixels(kind: number, size: number, pad: number): Uint8Array {
  const n = size + pad * 2;
  const out = new Uint8Array(n * n * 4);
  const k = size / 16;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = Math.round(shade(kind, (x + 0.5) / k, (y + 0.5) / k, k) * 255);
      if (a === 0) continue;
      const d = ((y + pad) * n + x + pad) * 4;
      out[d] = out[d + 1] = out[d + 2] = out[d + 3] = a;
    }
  }
  return out;
}

const FOLDER_COLOR = 0x8aa4c0;
const PLAIN = 0x8b949e;
const BY_EXT = new Map<string, number>();
function ext(color: number, names: string): void {
  for (const n of names.split(' ')) BY_EXT.set(n, color);
}
ext(0x4a9eed, 'ts tsx mts cts');
ext(0xe3c04a, 'js jsx mjs cjs');
ext(0xa8926a, 'json jsonc yaml yml toml ini lock conf env plist');
ext(0xb083f0, 'css scss less');
ext(0xf0883e, 'html htm xml vue svelte svg');
ext(0x56b6c2, 'py');
ext(0xdea584, 'rs');
ext(0x39c5cf, 'go');
ext(0x6e9bf5, 'c h cc cpp hpp m mm');
ext(0xf78166, 'swift java kt');
ext(0xe5534b, 'rb');
ext(0x56d364, 'sh bash zsh fish');
const TEXT_EXT = new Set(['md', 'mdx', 'txt', 'rst']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'ico', 'avif']);

/** Which icon a tree row gets, and its colour. */
export function iconFor(name: string, dir: boolean, open: boolean): { icon: number; color: number } {
  if (dir) return { icon: open ? ICON_FOLDER_OPEN : ICON_FOLDER, color: FOLDER_COLOR };
  const dot = name.lastIndexOf('.');
  const e = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (IMAGE_EXT.has(e)) return { icon: ICON_IMAGE, color: 0x4ac26b };
  if (TEXT_EXT.has(e) || /^(readme|license|licence|notice|changelog)$/i.test(name)) return { icon: ICON_TEXT, color: 0x9fb1c4 };
  return { icon: ICON_FILE, color: BY_EXT.get(e) ?? (name.startsWith('.') ? 0x6e7681 : PLAIN) };
}
