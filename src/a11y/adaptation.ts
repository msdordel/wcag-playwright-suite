import type { Page } from '@playwright/test';
import { REFLOW_EXEMPT } from './config';

/** 1.4.12 Text Spacing: the exact user-override values the SC requires content to tolerate. */
export const TEXT_SPACING_CSS = `
  * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
  p { margin-bottom: 2em !important; }
`;

/*
 * The *InPage functions run inside the page. They must stay self-contained (no imports or
 * module-level helpers) because they are serialised: Playwright runs them with page.evaluate,
 * and the iOS Simulator tests send them to Safari over WebDriver (src/a11y/webdriver.ts).
 */

/**
 * 1.4.10: elements extending past the right edge of the viewport, excluding
 * content that is allowed two-dimensional scrolling.
 */
export function overflowInPage(exempt: string[]): string[] {
  const vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth <= vw + 1) return [];
  return [...document.body.querySelectorAll<HTMLElement>('*')]
    .filter((el) => el.getBoundingClientRect().right > vw + 1)
    .filter((el) => !exempt.some((sel) => el.closest(sel)))
    .filter((el) => el.checkVisibility())
    // Report only the outermost offenders, not every descendant.
    .filter((el, _, all) => !all.some((other) => other !== el && other.contains(el)))
    .map((el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''}`);
}

export async function horizontalOverflow(page: Page): Promise<string[]> {
  return page.evaluate(overflowInPage, REFLOW_EXEMPT);
}

/** The content of every <meta name="viewport">, for parseZoomBlockers. */
export function viewportMetaInPage(): string[] {
  return [...document.querySelectorAll('meta[name="viewport" i]')].map((m) => m.getAttribute('content') ?? '');
}

/**
 * 1.4.4 on touch devices: reasons the page's <meta name="viewport"> stops users zooming to 200%.
 * (iOS Safari ignores user-scalable=no by default since iOS 10, but other mobile browsers and
 * in-app web views honour it.)
 */
export async function zoomBlockers(page: Page): Promise<string[]> {
  return (await page.evaluate(viewportMetaInPage)).flatMap(parseZoomBlockers);
}

/** Pure parser for zoomBlockers, exported for unit tests. */
export function parseZoomBlockers(content: string): string[] {
  const props = new Map(
    content
      .split(/[,;]/)
      .map((part) => part.split('=').map((s) => s.trim().toLowerCase()))
      .filter(([key]) => key)
      .map(([key, value = '']) => [key, value] as const),
  );
  const problems: string[] = [];
  const scalable = props.get('user-scalable');
  if (scalable === 'no' || scalable === '0') problems.push(`user-scalable=${scalable} disables zoom`);
  const max = Number.parseFloat(props.get('maximum-scale') ?? '');
  if (Number.isFinite(max) && max < 2) problems.push(`maximum-scale=${props.get('maximum-scale')} limits zoom below 200%`);
  return problems;
}

/**
 * 1.4.4 / 1.4.12: elements whose text is cut off by overflow:hidden/clip.
 * This heuristic does not catch overlapping text; check that in manual review.
 */
export function clippedTextInPage(): string[] {
  return [...document.body.querySelectorAll<HTMLElement>('*')]
    .filter((el) => el.checkVisibility() && el.innerText?.trim())
    // Visually hidden text (sr-only / visually-hidden: a 1px box clipped to nothing) is clipped on purpose,
    // e.g. a skip link until it takes focus. Its focused state is checked by the keyboard layer.
    .filter((el) => {
      const cs = getComputedStyle(el);
      const tiny = el.offsetWidth <= 1 && el.offsetHeight <= 1;
      const clippedAway = cs.clip === 'rect(0px, 0px, 0px, 0px)' || /inset\(50%\)/.test(cs.clipPath);
      return !(tiny && (clippedAway || cs.position === 'absolute'));
    })
    .filter((el) => {
      const cs = getComputedStyle(el);
      const hidesX = /hidden|clip/.test(cs.overflowX);
      const hidesY = /hidden|clip/.test(cs.overflowY);
      const isTruncationStyled = cs.textOverflow === 'ellipsis';
      return (
        (hidesY && el.scrollHeight > el.clientHeight + 1) ||
        (hidesX && !isTruncationStyled && el.scrollWidth > el.clientWidth + 1)
      );
    })
    .map((el) => `${el.tagName.toLowerCase()}: "${el.innerText.trim().slice(0, 50)}"`);
}

export async function clippedText(page: Page): Promise<string[]> {
  return page.evaluate(clippedTextInPage);
}
