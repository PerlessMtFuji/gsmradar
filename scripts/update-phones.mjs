// Odchudza zewnętrzną bazę telefonów do resources/phones.json: [nazwa, [kody]][].
// Użycie: npm run update-phones [-- ścieżka-do-bazy.json]
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DEFAULT_SOURCE = String.raw`F:\Szklodo\data\phones_full_data.json`;
const TARGET = fileURLToPath(new URL('../resources/phones.json', import.meta.url));

export function slimPhones(raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('oczekiwano niepustej tablicy telefonów');
  const byName = new Map();
  for (const item of raw) {
    const name = item && typeof item === 'object' ? item.name : undefined;
    if (typeof name !== 'string' || name.trim() === '') throw new Error('wpis bez nazwy telefonu');
    let codes = byName.get(name);
    if (!codes) byName.set(name, (codes = []));
    const models = typeof item.models === 'string' ? item.models : '';
    for (const part of models.split(',')) {
      const code = part.trim();
      if (code !== '' && !codes.includes(code)) codes.push(code);
    }
  }
  return [...byName.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function run() {
  const source = process.argv[2] ?? DEFAULT_SOURCE;
  try {
    const slim = slimPhones(JSON.parse(readFileSync(source, 'utf8')));
    let previous = null;
    if (existsSync(TARGET)) {
      try {
        previous = new Set(JSON.parse(readFileSync(TARGET, 'utf8')).map((e) => e[0]));
      } catch {
        previous = null;
      }
    }
    writeFileSync(TARGET, `[\n${slim.map((e) => JSON.stringify(e)).join(',\n')}\n]\n`);
    const names = new Set(slim.map((e) => e[0]));
    console.log(`Wpisów: ${slim.length}, z kodami: ${slim.filter((e) => e[1].length > 0).length}`);
    if (previous) {
      console.log(`Nazw dodanych: ${[...names].filter((n) => !previous.has(n)).length}, usuniętych: ${[...previous].filter((n) => !names.has(n)).length}`);
    }
  } catch (err) {
    console.error(`Nie udało się zaktualizować bazy telefonów (${source}): ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
}

function isMain() {
  if (!process.argv[1]) return false;
  try {
    let a = realpathSync(fileURLToPath(import.meta.url));
    let b = realpathSync(process.argv[1]);
    if (process.platform === 'win32') {
      a = a.toLowerCase();
      b = b.toLowerCase();
    }
    return a === b;
  } catch {
    return false;
  }
}

if (isMain()) run();
