import { test, expect } from '@playwright/test';
import { titleFindings, nameFindings, labelInName, foreignScript } from '../../src/a11y/content-quality';
import { treeFindings, type SrNode } from '../../src/a11y/screen-reader';

/** Guards the heuristics themselves: every pattern change must keep these verdicts. */
const fails = (role: string, name: string) =>
  nameFindings([{ role, name }]).filter((f) => f.severity === 'fail').map((f) => f.reason);
const reviews = (role: string, name: string) =>
  nameFindings([{ role, name }]).filter((f) => f.severity === 'review').map((f) => f.reason);
const titleFails = (t: string, h1: string | null = null) => titleFindings(t, h1).filter((f) => f.severity === 'fail');

test.describe('titles', () => {
  for (const bad of ['[INSERT TITLE HERE]', '', 'React App', 'Untitled', 'Vite App', '{{ pageTitle }}', 'undefined', 'Lorem ipsum', 'TODO title'])
    test(`rejects ${JSON.stringify(bad)}`, () => expect(titleFails(bad)).not.toEqual([]));

  for (const good of ['Recipe Dashboard – Broken Workshop', 'Apply for a permit | City of Springfield', 'Contact us'])
    test(`accepts ${JSON.stringify(good)}`, () => expect(titleFails(good)).toEqual([]));

  test('flags title unrelated to h1 for review only', () => {
    const f = titleFindings('Acme Corp', 'Apply for a building permit');
    expect(f.map((x) => x.severity)).toEqual(['review']);
  });
});

test.describe('image alt', () => {
  for (const bad of ['decorative icon', 'cake.png', 'IMG_2041', 'DSC-0042', 'image', 'Photo', 'spacer', '[insert alt]'])
    test(`rejects ${JSON.stringify(bad)}`, () => expect(fails('img', bad)).not.toEqual([]));

  for (const good of ['Chocolate cake on a white plate', 'City seal', 'Edit', 'Bar chart of monthly ratings'])
    test(`accepts ${JSON.stringify(good)}`, () => expect(fails('img', good)).toEqual([]));
});

test.describe('controls and text', () => {
  test('placeholder button name fails', () => expect(fails('button', '[Insert label]')).not.toEqual([]));
  test('template leak in text fails', () => expect(fails('text', 'Hello {{ user.name }}')).not.toEqual([]));
  test('"undefined" leak in text fails', () => expect(fails('text', 'Welcome, undefined')).not.toEqual([]));

  for (const fine of ['Submit', 'Continue', 'OK', 'Save', 'Cook Chocolate Cake'])
    test(`button ${JSON.stringify(fine)} is not flagged`, () => {
      expect(fails('button', fine)).toEqual([]);
      expect(reviews('button', fine)).toEqual([]);
    });

  test('"Read more" link goes to review, not fail', () => {
    expect(fails('link', 'Read more')).toEqual([]);
    expect(reviews('link', 'Read more')).not.toEqual([]);
  });

  for (const legit of ['Hearing date: TBD', 'Format: XXX-XX-XXXX', 'Null and void'])
    test(`legit text ${JSON.stringify(legit)} is not flagged`, () => expect(fails('text', legit)).toEqual([]));
});

test.describe('label in name (2.5.3)', () => {
  test('passes when the name contains the visible label', () => expect(labelInName('Find an office', 'Find an office near you')).toBe(true));
  test('ignores case and punctuation', () => expect(labelInName('Sign in!', 'sign in to your account')).toBe(true));
  test('fails when aria-label replaces the visible text', () => expect(labelInName('View user guides', 'Guides')).toBe(false));
  test('fails when the label is only partly in the name', () => expect(labelInName('Find an office', 'Find office')).toBe(false));
  test('ignores icon-only or one-character labels', () => expect(labelInName('×', 'Close dialog')).toBe(true));
});

test.describe('language of parts (3.1.2)', () => {
  test('flags Arabic on an English page', () => expect(foreignScript('عندما يريد العالم أن يتكلّم', 'en')).toBe('Arabic'));
  test('flags Cyrillic on an en-US page', () => expect(foreignScript('Добро пожаловать', 'en-US')).toBe('Cyrillic'));
  test('accepts Arabic on an Arabic page', () => expect(foreignScript('عندما يريد العالم أن يتكلّم', 'ar')).toBeNull());
  test('ignores a short name or symbol', () => expect(foreignScript('Café Ω π', 'en')).toBeNull());
  test('does not judge same-script languages', () => expect(foreignScript('Bienvenue sur notre site', 'en')).toBeNull());
});

test.describe('screen-reader tree findings', () => {
  const node = (role: string, name = '', props: SrNode['props'] = {}, children: SrNode[] = []): SrNode => ({ role, name, props, children });
  const page = (...children: SrNode[]) => node('RootWebArea', '', {}, children);
  const kinds = (root: SrNode) => treeFindings(root).map((f) => `${f.severity}:${f.reason.split(';')[0]}`);

  test('a clean outline inside landmarks has no findings', () =>
    expect(treeFindings(page(node('main', '', {}, [node('heading', 'Cart', { level: 1 }), node('heading', 'Items', { level: 2 })])))).toEqual([]));
  test('an empty heading fails', () =>
    expect(kinds(page(node('main', '', {}, [node('heading', '', { level: 2 })])))).toEqual(['fail:heading announced with no text']));
  test('a skipped level is for review', () =>
    expect(treeFindings(page(node('main', '', {}, [node('heading', 'A', { level: 1 }), node('heading', 'B', { level: 3 })])))[0].severity).toBe('review'));
  test('text outside landmarks is for review, but a skip link is not counted', () => {
    const f = treeFindings(page(node('link', 'Skip to main content', {}, [node('StaticText', 'Skip to main content')]), node('StaticText', 'Orphan text')));
    expect(f.map((x) => x.items)).toEqual([['"Orphan text"']]);
  });
  test('a heading that wraps a labelled list is for review', () => {
    const chart = node('list', '6 month average yumminess breakdown', {}, [node('listitem', '50 average in nov')]);
    const h = node('heading', '6 month average yumminess breakdown YUMMINESS 45 avg', { level: 2 }, [node('generic', '', {}, [chart]), node('StaticText', 'YUMMINESS')]);
    const f = treeFindings(page(node('main', '', {}, [node('heading', 'Dashboard', { level: 1 }), h])));
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe('review');
    expect(f[0].items[0]).toContain('contains list "6 month average yumminess breakdown"');
  });
  test('a live-region heading is for review', () => {
    const f = treeFindings(page(node('main', '', {}, [node('heading', 'Total 45', { level: 1, live: 'polite' }, [node('StaticText', 'Total 45')])])));
    expect(f[0].items[0]).toContain('is a live region (polite)');
  });
  test('a heading with an icon and text is not flagged', () =>
    expect(treeFindings(page(node('main', '', {}, [node('heading', 'Cart', { level: 1 }, [node('image', 'cart'), node('StaticText', 'Cart')])])))).toEqual([]));
});

