import { el } from './dom.js';
import { icon } from './icons.js';

let nextId = 1;

const TONE_META = {
  success: { icon: 'checkCircle', label: 'Sucesso' },
  error: { icon: 'alertCircle', label: 'Erro' },
  info: { icon: 'info', label: 'Informação' },
};

function dismissToast(element, timerId) {
  window.clearTimeout(timerId);
  element.classList.add('is-leaving');
  window.setTimeout(() => element.remove(), 180);
}

export function showToast({ tone = 'info', title, description = '', duration = 5200 }) {
  const root = document.getElementById('toast-root');
  if (!root) {
    return;
  }

  const meta = TONE_META[tone] ?? TONE_META.info;
  let timerId = 0;

  const toast = el(
    'div',
    {
      class: `toast toast-${tone}`,
      role: tone === 'error' ? 'alert' : 'status',
    },
    el('span', { class: 'toast-icon' }, icon(meta.icon, 20)),
    el(
      'div',
      { class: 'toast-content' },
      el('p', { class: 'toast-title' }, title),
      description ? el('p', { class: 'toast-description' }, description) : null,
    ),
    el(
      'button',
      {
        type: 'button',
        class: 'toast-close',
        'aria-label': 'Fechar aviso',
        on: { click: () => dismissToast(toast, timerId) },
      },
      icon('x', 16),
    ),
  );

  root.append(toast);
  timerId = window.setTimeout(() => dismissToast(toast, timerId), duration);
}

export const toast = {
  success: (title, description) => showToast({ tone: 'success', title, description }),
  error: (title, description) => showToast({ tone: 'error', title, description, duration: 7000 }),
  info: (title, description) => showToast({ tone: 'info', title, description }),
};
