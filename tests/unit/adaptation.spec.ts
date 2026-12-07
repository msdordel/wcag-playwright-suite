import { test, expect } from '@playwright/test';
import { parseZoomBlockers } from '../../src/a11y/adaptation';

/** Guards the <meta name="viewport"> parser behind the touch-device 1.4.4 zoom check. */
test.describe('viewport zoom blockers', () => {
  for (const ok of [
    'width=device-width, initial-scale=1',
    'width=device-width, initial-scale=1, maximum-scale=5',
    'width=device-width, maximum-scale=2',
    'user-scalable=yes',
    '',
  ])
    test(`allows ${JSON.stringify(ok)}`, () => expect(parseZoomBlockers(ok)).toEqual([]));

  for (const [bad, count] of [
    ['width=device-width, user-scalable=no', 1],
    ['width=device-width,user-scalable=0', 1],
    ['width=device-width, initial-scale=1, maximum-scale=1', 1],
    ['WIDTH=device-width; Maximum-Scale=1.5; User-Scalable=NO', 2],
  ] as const)
    test(`flags ${JSON.stringify(bad)}`, () => expect(parseZoomBlockers(bad)).toHaveLength(count));
});
