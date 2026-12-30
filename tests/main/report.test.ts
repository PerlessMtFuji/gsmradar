import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const documents = mkdtempSync(join(tmpdir(), 'gsmradar-zgloszenie-'));
const folder = join(documents, 'GSMRadar', 'diagnostyka');
vi.mock('electron', () => ({ app: { getPath: () => documents, getVersion: () => '1.0.3' }, WebContentsView: class {} }));
const { sendReport } = await import('../../src/main/report');
const { lastDiagnostics } = await import('../../src/main/diagnostics');

let server: Server | undefined;
let requests: { url: string | undefined; headers: IncomingHttpHeaders; body: string }[] = [];
async function listen(status: number): Promise<string> {
  const s = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      requests.push({ url: req.url, headers: req.headers, body });
      res.writeHead(status, { connection: 'close' }).end();
    });
  });
  server = s;
  await new Promise<void>((ready) => s.listen(0, '127.0.0.1', ready));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}/`;
}

const report = { text: ' Nie działa gsmok ', contact: '', diagnostics: null };
const FILE = 'gsmok-20261230-210501.json';

beforeEach(() => {
  requests = [];
  mkdirSync(folder, { recursive: true });
});
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));
afterAll(() => rmSync(documents, { recursive: true, force: true }));

describe('sendReport', () => {
  it('sends what was written with the version, and nothing else that tells of the user', async () => {
    expect(await sendReport(report, await listen(204))).toBe('sent');
    expect(requests).toHaveLength(1);
    const { url, headers, body } = requests[0]!;
    expect(url).toBe('/zgloszenie');
    expect(JSON.parse(body)).toEqual({ version: '1.0.3', text: 'Nie działa gsmok', contact: '', diagnostics: '' });
    expect(headers['user-agent']).toBe('gsmradar');
    expect(headers['accept-language']).toBe('*');
    expect(headers['cookie']).toBeUndefined();
  });

  it('packs the chosen diagnostic file', async () => {
    writeFileSync(join(folder, FILE), '{"tag":"żółw"}');
    expect(await sendReport({ ...report, diagnostics: FILE }, await listen(204))).toBe('sent');
    const { diagnostics } = JSON.parse(requests[0]!.body) as { diagnostics: string };
    expect(gunzipSync(Buffer.from(diagnostics, 'base64')).toString('utf8')).toBe('{"tag":"żółw"}');
  });

  it('sends no other file, and nothing at all without the one that was chosen', async () => {
    writeFileSync(join(folder, 'gsmok-20261230-210501.html'), 'cała strona');
    writeFileSync(join(folder, 'faktura.json'), 'x');
    const url = await listen(204);
    for (const diagnostics of ['gsmok-20261230-210501.html', 'faktura.json', '../../x-20261230-210501.json', 'brak-20261230-210501.json']) {
      expect(await sendReport({ ...report, diagnostics }, url), diagnostics).toBe('no-file');
    }
    expect(requests).toEqual([]);
  });

  it.each([[429, 'busy'], [503, 'busy'], [404, 'failed'], [200, 'failed']] as const)('takes the answer %i for "%s"', async (status, outcome) => {
    expect(await sendReport(report, await listen(status))).toBe(outcome);
  });

  it('fails quietly without a server, and sends nothing the window may not send', async () => {
    expect(await sendReport(report, 'http://127.0.0.1:1/')).toBe('failed');
    const url = await listen(204);
    for (const raw of [null, 'x', {}, { ...report, text: ' ' }, { ...report, text: 'x'.repeat(4001) }, { ...report, contact: 7 }, { ...report, diagnostics: 7 }]) {
      expect(await sendReport(raw, url)).toBe('failed');
    }
    expect(requests).toEqual([]);
  });
});

it('offers the newest report, never a whole page of an older version', () => {
  rmSync(folder, { recursive: true, force: true });
  expect(lastDiagnostics()).toBeNull();
  mkdirSync(folder, { recursive: true });
  for (const name of ['magboss-20261229-080000.json', 'u-a-parts-shop-20261230-210501.json', 'gsmok-20261231-000000.html']) writeFileSync(join(folder, name), 'x');
  expect(lastDiagnostics()).toEqual({ file: 'u-a-parts-shop-20261230-210501.json', storeId: 'u-a-parts-shop', time: '2026-12-30 21:05' });
});
