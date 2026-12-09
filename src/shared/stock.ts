// "Not available" wording is checked before "available" wording: "niedostępny" contains "dostępn".
const OUT = /brak|niedost[eę]pn|wyprzedan|out of stock|sold out|notify|powiadom|unavailable/i;
const IN = /dost[eę]pn|w magazynie|na stanie|ostatni[ea]? szt|in stock|available/i;
const QUANTITY = /^(\d+)\s*(?:szt\.?|pcs\.?|pc\.?)?$/i;

/** Reads a shop's availability wording: true = in stock, false = not, null = the text does not say. */
export function stockFromText(text: string): boolean | null {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const quantity = QUANTITY.exec(t);
  if (quantity) return Number(quantity[1]) > 0;
  if (OUT.test(t)) return false;
  if (IN.test(t)) return true;
  return null;
}
