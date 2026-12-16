// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { lexiconAdd, lexiconClick, renderLexicon } from '../../src/renderer/lexiconView';

const lex = { synonyms: [['lcd', '<b>ekran</b>'], ['bateria']], variants: ['pro', 'max'] };

function editor(): HTMLElement {
  const el = document.createElement('section');
  el.append(...renderLexicon(lex));
  return el;
}

describe('renderLexicon', () => {
  it('shows each group as its phrases, as text', () => {
    const groups = [...editor().querySelectorAll('.lex-group[data-group]')].map((g) => [...g.querySelectorAll('.lex-word')].map((w) => w.textContent));
    expect(groups).toEqual([['lcd', '<b>ekran</b>'], ['bateria']]);
    expect(editor().querySelector('b')).toBeNull();
  });
  it('shows the variants and a way back to the defaults', () => {
    const el = editor();
    const variants = el.querySelectorAll('fieldset')[1];
    expect([...(variants?.querySelectorAll('.lex-word') ?? [])].map((w) => w.textContent)).toEqual(['pro', 'max']);
    expect(el.querySelector('.lex-reset-button')).not.toBeNull();
  });
  it('names every button that shows only a sign', () => {
    for (const b of editor().querySelectorAll('button.lex-remove')) expect(b.getAttribute('aria-label')).toMatch(/^Usuń/);
  });
});

describe('renderLexicon switched off', () => {
  const off = (o: { useSynonyms: boolean; useVariants: boolean }): HTMLElement => {
    const el = document.createElement('section');
    el.append(...renderLexicon(lex, o));
    return el;
  };
  it('leaves only the switch, unticked, of a feature that is off', () => {
    const el = off({ useSynonyms: false, useVariants: true });
    expect(el.querySelector<HTMLInputElement>('input[name=useSynonyms]')?.checked).toBe(false);
    expect(el.querySelector('.lex-group[data-group], .lex-new')).toBeNull();
    expect([...el.querySelectorAll('.lex-word')].map((w) => w.textContent)).toEqual(['pro', 'max']);
  });
  it('keeps the way back to the defaults with the variants off', () => {
    const el = off({ useSynonyms: true, useVariants: false });
    expect(el.querySelectorAll('.lex-word')).toHaveLength(3);
    expect(el.querySelector('.lex-reset-button')).not.toBeNull();
  });
});

describe('lexiconClick', () => {
  it('reads removals of a phrase, a variant and a group', () => {
    const el = editor();
    const removes = [...el.querySelectorAll<HTMLElement>('button.lex-remove')];
    expect(lexiconClick(removes[1] as HTMLElement)).toEqual({ type: 'remove-synonym', group: 0, index: 1 });
    expect(lexiconClick(removes.at(-1) as HTMLElement)).toEqual({ type: 'remove-variant', index: 1 });
    const drops = el.querySelectorAll<HTMLElement>('.lex-remove-group');
    expect(lexiconClick(drops[1] as HTMLElement)).toEqual({ type: 'remove-group', group: 1 });
    expect(lexiconClick(el.querySelector('.lex-reset-button') as HTMLElement)).toEqual({ type: 'reset' });
  });
  it('adds what the field beside the button holds', () => {
    const el = editor();
    const field = el.querySelector<HTMLInputElement>('.lex-input[data-group="1"]') as HTMLInputElement;
    field.value = 'akumulator';
    expect(lexiconClick(field.nextElementSibling as HTMLElement)).toEqual({ type: 'add-synonym', group: 1, text: 'akumulator' });
  });
  it('ignores anything else', () => {
    expect(lexiconClick(editor().querySelector('legend') as HTMLElement)).toBeNull();
  });
});

describe('lexiconAdd', () => {
  it('knows which field it is, and skips an empty one', () => {
    const el = editor();
    const group = el.querySelector<HTMLInputElement>('.lex-input[data-add="group"]') as HTMLInputElement;
    const variant = el.querySelector<HTMLInputElement>('.lex-input[data-add="variant"]') as HTMLInputElement;
    expect(lexiconAdd(group)).toBeNull();
    group.value = 'szybka';
    variant.value = 'neo';
    expect(lexiconAdd(group)).toEqual({ type: 'add-group', text: 'szybka' });
    expect(lexiconAdd(variant)).toEqual({ type: 'add-variant', text: 'neo' });
  });
});
