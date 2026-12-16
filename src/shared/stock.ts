// Availability wording of the stores the user taught; the built-in adapters read availability their own way.
// Negations win over positives: "niedostępny" contains "dostępn", "Nie ma na stanie" contains "na stanie".
import { PER_UNIT } from './price';

const OUT = /brak|nie ma\b|oczek\p{L}* na dostaw|niedost[eę]pn|wyprzedan|out of stock|sold out|notify|powiadom|unavailable|\bnot\b\s+(?:available|in stock)/iu;
const IN = /dost[eę]pn|w magazynie|na stanie|ostatni[ea]? szt|in stock|available/i;
/**
 * A leading availability label ("Dostępność:", "Stan magazynowy", "Stock:"). Only the value after it can say
 * "in stock"; with no value (the level drawn as an icon) the text says nothing.
 */
const LEADING_LABEL = /^(?:dost[eę]pno[sś][cć]|stan(?: magazynowy)?|availability|stock)(?![\p{L}\d])\s*:?\s*/iu;
/** The noun "dostępność" in any form is a label, not a value: "Sprawdź dostępność" says nothing. */
const LABEL_NOUN = /dost[eę]pno[sś][cć]\p{L}*/giu;
/** A level written after the label: "Dostępność: duża", "Stan: wysoki", "Dostępność: od ręki". Alone, such a word says nothing. */
const LABELLED_IN = /^(?:du[zż][ayo]|wysok[ai]|[sś]rednia|ma[lł][ayo]|nisk[ai]|pe[lł]na|tak|jest|high|low|yes)(?![\p{L}\d])/iu;
const AT_HAND = /(?<!\p{L})od r[eę]ki(?!\p{L})/iu;
const QUANTITY = /^(\d+)\s*(?:szt\.?|pcs\.?|pc\.?)?$/i;
/** A count in labelled text: "Dostępność: 5 szt.", "Stan: 0", "Na stanie 3 pcs"; "Dostępność: 48 godzin" is a lead time, not a count. */
const COUNTED = /(\d+)\s*(?:szt\w*|pcs|pc)(?![\p{L}\d])/iu;
const LABELLED = /(?:dost[eę]pno[sś][cć]|stan|ilo[sś][cć]|na stanie|w magazynie|magazyn|stock|qty|quantity)\s*:?\s*(\d+)\b(?!\s*(?:[-–/:]|h\b|godz|dni|dzie|tyg|hours?\b|days?\b|weeks?\b))/i;

/** A wait given as a number: "2-3 dni", "48 godzin", "1 tydzień"; "2 days ago" is a date, not a wait. */
const WAIT =
  /(\d+)(?:\s*[-–/]\s*(\d+))?\s*(?:(h|godz\p{L}*|hours?)|(dni|dnia|dzie[nń]|days?)|(tyg\p{L}*|tydzie[nń]|weeks?))(?![\p{L}\d])(?!\s+(?:temu|ago))/iu;
const ON_ORDER = /na zam[oó]wienie|on request|made to order|back-?order/i;
const SOON = /wkr[oó]tce|(?<!\p{L})w drodze(?!\p{L})|(?:coming|available) soon|few (?:days|weeks)/iu;

const pluralPl = new Intl.PluralRules('pl');

/** The wait in Polish ("Za 2–3 dni"), or null when there is none or the goods go out within a day ("24h", "24/48 h"). */
function numberedWait(text: string): string | null {
  const found = WAIT.exec(text);
  if (!found) return null;
  const from = Number(found[1]);
  const to = found[2] === undefined ? from : Number(found[2]);
  const range = found[2] === undefined ? String(from) : `${from}–${to}`;
  if (found[3]) return from <= 24 ? null : `Za ${range} godz.`;
  if (found[4]) return to <= 1 ? null : `Za ${range} dni`;
  const form = pluralPl.select(to);
  return `Za ${range} ${form === 'one' ? 'tydzień' : form === 'few' ? 'tygodnie' : 'tygodni'}`;
}

/** What to say about goods that can be ordered but have to be waited for; null when the text gives no wait. */
function waitFromText(text: string): string | null {
  return numberedWait(text) ?? (ON_ORDER.test(text) ? 'Na zamówienie' : SOON.test(text) ? 'Wkrótce' : null);
}

/** Reads a shop's availability wording: true = in stock, false = not, null = the text does not say or the goods have to be waited for. */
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
  // "Dostępny za 2-3 dni" is not in stock today, whatever else the wording promises.
  if (waitFromText(t) !== null) return null;
  if (count) return true;
  if (IN.test(value) || AT_HAND.test(value)) return true;
  if (LEADING_LABEL.test(t) && (LABELLED_IN.test(value) || WAIT.test(value))) return true;
  return null;
}

/** What the list shows for availability: one of five levels, whatever wording the shop used. */
export type StockLevel = 'available' | 'last' | 'delayed' | 'out' | 'unknown';

export const STOCK_LABELS: Record<StockLevel, string> = {
  available: 'Dostępne',
  last: 'Ostatnie sztuki',
  delayed: 'Na zamówienie',
  out: 'Brak',
  unknown: '—',
};

/** Wording for "in stock, but not much of it": last pieces, limited or low quantity. */
const LAST = /ostatni\w*\s+(?:szt|egz)|(?<!nie)ograniczon|(?<![\p{L}])(?:ma[lł][oay]|nisk[ai])(?!\p{L})|niewiel|na wyczerpaniu|low stock|\blast\s+(?:pieces?|items?|units?|one|\d)|\bfew\s+(?:left|pieces|items|units|in stock)|only\s+\d+\s+left|\blimited\s+(?:stock|quantity|availability)/iu;

/**
 * The level and, when the shop gives one, the number of pieces. The shop's own in-stock flag wins over
 * its wording; without a flag the wording decides. An out-of-stock offer has no count. A wait of more than
 * a day makes the offer "delayed" even when the shop calls it in stock; `wait` then says how long.
 */
export function stockLevel(inStock: boolean | null, text: string): { level: StockLevel; count: number | null; wait?: string } {
  const t = text.replace(PER_UNIT, ' ').replace(/\s+/g, ' ').trim();
  const known = inStock ?? stockFromText(text);
  if (known === false) return { level: 'out', count: null };
  const found = QUANTITY.exec(t) ?? COUNTED.exec(t) ?? LABELLED.exec(t);
  const count = found && Number(found[1]) > 0 ? Number(found[1]) : null;
  const wait = waitFromText(t);
  if (wait !== null) return { level: 'delayed', count, wait };
  if (LAST.test(t)) return { level: 'last', count };
  return { level: known === true ? 'available' : 'unknown', count };
}
