const NOT_ANSWERING = new Set(['ERR_CONNECTION_TIMED_OUT', 'ERR_TIMED_OUT', 'ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_RESET']);
const OFFLINE = new Set(['ERR_NAME_NOT_RESOLVED', 'ERR_INTERNET_DISCONNECTED', 'ERR_NETWORK_CHANGED', 'ERR_ADDRESS_UNREACHABLE']);

/** Short, URL-free wording for a failed page load, fit for the status chip next to a store name. */
export function describeLoadError(e: unknown): string {
  const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  if (typeof code !== 'string') return 'nie udało się otworzyć strony';
  if (NOT_ANSWERING.has(code)) return 'sklep nie odpowiada';
  if (OFFLINE.has(code)) return 'brak połączenia z internetem';
  return `nie udało się otworzyć strony (${code})`;
}
