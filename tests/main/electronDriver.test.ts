import { describe, expect, it, vi } from 'vitest';
import type { NavGuard } from '../../src/main/navGuard';

vi.mock('electron', () => ({}));

const { createPageDriver } = await import('../../src/main/electronDriver');
const { RefusedError } = await import('../../src/main/navGuard');

const url = 'https://sklep.pl/s?q=lcd';
const driver = (o: { load?: () => Promise<void>; refused?: string; found?: string | null }) => {
  const wc = { once: vi.fn(), isDestroyed: () => false, loadURL: vi.fn(async () => undefined), executeJavaScript: vi.fn(async () => o.found ?? null) };
  const guard: NavGuard = { load: vi.fn(o.load ?? (async () => undefined)), refusedHost: () => o.refused ?? null };
  return { wc, guard, d: createPageDriver(wc as unknown as Electron.WebContents, () => undefined, guard) };
};

describe('a guarded page driver', () => {
  it('loads through the guard only', async () => {
    const { d, guard, wc } = driver({});
    await d.start({ kind: 'url', url });
    expect(guard.load).toHaveBeenCalledExactlyOnceWith(url);
    expect(wc.loadURL).not.toHaveBeenCalled();
  });

  it('says where the store has moved, and words other failures as before', async () => {
    const refused = driver({ load: () => Promise.reject(new RefusedError('sklep.com.pl')) });
    await expect(refused.d.start({ kind: 'url', url })).rejects.toThrow('hurtownia przeniosła się na inny adres: sklep.com.pl');
    const offline = driver({ load: () => Promise.reject(Object.assign(new Error('x'), { code: 'ERR_NAME_NOT_RESOLVED' })) });
    await expect(offline.d.start({ kind: 'url', url })).rejects.toThrow('brak połączenia z internetem');
  });

  it('does not wait for the search box of a page that wants to go elsewhere', async () => {
    const { d } = driver({ refused: 'sklep.com.pl' });
    await expect(d.start({ kind: 'form', url, inputSelector: '#q', query: 'lcd' })).rejects.toThrow('sklep.com.pl');
    expect(d.refusedHost?.()).toBe('sklep.com.pl');
  });
});
