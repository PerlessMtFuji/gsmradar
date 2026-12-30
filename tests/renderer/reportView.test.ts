// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReportOutcome, SavedReport } from '../../src/shared/report';
import { createReportDialog } from '../../src/renderer/reportView';

// jsdom has no windows of this kind.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};

const saved: SavedReport = { file: 'gsmok-20261230-210501.json', storeId: 'gsmok', time: '2026-12-30 21:05' };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const text = () => $<HTMLTextAreaElement>('textarea');
const status = () => $('.report-status').textContent;
const press = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name)!.click();
const submit = async () => {
  $('form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  await flush();
};

function make(last: SavedReport | null = null, outcome: ReportOutcome = 'sent') {
  const api = { lastDiagnostics: vi.fn(async () => last), sendReport: vi.fn(async () => outcome) };
  return { api, dialog: createReportDialog(api, (id) => (id === 'gsmok' ? 'GSMOK' : undefined)) };
}

beforeEach(() => document.body.replaceChildren());

describe('the window for reporting a mistake', () => {
  it('sends what was written, says so and starts empty the next time', async () => {
    const { api, dialog } = make();
    await dialog.open();
    expect(document.activeElement).toBe(text());
    expect($('.report-file').hidden).toBe(true);
    text().value = 'Nie działa';
    $<HTMLInputElement>('[name=report-contact]').value = 'jan@example.test';
    await submit();
    expect(api.sendReport.mock.calls).toEqual([[{ text: 'Nie działa', contact: 'jan@example.test', diagnostics: null }]]);
    expect($('form').hidden).toBe(true);
    expect($('.report-thanks').textContent).toContain('Zgłoszenie wysłane.');
    press('Zamknij');
    expect($<HTMLDialogElement>('dialog').open).toBe(false);
    await dialog.open();
    expect($('form').hidden).toBe(false);
    expect(text().value).toBe('');
  });

  it('adds the diagnostic file only when it is ticked', async () => {
    const { api, dialog } = make(saved);
    await dialog.open();
    expect($('.report-file').textContent).toBe('Dołącz ostatni zapis diagnostyczny: GSMOK, 30.12.2026 21:05');
    expect($<HTMLInputElement>('[name=report-file]').checked).toBe(false);
    text().value = 'x';
    $<HTMLInputElement>('[name=report-file]').checked = true;
    await submit();
    expect(api.sendReport).toHaveBeenCalledWith({ text: 'x', contact: '', diagnostics: saved.file });
  });

  it.each([
    ['busy', 'Serwer nie przyjmuje teraz zgłoszeń. Spróbuj później.'],
    ['failed', 'Nie udało się wysłać. Sprawdź internet i spróbuj jeszcze raz.'],
    ['no-file', 'Nie udało się dołączyć zapisu diagnostycznego. Odznacz go i wyślij zgłoszenie bez niego.'],
  ] as const)('keeps the text when the outcome is "%s"', async (outcome, message) => {
    const { dialog } = make(null, outcome);
    await dialog.open();
    text().value = 'Nie działa';
    await submit();
    expect(status()).toBe(message);
    press('Anuluj');
    await dialog.open();
    expect(text().value).toBe('Nie działa');
    expect(status()).toBe('');
  });

  it('sends nothing without a text, and one report for two clicks', async () => {
    const { api, dialog } = make();
    await dialog.open();
    text().value = '  ';
    await submit();
    expect(status()).toBe('Napisz, co się stało.');
    text().value = 'x';
    void submit();
    await submit();
    expect(api.sendReport).toHaveBeenCalledTimes(1);
  });

  it('keeps Escape to itself: the settings under it stay open', async () => {
    const heard = vi.fn();
    document.addEventListener('keydown', heard);
    await make().dialog.open();
    text().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(heard).not.toHaveBeenCalled();
    text().dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(heard).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', heard);
  });
});
