import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import defaultLexicon from '../../resources/lexicon.default.json';
import { JSDOM } from 'jsdom';
import { sanitizeRecipes } from '../core/recipeStore';
import { cleanPageUrl, cleanTemplate, siteRoot } from '../core/storeUrl';
import type { StoreRecipe } from '../shared/recipe';
import { sanitizeLexicon, sanitizeSettings } from '../shared/settings';
import type { Lexicon, Settings } from '../shared/types';

export const dataFile = (name: string): string => join(app.getPath('userData'), name);

export function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Written beside the file and swapped in, so a failure at any point leaves the old file whole. */
export function writeJson(path: string, value: unknown): void {
  mkdirSync(app.getPath('userData'), { recursive: true });
  const fresh = `${path}.tmp`;
  try {
    writeFileSync(fresh, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    renameSync(fresh, path);
  } catch (e) {
    rmSync(fresh, { force: true });
    throw e;
  }
}

export function loadSettings(): Settings {
  return sanitizeSettings(readJson(dataFile('settings.json')));
}

/** The settings to use from now on. They hold until the program closes even when the disk refuses them: a switched-off counter stays off. */
export function saveSettings(s: Settings): Settings {
  const clean = sanitizeSettings(s);
  try {
    writeJson(dataFile('settings.json'), clean);
  } catch (e) {
    console.error('nie zapisano ustawień', e);
  }
  return clean;
}

const probe = new JSDOM('').window.document;
/** A selector is usable when `querySelector` accepts it. */
export function isSelector(s: string): boolean {
  try {
    probe.querySelector(s);
    return true;
  } catch {
    return false;
  }
}

/** A web address without what identifies a login or a visit; the same text when there is nothing of that in it. */
function cleanAddress(address: string): string {
  const root = siteRoot(address);
  // Nobody can tell what is in it.
  if (root === null) return '';
  const secure = address.replace(/^http:/i, 'https:');
  if (address.includes('{query}')) {
    const template = cleanTemplate(root, secure);
    return template === secure ? address : (template ?? root);
  }
  const page = cleanPageUrl(root, address);
  return page === new URL(secure).href ? address : page;
}

/** An entry this version cannot read, with clean addresses wherever it has them. */
function cleanEntry(value: unknown): unknown {
  if (typeof value === 'string') return /^\s*https?:/i.test(value) ? cleanAddress(value) : value;
  if (Array.isArray(value)) return value.map(cleanEntry);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, cleanEntry(v)]));
}

/**
 * Stores the user taught the program; invalid entries are skipped so the program still starts, and stay in the file. Older
 * versions saved addresses with login and session data: when an entry comes out cleaner than it was, the file is replaced.
 */
export function loadRecipes(): StoreRecipe[] {
  const raw = readJson(dataFile('stores.json'));
  const recipes = sanitizeRecipes(raw, isSelector);
  const saved: unknown[] = Array.isArray(raw) ? raw : [];
  const taken = new Set<string>();
  const cleaned = saved.flatMap((entry) => {
    const [r] = sanitizeRecipes([entry], isSelector);
    if (!r) return [cleanEntry(entry)];
    // Of two entries of one store only the first counts.
    if (taken.has(r.id)) return [];
    taken.add(r.id);
    return [r];
  });
  if (cleaned.length > 0 && !isDeepStrictEqual(cleaned, saved)) {
    try {
      writeJson(dataFile('stores.json'), cleaned);
    } catch {
      // The error may quote what was being written, so it is not logged.
      console.error('nie zapisano oczyszczonej listy hurtowni');
    }
  }
  return recipes;
}

export function saveRecipes(r: StoreRecipe[]): void {
  writeJson(dataFile('stores.json'), r);
}

/** Path of the user's lexicon; created from the built-in one on first use. */
function lexiconPath(): string {
  const path = dataFile('lexicon.json');
  if (!existsSync(path)) writeJson(path, defaultLexicon);
  return path;
}

/** Read fresh on every call, so a change takes effect on the next search. */
export function loadLexicon(): Lexicon {
  return sanitizeLexicon(readJson(lexiconPath()), defaultLexicon);
}

/** Saves the lexicon from the editor; anything malformed leaves the saved one as it is. */
export function saveLexicon(raw: unknown): Lexicon {
  const current = loadLexicon();
  const clean = sanitizeLexicon(raw, current);
  if (clean !== current) writeJson(lexiconPath(), clean);
  return clean;
}

export function resetLexicon(): Lexicon {
  writeJson(lexiconPath(), defaultLexicon);
  return loadLexicon();
}
