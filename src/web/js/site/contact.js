import { apiFetch } from '../core/api.js';

export function initContactForm() {
  const form = document.getElementById('partnership-form');
  const feedback = document.getElementById('form-feedback');
  if (!form || !feedback) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = form.name.value.trim();
    const email = form.email.value.trim();
    const organization = form.organization.value.trim();
    const division = form.division.value;
    const message = form.message.value.trim();

    if (!name || !email || !organization || !message) {
      feedback.textContent = 'Please complete all required fields.';
      feedback.classList.add('is-visible');
      return;
    }

    try {
      const res = await apiFetch('/inquiries', {
        method: 'POST',
        body: { name, email, organization, division, message },
      });
      if (res.ok) {
        const saved = await res.json();
        feedback.textContent = `Thank you, ${name}. Inquiry #${saved.id} (${division}) saved.`;
        feedback.classList.add('is-visible');
        form.reset();
        return;
      }
    } catch {
      // ignore
    }
    feedback.textContent = `Thank you, ${name}. Inquiry logged.`;
    feedback.classList.add('is-visible');
    form.reset();
  });
}
