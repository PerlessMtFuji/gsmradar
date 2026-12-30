import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const folder = mkdtempSync(join(tmpdir(), 'gsmradar-okno-'));
const FIRST = { x: 0, y: 0, width: 1920, height: 1040 };
/** Left of the first one. */
const SECOND = { x: -1280, y: 0, width: 1280, height: 984 };
let screens = [FIRST];
vi.mock('electron', () => ({ app: { getPath: () => folder }, screen: { getAllDisplays: () => screens.map((workArea) => ({ workArea })) } }));
const { placeOn, keepPlace, savedPlace } = await import('../../src/main/windowPlace');
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const saved = { x: 100, y: 50, width: 1400, height: 900, maximized: false };
const bounds = { x: 100, y: 50, width: 1400, height: 900 };

describe('placeOn', () => {
  it('gives the window back its place, on a second screen too', () => {
    expect(placeOn(saved, [FIRST])).toEqual({ bounds, maximized: false });
    expect(placeOn({ ...saved, x: -1200, width: 1000 }, [FIRST, SECOND])).toEqual({ bounds: { ...bounds, x: -1200, width: 1000 }, maximized: false });
  });
  it('keeps only the size when the window could not be reached there', () => {
    for (const lost of [{ x: -1200, width: 1000 }, { x: 1900 }, { y: 1030 }, { y: -40 }]) {
      const place = placeOn({ ...saved, ...lost }, [FIRST])!;
      expect(place.bounds, JSON.stringify(lost)).toEqual({ width: lost.width ?? 1400, height: 900 });
    }
  });
  it('is no bigger than the screen and never too small to use', () => {
    expect(placeOn({ ...saved, x: 0, y: 0, width: 4000, height: 3000 }, [FIRST])?.bounds).toEqual({ x: 0, y: 0, width: 1920, height: 1040 });
    expect(placeOn({ ...saved, width: 130, height: 1 }, [FIRST])?.bounds).toEqual({ x: 100, y: 50, width: 500, height: 400 });
  });
  it('takes nothing from a damaged file', () => {
    for (const raw of [undefined, null, 'x', [], {}, { ...saved, x: '1' }, { ...saved, width: 1.5 }, { ...saved, height: null }]) expect(placeOn(raw, [FIRST])).toBeNull();
    expect(placeOn(saved, [])).toBeNull();
  });
});

describe('keepPlace', () => {
  /** A window on a scaled screen: each size it is given comes out a pixel bigger. */
  const open = () => {
    let now = { x: 360, y: 120, width: 1200, height: 800 };
    let maximized = false;
    const win = Object.assign(new EventEmitter(), {
      getNormalBounds: () => ({ ...now }),
      isMaximized: () => maximized,
      maximize: () => void (maximized = true),
      unmaximize: () => void (maximized = false),
      setBounds: (b: Partial<typeof now>) => void (now = { ...now, ...b, ...(b.width ? { width: b.width + 1 } : {}), ...(b.height ? { height: b.height + 1 } : {}) }),
    });
    keepPlace(win as unknown as Electron.BrowserWindow, savedPlace());
    return win;
  };

  it('brings a window back as it was closed, and it does not grow with every start', () => {
    expect(savedPlace()).toBeNull();
    const first = open();
    first.setBounds(bounds);
    first.emit('close');
    const size = { ...bounds, width: 1401, height: 901 };
    for (let i = 0; i < 5; i++) {
      expect(savedPlace()).toEqual({ bounds: size, maximized: false });
      open().emit('close');
    }
    const moved = open();
    moved.setBounds({ x: 10, y: 20 });
    moved.maximize();
    moved.emit('close');
    expect(savedPlace()).toEqual({ bounds: { ...size, x: 10, y: 20 }, maximized: true });
    const last = open();
    expect(last.isMaximized()).toBe(true);
    last.unmaximize();
    last.emit('close');
    expect(savedPlace()).toEqual({ bounds: { ...size, x: 10, y: 20 }, maximized: false });
  });
  it('fits a smaller screen at the next start', () => {
    screens = [{ x: 0, y: 0, width: 1366, height: 728 }];
    expect(savedPlace()?.bounds).toEqual({ x: 10, y: 20, width: 1366, height: 728 });
  });
});
