const productionOrigins = new Set(['https://www.friskandswing.com', 'https://friskandswing.com']);
const requiredBindings = [
  'WEDDING_NOTION_API_TOKEN',
  'WEDDING_NOTION_DATA_SOURCE_ID',
  'WEDDING_TURNSTILE_SECRET_KEY',
  'WEDDING_TURNSTILE_SITE_KEY',
];
const maxBodyBytes = 8192;
const fieldLimits = { name: 80, whatsapp: 24, whatsappConfirm: 24, weddingDate: 10, note: 600, turnstileToken: 2048 };
const turnstileErrorCodes = new Set([
  'missing-input-secret', 'invalid-input-secret', 'missing-input-response', 'invalid-input-response',
  'bad-request', 'timeout-or-duplicate', 'internal-error',
]);
const notionErrorCodes = new Set([
  'invalid_json', 'invalid_request_url', 'invalid_request', 'validation_error', 'missing_version',
  'unauthorized', 'restricted_resource', 'object_not_found', 'conflict_error', 'rate_limited',
  'internal_server_error', 'bad_gateway', 'service_unavailable', 'database_connection_unavailable',
  'gateway_timeout',
]);

function json(body, status) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

function unavailable(status = 503) {
  return json({ error: 'Service unavailable.' }, status);
}

function ready(env) {
  return env?.WEDDING_INTAKE_ENABLED === '1' && requiredBindings.every(key => (
    typeof env[key] === 'string' && env[key].trim() !== ''
  ));
}

export function onRequestGet({ request, env }) {
  if (!productionOrigins.has(new URL(request.url).origin)) return json({ error: 'Not found.' }, 404);
  if (!ready(env)) return unavailable();
  return json({ siteKey: env.WEDDING_TURNSTILE_SITE_KEY }, 200);
}

function invalid(status = 400) {
  return json({ error: 'Invalid request.' }, status);
}

async function readBody(request) {
  const declaredLength = request.headers.get('Content-Length');
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) return { status: 400 };
    if (Number(declaredLength) > maxBodyBytes) return { status: 413 };
  }
  const reader = request.body?.getReader();
  if (!reader) return { status: 400 };
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let raw = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBodyBytes) {
        void reader.cancel().catch(() => {});
        return { status: 413 };
      }
      raw += decoder.decode(value, { stream: true });
    }
    return { input: JSON.parse(raw + decoder.decode()) };
  } catch {
    void reader.cancel().catch(() => {});
    return { status: 400 };
  } finally {
    reader.releaseLock();
  }
}

function normalizeMobile(value) {
  const compact = value.trim().replace(/[\s-]/g, '');
  const local = compact.startsWith('+60') ? `0${compact.slice(3)}` : compact;
  return /^(?:011[0-9]{8}|01[02-46-9][0-9]{7})$/.test(local) ? `+60${local.slice(1)}` : null;
}

function validDate(value) {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  for (const [field, value] of Object.entries(input)) {
    if (!Object.hasOwn(fieldLimits, field) || typeof value !== 'string' || value.length > fieldLimits[field]) return null;
  }
  const name = input.name?.trim();
  const phone = normalizeMobile(input.whatsapp ?? '');
  const turnstileToken = input.turnstileToken?.trim();
  const weddingDate = input.weddingDate ?? '';
  if (!name || !phone || phone !== normalizeMobile(input.whatsappConfirm ?? '') || !turnstileToken) return null;
  if (weddingDate && !validDate(weddingDate)) return null;
  return { name, phone, weddingDate, note: input.note?.trim(), turnstileToken };
}

function richText(...parts) {
  return parts.map(content => ({ type: 'text', text: { content } }));
}

async function verifyChallenge(token, secret, hostname) {
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ secret, response: token }),
    // Workers rejects redirect: 'error'; use manual and reject non-2xx without following.
    redirect: 'manual',
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) return { reason: 'upstream_http', upstreamStatus: response.status };
  let result;
  try {
    result = await response.json();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { reason: 'invalid_response' };
  }
  if (result?.success !== true) {
    const codes = Array.isArray(result?.['error-codes'])
      ? [...new Set(result['error-codes'].filter(code => turnstileErrorCodes.has(code)))] : [];
    return { reason: 'rejected', ...(codes.length ? { codes } : {}) };
  }
  if (result.hostname !== hostname) return { reason: 'hostname_mismatch' };
  if (result.action !== 'wedding_enquiry') return { reason: 'action_mismatch' };
  return null;
}

function createLead({ name, phone, weddingDate, note }, env) {
  const properties = {
    Client: { title: richText(name) },
    Mobile: { phone_number: phone },
    Source: { select: { name: 'Frisk & Swing' } },
    Stage: { select: { name: 'New lead' } },
    'Next Action': { select: { name: 'Book consultation' } },
    'Sync Ready': { checkbox: true },
    'Last Synced': { date: { start: new Date().toISOString() } },
  };
  if (weddingDate) properties['Wedding Date'] = { date: { start: weddingDate } };
  const lead = {
    parent: { type: 'data_source_id', data_source_id: env.WEDDING_NOTION_DATA_SOURCE_ID },
    properties,
  };
  if (note) {
    // Lead Pull joins these runs and reads `notes` from this marker's JSON.
    // Split escaped JSON by code point to stay below Notion's per-run limit.
    const notes = JSON.stringify({ notes: note }).match(/[\s\S]{1,950}/gu);
    lead.children = [{ object: 'block', type: 'paragraph', paragraph: {
      rich_text: richText('Lead desk data [frisk-wedding-intake]\n', ...notes),
    } }];
  }
  return fetch('https://api.notion.com/v1/pages', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.WEDDING_NOTION_API_TOKEN}`,
      'Notion-Version': '2026-03-11',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(lead),
    // Workers rejects redirect: 'error'; use manual and reject non-2xx without following.
    redirect: 'manual',
    signal: AbortSignal.timeout(4000),
  });
}

export async function onRequestPost({ request, env }) {
  const url = new URL(request.url);
  if (!productionOrigins.has(url.origin)) return json({ error: 'Not found.' }, 404);
  if (request.headers.get('Origin') !== url.origin) return invalid(403);
  if (!ready(env)) return unavailable();
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return invalid(415);

  const { input, status } = await readBody(request);
  if (status) return invalid(status);
  const lead = validate(input);
  if (!lead) return invalid();

  let stage = 'turnstile';
  function logFailure(details) {
    console.warn(JSON.stringify({ event: 'wedding_intake_failure', requestId: crypto.randomUUID(), stage, ...details }));
  }
  try {
    const challengeFailure = await verifyChallenge(lead.turnstileToken, env.WEDDING_TURNSTILE_SECRET_KEY, url.hostname);
    if (challengeFailure) {
      logFailure(challengeFailure);
      return ['upstream_http', 'invalid_response'].includes(challengeFailure.reason) ? unavailable(502) : invalid(403);
    }
    stage = 'notion';
    const response = await createLead(lead, env);
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      const code = body?.code;
      logFailure({ reason: 'upstream_http', upstreamStatus: response.status, ...(notionErrorCodes.has(code) ? { code } : {}) });
      return unavailable(502);
    }
    return json({ ok: true }, 201);
  } catch (error) {
    logFailure({ reason: ['TimeoutError', 'AbortError'].includes(error?.name) ? 'timeout' : 'transport_error' });
    return unavailable(502);
  }
}
