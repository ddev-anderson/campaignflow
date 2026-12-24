import { CAMPAIGN_STATUS_LABEL, MESSAGE_STATUS_LABEL } from './format.js';
import { el } from './dom.js';
import { brandMarkSvg, icon } from './icons.js';
import { getErrorMessage } from './api.js';
import { getTemplateSegments } from './template.js';

export function createBrandMark() {
  const span = el('span', { class: 'brand-mark', html: brandMarkSvg() });
  return span;
}

export function createBadge(status, kind = 'campaign') {
  const labels = kind === 'campaign' ? CAMPAIGN_STATUS_LABEL : MESSAGE_STATUS_LABEL;
  const label = labels[status] ?? status;
  return el(
    'span',
    { class: `badge badge-${status}`, dataset: { status } },
    el('span', { class: 'badge-dot', 'aria-hidden': 'true' }),
    label,
  );
}

export function createAlert(tone = 'info', ...children) {
  const iconName =
    tone === 'warning'
      ? 'alertTriangle'
      : tone === 'danger'
        ? 'alertCircle'
        : tone === 'success'
          ? 'checkCircle'
          : 'info';

  return el(
    'div',
    {
      class: `alert alert-${tone}`,
      role: tone === 'danger' || tone === 'warning' ? 'alert' : null,
    },
    icon(iconName, 18, 'alert-icon'),
    el('div', { class: 'alert-body' }, ...children),
  );
}

/**
 * Bolha de mensagem com o template renderizado em segmentos seguros (sem innerHTML).
 * Com `sampleValues`, variáveis viram valores destacados; sem, viram chips `{{nome}}`.
 */
export function createMessageBubble(template, sampleValues = null) {
  const bubble = el('div', { class: 'message-bubble' });
  const source = String(template ?? '');

  if (source.trim() === '') {
    bubble.append(el('span', { class: 'message-empty' }, 'A mensagem ainda está vazia.'));
    return bubble;
  }

  for (const segment of getTemplateSegments(source)) {
    if (segment.type === 'text') {
      bubble.append(document.createTextNode(segment.text));
    } else if (segment.type === 'variable') {
      const value = sampleValues ? String(sampleValues[segment.name] ?? '').trim() : '';
      if (sampleValues && value) {
        bubble.append(el('mark', { class: 'preview-value' }, value));
      } else if (sampleValues) {
        bubble.append(
          el(
            'span',
            { class: 'preview-token is-missing', title: 'Sem valor de exemplo para esta variável' },
            segment.raw,
          ),
        );
      } else {
        bubble.append(el('span', { class: 'preview-token' }, segment.raw));
      }
    } else {
      bubble.append(el('span', { class: 'preview-malformed' }, segment.text));
    }
  }

  return bubble;
}

/** Lista de chips com as variáveis detectadas no template. */
export function createVariableChips(variables, { emptyLabel = 'Nenhuma variável no template ainda.' } = {}) {
  if (variables.length === 0) {
    return el('p', { class: 'variables-empty' }, emptyLabel);
  }
  return el(
    'ul',
    { class: 'variable-chip-list', 'aria-label': 'Variáveis do template' },
    variables.map((variable) =>
      el('li', {}, el('code', { class: 'chip chip-variable' }, `{{${variable}}}`)),
    ),
  );
}

export function createStepIndicator({ steps, current, onSelect = null }) {
  return el(
    'ol',
    { class: 'step-indicator', 'aria-label': 'Etapas do fluxo' },
    steps.map((step, index) => {
      const number = index + 1;
      const isActive = number === current;
      const isDone = number < current;
      const isClickable = Boolean(onSelect) && step.clickable !== false;
      const content = [
        el('span', { class: 'step-bar', 'aria-hidden': 'true' }),
        el('span', { class: 'step-eyebrow' }, `Etapa ${String(number).padStart(2, '0')}`),
        el('span', { class: 'step-label' }, step.label),
      ];

      return el(
        'li',
        { class: `step ${isActive ? 'is-active' : ''} ${isDone ? 'is-done' : ''}` },
        isClickable
          ? el(
              'button',
              {
                type: 'button',
                class: 'step-trigger',
                'aria-current': isActive ? 'step' : null,
                on: { click: () => onSelect(number) },
              },
              content,
            )
          : el(
              'div',
              { class: 'step-trigger', 'aria-current': isActive ? 'step' : null },
              content,
            ),
      );
    }),
  );
}

