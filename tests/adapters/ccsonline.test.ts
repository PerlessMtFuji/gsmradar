import { describe, expect, it } from 'vitest';
import { ccsonline } from '../../src/adapters/ccsonline';
import { loadFixture } from './contract';

// What the shop shows a guest who searches: the catalogue is hidden, so it claims "no results".
const guestSearch = () => loadFixture('tests/fixtures/ccsonline/guest-search.html', ccsonline.homeUrl);

describe('ccsonline adapter, as a guest', () => {
  it('needs an account', () => {
    expect(ccsonline.requiresLogin).toBe(true);
  });
  it('sees the shop\'s "no results" message on the hidden catalogue', () => {
    expect(guestSearch().querySelector(ccsonline.selectors.empty)).not.toBeNull();
  });
  it('is recognized as not logged in', () => {
    expect(guestSearch().querySelector(ccsonline.selectors.loggedIn)).toBeNull();
  });
  it('finds no products', () => {
    expect(guestSearch().querySelector(ccsonline.selectors.results)).toBeNull();
    expect(ccsonline.extract(guestSearch(), ccsonline.homeUrl)).toEqual([]);
  });
});
