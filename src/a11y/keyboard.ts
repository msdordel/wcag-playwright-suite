import type { Page } from '@playwright/test';

export interface FocusStop {
  /** Stable id stamped on the element as data-a11y-stop, so it can be re-located. */
  id: string;
  tag: string;
  role: string | null;
  name: string;
  /** The tabindex attribute, if any. A positive value overrides DOM order (2.4.3). */
  tabindex: string | null;
  /**
   * Viewport-relative rect at the moment of focus. For a zero-size wrapper (a link around a floated
   * image) this is the box of its visible content, so it isn't mistaken for hidden focus.
   */
  rect: { x: number; y: number; width: number; height: number };
}

export const stopSelector = (stop: FocusStop) => `[data-a11y-stop="${stop.id}"]`;

/**
 * The key that moves to the next stop. Safari on macOS skips links on plain Tab unless a system
 * setting is on, so WebKit on darwin uses Option+Tab, which includes them.
 */
export function tabKey(page: Page, { reverse = false } = {}): string {
  const isMacWebKit = page.context().browser()?.browserType().name() === 'webkit' && process.platform === 'darwin';
  return `${reverse ? 'Shift+' : ''}${isMacWebKit ? 'Alt+' : ''}Tab`;
}

/** Describe document.activeElement (piercing open shadow roots) and stamp it with a stop id. */
export async function activeElement(page: Page): Promise<FocusStop | null> {
  return page.evaluate(() => {
    // Once focus moves to browser UI, some engines (Firefox) leave activeElement on the last
    // element, so check hasFocus() to avoid reading that as a trap.
    if (!document.hasFocus()) return null;
    let el = document.activeElement as HTMLElement | null;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
    if (!el || el === document.body || el === document.documentElement) return null;

    const w = window as unknown as { __a11yStopSeq?: number };
    if (!el.dataset.a11yStop) el.dataset.a11yStop = String((w.__a11yStopSeq = (w.__a11yStopSeq ?? 0) + 1));

    const box = (n: Element) => {
      const r = n.getBoundingClientRect();
      if (r.width && r.height) return r;
      const kids = [...n.querySelectorAll('*')].map((c) => c.getBoundingClientRect()).filter((k) => k.width && k.height);
      if (!kids.length) return r;
      const x = Math.min(...kids.map((k) => k.left));
      const y = Math.min(...kids.map((k) => k.top));
      return { x, y, width: Math.max(...kids.map((k) => k.right)) - x, height: Math.max(...kids.map((k) => k.bottom)) - y };
    };
    const r = box(el);
    const name = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('title') || (el as HTMLInputElement).value || '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 60);
    return {
      id: el.dataset.a11yStop,
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute('role'),
      name,
      tabindex: el.getAttribute('tabindex'),
      rect: { x: r.x, y: r.y, width: r.width, height: r.height },
    };
  });
}

const SEGMENT_TAB_LIMIT = 6;

/** Date and time inputs that Chromium tabs through part by part (month, day, year…). */
async function isSegmentedInput(page: Page, stop: FocusStop): Promise<boolean> {
  return page.locator(stopSelector(stop)).evaluate((el) => /^(date|time|datetime-local|month|week)$/.test((el as HTMLInputElement).type)).catch(() => false);
}

/**
 * Put the sequential-focus starting point at the top of the document. blur() alone is not enough:
 * Chromium keeps the starting point on the element that had focus, so on a page with an autofocused
 * field the next Tab would skip everything before that field.
 */
export async function resetFocusToStart(page: Page) {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    const marker = document.createElement('span');
    marker.tabIndex = -1;
    document.body.prepend(marker);
    marker.focus();
    marker.blur();
    marker.remove();
  });
}

export interface TraversalResult {
  stops: FocusStop[];
  /** Focus cycled within a subset of stops and could not leave (2.1.2 failure). */
  trappedAt: FocusStop | null;
  /** Hit `max` before the sequence ended; the results are incomplete. */
  exhausted: boolean;
}

/**
 * Tab forward from the top of the document until focus leaves the page or wraps.
 * `onStop` runs while each element holds focus, for per-stop assertions.
 */
/** Stops inside a single iframe before focus that never leaves it counts as a trap. */
const IFRAME_TAB_LIMIT = 50;

