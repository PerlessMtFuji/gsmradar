// The main window opens where it stood and as big as it was when it was last closed.
import { type BrowserWindow, type Rectangle, screen } from 'electron';
import { dataFile, readJson, writeJson } from './settings';

const FILE = 'window.json';
const MIN_WIDTH = 500;
const MIN_HEIGHT = 400;
/** So much of the title bar has to be on a screen for the window to be moved by it. */
const GRIP_WIDTH = 120;
const GRIP_HEIGHT = 30;

export interface Place {
  /** Without `x` and `y` the window stands in the middle of the screen. */
  bounds: { width: number; height: number; x?: number; y?: number };
  maximized: boolean;
}

/** The saved place on the screens there are now; null when there is none. A screen may be gone since, or smaller. */
export function placeOn(raw: unknown, screens: Rectangle[]): Place | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { x, y, width, height, maximized } = raw as Record<string, unknown>;
  const whole = (v: unknown): v is number => Number.isSafeInteger(v);
  if (!whole(x) || !whole(y) || !whole(width) || !whole(height) || screens.length === 0) return null;
  const inReach = screens.find((s) => {
    const across = Math.min(x + width, s.x + s.width) - Math.max(x, s.x);
    return across >= GRIP_WIDTH && y >= s.y && y + GRIP_HEIGHT <= s.y + s.height;
  });
  const area = inReach ?? screens[0]!;
  const size = {
    width: Math.min(area.width, Math.max(MIN_WIDTH, width)),
    height: Math.min(area.height, Math.max(MIN_HEIGHT, height)),
  };
  return { bounds: inReach ? { x, y, ...size } : size, maximized: maximized === true };
}

export const savedPlace = (): Place | null =>
  placeOn(
    readJson(dataFile(FILE)),
    screen.getAllDisplays().map((d) => d.workArea),
  );

/**
 * Puts a window just made at `place`, and saves where it is as it closes; a maximized one keeps the size it goes back to.
 * With the screen scaled to 125% Windows gives back a size a little off the one asked for, so what the user did not change
 * is saved as it was: otherwise the window would grow with every start.
 */
export function keepPlace(win: BrowserWindow, place: Place | null): void {
  if (place) {
    // Made with these bounds, it comes out some pixels bigger; set afterwards, they hold.
    win.setBounds(place.bounds);
    if (place.maximized) win.maximize();
  }
  const opened = win.getNormalBounds();
  win.on('close', () => {
    const now = win.getNormalBounds();
    const { x = opened.x, y = opened.y, width, height } = place?.bounds ?? opened;
    const moved = now.x !== opened.x || now.y !== opened.y;
    const resized = now.width !== opened.width || now.height !== opened.height;
    const spot = moved ? { x: now.x, y: now.y } : { x, y };
    const size = resized ? { width: now.width, height: now.height } : { width, height };
    try {
      writeJson(dataFile(FILE), { ...spot, ...size, maximized: win.isMaximized() });
    } catch {
      console.error('nie zapisano rozmiaru okna');
    }
  });
}
