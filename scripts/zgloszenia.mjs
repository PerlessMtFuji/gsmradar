// Zgłoszenia błędów od użytkowników, z serwera w licznik/. Potrzebuje zalogowanego wranglera (npx wrangler login).
// npm run zgloszenia              wypisuje wszystkie, od najnowszego
// npm run zgloszenia -- 5         zapisuje diagnostykę zgłoszenia 5 w zgloszenia/5.json
// npm run zgloszenia -- --usun 5  usuwa zgłoszenie 5 z serwera
import { execSync } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const LIST = 'SELECT id, day, version, text, contact, diagnostics IS NOT NULL AS file FROM reports ORDER BY id DESC';

/** Anybody can send a report, so it must not steer the terminal: control characters go, line breaks stay. */
export const plain = (text) => String(text).replace(/\r\n?/g, '\n').replace(/[^\P{C}\n]/gu, '');

export function shown({ id, day, version, text, contact, file }) {
  const head = `#${id}  ${plain(day)}  wersja ${plain(version)}${file ? `  diagnostyka: npm run zgloszenia -- ${id}` : ''}`;
  const body = plain(text).split('\n').map((line) => `    ${line}`);
  return [head, ...(contact === '' ? [] : [`    Kontakt: ${plain(contact).replaceAll('\n', ' ')}`]), ...body].join('\n');
}

/** What was asked for: the command for the database, and the id when it is about one report. Null when it makes no sense. */
export function wanted(args) {
  const id = args.at(-1);
  const isId = /^[1-9]\d{0,8}$/.test(id ?? '');
  if (args.length === 0) return { what: 'list', sql: LIST };
  if (args.length === 1 && isId) return { what: 'file', id, sql: `SELECT diagnostics FROM reports WHERE id = ${id}` };
  if (args.length === 2 && args[0] === '--usun' && isId) return { what: 'remove', id, sql: `DELETE FROM reports WHERE id = ${id} RETURNING id` };
  return null;
}

function run(args) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const ask = wanted(args);
  if (!ask) throw new Error('Użycie: npm run zgloszenia [-- <numer> | -- --usun <numer>]');
  // `sql` holds nothing from outside but a number.
  const output = execSync(`npx wrangler d1 execute gsmradar-licznik --remote --json --config licznik/wrangler.jsonc --command "${ask.sql}"`, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const rows = JSON.parse(output)[0].results;
  if (ask.what === 'list') return console.log(rows.length === 0 ? 'Nie ma zgłoszeń.' : rows.map(shown).join('\n\n'));
  if (rows.length === 0) throw new Error(`Nie ma zgłoszenia ${ask.id}`);
  if (ask.what === 'remove') return console.log(`Usunięto zgłoszenie ${ask.id}.`);
  if (rows[0].diagnostics === null) throw new Error(`Zgłoszenie ${ask.id} nie ma diagnostyki`);
  mkdirSync(`${root}/zgloszenia`, { recursive: true });
  writeFileSync(`${root}/zgloszenia/${ask.id}.json`, gunzipSync(Buffer.from(rows[0].diagnostics, 'base64'), { maxOutputLength: 64 * 1024 * 1024 }));
  console.log(`Zapisano zgloszenia/${ask.id}.json`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    run(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
