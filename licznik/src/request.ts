export const answer = (status: number): Response => new Response(null, { status });

/** The JSON object of a request, or null when there is none or it is longer than `max` bytes. */
export async function readObject(request: Request, max: number): Promise<Record<string, unknown> | null> {
  if (Number(request.headers.get('content-length')) > max) return null;
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > max) return null;
  try {
    const body: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
