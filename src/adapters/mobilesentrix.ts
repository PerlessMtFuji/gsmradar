import type { StoreAdapter } from '../core/adapter';
import { imageFromImg } from './image';
import { parsePrice } from '../shared/price';
import type { Product, Quality } from '../shared/types';

// Cards of the main list only; the "deal" slider elsewhere on the page uses other markup.
const CARD = '.category-products .products-grid > li.item';

/** "Quality - X" badge text to a quality; other values (and unknown badges) give none. */
export function qualityFromBadge(alt: string): Quality | undefined {
  // Used first: "Genuine Refurbished" is a used part.
  if (/refurbished|pulled|used/i.test(alt)) return 'uzywany';
  if (/genuine|service pack/i.test(alt)) return 'oryginal';
  if (/aftermarket/i.test(alt)) return 'zamiennik';
  return undefined;
}

const text = (el: Element | null): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** mobilesentrix.eu — Magento 1, prices in EUR, shown to guests with an "Ex. VAT" label. */
export const mobilesentrix: StoreAdapter = {
  id: 'mobilesentrix',
  name: 'MobileSentrix',
  homeUrl: 'https://www.mobilesentrix.eu/',
  loginUrl: 'https://www.mobilesentrix.eu/customer/account/login/',
  defaultCurrency: 'EUR',
  // Every price on the page is followed by <span class="ex-vat">Ex. VAT</span>.
  defaultVatMode: 'netto',
  requiresLogin: false,
  queryLang: 'en',
  selectors: {
    results: CARD,
    empty: '.note-msg',
    // Best guess (standard Magento logout link); not verified against a logged-in page.
    loggedIn: 'a[href*="/customer/account/logout"]',
  },
  startSearch: (query) => ({
    kind: 'url',
    url: `https://www.mobilesentrix.eu/catalogsearch/result/?q=${encodeURIComponent(query)}`,
  }),
  extract: (doc, pageUrl) =>
    [...doc.querySelectorAll(CARD)].flatMap((card): Product[] => {
      const link = card.querySelector('a.product-image[href]');
      const title = text(card.querySelector('.product-name'));
      if (!link || !title) return [];

      // .regular-price is the current price; "Without Core" (.old-price) sits in a sibling block.
      const priceEl =
        card.querySelector('.regular-price .price-info-span') ?? card.querySelector('.price-box');

      // There is no stock label: sold-out cards get a "Notify Me" button instead of the
      // quantity stepper. Cards with neither (e.g. Genuine OEM) do not say.
      const notify = card.querySelector('.notify_btn');
      const inStock = notify ? false : card.querySelector('.qty-control') ? true : null;

      const imageUrl = imageFromImg(card.querySelector('img.small-img'), pageUrl);
      const qualityHint = qualityFromBadge(
        card.querySelector('img.badgesImg[alt^="Quality - "]')?.getAttribute('alt') ?? '',
      );

      return [
        {
          storeId: 'mobilesentrix',
          title,
          price: parsePrice(text(priceEl), { currency: 'EUR', vatMode: 'netto' }),
          availabilityText: text(notify),
          inStock,
          url: new URL(link.getAttribute('href') ?? '', pageUrl).href,
          ...(imageUrl ? { imageUrl } : {}),
          ...(qualityHint ? { qualityHint } : {}),
        },
      ];
    }),
};
