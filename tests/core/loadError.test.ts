import { describe, expect, it } from 'vitest';
import { describeLoadError } from '../../src/core/loadError';

describe('describeLoadError', () => {
  it('says the shop is not answering on a connection timeout', () => {
    expect(describeLoadError({ code: 'ERR_CONNECTION_TIMED_OUT' })).toBe('sklep nie odpowiada');
  });
  it('says there is no internet when the name cannot be resolved', () => {
    expect(describeLoadError({ code: 'ERR_NAME_NOT_RESOLVED' })).toBe('brak połączenia z internetem');
    expect(describeLoadError({ code: 'ERR_INTERNET_DISCONNECTED' })).toBe('brak połączenia z internetem');
  });
  it('names the code for other failures without the URL', () => {
    expect(describeLoadError({ code: 'ERR_CERT_DATE_INVALID' })).toBe('nie udało się otworzyć strony (ERR_CERT_DATE_INVALID)');
  });
  it('copes with errors that carry no code', () => {
    expect(describeLoadError(new Error('boom'))).toBe('nie udało się otworzyć strony');
  });
});
