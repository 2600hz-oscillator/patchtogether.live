// The size text is DRAWN at, measured in the live page. A stylesheet cannot
// answer that: an `em` depends on its parent, and an SVG label is scaled by its
// viewBox. `text-floor.test.ts` reads the rules; this reads the result.

import { expect, type Locator } from '@playwright/test';

export interface DrawnText {
  text: string;
  /** CSS px at 100% zoom: the canvas zoom is divided out, an SVG's scale is not. */
  px: number;
  where: string;
  /** Cut short by its box: an ellipsis, or hidden overflow. */
  cut: boolean;
  /** Relative to the root, in CSS px at 100% zoom. */
  box: { x: number; y: number; w: number; h: number };
}

/** Every piece of text drawn inside `root`. Text painted on a canvas is not
 *  text to the page, so this cannot see it. */
export async function readDrawnText(root: Locator): Promise<DrawnText[]> {
  return root.evaluate((el) => {
    const host = el as HTMLElement;
    const hostRect = host.getBoundingClientRect();
    const zoom = host.offsetWidth > 0 ? hostRect.width / host.offsetWidth : 1;
    const out: DrawnText[] = [];
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? '').trim();
      const p = n.parentElement;
      if (!text || !p || p.closest('style,script,title,desc,option')) continue;
      const cs = getComputedStyle(p);
      if (cs.visibility === 'hidden') continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      let scale = 1;
      if (p instanceof SVGGraphicsElement) {
        const m = p.getScreenCTM();
        if (m) scale = Math.hypot(m.b, m.d) / zoom;
      } else {
        // `transform: scale()` shrinks the letters and leaves `font-size` alone.
        for (let a: Element | null = p; a && a !== host; a = a.parentElement) {
          const t = getComputedStyle(a).transform;
          if (t === 'none') continue;
          const m = new DOMMatrixReadOnly(t);
          scale *= Math.hypot(m.m21, m.m22);
        }
      }
      const h = p instanceof HTMLElement ? p : null;
      out.push({
        text: text.slice(0, 40),
        px: parseFloat(cs.fontSize) * scale,
        where: `${p.tagName.toLowerCase()}.${(p.getAttribute('class') ?? '').replace(/\s*svelte-\w+/g, '').trim()}`,
        cut: !!h && cs.overflowX !== 'visible' && h.scrollWidth > h.clientWidth + 1,
        box: {
          x: (r.left - hostRect.left) / zoom,
          y: (r.top - hostRect.top) / zoom,
          w: r.width / zoom,
          h: r.height / zoom,
        },
      });
    }
    return out;
  });
}

/** The app's text floor, `--text-floor` in tokens.css. */
export const TEXT_FLOOR_PX = 10;

/** No text in `root` is drawn under the floor at 100% zoom. Soft, so a face
 *  that fails still reports everything else about itself. */
export async function expectReadableText(root: Locator, name: string): Promise<void> {
  const drawn = await readDrawnText(root);
  expect.soft(drawn.length, `${name}: text was measured`).toBeGreaterThan(0);
  const small = drawn
    .filter((t) => t.px < TEXT_FLOOR_PX - 0.05)
    .map((t) => `"${t.text}" ${t.px.toFixed(1)}px ${t.where}`);
  expect.soft(small, `${name}: text drawn under ${TEXT_FLOOR_PX}px at 100% zoom`).toEqual([]);
}
