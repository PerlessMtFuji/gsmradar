import type { Api } from '../shared/api';
import { MAX_REPORT_CONTACT, MAX_REPORT_TEXT, type ReportOutcome, type SavedReport } from '../shared/report';

const ANSWERS: Record<Exclude<ReportOutcome, 'sent'>, string> = {
  busy: 'Serwer nie przyjmuje teraz zgłoszeń. Spróbuj później.',
  failed: 'Nie udało się wysłać. Sprawdź internet i spróbuj jeszcze raz.',
  'no-file': 'Nie udało się dołączyć zapisu diagnostycznego. Odznacz go i wyślij zgłoszenie bez niego.',
};

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (className !== '') el.className = className;
  el.textContent = text;
  return el;
};

function field(caption: string, control: HTMLInputElement | HTMLTextAreaElement): HTMLLabelElement {
  const label = element('label', 'report-field');
  label.append(element('span', '', caption), control);
  return label;
}

function button(text: string, className = ''): HTMLButtonElement {
  const b = element('button', className, text);
  b.type = 'button';
  return b;
}

/** `2026-12-30 21:05` the way people write it here. */
const shownTime = (time: string): string => time.replace(/^(\d+)-(\d+)-(\d+)/, '$3.$2.$1');

/**
 * The window with the form for reporting a mistake. Closed halfway, it keeps what was typed until the report is sent or
 * the program ends. `nameOf` gives the name of a store on the list.
 */
export function createReportDialog(api: Pick<Api, 'lastDiagnostics' | 'sendReport'>, nameOf: (storeId: string) => string | undefined): { open(): Promise<void> } {
  const dialog = element('dialog', 'report');
  dialog.setAttribute('aria-labelledby', 'report-title');
  const title = element('h2', '', 'Zgłoś błąd');
  title.id = 'report-title';

  const text = element('textarea');
  text.name = 'report-text';
  text.rows = 6;
  text.required = true;
  text.maxLength = MAX_REPORT_TEXT;
  const contact = element('input');
  contact.name = 'report-contact';
  contact.maxLength = MAX_REPORT_CONTACT;
  contact.autocomplete = 'off';
  const attach = element('input');
  attach.type = 'checkbox';
  attach.name = 'report-file';
  const attachText = element('span');
  const attachLabel = element('label', 'report-file');
  attachLabel.append(attach, attachText);
  const note = element('p', 'report-note', 'Zgłoszenie razem z wersją programu dostaje tylko autor. Nie wpisuj haseł.');
  const status = element('p', 'report-status');
  status.setAttribute('role', 'status');
  const send = button('Wyślij', 'report-send');
  send.type = 'submit';
  const cancel = button('Anuluj');
  const actions = element('div', 'report-actions');
  actions.append(send, cancel);

  const form = element('form');
  form.append(
    field('Co się stało? Napisz, co pokazał program i której hurtowni to dotyczy.', text),
    field('E-mail, jeśli chcesz odpowiedzi (nieobowiązkowo)', contact),
    attachLabel,
    note,
    status,
    actions,
  );
  const thanks = element('div', 'report-thanks');
  const close = button('Zamknij');
  const sent = element('p', '', 'Zgłoszenie wysłane. Dziękuję!');
  sent.setAttribute('role', 'status');
  thanks.append(sent, close);
  dialog.append(title, form, thanks);

  let saved: SavedReport | null = null;
  let sending = false;

  const show = (done: boolean): void => {
    form.hidden = done;
    thanks.hidden = !done;
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (sending) return;
    if (text.value.trim() === '') {
      status.textContent = 'Napisz, co się stało.';
      text.focus();
      return;
    }
    sending = true;
    send.disabled = true;
    status.textContent = 'Wysyłam…';
    const report = { text: text.value, contact: contact.value, diagnostics: attach.checked && saved ? saved.file : null };
    void api
      .sendReport(report)
      .catch((): ReportOutcome => 'failed')
      .then((outcome) => {
        sending = false;
        send.disabled = false;
        status.textContent = outcome === 'sent' ? '' : ANSWERS[outcome];
        if (outcome !== 'sent') return;
        form.reset();
        show(true);
        close.focus();
      });
  });
  for (const b of [cancel, close]) b.addEventListener('click', () => dialog.close());
  // Escape closes this window only, not the settings under it.
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') event.stopPropagation();
  });

  return {
    async open() {
      const last = await api.lastDiagnostics().catch(() => null);
      // A report ticked before stays ticked only while it is the same one.
      if (last?.file !== saved?.file) attach.checked = false;
      saved = last;
      attachLabel.hidden = saved === null;
      if (saved) attachText.textContent = `Dołącz ostatni zapis diagnostyczny: ${nameOf(saved.storeId) ?? saved.storeId}, ${shownTime(saved.time)}`;
      if (!sending) {
        status.textContent = '';
        show(false);
      }
      if (!dialog.isConnected) document.body.append(dialog);
      if (!dialog.open) dialog.showModal();
      text.focus();
    },
  };
}
