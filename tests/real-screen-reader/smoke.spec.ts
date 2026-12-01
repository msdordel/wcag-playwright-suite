import { voiceOverTest as test } from '@guidepup/playwright';
import { expect, type Page } from '@playwright/test';
import { WORKSHOP_URL } from '../../data/pages';

/**
 * Guidepup's navigateToWebContent() waits for <body> to be visible. Some sites
 * (Broken Workshop included) lay everything out in positioned containers, so
 * <body> is 0px tall and Playwright treats it as hidden — the wait never ends.
 * Give <body> a 1px min-height just for the hand-off, then remove it.
 */
async function withVisibleBody<T>(page: Page, fn: () => Promise<T>): Promise<T> {
  await page.evaluate(() => {
    const s = document.createElement('style');
    s.id = '__guidepup_body_fix__';
    s.textContent = 'body { min-height: 1px !important; }';
    document.head.append(s);
  });
  try {
    return await fn();
  } finally {
    await page.evaluate(() => document.getElementById('__guidepup_body_fix__')?.remove());
  }
}

test('VoiceOver can read Broken Workshop headings', async ({ page, voiceOver }) => {
  await page.goto(WORKSHOP_URL, { waitUntil: 'load' });
  await page.getByRole('heading').first().waitFor();
  await withVisibleBody(page, () => voiceOver.navigateToWebContent());

  const heard: string[] = [];
  for (let i = 0; i < 6; i++) {
    await voiceOver.perform(voiceOver.keyboardCommands.findNextHeading);
    heard.push(await voiceOver.lastSpokenPhrase());
  }
  console.log('VoiceOver said:\n' + heard.join('\n'));
  expect(heard.filter(Boolean).length).toBeGreaterThan(0);
});
