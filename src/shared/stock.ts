// Availability wording of the stores the user taught; the built-in adapters read availability their own way.
// Negations win over positives: "niedostępny" contains "dostępn", "Nie ma na stanie" contains "na stanie".
import { PER_UNIT } from './price';

const OUT = /brak|nie ma\b|niedost[eę]pn|wyprzedan|out of stock|sold out|notify|powiadom|unavailable|\bnot\b\s+(?:available|in stock)/i;
const IN = /dost[eę]pn|w magazynie|na stanie|ostatni[ea]? szt|in stock|available/i;
/**
 * A leading availability label ("Dostępność:", "Stan magazynowy", "Stock:"). Only the value after it can say
 * "in stock"; with no value (the level drawn as an icon) the text says nothing.
 */
const LEADING_LABEL = /^(?:dost[eę]pno[sś][cć]|stan(?: magazynowy)?|availability|stock)(?![\p{L}\d])\s*:?\s*/iu;
/** The noun "dostępność" in any form is a label, not a value: "Sprawdź dostępność" says nothing. */
const LABEL_NOUN = /dost[eę]pno[sś][cć]\p{L}*/giu;
const QUANTITY = /^(\d+)\s*(?:szt\.?|pcs\.?|pc\.?)?$/i;
/** A count in labelled text: "Dostępność: 5 szt.", "Stan: 0", "Na stanie 3 pcs"; "Dostępność: 48 godzin" is a lead time, not a count. */
const COUNTED = /(\d+)\s*(?:szt|pcs|pc)\b/i;
const LABELLED = /(?:dost[eę]pno[sś][cć]|stan|ilo[sś][cć]|na stanie|w magazynie|magazyn|stock|qty|quantity)\s*:?\s*(\d+)\b(?!\s*(?:h\b|godz|dni|dzie|tyg|hours?\b|days?\b|weeks?\b))/i;

/** Reads a shop's availability wording: true = in stock, false = not, null = the text does not say. */
export function stockFromText(text: string): boolean | null {
  // "/1szt." after a price is the unit the price is for, not a count in stock.
  const t = text.replace(PER_UNIT, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const value = t.replace(LEADING_LABEL, '').replace(LABEL_NOUN, ' ').trim();
  if (!value) return null;
  const quantity = QUANTITY.exec(t);
  if (quantity) return Number(quantity[1]) > 0;
  const count = COUNTED.exec(t) ?? LABELLED.exec(t);
  if (count && Number(count[1]) === 0) return false;
  if (OUT.test(t)) return false;
  if (count) return true;
  if (IN.test(value)) return true;
  return null;
}
