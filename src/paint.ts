// Text and rectangles on top of @holtjs/stage.
//
// Glyphs: the host rasterizes one glyph at a time with the system's fonts; here they are packed into one atlas
// texture and drawn as tinted quads through stage's instanced batch (one draw call per layer).
// Rectangles: stage's analytic shape batch (rounded corners for free, no texture).
// A Layer is a clipped stage Container holding one of each.

import type { Scene } from '@holtjs/stage';
import { iconPixels } from './icons.ts';

export interface HostText {
  /** kind: 0 monospace, 1 interface, 2 interface semibold, 3 monospace semibold. */
  fontSetup(font: number, kind: number, px: number): void;
  /** which: 0 ascent, 1 descent, 2 width of "M", 3 padding around a glyph's box. */
  fontMetric(font: number, which: number): number;
  /** Returns the advance at once; the pixels arrive later through GlyphAtlas.accept(). */
  glyphRequest(font: number, codepoint: number): number;
  /** Hosts that rasterize at once: the pixels of the glyph just requested (asked right after glyphRequest). */
  takePixels?(): { width: number; height: number; pixels: Uint8Array } | null;
}

export const FONT_CODE = 0;
export const FONT_UI = 1;
export const FONT_UI_BOLD = 2;
export const FONT_CODE_BOLD = 3;
/** Not a font: the icons of icons.ts, kept in the same atlas so that they draw in the same batch as text. */
const FONT_ICON = 4;

interface Glyph {
  advance: number;
  /** Stage frame id (negative), or 0 while the pixels have not arrived. */
  frame: number;
  color: boolean;
}

export interface FontInfo {
  px: number;
  ascent: number;
  descent: number;
  /** Width of one monospace cell in whole pixels. */
  cell: number;
  mono: boolean;
}

const ATLAS = 2048;
const FONT_SHIFT = 0x200000;

export class GlyphAtlas {
  readonly fonts: FontInfo[] = [];
  pad = 2;
  /** Side of an icon in device pixels. */
  iconSize = 16;
  /** Changes whenever the texture is replaced; layers re-bind when they see a new key. */
  key = '';
  /** True when a glyph that was drawn this frame had no pixels yet: the host must draw again. */
  missing = false;

  private readonly scene: Scene;
  private readonly host: HostText;
  private readonly glyphs = new Map<number, Glyph>();
  private data = new Uint8Array(ATLAS * ATLAS * 4);
  private texture: any = null;
  private generation = 0;
  private penX = 1;
  private penY = 1;
  private rowH = 0;
  private dirty = false;

  constructor(scene: Scene, host: HostText) {
    this.scene = scene;
    this.host = host;
    this.reset();
  }

  setFont(font: number, kind: number, px: number): void {
    this.host.fontSetup(font, kind, px);
    const mono = kind === 0 || kind === 3;
    this.fonts[font] = {
      px,
      ascent: this.host.fontMetric(font, 0),
      descent: this.host.fontMetric(font, 1),
      cell: Math.max(1, Math.round(this.host.fontMetric(font, 2))),
      mono,
    };
    this.pad = this.host.fontMetric(font, 3);
  }

  /** Throw every glyph away (font size changed, or the atlas is full). */
  reset(): void {
    const old = this.key;
    this.generation++;
    this.key = `glyphs${this.generation}`;
    this.data = new Uint8Array(ATLAS * ATLAS * 4);
    this.texture = this.scene.textures.addImage(
      this.key,
      { width: ATLAS, height: ATLAS, data: this.data } as any,
      { premultiplyAlpha: false },
    );
    this.glyphs.clear();
    this.penX = 1;
    this.penY = 1;
    this.rowH = 0;
    this.dirty = false;
    if (old) this.scene.textures.remove(old);
  }

  get(font: number, cp: number): Glyph {
    const k = font * FONT_SHIFT + cp;
    let g = this.glyphs.get(k);
    if (!g && font === FONT_ICON) {
      g = { advance: this.iconSize, frame: 0, color: false };
      this.glyphs.set(k, g);
      const side = this.iconSize + this.pad * 2;
      this.accept(font, cp, side, side, iconPixels(cp, this.iconSize, this.pad));
    } else if (!g) {
      let advance = this.host.glyphRequest(font, cp);
      const info = this.fonts[font];
      if (info.mono) {
        // Keep the grid: one cell for ordinary glyphs, two for wide ones (CJK, emoji).
        advance = advance > info.cell * 1.3 ? info.cell * 2 : info.cell;
      } else {
        advance = Math.round(advance);
      }
      g = { advance, frame: 0, color: false };
      this.glyphs.set(k, g);
      const now = this.host.takePixels ? this.host.takePixels() : null;
      if (now) this.accept(font, cp, now.width, now.height, now.pixels);
    }
    return g;
  }

