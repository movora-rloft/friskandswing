import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequestPost } from '../functions/api/wedding-staging.js';

const staging = 'https://staging.friskandswing.pages.dev';
function submit(body, { host = staging, origin = staging } = {}) {
  return onRequestPost({ request: new Request(`${host}/api/wedding-staging`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }) });
}

test('staging submits a Notion-shaped Frisk & Swing sample without contacting live services', async t => {
  const outbound = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected outbound network request'));
  const response = await submit({ sample: 'first-dance', hasDate: false });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const { mode, record } = await response.json();
  assert.equal(mode, 'staging-fixture');
  assert.equal(record.properties.Client.title[0].plain_text, 'Sample Frisk Couple');
  assert.equal(record.properties.Source.select.name, 'Frisk & Swing');
  assert.equal(record.properties['Wedding Date'].date, null);
  assert.equal(record.properties.Mobile.phone_number, '+6012 982xxxx');
  assert.equal(record.properties.Stage.select.name, 'New lead');
  assert.ok(record.id);
  const retry = await (await submit({ sample: 'first-dance', hasDate: false })).json();
  assert.equal(retry.record.id, record.id);
  assert.equal(outbound.mock.callCount(), 0);
});

test('staging also supports the fixed sample wedding date', async () => {
  const { record } = await (await submit({ sample: 'first-dance', hasDate: true })).json();
  assert.equal(record.properties['Wedding Date'].date.start, '2099-06-10');
});

test('staging refuses real lead fields and does not echo them', async () => {
  const response = await submit({ sample: 'first-dance', hasDate: false, name: 'do not echo me' });
  assert.equal(response.status, 400);
  assert.doesNotMatch(await response.text(), /do not echo me/);
});

test('sample is unavailable on production and requires same origin on staging', async () => {
  assert.equal((await submit({}, { host: 'https://www.friskandswing.com' })).status, 404);
  assert.equal((await submit({}, { origin: 'https://example.test' })).status, 403);
});
