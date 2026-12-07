import { test, expect, gotoStable, sc } from '../../src/a11y/fixtures';
import { horizontalOverflow, clippedText, zoomBlockers } from '../../src/a11y/adaptation';
import { PAGES, unsupportedReason } from '../../data/pages';

/**
 * Touch-device layer: runs only in the iphone and ipad projects (WebKit with the device's
 * viewport, touch, user agent and <meta name="viewport"> handling). It checks what changes on a
 * phone or tablet layout: pinch zoom, reflow and text size at the device width, orientation, and
 * tap-target size. This is emulation, not iOS Safari: confirm findings on a device or in the
 * iOS Simulator, and test VoiceOver for iOS by hand.
 */
for (const p of PAGES) {
  test.describe(`touch device: ${p.name}`, () => {
    test.beforeEach(async ({ page, browserName }) => {
      const unsupported = unsupportedReason(p, browserName);
      test.skip(!!unsupported, `${browserName} cannot load this site: ${unsupported}`);
      await gotoStable(page, p.path);
    });

    test('1.4.4 viewport allows pinch zoom to at least 200%', sc('1.4.4'), async ({ page }) => {
      expect(await zoomBlockers(page), '1.4.4 Resize Text: <meta name="viewport"> stops users zooming').toEqual([]);
    });

    test('1.4.10 reflows at the device width without horizontal scrolling', sc('1.4.10'), async ({ page }) => {
      expect(await horizontalOverflow(page), '1.4.10 Reflow: content scrolls horizontally at the device width').toEqual([]);
    });

    test('1.4.4 text enlarged to 200% is not clipped at the device width', sc('1.4.4'), async ({ page }) => {
      // Stands in for iOS Larger Text / Safari's text-size setting, which scale text but not the viewport.
      await page.addStyleTag({ content: 'html { font-size: 200% !important; -webkit-text-size-adjust: 200% !important; }' });
      expect(await clippedText(page), '1.4.4 Resize Text: text clipped at 200% text size on a touch device').toEqual([]);
    });

    test('1.3.4 works with the device rotated', sc('1.3.4'), async ({ page }) => {
      const { width, height } = page.viewportSize()!;
      await page.setViewportSize({ width: height, height: width });
      await gotoStable(page, p.path);
      await expect.poll(() => page.evaluate(() => document.body.innerText.trim().length), '1.3.4 page renders no content after rotation').toBeGreaterThan(0);
      await expect(page.getByText(/rotate (your )?(device|screen)/i), '1.3.4 Orientation: page asks the user to rotate the device').toHaveCount(0);
    });

    test('2.5.8 tap targets are at least 24×24 px in the touch layout', sc('2.5.8'), async ({ axe }) => {
      // Phone and tablet layouts often swap in different controls (menu toggles, icon buttons),
      // so the desktop axe run does not cover these.
      await axe({ rules: ['target-size'], label: `${p.id} touch layout` });
    });
  });
}
