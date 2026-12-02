import { fetchSession, fetchBrand, login, setupAdmin } from './api.js';
import { applyBrand, toast } from './ui.js';

const els = {
  form: document.getElementById('auth-form'),
  title: document.getElementById('auth-title'),
  subtitle: document.getElementById('auth-subtitle'),
  alert: document.getElementById('auth-alert'),
  nameField: document.getElementById('name-field'),
  name: document.getElementById('auth-name'),
  email: document.getElementById('auth-email'),
  password: document.getElementById('auth-password'),
  confirm: document.getElementById('auth-confirm'),
  confirmField: document.getElementById('confirm-field'),
  hint: document.getElementById('password-hint'),
  submit: document.getElementById('auth-submit'),
  reveal: document.getElementById('reveal-password'),
  switchText: document.getElementById('auth-switch')
};

let needsSetup = false;
let submitting = false;

function setAlert(message, type = 'error') {
  if (!message) {
    els.alert.hidden = true;
    els.alert.textContent = '';
    return;
  }
  els.alert.hidden = false;
  els.alert.textContent = message;
  els.alert.className = `auth-alert ${type === 'info' ? 'info' : ''}`;
}

function clearFieldErrors() {
  document.querySelectorAll('.field-error').forEach((node) => {
    node.textContent = '';
  });
  document.querySelectorAll('.field.has-error').forEach((node) => node.classList.remove('has-error'));
}

function showFieldError(field, message) {
  const target = document.querySelector(`[data-error-for="${field}"]`);
  if (!target) return;
  target.textContent = message;
  target.closest('.field')?.classList.add('has-error');
}

function setSubmitting(value) {
  submitting = value;
  els.submit.disabled = value;
  const label = els.submit.querySelector('span');
  if (label) label.textContent = value ? 'Please wait…' : needsSetup ? 'Create admin account' : 'Sign in';
  els.submit.style.opacity = value ? '0.75' : '';
}

function applyMode(isSetup) {
  needsSetup = isSetup;
  els.nameField.hidden = !isSetup;
  els.confirmField.hidden = !isSetup;
  els.hint.hidden = !isSetup;
  els.title.textContent = isSetup ? 'Set up your CRM' : 'Welcome back';
  els.subtitle.textContent = isSetup
    ? 'Create the admin account for this workspace. You only need to do this once.'
    : 'Sign in to manage your clients and work.';
  els.submit.querySelector('span').textContent = isSetup ? 'Create admin account' : 'Sign in';
  els.password.autocomplete = isSetup ? 'new-password' : 'current-password';
  els.switchText.hidden = !isSetup;
  els.switchText.innerHTML = isSetup
    ? 'Already have an account? <a href="/login">Sign in</a>'
    : '';
  if (isSetup) {
    setAlert('This workspace is brand new. Create your admin account to get started.', 'info');
  }
}

function validate() {
  clearFieldErrors();
  const email = els.email.value.trim();
  const password = els.password.value;
  let ok = true;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    showFieldError('email', 'Please enter a valid email address.');
    ok = false;
  }
  if (needsSetup) {
    if (els.name.value.trim().length < 2) {
      showFieldError('name', 'Please enter your name.');
      ok = false;
    }
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      showFieldError('password', 'Use at least 8 characters with a letter and a number.');
      ok = false;
    }
    if (els.confirm.value !== password) {
      showFieldError('confirm', 'The two passwords do not match.');
      ok = false;
    }
  } else if (password.length < 1) {
    showFieldError('password', 'Please enter your password.');
    ok = false;
  }
  return ok;
}

els.reveal.addEventListener('click', () => {
  const showing = els.password.type === 'text';
  els.password.type = showing ? 'password' : 'text';
  els.reveal.textContent = showing ? 'Show' : 'Hide';
  els.reveal.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
  if (!els.confirm.hidden) els.confirm.type = showing ? 'password' : 'text';
});

els.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submitting) return;
  setAlert('');
  if (!validate()) return;

  setSubmitting(true);
  try {
    if (needsSetup) {
      await setupAdmin({
        name: els.name.value.trim(),
        email: els.email.value.trim(),
        password: els.password.value
      });
      toast('Your workspace is ready.', 'success');
    } else {
      await login({ email: els.email.value.trim(), password: els.password.value });
    }
    window.location.replace('/app');
  } catch (error) {
    const message = error?.message || 'Something went wrong. Please try again.';
    setAlert(message);
    for (const detail of error?.details || []) {
      if (detail.field) showFieldError(detail.field, detail.message);
    }
    if (error?.status === 429) {
      setAlert('Too many attempts. Please wait a few minutes before trying again.');
    }
  } finally {
    setSubmitting(false);
  }
});

async function boot() {
  const [session, brand] = await Promise.all([
    fetchSession().catch(() => null),
    fetchBrand()
  ]);

  applyBrand(brand);
  if (session?.authenticated) {
    window.location.replace('/app');
    return;
  }
  if (session?.needsSetup) applyMode(true);
  setTimeout(() => (session?.needsSetup ? els.name : els.email).focus(), 60);
}

boot();