export async function tabThrough(
  page: Page,
  { max = 300, onStop }: { max?: number; onStop?: (stop: FocusStop) => Promise<void> } = {},
): Promise<TraversalResult> {
  await resetFocusToStart(page);
  const stops: FocusStop[] = [];
  const seen = new Set<string>();
  let tabsInsideFrame = 0;
  let tabsInsideField = 0;

  for (let i = 0; i < max; i++) {
    await page.keyboard.press(tabKey(page));
    const stop = await activeElement(page);
    if (!stop) {
      if (stops.length) return { stops, trappedAt: null, exhausted: false }; // focus left the document
      continue;
    }
    // While focus moves through an iframe's own document, the top page only sees the <iframe>.
    // Keep tabbing until focus comes back out; it's a trap only if it never does.
    if (stop.tag === 'iframe' && stop.id === stops.at(-1)?.id && tabsInsideFrame++ < IFRAME_TAB_LIMIT) continue;
    tabsInsideFrame = 0;
    // Chromium tabs through the month/day/year parts of a date or time input; the page sees the same input
    // each time. Keep tabbing until focus leaves it; that is not a trap.
    if (stop.tag === 'input' && stop.id === stops.at(-1)?.id && (await isSegmentedInput(page, stop)) && tabsInsideField++ < SEGMENT_TAB_LIMIT) continue;
    tabsInsideField = 0;
    if (seen.has(stop.id)) {
      // Headless Firefox has no browser UI to tab into, so focus stays on the last element.
      // That counts as the end of the page only when nothing tabbable follows it in the DOM.
      if (stop.id === stops.at(-1)?.id && !(await hasTabbableAfter(page, stop))) {
        return { stops, trappedAt: null, exhausted: false };
      }
      // Wrapping back to the very first stop is normal; landing on any other seen stop is a cycle.
      const trapped = stop.id !== stops[0].id;
      return { stops, trappedAt: trapped ? stop : null, exhausted: false };
    }
    seen.add(stop.id);
    stops.push(stop);
    if (onStop) await onStop(stop);
  }
  return { stops, trappedAt: null, exhausted: true };
}

async function hasTabbableAfter(page: Page, stop: FocusStop): Promise<boolean> {
  return page.locator(stopSelector(stop)).evaluate((el) =>
    [...document.querySelectorAll<HTMLElement>(
      'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]',
    )].some(
      (c) =>
        c !== el &&
        !el.contains(c) &&
        !!(el.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) &&
        !(c as HTMLButtonElement).disabled &&
        c.checkVisibility(),
    ),
  );
}

/**
 * Elements that should be reachable by Tab but were not visited (2.1.1 signal).
 * Only native/explicit tabbables can be detected. Click handlers on generic divs are
 * invisible to this check and must be found in manual testing.
 */
export async function unreachableFocusables(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const candidates = document.querySelectorAll<HTMLElement>(
      'a[href], button, input:not([type="hidden"]):not([type="radio"]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]',
    );
    return [...candidates]
      .filter((el) => !el.dataset.a11yStop)
      .filter((el) => !(el as HTMLButtonElement).disabled && !el.closest('[inert], [aria-hidden="true"]'))
      .filter((el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
      .map((el) => el.outerHTML.slice(0, 120));
  });
}

const INDICATOR_PROPS = [
  'outline-style', 'outline-width', 'outline-color', 'outline-offset', 'box-shadow',
  'border-top-color', 'border-bottom-color', 'border-bottom-width', 'background-color',
  'color', 'text-decoration-line',
];

/** Ancestors checked for a :focus-within indicator. Kept small: a change far up the tree is rarely visible near the element. */
const FOCUS_WITHIN_LEVELS = 3;

/**
 * 2.4.7: is there a visible difference between the focused and unfocused element?
 * Compares computed styles first, then falls back to a pixel comparison of the padded region,
 * which also catches indicators drawn by ancestors (:focus-within) or pseudo-elements.
 * Leaves the element focused again on return.
 */
