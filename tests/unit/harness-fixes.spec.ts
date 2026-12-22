import { test, expect } from '@playwright/test';
import { clippedText } from '../../src/a11y/adaptation';
import { activeElement, hasVisibleFocusIndicator, tabThrough } from '../../src/a11y/keyboard';

/**
 * Regression tests for harness false positives found while porting the suite to a real app.
 * Each one builds a tiny page with setContent, so it needs no network and no demo site.
 * The keyboard cases describe Chromium behaviour (autofocus start point, segmented date inputs).
 */
test.skip(({ browserName }) => browserName !== 'chromium', 'Chromium behaviour; the fixes are no-ops elsewhere');

test.describe('clipped text (1.4.4 / 1.4.12)', () => {
  test('ignores visually hidden text such as an sr-only skip link', async ({ page }) => {
    await page.setContent(`
      <style>
        .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
                   clip: rect(0, 0, 0, 0); white-space: nowrap; border-width: 0; }
        .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
        html { font-size: 200%; }
      </style>
      <a class="sr-only" href="#main">Skip to content</a>
      <span class="vh">Visually hidden status text</span>
      <main id="main"><p>Content</p></main>`);
    expect(await clippedText(page)).toEqual([]);
  });

  test('still reports text that is really cut off', async ({ page }) => {
    await page.setContent(`
      <div style="width: 80px; height: 20px; overflow: hidden; font-size: 32px">This text cannot fit in the box</div>`);
    expect(await clippedText(page)).toHaveLength(1);
  });
});

test.describe('keyboard traversal (2.1.1 / 2.1.2)', () => {
  test('reaches fields before an autofocused one', async ({ page }) => {
    await page.setContent(`
      <a href="#a">First link</a>
      <input aria-label="Before" />
      <input aria-label="Autofocused" autofocus />
      <button>Last</button>`);
    await expect(page.getByLabel('Autofocused')).toBeFocused();
    const { stops, trappedAt } = await tabThrough(page);
    expect(stops.map((s) => s.name)).toEqual(['First link', 'Before', 'Autofocused', 'Last']);
    expect(trappedAt).toBeNull();
  });

  test('does not report the parts of a date input as a keyboard trap', async ({ page }) => {
    await page.setContent(`
      <label>From <input type="date" id="from" /></label>
      <label>To <input type="date" id="to" /></label>
      <button>Search</button>`);
    const { stops, trappedAt } = await tabThrough(page);
    expect(trappedAt).toBeNull();
    // Each date input is one stop however many parts it has, and focus moves on to the button.
    expect(stops.map((s) => s.tag)).toEqual(['input', 'input', 'button']);
  });
});

test.describe('focus indicator (2.4.7)', () => {
  const box = (focusWithin: string) => `
    <style>
      .box { display: flex; align-items: center; gap: 24px; width: 600px; padding: 16px; border: 1px solid #2f6fb0; border-radius: 16px; }
      .box:focus-within { ${focusWithin} }
      textarea { flex: 1; border: 0; outline: none; resize: none; background: transparent; }
    </style>
    <div class="box"><button>Attach</button><div><textarea aria-label="Message"></textarea></div><button>Send</button></div>`;

  async function focusField(page: import('@playwright/test').Page) {
    await page.getByRole('button', { name: 'Attach' }).focus();
    await page.keyboard.press('Tab');
    const stop = await activeElement(page);
    expect(stop?.tag).toBe('textarea');
    return stop!;
  }

  test('counts a ring drawn on a containing box with :focus-within', async ({ page }) => {
    await page.setContent(box('outline: 2px solid #2f6fb0; outline-offset: 2px;'));
    expect(await hasVisibleFocusIndicator(page, await focusField(page))).toBe(true);
  });

  test('still fails a field with no indicator anywhere', async ({ page }) => {
    await page.setContent(box(''));
    expect(await hasVisibleFocusIndicator(page, await focusField(page))).toBe(false);
  });
});
