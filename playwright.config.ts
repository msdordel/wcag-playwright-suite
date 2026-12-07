import { defineConfig, devices } from '@playwright/test';

/**
 * Engine strategy:
 *  - axe / structure / adaptation checks are DOM-level and engine-agnostic, so they run once (chromium).
 *  - keyboard + component behaviour genuinely differs by engine, so it runs on all three.
 *    (On macOS, WebKit only tabs to links when "Press Tab to highlight each item" is on —
 *    run the webkit project on Linux CI for meaningful results.)
 *  - iphone / ipad emulate touch devices in WebKit (viewport, touch, meta viewport). They run only
 *    tests/mobile: pinch zoom, reflow and text size at device width, rotation and tap-target size.
 *    This is not iOS Safari; see README "Touch devices".
 */
const INTERACTION_TESTS = /tests\/(keyboard|components|forms)\//;
const TOUCH_TESTS = /tests\/mobile\//;
// Never part of a normal run, each has its own config:
//  - real screen readers: playwright.sr.config.ts (npm run test:voiceover). VoiceOver takes over the keyboard.
//  - iOS Simulator: playwright.ios.config.ts (npm run test:ios-simulator). Needs macOS with Xcode.
const SEPARATE_RUNS = ['**/real-screen-reader/**', '**/ios-simulator/**'];

export default defineConfig({
  testDir: './tests',
  // A project's own testIgnore REPLACES this one, so any project that sets testIgnore must repeat it.
  testIgnore: SEPARATE_RUNS,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // A flaky a11y test is a finding to investigate, not noise to retry away.
  retries: 0,
  workers: process.env.CI ? 4 : undefined,
  reporter: [
    ['list'],
    ['html', { open: 'never' }],
    ['./src/reporters/wcag-coverage-reporter.ts', { outputDir: 'reports' }],
    ['./src/reporters/browser-results-reporter.ts', { outputDir: 'reports' }],
  ],
  expect: { timeout: 5_000 },
  // No {platform} in the path: tab-order baselines are per browser, and must match on macOS and Linux CI.
  snapshotPathTemplate: '{testDir}/{testFileDir}/{testFileName}-snapshots/{arg}-{projectName}{ext}',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Removes animation timing as a source of false positives in focus/visual checks.
    reducedMotion: 'reduce',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: [...SEPARATE_RUNS, TOUCH_TESTS] },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testMatch: INTERACTION_TESTS },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testMatch: INTERACTION_TESTS },
    { name: 'iphone', use: { ...devices['iPhone 15'] }, testMatch: TOUCH_TESTS },
    { name: 'ipad', use: { ...devices['iPad Pro 11'] }, testMatch: TOUCH_TESTS },
  ],
});
