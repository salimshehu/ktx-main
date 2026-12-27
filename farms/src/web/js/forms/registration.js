import { apiFetch } from '../core/api.js';
import { getCurrentLanguage, updateDialectDetection } from '../i18n/hausa.js';

const SERVICE_TO_WORKSPACE = {
  farmS: 'farms-workspace',
  Tlog: 'tlog-workspace',
  Biotx: 'biotx-workspace',
  techx: 'techx-workspace',
};

function prefillFarmForm(user) {
  if (!user) return;
  const fName = document.getElementById('farm-farmer-name');
  const fPhone = document.getElementById('farm-phone');
  const fLoc = document.getElementById('farm-location');
  const fIdType = document.getElementById('farm-id-type');
  const fIdNum = document.getElementById('farm-id-number');
  if (fName && !fName.value) fName.value = user.full_name || '';
  if (fPhone && !fPhone.value) fPhone.value = user.phone_number || '';
  if (fLoc && !fLoc.value) fLoc.value = user.location || '';
  if (fIdType && user.id_type) fIdType.value = user.id_type;
  if (fIdNum && !fIdNum.value) fIdNum.value = user.id_number || '';
  if (user.location) updateDialectDetection(user.location);
}

export function initUserRegistration(sectorApi) {
  // On index.html: handle ?launch=<service> redirect from /register and prefill saved user
  const launchService = new URLSearchParams(window.location.search).get('launch');
  if (launchService && SERVICE_TO_WORKSPACE[launchService] && sectorApi && document.getElementById('active-sector-panel')) {
    sectorApi.openSector(SERVICE_TO_WORKSPACE[launchService]);
  }
  try {
    const savedUser = JSON.parse(localStorage.getItem('tx_registered_user_v1') || 'null');
    if (savedUser) prefillFarmForm(savedUser);
  } catch {
    // ignore
  }

  const form = document.getElementById('user-reg-form');
  const feedback = document.getElementById('user-reg-feedback');
  if (!form || !feedback) return;

  const requestedService = new URLSearchParams(window.location.search).get('service');
  if (requestedService && SERVICE_TO_WORKSPACE[requestedService]) {
    const regHeading = document.getElementById('register-heading');
    if (regHeading) regHeading.textContent = `Register for ${requestedService}`;
    const submitBtn = document.getElementById('user-reg-submit-btn');
    if (submitBtn) submitBtn.textContent = `Register & Launch ${requestedService} →`;
    const serviceField = document.getElementById('service-selector-field');
    if (serviceField) serviceField.style.display = 'none';
    form.querySelectorAll('input[name="selected_services"]').forEach((cb) => {
      cb.checked = cb.value === requestedService;
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const full_name = form.full_name.value.trim();
    const phone_number = form.phone_number.value.trim();
    const email = form.email.value.trim();
    const location = form.location.value.trim();
    const id_type = form.id_type.value;
    const id_number = form.id_number.value.trim();
    const password = form.password.value;
    const passwordConfirm = form.password_confirm.value;
    const selected_services = Array.from(form.querySelectorAll('input[name="selected_services"]:checked')).map((el) => el.value);

    if (!full_name || !phone_number || !location || !id_number || !selected_services.length) {
      feedback.textContent = 'Please complete your details, ID number, and select at least one service.';
      feedback.classList.add('is-visible');
      return;
    }
    if (password.length < 8) {
      feedback.textContent = 'Please choose a password of at least 8 characters.';
      feedback.classList.add('is-visible');
      return;
    }
    if (password !== passwordConfirm) {
      feedback.textContent = 'The two passwords do not match.';
      feedback.classList.add('is-visible');
      return;
    }

    try {
      const res = await apiFetch('/users/register', {
        method: 'POST',
        body: {
          full_name,
          phone_number,
          email,
          location,
          id_type,
          id_number,
          password,
          selected_services,
          preferred_language: getCurrentLanguage(),
        },
      });
      if (res.ok) {
        const data = await res.json();
        try {
          localStorage.setItem('tx_registered_user_v1', JSON.stringify(data.user));
        } catch {
          // ignore
        }
        const primaryService = selected_services[0];
        feedback.textContent = `Welcome, ${full_name}! Registered with ${selected_services.join(', ')}. Launching ${primaryService}...`;
        feedback.classList.add('is-visible');

        const targetWs = SERVICE_TO_WORKSPACE[primaryService];
        if (targetWs && sectorApi && document.getElementById('active-sector-panel')) {
          if (selected_services.includes('farmS')) prefillFarmForm(data.user);
          sectorApi.openSector(targetWs);
        } else {
          window.location.href = `/?launch=${encodeURIComponent(primaryService)}#active-sector-panel`;
        }
        return;
      }
      const failure = await res.json().catch(() => ({}));
      feedback.textContent = failure.error || 'Unable to register right now. Please try again.';
      feedback.classList.add('is-visible');
      return;
    } catch {
      // ignore
    }

    feedback.textContent = 'Unable to register right now. Please try again.';
    feedback.classList.add('is-visible');
  });
}
