import { devices } from '@playwright/test';
import { withGuidepup } from '@guidepup/playwright';

/**
 * Real screen readers through Guidepup (VoiceOver on macOS today; NVDA / Orca later).
 * Kept apart from playwright.config.ts because withGuidepup forces serial, headed runs,
 * and a live screen reader owns the keyboard. Run with: npm run test:voiceover
 */
export default withGuidepup({
  testDir: './tests/real-screen-reader',
  reportSlowTests: null,
  timeout: 3 * 60_000,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-sr' }]],
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'voiceover-chromium', use: { ...devices['Desktop Chrome'] } },
  ],
});
