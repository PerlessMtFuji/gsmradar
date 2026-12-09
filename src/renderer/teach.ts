// The store wizard's panel page: renders every state the main process sends and sends back the user's answers.
import type { TeachApi } from '../shared/api';
import type { TeachEvent, TeachState } from '../core/teachFlow';
import { renderTeach } from './teachView';

declare global {
  interface Window {
    teach: TeachApi;
  }
}

const root = document.getElementById('teach') as HTMLElement;
let shown: TeachState | null = null;

function render(s: TeachState): void {
  // What the user typed survives a new state of the same step (e.g. an error under the address).
  const typed = new Map<string, string>();
  if (shown?.step === s.step) {
    for (const input of root.querySelectorAll<HTMLInputElement>('input[name]')) {
      if (input.name !== 'name') typed.set(input.name, input.value);
    }
  }
  shown = s;
  renderTeach(root, s);
  for (const [name, value] of typed) {
    const input = root.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    if (input) input.value = value;
  }
  const first = root.querySelector<HTMLInputElement>('input:not([name="name"])');
  if (first && !first.disabled) first.focus();
}

function send(e: TeachEvent): void {
  void window.teach.send(e);
}

function eventOf(button: HTMLButtonElement): TeachEvent | null {
  try {
    const event = JSON.parse(button.dataset['event'] ?? '') as TeachEvent;
    const input = button.dataset['input'];
    if (!input) return event;
    const field = root.querySelector<HTMLInputElement>(`input[name="${input}"]`);
    return { ...event, text: field?.value ?? '' } as TeachEvent;
  } catch {
    return null;
  }
}

root.addEventListener('click', (e) => {
  const button = (e.target as Element | null)?.closest<HTMLButtonElement>('button[data-event]');
  if (!button || button.disabled) return;
  const event = eventOf(button);
  if (event) send(event);
});

root.addEventListener('keydown', (e) => {
  const input = e.target;
  if (e.key !== 'Enter' || !(input instanceof HTMLInputElement)) return;
  if (input.name === 'name') {
    input.blur(); // the change below sends it
    return;
  }
  root.querySelector<HTMLButtonElement>(`button[data-input="${input.name}"]`)?.click();
});

root.addEventListener('change', (e) => {
  const input = e.target;
  if (input instanceof HTMLInputElement && input.name === 'name') send({ type: 'name', text: input.value });
});

window.teach.onState(render);