export function createEmptyState({ iconName = 'sparkles', title, description, action = null }) {
  return el(
    'div',
    { class: 'state-card' },
    el('span', { class: 'state-icon' }, icon(iconName, 28)),
    el('h2', { class: 'state-title' }, title),
    el('p', { class: 'state-description' }, description),
    action,
  );
}

export function createErrorState({ title = 'Não foi possível carregar', message, onRetry = null }) {
  return el(
    'div',
    { class: 'state-card state-card-error', role: 'alert' },
    el('span', { class: 'state-icon state-icon-error' }, icon('alertTriangle', 28)),
    el('h2', { class: 'state-title' }, title),
    el('p', { class: 'state-description' }, message),
    onRetry
      ? el(
          'button',
          { type: 'button', class: 'btn btn-primary', on: { click: onRetry } },
          icon('refresh', 17),
          'Tentar novamente',
        )
      : null,
  );
}

export function createLoadingBlock(label = 'Carregando…') {
  return el(
    'div',
    { class: 'loading-block', role: 'status', 'aria-live': 'polite' },
    el('span', { class: 'spinner', 'aria-hidden': 'true' }),
    el('span', {}, label),
  );
}

let activeOverlay = null;

export function closeActiveOverlay() {
  if (activeOverlay) {
    activeOverlay();
    activeOverlay = null;
  }
}

/**
 * Modal de confirmação acessível. Se `onConfirm` lançar erro, a mensagem é
 * exibida dentro do modal e ele permanece aberto para nova tentativa.
 */
export function openConfirmModal({
  title,
  description = '',
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  tone = 'primary',
  onConfirm,
  onCancel = null,
}) {
  closeActiveOverlay();

  const overlayRoot = document.getElementById('overlay-root');
  if (!overlayRoot) {
    return { close: () => {} };
  }

  const titleId = `modal-title-${Date.now()}`;
  let loading = false;
  let closed = false;

  const errorBox = el('div', { class: 'alert alert-danger modal-error', role: 'alert', hidden: true });
  const cancelButton = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-ghost',
      on: {
        click: () => {
          if (!loading) {
            close();
            if (onCancel) onCancel();
          }
        },
      },
    },
    cancelLabel,
  );
  const confirmButton = el(
    'button',
    { type: 'button', class: `btn ${tone === 'danger' ? 'btn-danger' : 'btn-light'}` },
    confirmLabel,
  );

  const onKeyDown = (event) => {
    if (event.key === 'Escape' && !loading) {
      close();
      if (onCancel) onCancel();
    }
  };

  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();
    document.body.classList.remove('has-overlay');
    if (activeOverlay === close) {
      activeOverlay = null;
    }
  };

  activeOverlay = close;

  confirmButton.addEventListener('click', async () => {
    if (loading) return;
    loading = true;
    errorBox.hidden = true;
    confirmButton.disabled = true;
    cancelButton.disabled = true;
    confirmButton.textContent = 'Processando…';

    try {
      await onConfirm();
      close();
    } catch (error) {
      errorBox.textContent = getErrorMessage(error);
      errorBox.hidden = false;
      loading = false;
      confirmButton.disabled = false;
      cancelButton.disabled = false;
      confirmButton.textContent = confirmLabel;
    }
  });

  const overlay = el(
    'div',
    {
      class: 'modal-overlay',
      on: {
        click: (event) => {
          if (event.target === overlay && !loading) {
            close();
            if (onCancel) onCancel();
          }
        },
      },
    },
    el(
      'div',
      {
        class: 'modal-card',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': titleId,
      },
      el('span', { class: 'modal-icon' }, icon('megaphone', 22)),
      el('h2', { class: 'modal-title', id: titleId }, title),
      description ? el('p', { class: 'modal-description' }, description) : null,
      errorBox,
      el('div', { class: 'modal-actions' }, cancelButton, confirmButton),
    ),
  );

  overlayRoot.append(overlay);
  document.body.classList.add('has-overlay');
  document.addEventListener('keydown', onKeyDown);
  window.requestAnimationFrame(() => confirmButton.focus());

  return { close };
}
