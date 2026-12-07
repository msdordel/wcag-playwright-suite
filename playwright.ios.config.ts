import { defineConfig } from '@playwright/test';

/**
 * Real Safari on an iOS Simulator, through Apple's safaridriver (tests/ios-simulator).
 * Kept apart from playwright.config.ts because it needs macOS with Xcode, drives a single simulator
 * (one worker), and launches no Playwright browser. Run with: npm run test:ios-simulator
 *
 * One-time setup on a Mac: install Xcode with an iOS runtime, then `sudo safaridriver --enable`.
 * Choose the device with IOS_DEVICE="iPhone 16" (default: first iPhone on the newest iOS runtime).
 */
export default defineConfig({
  testDir: './tests/ios-simulator',
  // One simulator, one Safari session.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  // The first test also boots the simulator.
  timeout: 2 * 60_000,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report-ios' }],
    ['./src/reporters/wcag-coverage-reporter.ts', { outputDir: 'reports/ios' }],
    ['./src/reporters/browser-results-reporter.ts', { outputDir: 'reports/ios' }],
  ],
  projects: [{ name: 'ios-safari' }],
});
