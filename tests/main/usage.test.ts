import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { loadReported, saveReported, sendUsage } from '../../src/main/usage';

const userData = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => userData.dir } }));
userData.dir = mkdtempSync(join(tmpdir(), 'wycena-usage-'));
afterAll(() => rmSync(userData.dir, { recursive: true, force: true }));

interface Received {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingHttpHeaders;
  body: string;
}

let server: Server | undefined;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

/** A real server answering every request with the given status; collects what it was sent. */
async function listen(status: number, headers: Record<string, string> = {}): Promise<{ url: string; requests: Received[] }> {
  const requests: Received[] = [];
  const s = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      res.writeHead(status, { connection: 'close', ...headers }).end();
    });
  });
  server = s;
  await new Promise<void>((ready) => s.listen(0, '127.0.0.1', ready));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/`, requests };
}

describe('sendUsage', () => {
  it('sends the periods and nothing that tells one user from another', async () => {
    const { url, requests } = await listen(204);
    expect(await sendUsage(['day', 'week'], url)).toBe(true);
    expect(requests).toHaveLength(1);
    const received = requests[0]!;
    expect(received.method).toBe('POST');
    expect(received.body).toBe('{"periods":["day","week"]}');
    expect(received.headers['user-agent']).toBe('wycena-czesci');
    expect(received.headers['cookie']).toBeUndefined();
    // Anything beyond the protocol's own headers would be a new thing sent about the user.
    expect(Object.keys(received.headers).sort()).toEqual(
      ['accept', 'accept-encoding', 'accept-language', 'connection', 'content-length', 'content-type', 'host', 'sec-fetch-mode', 'user-agent'],
    );
    expect(received.headers['accept-language']).toBe('*');
  });

  it('is not confirmed by an error answer', async () => {
    const { url } = await listen(500);
    expect(await sendUsage(['day'], url)).toBe(false);
  });

  it('does not follow a redirect', async () => {
    const { url, requests } = await listen(307, { location: '/inne' });
    expect(await sendUsage(['day'], url)).toBe(false);
    expect(requests).toHaveLength(1);
  });

  it('is not confirmed when nobody listens or there is no address', async () => {
    const { url } = await listen(204);
    await new Promise<void>((done) => server!.close(() => done()));
    server = undefined;
    expect(await sendUsage(['day'], url)).toBe(false);
    expect(await sendUsage(['day'], '')).toBe(false);
  });
});

describe('loadReported / saveReported', () => {
  const file = join(userData.dir, 'usage.json');
  it('reads back what was saved, in its own file', () => {
    expect(loadReported()).toEqual({});
    const periods = { day: '2026-12-22', week: '2026-W52', month: '2026-12' };
    saveReported(periods);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(periods);
    expect(loadReported()).toEqual(periods);
  });
  it('treats a damaged file as empty', () => {
    for (const content of ['{ nie json', 'null', '5']) {
      writeFileSync(file, content, 'utf8');
      expect(loadReported()).toEqual({});
    }
    writeFileSync(file, '{"day":5,"week":"2026-W52"}', 'utf8');
    expect(loadReported()).toEqual({ week: '2026-W52' });
  });
});
