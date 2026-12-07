import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test as base, expect } from '@playwright/test';
import type { AxeResults } from 'axe-core';
import { sc, formatViolations } from '../../src/a11y/fixtures';
import { axeTags, GLOBAL_EXCLUDES, REFLOW_EXEMPT, WCAG_TARGET } from '../../src/a11y/config';
import { applyWaivers } from '../../src/a11y/waivers';
import { AXE_MAPPED_CRITERIA } from '../../src/a11y/wcag-criteria';
import { clippedTextInPage, overflowInPage, parseZoomBlockers, viewportMetaInPage } from '../../src/a11y/adaptation';
import { bootSimulator, pickSimulator, SafariSession, type Simulator } from '../../src/a11y/webdriver';
import { PAGES } from '../../data/pages';

/**
 * Real Safari on an iOS Simulator, through safaridriver (playwright.ios.config.ts; npm run test:ios-simulator).
 * Unlike the emulated iphone / ipad projects, this is Apple's own Safari and iOS layout engine.
 * It runs the checks that can differ there: axe, pinch zoom, reflow and 200% text at the device width.
 * Rotation and VoiceOver can't be driven through safaridriver: rotation is covered by the emulated
 * projects, and VoiceOver for iOS stays a manual test on a real device.
 */
const AXE_SOURCE = readFileSync(createRequire(__filename).resolve('axe-core/axe.min.js'), 'utf8');

const test = base.extend<{ safari: SafariSession }, { simulator: Simulator; session: SafariSession }>({
  simulator: [
    async ({}, use) => {
      const sim = pickSimulator();
      bootSimulator(sim);
      await use(sim);
    },
    { scope: 'worker', timeout: 5 * 60_000 },
  ],
  session: [
    async ({ simulator }, use) => {
      const session = await SafariSession.start(simulator);
      await use(session);
      await session.close();
    },
    // Up to 90s for safaridriver to listen, plus up to 3 session attempts of ~2 min each on a cold simulator.
    { scope: 'worker', timeout: 9 * 60_000 },
  ],
  // Per test: record which device ran it, and keep a screenshot of the page as evidence.
  safari: async ({ session, simulator }, use, testInfo) => {
    testInfo.annotations.push({ type: 'device', description: `${simulator.name} (${simulator.runtime}, Simulator)` });
    await use(session);
    await testInfo.attach('ios-safari.png', { body: await session.screenshot(), contentType: 'image/png' });
  },
});

for (const p of PAGES) {
  test.describe(`iOS Safari: ${p.name}`, () => {
    test.beforeEach(async ({ safari }) => {
      await safari.goto(p.path);
    });

    test('axe', { ...sc(...AXE_MAPPED_CRITERIA), tag: [...sc(...AXE_MAPPED_CRITERIA).tag, '@axe'] }, async ({ safari }, testInfo) => {
      const json = await safari.executeAsync<string>(
        `${AXE_SOURCE}
         axe.run({ exclude: args[1].map((s) => [s]) }, { runOnly: { type: 'tag', values: args[0] } })
           .then((r) => done(JSON.stringify({ url: r.url, violations: r.violations, incomplete: r.incomplete })))
           .catch((e) => done(JSON.stringify({ error: String(e) })));`,
        axeTags(),
        GLOBAL_EXCLUDES,
      );
      const results = JSON.parse(json) as Pick<AxeResults, 'url' | 'violations' | 'incomplete'> & { error?: string };
      if (results.error) throw new Error(`axe failed in iOS Safari: ${results.error}`);

      const { blocking, waived } = applyWaivers(results.violations, results.url);
      await testInfo.attach(`axe ${p.name} (iOS Safari).json`, {
        contentType: 'application/json',
        body: JSON.stringify({ url: results.url, target: WCAG_TARGET, blocking, waived, incomplete: results.incomplete }, null, 2),
      });
      if (results.incomplete.length) {
        testInfo.annotations.push({
          type: 'needs-manual-review',
          description: results.incomplete.map((r) => `${r.id} (${r.nodes.length})`).join(', '),
        });
      }
      expect(blocking, formatViolations(`${p.name} in iOS Safari`, blocking)).toEqual([]);
    });

    test('1.4.4 viewport allows pinch zoom to at least 200%', sc('1.4.4'), async ({ safari }) => {
      const problems = (await safari.run(viewportMetaInPage)).flatMap(parseZoomBlockers);
      expect(problems, '1.4.4 Resize Text: <meta name="viewport"> stops users zooming').toEqual([]);
    });

    test('1.4.10 reflows at the device width without horizontal scrolling', sc('1.4.10'), async ({ safari }) => {
      expect(await safari.run(overflowInPage, REFLOW_EXEMPT), '1.4.10 Reflow: content scrolls horizontally in iOS Safari').toEqual([]);
    });

    test('1.4.4 text enlarged to 200% is not clipped', sc('1.4.4'), async ({ safari }) => {
      await safari.run(() => {
        const style = document.createElement('style');
        style.textContent = 'html { font-size: 200% !important; -webkit-text-size-adjust: 200% !important; }';
        document.head.append(style);
      });
      expect(await safari.run(clippedTextInPage), '1.4.4 Resize Text: text clipped at 200% text size in iOS Safari').toEqual([]);
    });
  });
}
