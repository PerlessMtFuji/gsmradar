import { describe, expect, it } from 'vitest';
import { TREES, auditNotes, auditProblems, whyNoReport } from '../../scripts/audit-gate.mjs';

const TODAY = '2026-12-29';
const GHSA = 'GHSA-ghv9-86vm-4v8m';

type Entry = { name: string; severity: string; via: unknown[] };
const advisory = (name: string, severity: string, id = GHSA) => ({ source: 1, name, title: `${name}: a hole`, url: `https://github.com/advisories/${id}`, severity });
const entry = (name: string, severity: string, via: unknown[] = [advisory(name, severity)]): Entry => ({ name, severity, via });
const report = (...entries: Entry[]) => {
  const count = (severity: string) => entries.filter((e) => e.severity === severity).length;
  return {
    auditReportVersion: 2,
    vulnerabilities: Object.fromEntries(entries.map((e) => [e.name, e])),
    metadata: {
      vulnerabilities: { info: 0, low: count('low'), moderate: count('moderate'), high: count('high'), critical: count('critical'), total: entries.length },
      dependencies: { prod: 46, dev: 414, total: 459 },
    },
  };
};
const accepted = { advisory: GHSA, reason: 'tylko narzędzie budowania', owner: 'Eryk', reviewBy: '2027-01-31' };

describe('auditProblems', () => {
  it('has nothing against a tree without known holes', () => {
    expect(auditProblems(report(), [], TODAY)).toEqual([]);
  });

  it.each(['high', 'critical'])('stops on a %s one and names the package, the severity and the advisory', (severity) => {
    const problems = auditProblems(report(entry('cross-spawn', severity)), [], TODAY);
    expect(problems).toHaveLength(1);
    for (const word of ['cross-spawn', severity, GHSA]) expect(problems[0]).toContain(word);
  });

  it('stops on a severity it does not know', () => {
    expect(auditProblems(report(entry('tar', 'catastrophic')), [], TODAY).join()).toContain('tar');
  });

  it('lets low and moderate ones through', () => {
    expect(auditProblems(report(entry('semver', 'moderate'), entry('glob', 'low')), [], TODAY)).toEqual([]);
  });

  it('names every advisory of one package, and only those that are serious', () => {
    const via = [advisory('tar', 'high', 'GHSA-aaaa-aaaa-aaaa'), advisory('tar', 'critical', 'GHSA-bbbb-bbbb-bbbb'), advisory('tar', 'moderate', 'GHSA-cccc-cccc-cccc')];
    const problems = auditProblems(report(entry('tar', 'critical', via)), [], TODAY);
    expect(problems).toHaveLength(2);
    expect(problems.join()).not.toContain('GHSA-cccc-cccc-cccc');
  });

  it('counts a hole once, not again for each package that depends on it', () => {
    const tree = report(entry('tar', 'high'), entry('app-builder-lib', 'high', ['tar']), entry('electron-builder', 'high', ['app-builder-lib']));
    expect(auditProblems(tree, [], TODAY)).toHaveLength(1);
    expect(auditProblems(tree, [accepted], TODAY)).toEqual([]);
  });

  it('takes the worst severity of an advisory named twice for one package', () => {
    for (const severities of [['high', 'low'], ['low', 'high'], ['critical', 'high'], ['nowa', 'moderate']]) {
      const problems = auditProblems(report(entry('tar', 'high', severities.map((s) => advisory('tar', s)))), [], TODAY);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(severities.includes('low') ? 'high' : severities[0]);
    }
  });

  it('stops on a serious package whose causes are all lighter', () => {
    const tree = report(entry('semver', 'moderate'), entry('app-builder-lib', 'high', ['semver']), entry('tar', 'critical', [advisory('tar', 'low')]));
    const problems = auditProblems(tree, [accepted], TODAY);
    expect(problems).toHaveLength(2);
    expect(problems.join()).toContain('app-builder-lib');
    expect(problems.join()).toContain('tar');
  });

  it('follows causes that lead back to each other', () => {
    const tree = report(entry('a', 'high', ['b']), entry('b', 'high', ['a', advisory('b', 'high')]));
    expect(auditProblems(tree, [], TODAY)).toHaveLength(1);
    expect(auditProblems(report(entry('a', 'high', ['b']), entry('b', 'high', ['a'])), [], TODAY)).toHaveLength(2);
  });

  describe('exceptions', () => {
    const tree = report(entry('cross-spawn', 'critical'));
    it.each([
      ['before its date', {}],
      ['on the very day', { reviewBy: TODAY }],
    ])('accepts a full one %s', (_n, over) => {
      expect(auditProblems(tree, [{ ...accepted, ...over }], TODAY)).toEqual([]);
    });
    it.each([
      ['past its date', { reviewBy: '2026-12-28' }, 'termin'],
      ['with a date nobody can compare', { reviewBy: '31.01.2027' }, 'reviewBy'],
      ['with a day that does not exist', { reviewBy: '2027-02-31' }, 'reviewBy'],
      ['without an owner', { owner: '' }, 'owner'],
      ['with a blank owner', { owner: '  ' }, 'owner'],
      ['without a reason', { reason: undefined as unknown as string }, 'reason'],
    ])('refuses one %s', (_n, over, word) => {
      const problems = auditProblems(tree, [{ ...accepted, ...over }], TODAY);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(GHSA);
      expect(problems[0]).toContain(word);
    });
    it('does not take the exception of another advisory', () => {
      expect(auditProblems(tree, [{ ...accepted, advisory: 'GHSA-aaaa-aaaa-aaaa' }], TODAY)).toHaveLength(1);
    });
  });

  // No answer must never read as "no holes".
  describe('without a usable report', () => {
    const good = report(entry('tar', 'high'));
    it.each([
      ['nothing', null],
      ['the error npm writes without a network', { message: 'request to https://registry.npmjs.org/ failed', error: { summary: '', detail: '' } }],
      ['another version of the format', { ...good, auditReportVersion: 3 }],
      ['no list', { ...good, vulnerabilities: undefined }],
      ['a list shorter than its own count', { ...good, vulnerabilities: {} }],
      ['no count', { ...good, metadata: { dependencies: good.metadata.dependencies } }],
      ['no packages looked at', { ...report(), metadata: { ...report().metadata, dependencies: { total: 0 } } }],
      ['a package without its advisories', report({ name: 'tar', severity: 'moderate' } as Entry)],
      ['a serious package whose advisory is nowhere', report(entry('app-builder-lib', 'high', ['tar']))],
      ['an advisory without an address', report(entry('tar', 'high', [{ name: 'tar', severity: 'high' }]))],
    ])('stops on %s', (_n, broken) => {
      expect(auditProblems(broken as object, [accepted], TODAY)).not.toEqual([]);
    });
  });
});

