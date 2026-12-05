'use strict';
const enquiry = document.querySelector('.wedding-dialog');
const form = document.querySelector('#wedding-preview-form');
const submit = form.querySelector('button[type=submit]');
const status = form.querySelector('[role=status]');
const staging = location.origin === 'https://staging.friskandswing.pages.dev';
let pending = false;
for (const button of document.querySelectorAll('[data-wedding-open]')) button.addEventListener('click', () => enquiry.showModal());
enquiry.querySelector('.close').addEventListener('click', () => enquiry.close());
submit.disabled = !staging;
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!staging || pending) return;
  pending = true;
  submit.disabled = true;
  status.textContent = 'Submitting sample…';
  try {
    const response = await fetch('/api/wedding-staging', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sample: 'first-dance', hasDate: Boolean(form.querySelector('#wed-date').value) }),
      signal: AbortSignal.timeout(10000),
    });
    const result = await response.json();
    if (!response.ok || result.mode !== 'staging-fixture' || !result.record?.id) throw new Error('Sample not accepted');
    status.textContent = 'Sample accepted as Frisk & Swing. No live enquiry was saved.';
  } catch {
    status.textContent = 'Could not submit the sample. Try again.';
  } finally {
    pending = false;
    submit.disabled = false;
  }
});
enquiry.addEventListener('close', () => { form.reset(); status.textContent = ''; });
