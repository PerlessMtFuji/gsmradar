import type { FixTarget, TeachEvent, TeachState } from '../core/teachFlow';
import type { BugReport, ReportOutcome, SavedReport } from './report';
import type { ShippingInfo } from './shipping';
import type { Currency, Lexicon, Settings, StoreUpdate, VatMode } from './types';

export interface StoreInfo {
  id: string;
  name: string;
  /** Added by the user through the store wizard, not built into the program. */
  userAdded: boolean;
  /** Shipped with the program as a recipe, and not replaced by the user. */
  supported: boolean;
  /** Taught again by the user in place of a supported recipe; "Usuń" brings the supported one back. */
  overridesSupported: boolean;
  currency: Currency;
  /** What the program knows about the store's shipping, as shipped with it or taught; absent when nothing is known. */
  shipping?: ShippingInfo;
  /** The program cannot tell whether the user is logged in to this store; absent = it can (or the store has no login). */
  loginUnchecked?: true;
  /** Guests get no prices from this store; absent = they do. */
  pricesNeedLogin?: true;
}

/** Where the program stands with its own update; `idle` = nothing to say. */
export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'failed' }
  | { kind: 'downloading'; version: string }
  | { kind: 'ready'; version: string }
  /** There is a newer version the program may not install itself. */
  | { kind: 'available'; version: string }
  /** The version was downloaded, but the publisher's signature is missing or wrong. */
  | { kind: 'rejected'; version: string };

/** What the main window may ask the main process to do (exposed as `window.api`). */
export interface Api {
  /** Starts a search across the stores the user selected, cancelling the previous one. Resolves to the search id. */
  search(query: string): Promise<number>;
  onStoreUpdate(cb: (u: StoreUpdate) => void): void;
  getStores(): Promise<StoreInfo[]>;
  /** Called with the whole new list whenever a store is added, changed or removed. */
  onStoresChanged(cb: (stores: StoreInfo[]) => void): void;
  getSettings(): Promise<Settings>;
  setSettings(s: Settings): Promise<Settings>;
  getLexicon(): Promise<Lexicon>;
  /** Opens the store's own window, on `url` when given (product page) or where it makes sense for its state. */
  openStore(storeId: string, url?: string): Promise<void>;
  /** Opens the store's own window on its login page. */
  loginStore(storeId: string): Promise<void>;
  /** Asks for confirmation, then logs the program out of the store, or of all of them (`null`), and says how that ended. */
  logOut(storeId: string | null): Promise<void>;
  /** Saves the user's synonyms and variants; resolves to what was saved (a malformed lexicon leaves the saved one). */
  setLexicon(l: Lexicon): Promise<Lexicon>;
  /** Puts back the synonyms and variants the program comes with. */
  resetLexicon(): Promise<Lexicon>;
  /** Opens the store wizard for a new store. */
  addStore(): Promise<void>;
  /** Opens the store wizard to teach a store the user added again, keeping its login. */
  reteachStore(storeId: string): Promise<void>;
  /** Asks for confirmation, then removes a store the user added and logs the program out of it. */
  removeStore(storeId: string): Promise<void>;
  getAppInfo(): Promise<{ version: string; update: UpdateState }>;
  onUpdateState(cb: (s: UpdateState) => void): void;
  /** Looks for a newer version now; the answer comes through `onUpdateState`. */
  checkUpdates(): Promise<void>;
  /** Closes the program, installs the downloaded version and starts it; does nothing until one is ready. */
  restartToUpdate(): Promise<void>;
  /** Opens the release page of an `available` version in the browser; does nothing in any other state. */
  openRelease(): Promise<void>;
  /** The newest diagnostic file that may go with a report of a mistake. */
  lastDiagnostics(): Promise<SavedReport | null>;
  /** Sends a report of a mistake to the author. */
  sendReport(r: BugReport): Promise<ReportOutcome>;
  /** How many files `clearDiagnostics` would remove. */
  countDiagnostics(): Promise<number>;
  /** Removes the reports of store pages and the timeout log; resolves to how many files are gone. */
  clearDiagnostics(): Promise<number>;
}

export const CHANNELS = {
  search: 'search',
  storeUpdate: 'store-update',
  getStores: 'get-stores',
  storesChanged: 'stores-changed',
  getSettings: 'get-settings',
  setSettings: 'set-settings',
  getLexicon: 'get-lexicon',
  openStore: 'open-store',
  loginStore: 'login-store',
  logOut: 'log-out',
  setLexicon: 'set-lexicon',
  resetLexicon: 'reset-lexicon',
  addStore: 'add-store',
  reteachStore: 'reteach-store',
  removeStore: 'remove-store',
  getAppInfo: 'get-app-info',
  updateState: 'update-state',
  checkUpdates: 'check-updates',
  restartToUpdate: 'restart-to-update',
  openRelease: 'open-release',
  lastDiagnostics: 'last-diagnostics',
  sendReport: 'send-report',
  countDiagnostics: 'count-diagnostics',
  clearDiagnostics: 'clear-diagnostics',
  teachState: 'teach-state',
  teachSend: 'teach-send',
} as const;

/** What the store wizard's panel may ask the main process (exposed as `window.teach`). */
export interface TeachApi {
  onState(cb: (s: TeachState) => void): void;
  send(e: TeachEvent): Promise<void>;
}

const MAX_PANEL_TEXT = 2000;
const NO_FIELDS = ['logged-in', 'no-login', 'results-visible', 'nothing-happened', 'yes', 'no', 'no-availability', 'save', 'cancel', 'save-diagnostics'] as const;
const TEXT_EVENTS = ['address', 'name', 'phrase1', 'phrase2'] as const;
const FIX_TARGETS: readonly FixTarget[] = ['title', 'price', 'availability', 'cards', 'wrong-results'];
const VAT_MODES: readonly VatMode[] = ['netto', 'brutto', 'nieznane'];
const CURRENCIES: readonly Currency[] = ['PLN', 'EUR', 'USD', 'GBP'];

const isIn = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/**
 * An event sent by the wizard panel, rebuilt from known fields only; null for anything the panel may not send
 * (the controller's own answers included).
 */
export function panelEvent(raw: unknown): TeachEvent | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const type = r['type'];
  if (isIn(NO_FIELDS, type)) return { type };
  if (isIn(TEXT_EVENTS, type)) {
    const text = r['text'];
    return typeof text === 'string' && text.length <= MAX_PANEL_TEXT ? { type, text } : null;
  }
  if (type === 'fix') return isIn(FIX_TARGETS, r['target']) ? { type, target: r['target'] } : null;
  if (type === 'vat') return isIn(VAT_MODES, r['mode']) ? { type, mode: r['mode'] } : null;
  if (type === 'currency') return isIn(CURRENCIES, r['currency']) ? { type, currency: r['currency'] } : null;
  return null;
}