  /** Pixels of a requested glyph (premultiplied RGBA, tightly packed rows). */
  accept(font: number, cp: number, w: number, h: number, px: Uint8Array): void {
    const g = this.glyphs.get(font * FONT_SHIFT + cp);
    if (!g || g.frame !== 0 || px.length < w * h * 4) return;
    if (this.penX + w + 1 > ATLAS) {
      this.penX = 1;
      this.penY += this.rowH + 1;
      this.rowH = 0;
    }
    if (this.penY + h + 1 > ATLAS) {
      // Full. Start over; everything on screen is requested again on the next frame.
      this.reset();
      this.missing = true;
      return;
    }
    let color = false;
    const data = this.data;
    for (let y = 0; y < h; y++) {
      let s = y * w * 4;
      let d = ((this.penY + y) * ATLAS + this.penX) * 4;
      for (let x = 0; x < w; x++, s += 4, d += 4) {
        const r = px[s], gg = px[s + 1], b = px[s + 2], a = px[s + 3];
        data[d] = r; data[d + 1] = gg; data[d + 2] = b; data[d + 3] = a;
        if (r !== a || gg !== a || b !== a) color = true;
      }
    }
    const name = `${font}:${cp}`;
    this.texture.add(name, 0, this.penX, this.penY, w, h);
    g.frame = this.texture.frameIdOf(name);
    g.color = color;
    this.penX += w + 1;
    if (h > this.rowH) this.rowH = h;
    this.dirty = true;
  }

  /** Upload the atlas if glyphs were added since the last frame. */
  flush(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.texture.source[0].update();
  }
}

function grow<T extends Float32Array | Uint32Array | Int32Array>(a: T, n: number): T {
  const b = new (a.constructor as any)(n) as T;
  b.set(a);
  return b;
}

/** One clipped pane: rectangles below, glyphs above. Rebuilt from scratch every frame. */
export class Layer {
  private readonly atlas: GlyphAtlas;
  private readonly scene: Scene;
  private readonly container: any;
  private readonly maskG: any;
  private readonly shapes: any;
  private glyphs: any = null;
  private boundKey = '';

  private rCap = 256;
  private rN = 0;
  private rX = new Float32Array(this.rCap);
  private rY = new Float32Array(this.rCap);
  private rW = new Float32Array(this.rCap);
  private rH = new Float32Array(this.rCap);
  private rRad = new Float32Array(this.rCap);
  private rColor = new Uint32Array(this.rCap);
  private rAlpha = new Float32Array(this.rCap);
  private readonly rCols: any;

  private gCap = 2048;
  private gN = 0;
  private gX = new Float32Array(this.gCap);
  private gY = new Float32Array(this.gCap);
  private gTint = new Uint32Array(this.gCap);
  private gAlpha = new Float32Array(this.gCap);
  private gFrame = new Int32Array(this.gCap);
  private readonly gCols: any;

  constructor(scene: Scene, atlas: GlyphAtlas, depth: number) {
    this.scene = scene;
    this.atlas = atlas;
    this.container = scene.add.container(0, 0).setDepth(depth);
    this.maskG = scene.add.graphics({ add: false } as any);
    this.container.setMask(this.maskG.createGeometryMask());
    this.shapes = scene.add.shapeBatch(this.rCap, { radius: 0 });
    this.shapes.originX = 0;
    this.shapes.originY = 0;
    this.container.add(this.shapes);
    this.rCols = { count: 0, x: this.rX, y: this.rY, width: this.rW, height: this.rH, radius: this.rRad, fillColor: this.rColor, fillAlpha: this.rAlpha };
    this.gCols = { count: 0, x: this.gX, y: this.gY, tint: this.gTint, alpha: this.gAlpha, frameIndex: this.gFrame };
    this.shapes.setColumns(this.rCols);
  }

  /** Put a stage object into this pane: it is clipped with it and drawn above the rectangles. */
  attach(child: any): void {
    this.container.add(child);
  }

  /** Start a frame: forget everything and clip to this box (device pixels). */
  begin(x: number, y: number, w: number, h: number): void {
    this.rN = 0;
    this.gN = 0;
    this.maskG.clear();
    this.maskG.fillRect(x, y, Math.max(0, w), Math.max(0, h));
    if (this.boundKey !== this.atlas.key) {
      if (this.glyphs) this.glyphs.destroy();
      this.glyphs = this.scene.add.instancedBatch(this.atlas.key, this.gCap);
      this.glyphs.originX = 0;
      this.glyphs.originY = 0;
      this.container.add(this.glyphs);
      this.boundKey = this.atlas.key;
    }
  }

