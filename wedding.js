'use strict';
const enquiry = document.querySelector('.wedding-dialog');
const form = document.querySelector('#wedding-preview-form');
const submit = form.querySelector('button[type=submit]');
const status = form.querySelector('[role=status]');
const phone = form.querySelector('#wed-phone');
const confirmation = form.querySelector('#wed-phone-confirm');
const staging = location.origin === 'https://staging.friskandswing.pages.dev';
const production = ['https://www.friskandswing.com', 'https://friskandswing.com'].includes(location.origin);
const spamCheck = form.querySelector('#wed-spam-check');
form.querySelector('.preview-note').hidden = !staging;
form.querySelector('.wedding-privacy').hidden = !production;
let pending = false;
let booting = false;
let token = '';
let widget;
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
async function prepareLiveForm() {
  if (!production || booting || widget !== undefined) return;
  booting = true;
  status.textContent = '';
  try {
    const response = await fetch('/api/wedding', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Intake unavailable');
    const { siteKey } = await response.json();
    if (typeof siteKey !== 'string' || !siteKey) throw new Error('Missing site key');
    if (!window.turnstile) await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const timer = setTimeout(() => { script.remove(); reject(new Error('Verification timed out')); }, 8000);
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.onload = () => { clearTimeout(timer); resolve(); };
      script.onerror = () => { clearTimeout(timer); script.remove(); reject(new Error('Verification unavailable')); };
      document.head.append(script);
    });
    spamCheck.hidden = false;
    const clearToken = () => { token = ''; submit.disabled = true; };
    widget = window.turnstile.render(spamCheck, {
      sitekey: siteKey, action: 'wedding_enquiry', size: 'flexible',
      callback: value => { token = value; submit.disabled = pending; },
      'expired-callback': clearToken, 'error-callback': clearToken,
    });
  } catch {
    status.textContent = 'The enquiry form is unavailable right now. Please try again later.';
  } finally {
    booting = false;
  }
}
for (const button of document.querySelectorAll('[data-wedding-open]')) button.addEventListener('click', () => {
  enquiry.showModal();
  void prepareLiveForm();
});
enquiry.querySelector('.close').addEventListener('click', () => enquiry.close());
submit.disabled = !staging;
form.addEventListener('submit', async event => {
  event.preventDefault();
  if ((!staging && (!production || !token)) || pending) return;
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
  status.textContent = staging ? 'Submitting sample…' : 'Sending your enquiry…';
  try {
    const weddingDate = form.querySelector('#wed-date').value;
    const payload = staging ? { sample: 'first-dance', hasDate: Boolean(weddingDate) } : {
      name: form.querySelector('#wed-name').value.trim(),
      whatsapp: number, whatsappConfirm: repeated, weddingDate,
      note: form.querySelector('#wed-note').value.trim(), turnstileToken: token,
    };
    const response = await fetch(staging ? '/api/wedding-staging' : '/api/wedding', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(20000),
    });
    const result = await response.json();
    if (!response.ok || (staging ? result.mode !== 'staging-fixture' || !result.record?.id : result.ok !== true)) throw new Error('Enquiry not accepted');
    if (!staging) form.reset();
    status.textContent = staging ? 'Sample accepted as Frisk & Swing. No live enquiry was saved.' : 'Thanks! We received your enquiry and will follow up on WhatsApp.';
  } catch {
    status.textContent = staging ? 'Could not submit the sample. Try again.' : 'We couldn’t confirm your enquiry was received. Please try again.';
  } finally {
    pending = false;
    submit.disabled = !staging;
    if (!staging) {
      token = '';
      window.turnstile.reset(widget);
    }
  }
});
enquiry.addEventListener('close', () => {
  form.reset();
  status.textContent = '';
  for (const field of [phone, confirmation]) setPhoneError(field);
});
