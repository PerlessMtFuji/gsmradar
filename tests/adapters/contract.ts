import { existsSync, readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { expect, it } from 'vitest';
import type { StoreAdapter } from '../../src/core/adapter';

export function loadFixture(path: string, url: string): Document {
  return new JSDOM(readFileSync(path, 'utf8'), { url }).window.document;
}

export const fixtureExists = (path: string): boolean => existsSync(path);

/** Checks every adapter must pass on its saved results page and its saved no-results page. */
export function adapterContract(a: StoreAdapter, fixtures: { results: string; empty: string }): void {
  it('recognizes a results page', () => {
    const doc = loadFixture(fixtures.results, a.homeUrl);
    expect(doc.querySelector(a.selectors.results)).not.toBeNull();
  });

  it('extracts well-formed products', () => {
    const doc = loadFixture(fixtures.results, a.homeUrl);
    const products = a.extract(doc, a.homeUrl);
    expect(products.length).toBeGreaterThanOrEqual(5);
    const host = new URL(a.homeUrl).hostname.replace('www.', '');
    for (const p of products) {
      expect(p.storeId).toBe(a.id);
      expect(p.title.trim().length).toBeGreaterThan(3);
      expect(p.title).toBe(p.title.trim());
      expect(new URL(p.url).hostname).toContain(host);
      expect(p.price.text).toBe(p.price.text.trim());
      if (p.imageUrl !== undefined) expect(['http:', 'https:']).toContain(new URL(p.imageUrl).protocol);
    }
  });

  it('recognizes a no-results page', () => {
    const doc = loadFixture(fixtures.empty, a.homeUrl);
    expect(doc.querySelector(a.selectors.empty!)).not.toBeNull();
    expect(doc.querySelector(a.selectors.results)).toBeNull();
  });
}
