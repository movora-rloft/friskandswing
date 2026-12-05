// Deliberately isolated: accepts only a preset fixture and never calls Notion.
const stagingOrigin = 'https://staging.friskandswing.pages.dev';
const fixtureId = 'f8334ce4-1aac-4b39-82bd-1732f355d58a';

function json(body, status) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

export async function onRequestPost({ request }) {
  if (new URL(request.url).origin !== stagingOrigin) return json({ error: 'Not found.' }, 404);
  if (request.headers.get('Origin') !== stagingOrigin) return json({ error: 'Invalid request origin.' }, 403);
  if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') return json({ error: 'Expected JSON.' }, 415);
  // Keep the public demo endpoint bounded even for a request with no Content-Length.
  const reader = request.body?.getReader();
  if (!reader) return json({ error: 'Expected a preset sample.' }, 400);
  let bytes = 0;
  let raw = '';
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 256) {
        await reader.cancel();
        return json({ error: 'Sample request is too large.' }, 413);
      }
      raw += decoder.decode(value, { stream: true });
    }
    const input = JSON.parse(raw + decoder.decode());
    if (!input || input.sample !== 'first-dance' || typeof input.hasDate !== 'boolean' || Object.keys(input).length !== 2) {
      return json({ error: 'Only preset sample data is accepted.' }, 400);
    }
    const title = 'Sample Frisk Couple';
    return json({
      mode: 'staging-fixture',
      note: 'Synthetic note: we have picked a song.',
      record: {
        id: fixtureId,
        parent: { type: 'data_source_id', data_source_id: 'sandbox' },
        last_edited_time: '2026-12-05T12:00:00Z',
        url: `https://www.notion.so/${fixtureId.replaceAll('-', '')}`,
        properties: {
          Client: { title: [{ type: 'text', text: { content: title }, plain_text: title }] },
          Mobile: { phone_number: '+6012 982xxxx' },
          Source: { select: { name: 'Frisk & Swing' } },
          Stage: { select: { name: 'New lead' } },
          'Next Action': { select: { name: 'Book consultation' } },
          'Wedding Date': { date: input.hasDate ? { start: '2099-06-10' } : null },
        },
      },
    }, 200);
  } catch {
    return json({ error: 'Expected a preset sample.' }, 400);
  } finally {
    reader.releaseLock();
  }
}
