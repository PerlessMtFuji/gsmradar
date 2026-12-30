import type { UpdateState } from '../shared/api';

export interface BannerView {
  update: UpdateState;
  /** The user is being told about the counter, in the run that tells them for the first time. */
  countNotice: boolean;
}

interface Row {
  key: string;
  text: string;
  buttons: [className: string, text: string][];
}

const rejectedText = (version: string): string => `Wersja ${version} nie ma prawidłowego podpisu wydawcy.`;

function rowsOf({ update, countNotice }: BannerView): Row[] {
  const rows: Row[] = [];
  if (update.kind === 'ready') {
    rows.push({
      key: `ready ${update.version}`,
      text: `Nowa wersja ${update.version} jest gotowa. Zainstaluje się po zamknięciu programu.`,
      buttons: [['banner-restart', 'Uruchom ponownie']],
    });
  }
  if (update.kind === 'available') {
    rows.push({
      key: `available ${update.version}`,
      text: `Jest nowa wersja ${update.version}. Pobierz ją ze strony wydania.`,
      buttons: [['banner-release', 'Otwórz stronę wydania']],
    });
  }
  if (update.kind === 'rejected') {
    rows.push({
      key: `rejected ${update.version}`,
      text: `${rejectedText(update.version)} Program jej nie zainstalował. Nie pobieraj jej ręcznie.`,
      buttons: [],
    });
  }
  if (countNotice) {
    rows.push({
      key: 'count',
      text: 'Program raz dziennie wysyła anonimową informację, że jest używany. Bez identyfikatora, fraz i cen.',
      buttons: [
        ['banner-ok', 'Rozumiem'],
        ['banner-decline', 'Nie wysyłaj'],
      ],
    });
  }
  return rows;
}

function rowElement({ key, text, buttons }: Row): HTMLElement {
  const row = document.createElement('div');
  row.className = 'banner-row';
  row.dataset['key'] = key;
  const message = document.createElement('p');
  message.textContent = text;
  row.append(message);
  for (const [className, label] of buttons) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    row.append(button);
  }
  return row;
}

/** What the program itself has to say, above the results. A row already shown is never touched, so it keeps the focus. */
export function renderBanner(container: HTMLElement, view: BannerView): void {
  const rows = rowsOf(view);
  for (const shown of [...container.children] as HTMLElement[]) {
    if (!rows.some((row) => row.key === shown.dataset['key'])) shown.remove();
  }
  rows.forEach((row, i) => {
    const there = container.children[i] as HTMLElement | undefined;
    if (there?.dataset['key'] !== row.key) container.insertBefore(rowElement(row), there ?? null);
  });
  container.hidden = rows.length === 0;
}

/** The state of the update in words, for the settings. */
export function updateText(s: UpdateState): string {
  switch (s.kind) {
    case 'idle':
      return '';
    case 'checking':
      return 'Sprawdzam…';
    case 'current':
      return 'Masz najnowszą wersję.';
    case 'downloading':
      return `Pobieram wersję ${s.version}…`;
    case 'ready':
      return `Wersja ${s.version} jest gotowa.`;
    case 'available':
      return `Jest nowa wersja ${s.version}.`;
    case 'rejected':
      return rejectedText(s.version);
    case 'failed':
      return 'Nie udało się sprawdzić. Spróbuj później.';
  }
}
