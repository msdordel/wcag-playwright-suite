# Runs the suite headless on Linux, the same environment as CI.
# The base image already contains Chromium, Firefox, WebKit and their system libraries.
# Its tag MUST match the installed @playwright/test version (`npx playwright --version`):
# a mismatch makes Playwright look for browser builds that are not in the image.
ARG PLAYWRIGHT_VERSION=1.64.1
FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble

WORKDIR /suite

# Dependencies first, so editing tests does not reinstall node_modules.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ENV CI=1 \
    WCAG_TARGET=2.2-AA

# Mount /suite/playwright-report and /suite/reports to keep the results.
# Extra arguments go to `playwright test`, e.g. `--grep @critical` or `tests/automated`.
# Real VoiceOver tests (playwright.sr.config.ts) are macOS-only and are excluded by the default config.
ENTRYPOINT ["npx", "playwright", "test"]