  rect(x: number, y: number, w: number, h: number, color: number, alpha = 1, radius = 0): void {
    if (w <= 0 || h <= 0 || alpha <= 0) return;
    if (this.rN === this.rCap) {
      this.rCap *= 2;
      this.rX = grow(this.rX, this.rCap); this.rY = grow(this.rY, this.rCap);
      this.rW = grow(this.rW, this.rCap); this.rH = grow(this.rH, this.rCap);
      this.rRad = grow(this.rRad, this.rCap); this.rColor = grow(this.rColor, this.rCap);
      this.rAlpha = grow(this.rAlpha, this.rCap);
      Object.assign(this.rCols, { x: this.rX, y: this.rY, width: this.rW, height: this.rH, radius: this.rRad, fillColor: this.rColor, fillAlpha: this.rAlpha });
    }
    const i = this.rN++;
    this.rX[i] = x; this.rY[i] = y; this.rW[i] = w; this.rH[i] = h;
    this.rRad[i] = radius; this.rColor[i] = color; this.rAlpha[i] = alpha;
  }

  /** One glyph with its pen at x and the top of the text line at y. Returns the advance. */
  glyph(font: number, cp: number, x: number, y: number, color: number, alpha = 1): number {
    const g = this.atlas.get(font, cp);
    if (g.frame === 0) {
      this.atlas.missing = true;
      return g.advance;
    }
    if (cp === 32) return g.advance;
    if (this.gN === this.gCap) {
      this.gCap *= 2;
      this.gX = grow(this.gX, this.gCap); this.gY = grow(this.gY, this.gCap);
      this.gTint = grow(this.gTint, this.gCap); this.gAlpha = grow(this.gAlpha, this.gCap);
      this.gFrame = grow(this.gFrame, this.gCap);
      Object.assign(this.gCols, { x: this.gX, y: this.gY, tint: this.gTint, alpha: this.gAlpha, frameIndex: this.gFrame });
    }
    const i = this.gN++;
    const pad = this.atlas.pad;
    this.gX[i] = Math.round(x) - pad;
    this.gY[i] = Math.round(y) - pad;
    this.gTint[i] = g.color ? 0xffffff : color;
    this.gAlpha[i] = alpha;
    this.gFrame[i] = g.frame;
    return g.advance;
  }

  /** One icon of icons.ts with its top left corner at x, y. */
  icon(kind: number, x: number, y: number, color: number, alpha = 1): void {
    this.glyph(FONT_ICON, kind, x, y, color, alpha);
  }

  /** Where the last run of text really ended: after its last glyph drawn. */
  ended = 0;

  /**
   * A run of text. Nothing is drawn past maxX: a glyph that would end beyond it is left out, with all after it.
   * With `mark`, text that is cut ends in … (which takes the place of as many glyphs as it needs, of all of them
   * when there is room for no more), so that a name is never taken for a shorter one, nor for none. Returns the pen's final x; cut text returns no less than maxX, so that what
   * is drawn after it with the same limit draws nothing (`ended` is where the glyphs stopped).
   */
  text(font: number, s: string, x: number, y: number, color: number, alpha = 1, maxX = Infinity, mark = false): number {
    let pen = x;
    // Where the glyphs must stop for the mark to follow them: known only when the text does not fit.
    const dots = mark && maxX < Infinity && x + this.measure(font, s) > maxX ? this.atlas.get(font, 0x2026).advance : 0;
    for (let i = 0; i < s.length; i++) {
      let cp = s.charCodeAt(i);
      if (cp >= 0xd800 && cp < 0xdc00 && i + 1 < s.length) {
        cp = s.codePointAt(i)!;
        i++;
      }
      if (cp < 32) continue;
      if (pen + this.atlas.get(font, cp).advance + dots > maxX) {
        if (dots > 0 && pen + dots <= maxX) pen += this.glyph(font, 0x2026, pen, y, color, alpha);
        this.ended = pen;
        return Math.max(pen, maxX);
      }
      pen += this.glyph(font, cp, pen, y, color, alpha);
    }
    this.ended = pen;
    return pen;
  }

  /** Width of a run of text in this font. */
  measure(font: number, s: string): number {
    let w = 0;
    for (let i = 0; i < s.length; i++) {
      let cp = s.charCodeAt(i);
      if (cp >= 0xd800 && cp < 0xdc00 && i + 1 < s.length) {
        cp = s.codePointAt(i)!;
        i++;
      }
      if (cp < 32) continue;
      w += this.atlas.get(font, cp).advance;
    }
    return w;
  }

