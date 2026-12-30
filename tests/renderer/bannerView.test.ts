// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { renderBanner, updateText } from '../../src/renderer/bannerView';
import type { UpdateState } from '../../src/shared/api';

const ready: UpdateState = { kind: 'ready', version: '1.1.0' };
const newer: UpdateState = { kind: 'available', version: '1.2.3' };
let banner: HTMLElement;
beforeEach(() => {
  banner = document.createElement('section');
  document.body.replaceChildren(banner);
});
const rows = () => [...banner.children].map((row) => row.querySelector('p')?.textContent);
const buttons = () => [...banner.querySelectorAll('button')].map((b) => b.textContent);

describe('renderBanner', () => {
  it.each<UpdateState>([{ kind: 'idle' }, { kind: 'checking' }, { kind: 'current' }, { kind: 'failed' }, { kind: 'downloading', version: '1.1.0' }])(
    'stays hidden while there is nothing to do: $kind',
    (update) => {
      renderBanner(banner, { update, countNotice: false });
      expect(banner.hidden).toBe(true);
      expect(banner.children).toHaveLength(0);
    },
  );

  it('says a new version is ready and offers to restart', () => {
    renderBanner(banner, { update: ready, countNotice: false });
    expect(banner.hidden).toBe(false);
    expect(rows()).toEqual(['Nowa wersja 1.1.0 jest gotowa. Zainstaluje się po zamknięciu programu.']);
    expect(buttons()).toEqual(['Uruchom ponownie']);
  });

  it('says there is a new version it cannot install and offers its release page', () => {
    renderBanner(banner, { update: newer, countNotice: false });
    expect(banner.hidden).toBe(false);
    expect(rows()).toEqual(['Jest nowa wersja 1.2.3. Pobierz ją ze strony wydania.']);
    expect(buttons()).toEqual(['Otwórz stronę wydania']);
  });

  it('warns about a version with a wrong signature and gives no way to it', () => {
    renderBanner(banner, { update: { kind: 'rejected', version: '1.2.3' }, countNotice: false });
    expect(banner.hidden).toBe(false);
    expect(rows()).toEqual(['Wersja 1.2.3 nie ma prawidłowego podpisu wydawcy. Program jej nie zainstalował. Nie pobieraj jej ręcznie.']);
    expect(buttons()).toEqual([]);
  });

  it('replaces the ready row when that same version could not be installed', () => {
    renderBanner(banner, { update: { kind: 'ready', version: '1.2.3' }, countNotice: false });
    renderBanner(banner, { update: newer, countNotice: false });
    expect(rows()).toEqual(['Jest nowa wersja 1.2.3. Pobierz ją ze strony wydania.']);
    expect(buttons()).toEqual(['Otwórz stronę wydania']);
  });

  it('tells about the counter, with the way out', () => {
    renderBanner(banner, { update: { kind: 'idle' }, countNotice: true });
    expect(rows()).toEqual(['Program raz dziennie wysyła anonimową informację, że jest używany. Bez identyfikatora, fraz i cen.']);
    expect(buttons()).toEqual(['Rozumiem', 'Nie wysyłaj']);
  });

  it('shows both as two rows, the update first, whichever came first', () => {
    renderBanner(banner, { update: { kind: 'idle' }, countNotice: true });
    renderBanner(banner, { update: ready, countNotice: true });
    expect(rows()[0]).toContain('Nowa wersja');
    expect(rows()[1]).toContain('Program raz dziennie');
    renderBanner(banner, { update: ready, countNotice: false });
    expect(rows()).toHaveLength(1);
    renderBanner(banner, { update: { kind: 'idle' }, countNotice: false });
    expect(banner.hidden).toBe(true);
  });

  it('keeps the focus on a button through a redraw and when the other row comes or goes', () => {
    renderBanner(banner, { update: { kind: 'idle' }, countNotice: true });
    const button = banner.querySelector('button')!;
    button.focus();
    renderBanner(banner, { update: { kind: 'idle' }, countNotice: true });
    renderBanner(banner, { update: ready, countNotice: true });
    renderBanner(banner, { update: { kind: 'idle' }, countNotice: true });
    expect(button.isConnected).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('puts the version in as text', () => {
    renderBanner(banner, { update: { kind: 'ready', version: '<b>1</b>' }, countNotice: false });
    expect(banner.querySelector('b')).toBeNull();
    expect(rows()[0]).toContain('<b>1</b>');
  });
});

describe('updateText', () => {
  it.each<[UpdateState, string]>([
    [{ kind: 'idle' }, ''],
    [{ kind: 'checking' }, 'Sprawdzam…'],
    [{ kind: 'current' }, 'Masz najnowszą wersję.'],
    [{ kind: 'downloading', version: '1.1.0' }, 'Pobieram wersję 1.1.0…'],
    [{ kind: 'ready', version: '1.1.0' }, 'Wersja 1.1.0 jest gotowa.'],
    [{ kind: 'available', version: '1.2.3' }, 'Jest nowa wersja 1.2.3.'],
    [{ kind: 'rejected', version: '1.2.3' }, 'Wersja 1.2.3 nie ma prawidłowego podpisu wydawcy.'],
    [{ kind: 'failed' }, 'Nie udało się sprawdzić. Spróbuj później.'],
  ])('%o', (state, text) => expect(updateText(state)).toBe(text));
});
