// The little bit of "document" and "window" that @holtjs/stage's Game touches when it runs without a browser.

export interface StubCanvas {
  width: number;
  height: number;
  style: Record<string, string>;
  ownerDocument: unknown;
  parentNode: null;
  getContext(kind: string): null;
  addEventListener(): void;
  removeEventListener(): void;
  remove(): void;
  getBoundingClientRect(): { x: number; y: number; left: number; top: number; right: number; bottom: number; width: number; height: number };
}

export function createStubCanvas(width: number, height: number): StubCanvas {
  const win = {
    innerWidth: width,
    innerHeight: height,
    devicePixelRatio: 1,
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame() { return 0; },
    cancelAnimationFrame() {},
  };
  const doc: Record<string, unknown> = {
    defaultView: win,
    hidden: false,
    activeElement: null,
    body: null,
    getElementById() { return null; },
  };
  const make = (w: number, h: number): StubCanvas => {
    const c: StubCanvas = {
      width: w,
      height: h,
      style: {},
      ownerDocument: doc,
      parentNode: null,
      getContext() { return null; },
      addEventListener() {},
      removeEventListener() {},
      remove() {},
      getBoundingClientRect() {
        return { x: 0, y: 0, left: 0, top: 0, right: c.width, bottom: c.height, width: c.width, height: c.height };
      },
    };
    return c;
  };
  doc.createElement = (tag: string) =>
    String(tag).toLowerCase() === 'canvas'
      ? make(1, 1)
      : { style: {}, addEventListener() {}, removeEventListener() {} };
  return make(width, height);
}