  /** Finish the frame: hand the counts to stage. */
  end(): void {
    this.rCols.count = this.rN;
    if (this.shapes.maxCount < this.rCap) this.shapes.maxCount = this.rCap;
    this.gCols.count = this.gN;
    if (this.glyphs) {
      if (this.glyphs.maxCount < this.gCap) this.glyphs.maxCount = this.gCap;
      this.glyphs.setColumns(this.gCols);
    }
  }
}

export interface Picture { width: number; height: number; pixels: Uint8Array }

/** One picture inside a pane, as a stage image. Call show() on the frames it is visible and hide() on the others. */
export class PictureView {
  private readonly scene: Scene;
  private readonly layer: Layer;
  private image: any = null;
  private shown: Picture | null = null;
  private key = '';
  private serial = 0;

  constructor(scene: Scene, layer: Layer) {
    this.scene = scene;
    this.layer = layer;
  }

  show(picture: Picture, x: number, y: number, w: number, h: number): void {
    if (picture !== this.shown) {
      const old = this.key;
      this.key = `picture${++this.serial}`;
      this.scene.textures.addImage(this.key, { width: picture.width, height: picture.height, data: picture.pixels } as any, { premultiplyAlpha: false });
      if (this.image) this.image.setTexture(this.key);
      else {
        this.image = this.scene.add.image(0, 0, this.key).setOrigin(0, 0);
        this.layer.attach(this.image);
      }
      if (old) this.scene.textures.remove(old);
      this.shown = picture;
    }
    this.image.setPosition(Math.round(x), Math.round(y));
    this.image.setDisplaySize(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
    this.image.setVisible(true);
  }

  hide(): void {
    if (this.image) this.image.setVisible(false);
  }
}

/**
 * The pictures of a page, each a stage image while it is in view. begin() a frame, show() the ones in view, end()
 * it: what was not shown is hidden and its texture let go.
 */
export class PicturePool {
  private readonly scene: Scene;
  private readonly layer: Layer;
  private readonly images: any[] = [];
  private readonly keys: string[] = [];        // the texture each image has now
  private live: { picture: Picture; key: string; used: boolean }[] = [];
  private count = 0;
  private serial = 0;
  private blank = '';

  constructor(scene: Scene, layer: Layer) {
    this.scene = scene;
    this.layer = layer;
  }

  begin(): void {
    this.count = 0;
    for (const e of this.live) e.used = false;
  }

  show(picture: Picture, x: number, y: number, w: number, h: number): void {
    let entry = null;
    for (const e of this.live) if (e.picture === picture) entry = e;
    if (!entry) {
      entry = { picture, key: `pagepicture${++this.serial}`, used: true };
      this.scene.textures.addImage(entry.key, { width: picture.width, height: picture.height, data: picture.pixels } as any, { premultiplyAlpha: false });
      this.live.push(entry);
    }
    entry.used = true;
    const i = this.count++;
    if (i >= this.images.length) {
      const image = this.scene.add.image(0, 0, entry.key).setOrigin(0, 0);
      this.layer.attach(image);
      this.images.push(image);
      this.keys.push(entry.key);
    } else if (this.keys[i] !== entry.key) {
      this.images[i].setTexture(entry.key);
      this.keys[i] = entry.key;
    }
    const image = this.images[i];
    image.setPosition(Math.round(x), Math.round(y));
    image.setDisplaySize(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
    image.setVisible(true);
  }

  end(): void {
    let gone = false;
    for (const e of this.live) if (!e.used) gone = true;
    if (this.count === this.images.length && !gone) return;
    // An image that is hidden holds no picture: the texture it had may be let go.
    for (let i = this.count; i < this.images.length; i++) {
      this.images[i].setVisible(false);
      if (!gone) continue;
      if (!this.blank) {
        this.blank = 'pagepicture0';
        this.scene.textures.addImage(this.blank, { width: 1, height: 1, data: new Uint8Array(4) } as any, { premultiplyAlpha: false });
      }
      if (this.keys[i] !== this.blank) {
        this.images[i].setTexture(this.blank);
        this.keys[i] = this.blank;
      }
    }
    if (!gone) return;
    const kept: { picture: Picture; key: string; used: boolean }[] = [];
    for (const e of this.live) {
      if (e.used) kept.push(e);
      else this.scene.textures.remove(e.key);
    }
    this.live = kept;
  }
}
