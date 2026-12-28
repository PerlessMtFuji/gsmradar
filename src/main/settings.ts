import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import defaultLexicon from '../../resources/lexicon.default.json';
import { JSDOM } from 'jsdom';
import { sanitizeRecipes } from '../core/recipeStore';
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

/**
 * Stores the user taught the program; invalid entries are skipped so the program still starts. Older versions
 * saved addresses with login and session data: when a store comes out cleaner than it was, the file is replaced.
 */
export function loadRecipes(): StoreRecipe[] {
  const raw = readJson(dataFile('stores.json'));
  const recipes = sanitizeRecipes(raw, isSelector);
  const saved = Array.isArray(raw) ? (raw as Array<{ id?: unknown } | null>) : [];
  if (recipes.some((r) => !isDeepStrictEqual(saved.find((s) => s?.id === r.id), r))) {
    try {
      saveRecipes(recipes);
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
