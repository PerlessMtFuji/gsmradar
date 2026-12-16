import { describe, expect, it } from 'vitest';
import { marcell } from '../../src/adapters/marcell';
import { adapterContract, loadFixture } from './contract';

const RESULTS = 'tests/fixtures/marcell/lcd-iphone-13.html';
const EMPTY = 'tests/fixtures/marcell/empty.html';

describe('marcell adapter', () => {
  adapterContract(marcell, { results: RESULTS, empty: EMPTY });

  const doc = loadFixture(RESULTS, marcell.homeUrl);
  const products = marcell.extract(doc, marcell.homeUrl);

  it('reads the first product exactly', () => {
    const first = products[0]!;
    expect({
      title: first.title,
      amount: first.price.amount,
      currency: first.price.currency,
      url: first.url,
    }).toEqual({
      title: 'LCD IPHONE 13 2021 BLACK HARD OLED',
      amount: 179,
      currency: 'PLN',
      url: 'https://mar-cell.pl/iphone-13/14920-lcd-iphone-13-2021-black-hard-oled.html',
    });
    expect(first.price.vatMode).toBe('brutto');
    expect(first.sku).toBe('012368');
    expect(first.inStock).toBe(true);
  });

  it('extracts every card of the main list', () => {
    expect(products).toHaveLength(27);
  });

  it('shows prices to guests', () => {
    expect(products.filter((p) => p.price.amount !== null).length / products.length).toBeGreaterThan(0.8);
  });

  it('reads the stock label', () => {
    const out = products.find((p) => p.sku === '011550')!;
    expect(out.availabilityText).toBe('brak');
    expect(out.inStock).toBe(false);
    const last = products.find((p) => p.sku === '013819')!;
    expect(last.availabilityText).toBe('Ostatnie szt.');
    expect(last.inStock).toBe(true);
  });

  it('does not see a guest as logged in', () => {
    expect(doc.querySelector(marcell.selectors.loggedIn)).toBeNull();
  });
});

describe('marcell login marker', () => {
  it('sees the logout link of a logged-in session (header as on a page saved 2026-12-16, account name removed)', () => {
    const doc = loadFixture(RESULTS, marcell.homeUrl);
    const header = doc.createElement('div');
    header.className = 'user-info';
    header.innerHTML = '<a href="https://mar-cell.pl/moje-konto" rel="nofollow">Konto</a><a class="logout hidden-sm-down" href="https://mar-cell.pl/?mylogout=" rel="nofollow">Wyloguj się</a>';
    doc.body.prepend(header);
    expect(doc.querySelector(marcell.selectors.loggedIn)).not.toBeNull();
  });
});

describe('marcell thumbnails', () => {
  const products = marcell.extract(loadFixture(RESULTS, marcell.homeUrl), marcell.homeUrl);
  it('reads the product picture, not the add-to-cart icon', () => {
    expect(products[0]!.imageUrl).toBe('https://mar-cell.pl/3514691-home_default/lcd-iphone-13-2021-black-hard-oled.jpg');
  });
});
