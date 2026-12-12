import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// smoke.ts drives the window through strings of script, which neither tsc nor the renderer tests can see.
describe('--smoke script', () => {
  it('only reaches for elements the main window has', () => {
    const smoke = readFileSync(resolve(__dirname, '../../src/main/smoke.ts'), 'utf-8');
    const html = readFileSync(resolve(__dirname, '../../src/renderer/index.html'), 'utf-8');
    const ids = [...smoke.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !html.includes(`id="${id}"`))).toEqual([]);
  });
});
