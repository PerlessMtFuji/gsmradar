import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { maskTokens } from '../../src/core/maskTokens';

const HEX = '9f8e7d6c5b4a39281706f5e4d3c2b1a0';
const ZEROS = '0'.repeat(32);

describe('maskTokens', () => {
  it.each([
    `<input type="hidden" name="token" value="${HEX}">`,
    `<input value='${HEX}' type="hidden" name='_token'>`,
    `<meta name="csrf-token" content="${HEX}">`,
    `<div class="x" data-token="${HEX}"></div>`,
    `<form action="https://sklep.pl/koszyk?add=1&amp;token=${HEX}">`,
    `<a href="/koszyk?back=1&token=${HEX}#x">`,
    `<a href="/przejdz?url=%2Fkoszyk%3Ftoken%3D${HEX}">`,
    `{"static_token":"${HEX}","token":"${HEX}"}`,
    `&quot;token&quot;:&quot;${HEX}&quot;`,
    String.raw`{\"csrfToken\": \"${HEX}\"}`,
    `var psgdpr_customer_token = "${HEX}"`,
    `var form_key='${HEX}'`,
    `PHPSESSID=${HEX};`,
  ])('hides the value in %s and changes nothing else', (html) => {
    expect(maskTokens(html)).toBe(html.replaceAll(HEX, ZEROS));
  });

  it('hides other kinds of session values, keeping their length', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzb3VyY2UiOiJhYmMifQ.Zm9vYmFyMTIzNDU2';
    expect(maskTokens(`x?cw_conversation=${jwt}&y`)).toBe(`x?cw_conversation=${jwt.replace(/[^.]/g, '0')}&y`);
    expect(maskTokens('<input name="form_key" type="hidden" value="aB3dE5gH7jK9mN1p" />')).toBe(`<input name="form_key" type="hidden" value="${'0'.repeat(16)}" />`);
  });

  it('leaves everything that is not one alone', () => {
    for (const html of [
      `<img src="/image.php?name=${HEX}.jpg"><input name="q" value="lcd iphone 13">`,
      `<input name="token" value=""><input name="ean" value="5901234567890123">`,
      '<script>const tokenName = getTokenFromSomewhereElse2(a); nonce = undefined</script>',
      `<input name="token" value="0"><input name="photo" value="${HEX}">`,
    ]) expect(maskTokens(html)).toBe(html);
  });
});

describe('the saved pages of stores', () => {
  const root = join(__dirname, '../fixtures');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]));
  const all = files(root);

  it('are there', () => expect(all.length).toBeGreaterThan(50));

  // Compared as true or false: a failure must not print the token.
  it.each(all.map((file) => [file.slice(root.length + 1), file]))('%s holds no token', (_name, file) => {
    const html = readFileSync(file, 'utf8');
    expect(maskTokens(html) === html).toBe(true);
    // Seen without the function above, which might miss something.
    const near = html.match(/(?:token|csrf)[^>\n]{0,40}\b[0-9a-f]{32,64}\b/gi) ?? [];
    expect(near.filter((text) => !/\b0{32,64}$/.test(text))).toHaveLength(0);
  });
});