it('says why npm gave no report', () => {
  expect(whyNoReport({ killed: true, code: null }, '')).toBe('npm nie odpowiedział w 120 s');
  expect(whyNoReport({ killed: false, code: 1 }, `${'x'.repeat(2000)}\nnpm error code EAI_AGAIN\n`)).toMatch(/^npm skończył z kodem 1: .*npm error code EAI_AGAIN$/s);
  expect(whyNoReport({ killed: false, code: 1 }, 'x'.repeat(5000)).length).toBeLessThan(600);
  expect(whyNoReport(null, '')).toBe('npm skończył z kodem 0');
});

describe('auditNotes', () => {
  it('names what is let through: the moderate ones and the accepted ones', () => {
    const notes = auditNotes(report(entry('semver', 'moderate', [advisory('semver', 'moderate', 'GHSA-rfgr-cjwv-66j6')]), entry('tar', 'high')), [accepted], TODAY);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toContain('GHSA-rfgr-cjwv-66j6');
    expect(notes[1]).toContain('2027-01-31');
  });
  it('leaves out what stops the gate', () => {
    expect(auditNotes(report(entry('tar', 'high')), [], TODAY)).toEqual([]);
  });
});

// npm says "0 holes" when it is offline, and leaves the dev packages out under NODE_ENV=production.
it('asks npm for both trees in words that settings and the environment cannot change', () => {
  expect(TREES.map(({ args }) => args.filter((a) => /dev|offline|registry/.test(a)))).toEqual([
    ['--no-offline', '--registry=https://registry.npmjs.org/', '--include=dev'],
    ['--no-offline', '--registry=https://registry.npmjs.org/', '--omit=dev'],
  ]);
});
