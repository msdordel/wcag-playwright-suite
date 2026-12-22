# WCAG Playwright Suite

A reference architecture for **WCAG 2.2 AA** testing with Playwright. It produces evidence for each
success criterion, so the results can feed an ACR/VPAT or a Section 508 review, not just a pass/fail count.

It ships pointed at four of **Deque's intentionally inaccessible demo sites**, so a fresh clone shows the
suite finding real defects:

| Site id | Site | Pages tested |
|---|---|---|
| `workshop` | [Broken Workshop](https://broken-workshop.dequelabs.com/) | Recipe dashboard, plus 3 modal and error states |
| `dream` | [Dream Destination](https://dequeuniversity.com/demo/dream) | Home (single-page booking site) |
| `mars` | [Mars Commuter](https://dequeuniversity.com/demo/mars/) | Home (inner links are stubs) |
| `computech` | [Gefälscht CompuTech](https://webtestingcourse.dequecloud.com/) | Home, Laptops & Notebooks, a product, Cart, Contact |

> **Expect failures.** Against these targets, a passing suite would mean the tests are broken.

---

## Quick start

Requires **Node 22+**.

```bash
git clone <this repo> && cd wcag-playwright-suite
npm ci
npx playwright install --with-deps   # Chromium, Firefox, WebKit
npm test                             # runs against all four demo sites
```

A full run takes about 90 seconds on a laptop.

### Common commands

| Command | What it does |
|---|---|
| `npm test` | Full suite, all layers, all browsers |
| `SITES=dream,mars npm test` | Only some sites (ids from the table above) |
| `npm run test:sc -- @sc-2.4.7` | Only tests that provide evidence for one success criterion |
| `npm run test:critical` | Critical pages only (suitable as a PR gate) |
| `npm run test:axe` / `test:keyboard` / `test:adaptation` | One layer |
| `npx playwright test tests/unit` | Browserless unit tests for the content heuristics (< 1s) |
| `npm run update-tab-order` | Re-baseline tab order **after a human has reviewed the diff** |
| `npm run test:screen-reader` | Simulated screen-reader transcripts only |
| `npm run update-transcripts` | Re-baseline transcripts **after a human has reviewed the diff** |
| `npm run read-aloud -- dream-home` | Hear a page's transcript through macOS speech (add `headings`, `links`, `tab`… for one list; `--print` to print it) |
| `npm run typecheck` | TypeScript check |
| `npm run test:touch` | Touch-device checks only, in the emulated iPhone and iPad projects |
| `npm run test:ios-simulator` | Real Safari on an iOS Simulator (macOS with Xcode only; see below) |

Set `WCAG_TARGET` to `2.0-AA`, `2.1-AA`, or `2.2-AA` (default) to change which axe rules gate the build
and which criteria the coverage report lists.

### Touch devices (iPhone, iPad)

The `iphone` (iPhone 15) and `ipad` (iPad Pro 11) projects run `tests/mobile` in WebKit with each device's
viewport, touch input, user agent and `<meta name="viewport">` handling. They check what changes on a phone or tablet layout:

| SC | Check |
|---|---|
| 1.4.4 | `<meta name="viewport">` does not stop pinch zoom (`user-scalable=no`, `maximum-scale` below 2) |
| 1.4.10 | No horizontal scrolling at the device width |
| 1.4.4 | Text enlarged to 200% is not clipped at the device width |
| 1.3.4 | The page still works with the device rotated |
| 2.5.8 | axe `target-size` on the touch layout, which often has different controls from the desktop one |

This is emulation, not iOS Safari, and it runs on Linux CI like the rest of the suite. Confirm findings on a real
device or in the iOS Simulator (next section), and test VoiceOver for iOS by hand: the Simulator has no VoiceOver.

### iOS Safari in the Simulator

`tests/ios-simulator` runs Apple's own Safari on an iOS Simulator, through `safaridriver` (Playwright can't drive iOS Safari).
It has its own config, `playwright.ios.config.ts`, and never runs in a normal `npm test`. For every page it runs
axe, and checks pinch zoom (1.4.4), reflow at the device width (1.4.10) and 200% text (1.4.4). Each test keeps a
screenshot from the simulator. Rotation can't be driven through `safaridriver`, so the emulated projects cover 1.3.4.

On a Mac, once:

1. Install Xcode from the App Store, open it once, and add an iOS runtime (Xcode › Settings › Components).
2. `sudo xcode-select -s /Applications/Xcode.app`
3. `sudo safaridriver --enable`

Then `npm run test:ios-simulator`. Results go to `playwright-report-ios/` and `reports/ios/`.
The first iPhone on the newest iOS runtime is used. Pick another with `IOS_DEVICE="iPhone 16"` (a name or UDID).

In CI, `.github/workflows/ios-simulator.yml` runs it on a GitHub-hosted Mac, which has Xcode and simulators already:
weekly, or from the Actions tab with optional `sites` and `device` inputs. The evidence is uploaded as `ios-safari-evidence`.

### Docker and EC2

The `Dockerfile` runs the suite headless on Linux, the same environment as CI, with all three browsers included:

```bash
docker build -t wcag-suite .
mkdir -p playwright-report reports
docker run --rm --ipc=host -e SITES=workshop \
  -v "$PWD/playwright-report:/suite/playwright-report" \
  -v "$PWD/reports:/suite/reports" \
  wcag-suite                       # add Playwright args after the image, e.g. --grep @critical
```

The base image tag (`PLAYWRIGHT_VERSION` in the Dockerfile) must match `@playwright/test` in `package-lock.json`.
After upgrading Playwright, update it or pass `--build-arg PLAYWRIGHT_VERSION=<version>`.

To prepare a fresh EC2 instance, copy `scripts/ec2-setup.sh` to it (or paste it into user data) and run it.
The default mode installs Docker and builds the image, and works on Ubuntu, Debian and Amazon Linux 2023.
`--native` installs Node 22 and the browsers on the host instead (Ubuntu or Debian only).
Use at least 8 GB of RAM (t3.large or larger): with 4 workers and three browsers, smaller instances crash browsers.
The real VoiceOver test (`npm run test:voiceover`) needs macOS and does not run on Linux. The simulated screen-reader tests do.

#### Running CI on your own EC2 instance

Use this when the job must run inside your network, for example against a staging site behind a VPN or an IP allowlist.
On an Ubuntu instance, logged in as `ubuntu` (not root):

```bash
# On your laptop: a registration token, valid for 1 hour
gh api -X POST repos/msdordel/wcag-playwright-suite/actions/runners/registration-token -q .token

# On the instance
RUNNER_TOKEN=<token> ./ec2-setup.sh --runner

# On your laptop: send the workflow to it
gh variable set A11Y_RUNNER --body a11y -R msdordel/wcag-playwright-suite
```

`--runner` does everything `--native` does, then installs the GitHub Actions runner as a service with the label `a11y`
(change it with `RUNNER_LABELS`). The workflow runs on `vars.A11Y_RUNNER` when it is set, and on `ubuntu-latest` otherwise.
A manual run can choose a runner with the `runner` input. Pull requests from forks always run on GitHub-hosted runners,
so code from outside the repo never runs on your instance. Delete the variable to switch back.
The job summary and the `a11y-evidence` artifact are the same on both runners.

---

## Viewing results

Each run produces four outputs:

| Output | How to open | Use it for |
|---|---|---|
| **HTML report** | `npm run report` (serves `playwright-report/` at http://localhost:9323) | Triage. Filter by **Failed**, open a test for its screenshot, step-by-step trace, and `axe … .json` attachment (every violation with selectors). Search `@sc-4.1.2` to see all evidence for a criterion. |
| **Results by browser** | `reports/browser-results.html` (open in a browser; also `.md` and `.json`) | Where it fails, why, and how to fix it. Pass/fail charts and tables by browser, by site and by WCAG criterion. **Failures explained** has one row per problem: the page, the WCAG criterion (linked to W3C's explanation), what's wrong, the affected elements, **how to fix it**, and its status in each browser. Then every test × browser. The `.md` copy has the same tables without the charts. |
| **WCAG coverage matrix** | `reports/wcag-coverage.md` (also `.json`) | Audit and compliance. One row for each A/AA criterion: tests run, pass/fail, and whether a manual audit is still required. It also lists axe "incomplete" items queued for human review. |
| **Console** | Terminal output | Each failure message starts with the SC id, e.g. `4.1.2 dialog needs an accessible name`. |

In **CI** (GitHub Actions, `.github/workflows/accessibility.yml`), the browser results and coverage matrix are
posted to the job summary. The HTML report and both reports are uploaded as the `a11y-evidence` artifact and kept for 90 days.
Run the workflow manually from the Actions tab and enter `sites` (for example `computech`) to test a subset.

---

## Target sites and latest results

**Run of 2026-10-28** (Chromium, Firefox and WebKit on macOS): **120 passed, 75 failed, 10 skipped**
(the passes include 50 browserless unit tests). The failures were triaged, and each one traces to a defect
in the site, not a test artifact. The 10 skips are CompuTech's keyboard tests in Firefox; on Linux CI,
WebKit skips them too. See [Browser strategy](#browser-strategy).

### Broken Workshop: 74 passed, 15 failed

A single-page "Recipe Dashboard". Its states are the dashboard, the *Cook* modal, the *Edit* modal,
and the Edit form with validation errors.

| SC | Defect | Caught by |
|---|---|---|
| 1.1.1 | 5 recipe images have no alt text | axe |
| 1.1.1 | Stat icons have `alt="decorative icon"`; should be `alt=""` | content-quality check (axe passes it) |
| 1.4.3 | "Beginner" label contrast 2.17:1 (needs 4.5:1) | axe |
| 2.1.1 | *Edit* control does nothing on Enter | keyboard component test |
| 2.4.2 | Page title is `[INSERT TITLE HERE]` | content-quality check (axe passes it) |
| 4.1.2 | *Edit* is a `div tabindex=0` with no role and an empty name | component test, tab-order snapshot |
| 4.1.2 | Modal has no accessible name and no `aria-modal` | dialog test |
| 4.1.2 | Yumminess field's `<label>` is a single space, so the field has no name | form test (axe passes it) |

**What passed:** no keyboard traps, focus always visible and never obscured, a working skip link,
320px reflow, 200% zoom, text-spacing tolerance, form error identification, and focus return
when a modal closes.

### Dream Destination: 11 of 15 page tests failed

| SC | Defect | Caught by |
|---|---|---|
| 1.3.1 | No `main` landmark | structure test |
| 1.4.3 | Text below 4.5:1 contrast | axe |
| 1.3.1 | `<ul>` with non-`<li>` children | axe |
| 1.4.4, 1.4.10, 1.4.12 | Horizontal scrolling at 320px; text clipped at 200% zoom and with text-spacing overrides | adaptation tests |
| 2.1.1 | "Swap stations" has `tabindex="-1"`, so the keyboard can't reach it | keyboard traversal |
| 2.4.1 | No skip link | bypass-blocks test |
| 2.4.7 | Station inputs and social links show no focus indicator (all 3 engines) | keyboard traversal |
| 2.4.11 | Fixed cookie-consent banner covers 16 focused footer links | keyboard traversal |

### Mars Commuter: 13 of 15 page tests failed

| SC | Defect | Caught by |
|---|---|---|
| 1.1.1 | Image has `alt="icecream.jpg"` | content-quality check (axe passes it) |
| 1.3.1 | No `main` landmark | structure test |
| 3.1.1 | `<html>` has no `lang` | structure test, axe |
| 1.1.1, 2.4.4, 4.1.2 | Images without alt; empty links; unnamed frame, select, and button; disallowed ARIA attributes | axe |
| 1.4.1, 1.4.3, 2.5.8 | Links distinguished only by color; low contrast; targets under 24px | axe |
| 1.4.4, 1.4.10, 1.4.12 | Fails reflow, zoom, and text spacing | adaptation tests |
| 2.4.1, 2.4.7 | No skip link; controls with no focus indicator (all 3 engines) | keyboard tests |

### Gefälscht CompuTech: 36 of 63 page tests failed

| SC | Defect | Caught by |
|---|---|---|
| 1.3.1 | No landmarks on any page | structure test |
| 2.4.2 | All 5 pages share the title `Gefälscht~~~Gefälscht CompuTech~~~` | title-uniqueness test |
| 1.1.1, 2.4.4, 4.1.2 | Images without alt; empty links; unlabeled form fields | axe |
| 1.4.1, 1.4.3, 2.5.8 | Links distinguished only by color; low contrast; targets under 24px | axe |
| 1.4.10 | Every page scrolls horizontally at 320px | adaptation test |
| 2.4.1 | No skip link | bypass-blocks test |
| 2.4.7 | `outline: none` on navigation links, with no replacement indicator, on every page | keyboard traversal |

**What passed:** main navigation and site search are consistent across all 5 pages (3.2.3).

**What automation can't settle on any site** (left for manual review): whether alt text and labels are
*accurate*, and the axe "incomplete" items listed in the coverage matrix.

---

## How the suite is organized

### Principles

1. **Organize by success criterion.** Every test declares its SCs with `sc('2.4.7')`, which tags
   it `@sc-2.4.7` and records it for the coverage report.
2. **Be honest about coverage.** Each SC is rated `automated`, `partial`, or `manual`
   (`src/a11y/wcag-criteria.ts`). The report never says "conforms", and untested SCs show as gaps.
3. **Layer beyond axe.** axe covers about a third of WCAG. Three of the defects above were caught
   only by the other layers.
4. **Govern exceptions.** Never hide a violation with an exclude. Each exception goes in
   `src/a11y/waivers.ts` with a ticket, an approver, and an expiry of 90 days or less, enforced by a test.
5. **Report every failure in one run.** Soft assertions prefixed with the SC id let the reporter
   attribute each failure to the right criterion.

### Layers

| Layer | Folder | What it proves | Key SCs |
|---|---|---|---|
| 1. Rule scan | `tests/automated` | axe-core on every page **and UI state** in `data/pages.ts` | 1.1.1, 1.4.3, 2.5.8, 4.1.2 … |
| 2. Keyboard | `tests/keyboard` | Tab through every page: reachability, traps, visible and unobscured focus, no change on focus, tab-order snapshot, skip link. Flags for review: positive tabindex, and elements with click listeners that can't take focus (Chromium) | 2.1.1, 2.1.2, 2.4.1, 2.4.3, 2.4.7, 2.4.11, 3.2.1 |
| 3. Adaptation | `tests/adaptation` | 320px reflow, 200% zoom, text-spacing override, orientation | 1.3.4, 1.4.4, 1.4.10, 1.4.12 |
| 4. Semantics | `tests/semantics` | Descriptive titles, lang, landmarks, consistent navigation; **meaningful names** (no placeholders, filename alts, or "decorative" alts); visible label in the accessible name; `<marquee>`/`<blink>`; for review: same link text to different places, endless animations, passages in another script without `lang` | 1.1.1, 2.2.2, 2.4.2, 2.4.4, 2.4.6, 2.5.3, 3.1.1, 3.1.2, 3.2.3 |
| 4b. Screen reader (simulated) | `tests/screen-reader` | What a listener would hear on every page and UI state: headings, landmarks, links and form-field lists; browse-mode reading order; each Tab stop's announcement. Saved as reviewed snapshots; flags Tab stops announced with no name or no role, and headings with no text; for review: skipped heading levels and text outside every landmark | 1.3.1, 1.3.2, 4.1.2 |
| 5. Patterns | `tests/forms`, `tests/components` | Error identification and association, focus management, modal dialog contract, hover/focus popups | 2.1.1, 3.3.1, 4.1.2, 1.4.13 |
| 6. Governance | `tests/governance` | Waivers are ticketed, approved, and unexpired | — |
| — Unit | `tests/unit` | The content heuristics themselves, against known-good and known-bad strings | — |
| 7. Manual / AT | `docs/MANUAL-TESTING.md` | Screen reader matrix and checklist for what automation can't judge | 1.2.x, 2.4.6, 3.3.8 … |

```
playwright.config.ts          browsers, reporters, default target
data/pages.ts                 page + UI-state inventory           ← ADAPT for your app
src/a11y/config.ts            WCAG target → axe tags, reflow exemptions
src/a11y/wcag-criteria.ts     the 55 A/AA criteria with automation ratings
src/a11y/fixtures.ts          `axe` fixture (waivers, attachments), sc(), gotoStable()
src/a11y/keyboard.ts          tab traversal, focus-indicator diff, obscured check, reachability
src/a11y/adaptation.ts        reflow overflow, clipped-text detection, 1.4.12 CSS
src/a11y/content-quality.ts   placeholder / meaningless-name heuristics
src/a11y/screen-reader.ts     simulated screen reader (Chromium accessibility tree → announcements)
scripts/read-aloud.mjs        plays a transcript through macOS speech
src/a11y/waivers.ts           waiver register
src/reporters/                → reports/wcag-coverage.{md,json}, reports/browser-results.{html,md,json}
```

### Browser strategy

DOM-level checks (axe, adaptation, semantics) run once, in Chromium. Keyboard, form, and component
behavior differs by engine, so it runs in Chromium, Firefox, and WebKit. The harness accounts for
known engine quirks:
- WebKit on macOS uses Option+Tab, because Safari's Tab key skips links by default.
- Headless Firefox keeps focus on the last element instead of moving to browser UI.
- Some modal libraries render a 0×0 dialog wrapper, which Playwright reports as hidden.
- Chromium's built-in focus style changes `outline-offset` even when the page sets `outline: none`. The
  focus-visible check ignores outline properties unless an outline is actually drawn.
- While focus is inside an iframe, the parent page only sees the `<iframe>`. Traversal keeps tabbing until
  focus comes back out, and reports a trap only if it doesn't.
- Chromium keeps the Tab starting point on an element after `blur()`, so on a page that autofocuses a field
  the next Tab skips everything before it. Traversal and the skip-link test reset the starting point to the
  top of the document first (`resetFocusToStart`).
- Chromium tabs through the month, day and year parts of a date or time input, and the page sees the same
  input each time. Traversal keeps tabbing until focus leaves the input instead of reporting a trap.
- A field inside a styled box (a message box with buttons around the text area) often shows focus on the
  box with `:focus-within`, beyond the screenshot padding around the field. The focus-visible check also
  compares the styles of the field's three nearest ancestors.

CompuTech's server sends the wrong intermediate TLS certificate. Chromium, and WebKit on macOS, fetch
the right one; Playwright's Firefox (`SEC_ERROR_UNKNOWN_ISSUER`) and WebKit on Linux ("Unacceptable TLS
certificate") refuse the page. Those keyboard tests are skipped with that reason rather than run with
certificate checks turned off. A site declares this with
`unsupportedBrowsers` in `data/pages.ts`.

---

## Adapting it to your app

1. Replace the sites in `data/pages.ts` with yours. List every route and the UI states that matter
   (open menus, dialogs, error states), and the shared regions to compare across pages (`consistentRegions`).
3. Replace the selectors in `tests/forms` and `tests/components`. Copy those files for each form and widget.
4. Delete the tab-order baselines in `tests/keyboard/*-snapshots/`. Then, after someone has walked each
   page's tab order by hand, generate new ones with `npm run update-tab-order`.

## Known limits

- **Focus visible** proves the element's appearance changes, not that the change has enough contrast (1.4.11 is manual).
- **Clipped text** detects overflow clipping, not overlapping text. Visually hidden text (`sr-only`, a 1px clipped box) is clipped on purpose and ignored.
- **Reachability** reads click listeners on non-focusable elements in Chromium only, and can't see handlers delegated to the document root (React, Vue). Those hits are review items.
- **Content checks** catch obvious junk (placeholders, filenames, "image", "decorative"), not inaccurate descriptions. Language of parts only spots a different *script* (Arabic on an English page), not French on an English page.
- **The simulated screen reader** reads Chromium's accessibility tree, the one NVDA and JAWS get from Chrome. It shows what the page exposes, not what a particular screen reader does with it: verbosity settings, browse-mode quirks, live-region timing and VoiceOver with Safari (WebKit's tree) still need the manual passes.
- Automation finds roughly 30–40% of WCAG issues. See `docs/MANUAL-TESTING.md` for the rest.

## License

[MIT](LICENSE) © 2026 Mark Dordel
