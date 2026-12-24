import { api, getErrorMessage } from '../api.js';
import { el, mount } from '../dom.js';
import { formatDateTime, formatFailureReason, pluralize } from '../format.js';
import { icon } from '../icons.js';
import { createAlert, createBadge } from '../ui.js';

function detailItem(label, value, { wide = false, mono = false } = {}) {
  return el(
    'div',
    { class: `detail-item ${wide ? 'is-wide' : ''}` },
    el('dt', { class: 'detail-label' }, label),
    el(
      'dd',
      { class: `detail-value ${mono ? 'is-mono' : ''}` },
      value instanceof Node ? value : value ?? '—',
    ),
  );
}

function renderDetail(host, message) {
  const failureNode = message.failureReason
    ? el(
        'div',
        { class: 'failure-detail' },
        el('span', {}, formatFailureReason(message.failureReason)),
        el('code', { class: 'raw-code' }, message.failureReason),
      )
    : '—';

  const list = el(
    'dl',
    { class: 'detail-grid' },
    detailItem('Status', createBadge(message.status, 'message')),
    detailItem('Tentativas', pluralize(message.attempts, 'tentativa', 'tentativas')),
    detailItem('Motivo da falha', failureNode, { wide: true }),
    detailItem(
      'ID no provedor',
      message.providerMessageId
        ? el('code', { class: 'inline-code' }, message.providerMessageId)
        : 'Ainda não atribuído',
      { wide: true },
    ),
    detailItem('Criada em', formatDateTime(message.createdAt)),
    detailItem('Enfileirada em', formatDateTime(message.queuedAt)),
    detailItem('Enviada em', formatDateTime(message.sentAt)),
    detailItem('Entregue em', formatDateTime(message.deliveredAt)),
    detailItem('Lida em', formatDateTime(message.readAt)),
    detailItem('Atualizada em', formatDateTime(message.updatedAt)),
    detailItem('ID da mensagem', message.id, { wide: true, mono: true }),
    detailItem('ID do contato', message.contactId, { wide: true, mono: true }),
  );

  const bodyBlock = el(
    'div',
    { class: 'drawer-message' },
    el('p', { class: 'detail-label' }, 'Mensagem enviada'),
    el(
      'p',
      { class: `drawer-message-text ${message.body ? '' : 'is-empty'}` },
      message.body || 'Conteúdo não registrado para esta mensagem.',
    ),
  );

  mount(
    host,
    message.status === 'failed'
      ? createAlert(
          'danger',
          el(
            'p',
            {},
            el('strong', {}, 'Esta mensagem falhou. '),
            'Veja abaixo o motivo registrado e as datas de cada etapa.',
          ),
        )
      : null,
    bodyBlock,
    list,
  );
}

export function openMessageDrawer({ campaignId, messageId, onClose = () => {} }) {
  const overlayRoot = document.getElementById('overlay-root');
  if (!overlayRoot) {
    return { close: () => {} };
  }

  let closed = false;
  const controller = new AbortController();

  const body = el('div', { class: 'drawer-body' });
  const closeButton = el(
    'button',
    {
      type: 'button',
      class: 'icon-button',
      'aria-label': 'Fechar detalhes da mensagem',
    },
    icon('x', 20),
  );

  const close = () => {
    if (closed) return;
    closed = true;
    controller.abort();
    document.removeEventListener('keydown', onKeyDown);
    overlay.remove();
    document.body.classList.remove('has-overlay');
    onClose();
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      close();
    }
  };

  closeButton.addEventListener('click', close);

  const overlay = el(
    'div',
    {
      class: 'drawer-overlay',
      on: {
        click: (event) => {
          if (event.target === overlay) {
            close();
          }
        },
      },
    },
    el(
      'aside',
      {
        class: 'drawer-panel',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': 'Detalhes da mensagem',
      },
      el(
        'div',
        { class: 'drawer-head' },
        el(
          'div',
          {},
          el('p', { class: 'eyebrow eyebrow-dark' }, 'Mensagem'),
          el('h2', { class: 'drawer-title' }, 'Detalhes do envio'),
        ),
        closeButton,
      ),
      body,
    ),
  );

  overlayRoot.append(overlay);
  document.body.classList.add('has-overlay');
  document.addEventListener('keydown', onKeyDown);
  window.requestAnimationFrame(() => closeButton.focus());

  async function load() {
    mount(
      body,
      el(
        'div',
        { class: 'drawer-loading', role: 'status' },
        el('span', { class: 'spinner', 'aria-hidden': 'true' }),
        'Carregando detalhes…',
      ),
    );

    try {
      const message = await api.getMessage(campaignId, messageId, controller.signal);
      if (!closed) {
        renderDetail(body, message);
      }
    } catch (error) {
      if (closed || (error && error.name === 'AbortError')) return;
      mount(
        body,
        createAlert('danger', el('p', {}, getErrorMessage(error))),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary',
            on: { click: () => void load() },
          },
          icon('refresh', 16),
          'Tentar novamente',
        ),
      );
    }
  }

  void load();

  return { close };
}