export async function hasVisibleFocusIndicator(page: Page, stop: FocusStop): Promise<boolean> {
  const el = page.locator(stopSelector(stop));
  if (stop.rect.width === 0 || stop.rect.height === 0) return false;

  // With outline-style none, outline width/color/offset draw nothing. Chromium's UA :focus-visible
  // style still changes outline-offset, which would pass a page that removed its focus ring.
  // The element and its nearest ancestors: a field inside a styled box (a search or message box with
  // buttons around the text area) often draws its ring on the box with :focus-within, farther out than
  // the screenshot padding below reaches.
  const styles = () => el.evaluate((n, { props, levels }) => {
    const out: string[] = [];
    for (let node: Element | null = n, i = 0; node && i <= levels; node = node.parentElement, i++) {
      const cs = getComputedStyle(node);
      const noOutline = cs.outlineStyle === 'none';
      out.push(props.map((p) => (noOutline && p.startsWith('outline-') ? 'none' : cs.getPropertyValue(p))).join('|'));
    }
    return out.join('||');
  }, { props: INDICATOR_PROPS, levels: FOCUS_WITHIN_LEVELS });
  // Padded element box, intersected with the viewport. Off-screen elements (2.4.11's concern)
  // leave nothing to screenshot, so only their computed styles are compared.
  const pad = 8;
  const vp = page.viewportSize()!;
  const x = Math.max(0, stop.rect.x - pad);
  const y = Math.max(0, stop.rect.y - pad);
  const width = Math.min(vp.width, stop.rect.x + stop.rect.width + pad) - x;
  const height = Math.min(vp.height, stop.rect.y + stop.rect.height + pad) - y;
  const clip = width > 0 && height > 0 ? { x, y, width, height } : null;
  const shot = () => (clip ? page.screenshot({ clip, animations: 'disabled', caret: 'hide' }) : Promise.resolve(null));

  // Restore focus. Modality is still "keyboard", so :focus-visible continues to match.
  const refocus = () => el.evaluate((n) => (n as HTMLElement).focus({ focusVisible: true } as FocusOptions));

  const focusedStyles = await styles();
  await el.evaluate((n) => (n as HTMLElement).blur());
  const blurredStyles = await styles();
  // A style change already proves an indicator; screenshots (the slow part) are only needed for
  // indicators drawn some other way, e.g. a pseudo-element or a parent's :focus-within style.
  if (focusedStyles !== blurredStyles || !clip) {
    await refocus();
    return focusedStyles !== blurredStyles;
  }
  const blurredShot = await shot();
  await refocus();
  const focusedShot = await shot();
  return !!focusedShot && !!blurredShot && !focusedShot.equals(blurredShot);
}

/** 2.4.11: true when the focused element is ENTIRELY hidden (sticky headers, cookie banners, off-screen). */
export async function isEntirelyObscured(page: Page, stop: FocusStop): Promise<boolean> {
  return page.locator(stopSelector(stop)).evaluate((el, rect) => {
    const own = el.getBoundingClientRect();
    // A zero-size wrapper is judged by its visible content's box, recorded when it took focus.
    const r = own.width && own.height ? own : { left: rect.x, top: rect.y, width: rect.width, height: rect.height };
    if (r.width === 0 || r.height === 0) return true;
    const samples = [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]];
    return samples.every(([fx, fy]) => {
      const x = r.left + r.width * fx;
      const y = r.top + r.height * fy;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return true;
      const hit = document.elementFromPoint(x, y);
      return !!hit && hit !== el && !el.contains(hit) && !hit.contains(el);
    });
  }, stop.rect);
}

/**
 * 2.1.1 signal: elements with click or mouse listeners that can never take keyboard focus, such as a
 * <span onclick> or a clickable icon. It reads real listeners through the DevTools protocol, so
 * addEventListener handlers count, which makes it Chromium-only ([] elsewhere). Wrappers around a
 * focusable control are skipped. Handlers delegated to the document root (React, Vue) can't be seen,
 * and some hits duplicate an accessible control nearby, so results are for manual review.
 */
export async function clickOnlyElements(page: Page, limit = 150): Promise<string[]> {
  if (page.context().browser()?.browserType().name() !== 'chromium') return [];
  const count = await page.evaluate((limit) => {
    const focusable = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"], label, option';
    let n = 0;
    for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
      if (n >= limit) break;
      if (el.matches(focusable) || el.closest('a[href], button, label, summary') || el.querySelector(focusable) || !el.checkVisibility()) continue;
      const pointer = getComputedStyle(el).cursor === 'pointer' && getComputedStyle(el.parentElement ?? el).cursor !== 'pointer';
      if (el.hasAttribute('onclick') || el.hasAttribute('onmousedown') || pointer) el.dataset.a11yClick = String(n++);
    }
    return n;
  }, limit);
  if (!count) return [];
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '[data-a11y-click]' });
    const hits: string[] = [];
    for (const nodeId of nodeIds) {
      const { object } = await cdp.send('DOM.resolveNode', { nodeId });
      const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: object.objectId! });
      const types = [...new Set(listeners.map((l) => l.type).filter((t) => /^(click|mousedown|mouseup|pointerdown|pointerup|dblclick)$/.test(t)))];
      if (!types.length) continue;
      const { outerHTML } = await cdp.send('DOM.getOuterHTML', { nodeId });
      hits.push(`${outerHTML.replace(/ data-a11y-click="\d+"/, '').replace(/\s+/g, ' ').slice(0, 120)} (listens for ${types.join(', ')})`);
    }
    return hits;
  } finally {
    await page.evaluate(() => document.querySelectorAll('[data-a11y-click]').forEach((e) => e.removeAttribute('data-a11y-click')));
    await cdp.detach();
  }
}
