'use strict';
const enquiry = document.querySelector('.wedding-dialog');
const form = document.querySelector('#wedding-preview-form');
const submit = form.querySelector('button[type=submit]');
const status = form.querySelector('[role=status]');
const phone = form.querySelector('#wed-phone');
const confirmation = form.querySelector('#wed-phone-confirm');
const staging = location.origin === 'https://staging.friskandswing.pages.dev';
let pending = false;
function normalizeMobile(value) {
  const compact = value.trim().replace(/[\s-]/g, '');
  const local = compact.startsWith('+60') ? `0${compact.slice(3)}` : compact;
  return /^(?:011[0-9]{8}|01[02-46-9][0-9]{7})$/.test(local) ? `+60${local.slice(1)}` : null;
}
function setPhoneError(field, message = '') {
  const error = document.getElementById(`${field.id}-error`);
  error.textContent = message;
  error.hidden = !message;
  if (message) field.setAttribute('aria-invalid', 'true');
  else field.removeAttribute('aria-invalid');
}
for (const field of [phone, confirmation]) field.addEventListener('input', () => {
  if (field === phone) setPhoneError(phone);
  setPhoneError(confirmation);
});
for (const button of document.querySelectorAll('[data-wedding-open]')) button.addEventListener('click', () => enquiry.showModal());
enquiry.querySelector('.close').addEventListener('click', () => enquiry.close());
submit.disabled = !staging;
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!staging || pending) return;
  status.textContent = '';
  const number = normalizeMobile(phone.value);
  const repeated = normalizeMobile(confirmation.value);
  if (!number || !repeated || number !== repeated) {
    const field = !number ? phone : confirmation;
    setPhoneError(field, !number || !repeated ? 'Enter a valid Malaysian mobile number.' : 'The WhatsApp numbers do not match.');
    field.focus();
    return;
  }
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
enquiry.addEventListener('close', () => {
  form.reset();
  status.textContent = '';
  for (const field of [phone, confirmation]) setPhoneError(field);
});
