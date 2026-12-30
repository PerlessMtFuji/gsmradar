import { describe, expect, it } from 'vitest';
import { plain, shown, wanted } from '../../scripts/zgloszenia.mjs';

const row = { id: 5, day: '2026-12-30', version: '1.0.3', text: 'Nie działa gsmok\nbrak cen', contact: 'jan@example.test', file: 1 };

describe('npm run zgloszenia', () => {
  it('shows who wrote what, and how to get the file that came along', () => {
    expect(shown(row)).toBe(
      '#5  2026-12-30  wersja 1.0.3  diagnostyka: npm run zgloszenia -- 5\n    Kontakt: jan@example.test\n    Nie działa gsmok\n    brak cen',
    );
    expect(shown({ ...row, contact: '', file: 0 })).toBe('#5  2026-12-30  wersja 1.0.3\n    Nie działa gsmok\n    brak cen');
  });
  it('lets no report steer the terminal', () => {
    expect(plain('a\u001b[2Jb\u009b31mc\u202ed\r\ne\u0007')).toBe('a[2Jb31mcd\ne');
    expect(shown({ ...row, text: 'x\n#6  2026-12-30  wersja 1.0.3', contact: 'a\n#7' }).split('\n').filter((line) => line.startsWith('#'))).toHaveLength(1);
  });
  it('asks the database about a number and nothing else', () => {
    expect(wanted([])?.what).toBe('list');
    expect(wanted(['5'])).toMatchObject({ what: 'file', id: '5' });
    expect(wanted(['--usun', '5'])).toMatchObject({ what: 'remove', id: '5' });
    for (const args of [['0'], ['-1'], ['5 OR 1=1'], ['--usun'], ['--usun', '*'], ['5', '6'], ['--inne', '5'], ['5"']]) expect(wanted(args)).toBeNull();
  });
});
