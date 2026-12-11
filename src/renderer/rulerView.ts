import type { PriceScale } from '../shared/priceScale';
import { money } from './view';

/** The price ruler: ticks in whole złoty and one mark per comparable offer. Decorative — the list repeats it. */
export function renderRuler(
  container: HTMLElement,
  scale: PriceScale | null,
  storeNames: Map<string, string>,
  compareVat: 'netto' | 'brutto',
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
    node.title = `${money(mark.amount, 'PLN')} ${compareVat} · ${storeNames.get(mark.storeId) ?? mark.storeId}`;
    ruler.append(node);
  }

  container.append(ruler);
}
