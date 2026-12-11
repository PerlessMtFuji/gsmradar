import type { PriceScale } from '../shared/priceScale';
import type { Quality } from '../shared/types';
import { el, money } from './view';

/** The quality as one word, for a mark's tooltip and the key under the ruler. */
const QUALITY_WORDS: Record<Quality, string> = {
  oryginal: 'oryginał',
  zamiennik: 'zamiennik',
  uzywany: 'używany',
  nieznana: 'nierozpoznana',
};

/** What the marks mean, in words; unlike the ruler itself it is read out. */
function renderKey(compareVat: 'netto' | 'brutto', anyConverted: boolean): HTMLElement {
  const key = el('p', 'ruler-key');
  for (const quality of Object.keys(QUALITY_WORDS) as Quality[]) {
    const item = el('span', 'key');
    const mark = el('i', `mark mark-${quality}`);
    mark.setAttribute('aria-hidden', 'true');
    item.append(mark, QUALITY_WORDS[quality]);
    key.append(item, ' ');
  }
  // A price is converted when the store gave it in the other VAT mode than the one compared.
  if (anyConverted) key.append(el('span', 'key key-converted', `≈ przeliczone z ${compareVat === 'brutto' ? 'netto' : 'brutto'}`));
  return key;
}

/** The price ruler: ticks in whole złoty and one mark per comparable offer, with a key in words under it. The graphic is decorative — the list repeats it. */
export function renderRuler(
  container: HTMLElement,
  scale: PriceScale | null,
  storeNames: Map<string, string>,
  compareVat: 'netto' | 'brutto',
  /** Whether any price shown in the list carries "≈"; the key then says what that means. */
  anyConverted = false,
): void {
  container.replaceChildren();
  container.hidden = scale === null;
  if (scale === null) return;

  const span = scale.max - scale.min;
  const left = (value: number): string => `left:${span > 0 ? ((value - scale.min) / span) * 100 : 0}%`;

  const ruler = document.createElement('div');
  ruler.className = 'ruler';
  ruler.setAttribute('aria-hidden', 'true');

  scale.ticks.forEach((tick, i) => {
    const node = document.createElement('span');
    node.className = 'tick';
    node.setAttribute('style', left(tick));
    node.textContent = `${Math.round(tick)}${i === scale.ticks.length - 1 ? ' zł' : ''}`;
    ruler.append(node);
  });

  for (const mark of scale.marks) {
    const node = document.createElement('i');
    node.className = `mark mark-${mark.quality}`;
    node.setAttribute('style', left(mark.amount));
    node.title = `${money(mark.amount, 'PLN')} ${compareVat} · ${QUALITY_WORDS[mark.quality]} · ${storeNames.get(mark.storeId) ?? mark.storeId}`;
    ruler.append(node);
  }

  container.append(ruler, renderKey(compareVat, anyConverted));
}
