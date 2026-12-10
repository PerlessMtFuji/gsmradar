import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { readCards } from '../../src/core/recipeAdapter';
import { sanitizeSupported } from '../../src/core/recipeStore';
import { supportedRaw } from '../../src/stores/supported';

const recipeDir = join(__dirname, '../../src/stores/supported');
const fixtureDir = join(__dirname, '../fixtures/supported');
const files = readdirSync(recipeDir).filter((f) => f.endsWith('.json'));

const probe = new JSDOM('').window.document;
const isSelector = (s: string): boolean => {
  try {
    probe.querySelector(s);
    return true;
  } catch {
    return false;
  }
};

const recipes = sanitizeSupported(supportedRaw, isSelector);
const page = (host: string, name: string): Document => new JSDOM(readFileSync(join(fixtureDir, host, name), 'utf8')).window.document;

describe('supported stores', () => {
  it('passes every bundled file through validation, silently skipping none', () => {
    expect(supportedRaw).toHaveLength(files.length);
    expect(recipes).toHaveLength(files.length);
  });

  for (const file of files) {
    const host = file.replace(/\.json$/, '');
    const raw: unknown = JSON.parse(readFileSync(join(recipeDir, file), 'utf8'));
    const recipe = sanitizeSupported([raw], isSelector)[0];

    describe(host, () => {
      it('is a valid supported recipe', () => {
        expect(sanitizeSupported([raw], isSelector)).toHaveLength(1);
      });

      it('loses nothing in validation: an optional block it drops (shipping, queryLang...) is an error here', () => {
        expect(recipe).toEqual(raw);
      });

      it('is named after the host of its home address', () => {
        expect(new URL((raw as { homeUrl: string }).homeUrl).hostname.replace(/^www\./, '')).toBe(host);
      });

      it('has fixtures: results page, empty page and expected products', () => {
        for (const name of ['results.html', 'empty.html', 'expected.json']) expect(existsSync(join(fixtureDir, host, name))).toBe(true);
      });

      it('reads exactly the expected products from the results page', () => {
        const expected = JSON.parse(readFileSync(join(fixtureDir, host, 'expected.json'), 'utf8')) as {
          products: { title: string; amount: number | null; inStock: boolean | null }[];
        };
        const run = readCards(page(host, 'results.html'), recipe!.homeUrl, recipe!);
        expect(run.products.map((p) => ({ title: p.title, amount: p.price.amount, inStock: p.inStock }))).toEqual(expected.products);
      });

      it('has an empty marker that is on the empty page and not on the results page', () => {
        if (!recipe || !('selector' in recipe.empty)) return;
        expect(page(host, 'empty.html').querySelector(recipe.empty.selector)).not.toBeNull();
        expect(page(host, 'results.html').querySelector(recipe.empty.selector)).toBeNull();
      });
    });
  }
});
