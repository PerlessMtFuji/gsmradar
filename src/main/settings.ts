import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import defaultLexicon from '../../resources/lexicon.default.json';
import { sanitizeLexicon, sanitizeSettings } from '../shared/settings';
import type { Lexicon, Settings } from '../shared/types';

const dataFile = (name: string): string => join(app.getPath('userData'), name);

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(app.getPath('userData'), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export function loadSettings(): Settings {
  return sanitizeSettings(readJson(dataFile('settings.json')));
}

export function saveSettings(s: Settings): Settings {
  const clean = sanitizeSettings(s);
  writeJson(dataFile('settings.json'), clean);
  return clean;
}

/** Path of the user-editable lexicon; created from the built-in one on first use. */
export function lexiconPath(): string {
  const path = dataFile('lexicon.json');
  if (!existsSync(path)) writeJson(path, defaultLexicon);
  return path;
}

/** Read fresh on every call so hand edits take effect on the next search. */
export function loadLexicon(): Lexicon {
  return sanitizeLexicon(readJson(lexiconPath()), defaultLexicon);
}
