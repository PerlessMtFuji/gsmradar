// Zatrzymuje, gdy npm zna poważną lukę w zależnościach albo nie dał wiarygodnej odpowiedzi. Użycie: npm run audit:gate.
// Wyjątki są w scripts/audit-exceptions.json: { "advisory": "GHSA-…", "reason": "…", "owner": "…", "reviewBy": "RRRR-MM-DD" }.
import { execFile } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LIMIT_MS = 120_000;
/** Everything else stops the gate, a severity it has never heard of too. */
const LET_THROUGH = new Set(['info', 'low', 'moderate']);
const KNOWN = ['info', 'low', 'moderate', 'high', 'critical'];
/** The higher the worse; one it has never heard of is the worst. */
const rank = (severity) => (KNOWN.includes(severity) ? KNOWN.indexOf(severity) : KNOWN.length);

/**
 * What npm is asked. The options that settings or the environment could change are spelled out: with `offline` npm
 * answers "0 holes" without asking anybody, and with NODE_ENV=production it leaves the dev packages out.
 */
const ALWAYS = ['audit', '--json', '--no-offline', '--registry=https://registry.npmjs.org/', '--include=optional', '--include=peer'];
export const TREES = [
  { name: 'całe drzewo', args: [...ALWAYS, '--include=dev'] },
  { name: 'bez devDependencies', args: [...ALWAYS, '--omit=dev'] },
];

/** Why the report cannot be relied on; null when it can. */
function unusable(report) {
  if (report?.auditReportVersion !== 2) return `npm nie dał raportu, który znam${report?.message ? ` (${report.message})` : ''}`;
  const packages = report.vulnerabilities;
  if (typeof packages !== 'object' || packages === null) return 'w raporcie npm brakuje listy pakietów';
  if (report.metadata?.vulnerabilities?.total !== Object.keys(packages).length) return 'lista pakietów w raporcie npm nie zgadza się z ich liczbą';
  if (!(report.metadata.dependencies?.total > 0)) return 'npm nie sprawdził żadnego pakietu';
  for (const [name, { via }] of Object.entries(packages)) {
    const known = (cause) => (typeof cause === 'string' ? Object.hasOwn(packages, cause) : typeof cause?.url === 'string');
    if (!Array.isArray(via) || via.length === 0 || !via.every(known)) return `raport npm nie podaje ostrzeżenia dla ${name}`;
  }
  return null;
}

/** Each advisory once for the package it is about, with the worst severity given. Packages that only depend on that one are left out. */
function findings(report) {
  const found = new Map();
  for (const [name, { via }] of Object.entries(report.vulnerabilities)) {
    for (const { url, severity } of via.filter((cause) => typeof cause !== 'string')) {
      const advisory = url.split('/').pop();
      const before = found.get(`${name} ${advisory}`);
      if (before && rank(before.severity) >= rank(severity)) continue;
      found.set(`${name} ${advisory}`, { advisory, severity, text: `${name}: ${severity}, ${advisory} (${url})` });
    }
  }
  return [...found.values()];
}

/** Packages npm calls serious although none of their causes is: something in the report is not as this script thinks. */
function unexplained(report) {
  const packages = report.vulnerabilities;
  const explained = (name, seen = new Set()) => {
    if (seen.has(name)) return false;
    seen.add(name);
    return packages[name].via.some((cause) => (typeof cause === 'string' ? explained(cause, seen) : !LET_THROUGH.has(cause.severity)));
  };
  return Object.entries(packages)
    .filter(([name, { severity }]) => !LET_THROUGH.has(severity) && !explained(name))
    .map(([name, { severity }]) => `${name}: ${severity}, ale raport npm nie podaje poważnego ostrzeżenia, z którego to wynika`);
}

const isDay = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text);

/** What is wrong with an exception; null when it holds today. */
function refused(exception, today) {
  const missing = ['reason', 'owner'].filter((field) => typeof exception[field] !== 'string' || exception[field].trim() === '');
  if (missing.length > 0) return `wyjątek bez pola ${missing.join(', ')}`;
  if (!isDay(exception.reviewBy)) return 'wyjątek bez daty reviewBy w postaci RRRR-MM-DD';
  return exception.reviewBy < today ? `termin wyjątku minął ${exception.reviewBy}` : null;
}

function sorted(report, exceptions, today) {
  const problems = unexplained(report);
  const notes = [];
  for (const { advisory, severity, text } of findings(report)) {
    const exception = exceptions.find((e) => e.advisory === advisory);
    if (LET_THROUGH.has(severity)) notes.push(text);
    else if (!exception) problems.push(text);
    else if (refused(exception, today)) problems.push(`${text}: ${refused(exception, today)}`);
    else notes.push(`${text}: wyjątek do ${exception.reviewBy}, ${exception.owner}: ${exception.reason}`);
  }
  return { problems, notes };
}

/** What stops the gate. `today` is a day like 2026-12-29. */
export function auditProblems(report, exceptions, today) {
  const why = unusable(report);
  return why ? [why] : sorted(report, exceptions, today).problems;
}

/** What it lets through, for the reader. */
export function auditNotes(report, exceptions, today) {
  return unusable(report) ? [] : sorted(report, exceptions, today).notes;
}

const STDERR_END = 500;
/** What to say when npm wrote no JSON. */
export function whyNoReport(error, stderr) {
  const why = error?.killed && error.code === null ? `npm nie odpowiedział w ${LIMIT_MS / 1000} s` : `npm skończył z kodem ${error?.code ?? 0}`;
  const end = stderr.trim().slice(-STDERR_END);
  return end === '' ? why : `${why}: ${end}`;
}

/** npm ends with an error code when it finds something, so only what it wrote counts. */
function ask(cwd, args) {
  return new Promise((done) => {
    execFile(process.execPath, [process.env.npm_execpath, ...args], { cwd, timeout: LIMIT_MS, maxBuffer: 2 ** 26, windowsHide: true }, (error, output, stderr) => {
      try {
        done(JSON.parse(output));
      } catch {
        done({ message: whyNoReport(error, stderr) });
      }
    });
  });
}

async function run() {
  if (!process.env.npm_execpath) throw new Error('Uruchom przez: npm run audit:gate');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const exceptions = JSON.parse(readFileSync(`${root}/scripts/audit-exceptions.json`, 'utf8'));
  if (!Array.isArray(exceptions)) throw new Error('scripts/audit-exceptions.json nie jest listą');
  const today = new Date().toISOString().slice(0, 10);
  const reports = await Promise.all(TREES.map(({ args }) => ask(root, args)));
  for (const [at, { name }] of TREES.entries()) {
    const list = (title, lines) => `${name}: ${title}${lines.map((line) => `\n- ${line}`).join('')}`;
    const notes = auditNotes(reports[at], exceptions, today);
    if (notes.length > 0) console.log(list('przepuszczone ostrzeżenia', notes));
    const problems = auditProblems(reports[at], exceptions, today);
    if (problems.length === 0) {
      console.log(`${name}: bez poważnych luk`);
      continue;
    }
    console.error(list('zatrzymuję', problems));
    process.exitCode = 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await run();
