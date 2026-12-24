import { api, getErrorMessage } from '../api.js';
import { openMessageDrawer } from '../components/message-drawer.js';
import { el, mount } from '../dom.js';
import {
  formatDate,
  formatDateTime,
  formatFailureReason,
  MESSAGE_STATUS_LABEL,
  MESSAGE_STATUS_OPTIONS,
  pluralize,
} from '../format.js';
import { icon } from '../icons.js';
import { toast } from '../toast.js';
import { createAlert, createBadge } from '../ui.js';

const POLL_INTERVAL_MS = 2500;
const PAGE_SIZE = 10;

const METRIC_CARDS = [
  { key: 'totalContacts', source: 'root', label: 'Total de contatos', hint: 'Cadastrados na campanha', iconName: 'users', tone: 'white' },
  { key: 'invalidContacts', source: 'root', label: 'Contatos inválidos', hint: 'Para auditoria, sem envio', iconName: 'alertTriangle', tone: 'neutral' },
  { key: 'pending', source: 'messages', label: 'Pendentes', hint: 'Na fila, em retry ou adiadas', iconName: 'clock', tone: 'neutral' },
  { key: 'processing', source: 'messages', label: 'Em processamento', hint: 'Chamando o provedor agora', iconName: 'refresh', tone: 'lilac' },
  { key: 'sent', source: 'messages', label: 'Enviadas', hint: 'Aceitas pelo provedor', iconName: 'send', tone: 'lilac' },
  { key: 'delivered', source: 'messages', label: 'Entregues', hint: 'Confirmadas por webhook', iconName: 'checkCircle', tone: 'white' },
  { key: 'read', source: 'messages', label: 'Lidas', hint: 'Confirmadas por webhook', iconName: 'eye', tone: 'white' },
  { key: 'failed', source: 'messages', label: 'Falhas', hint: 'Erro definitivo ou tentativas esgotadas', iconName: 'xCircle', tone: 'rose' },
];

const FILTERS = [
  { value: 'all', label: 'Todos' },
  ...MESSAGE_STATUS_OPTIONS.map((status) => ({
    value: status,
    label: MESSAGE_STATUS_LABEL[status],
  })),
];

export function mountTrackingView({ container, campaign, metrics, startResult = null }) {
  let currentCampaign = campaign;
  let currentMetrics = metrics;
  let statusFilter = 'all';
  let page = 1;
  let closed = false;
  let pollTimer = null;
  let refreshInFlight = false;
  let messagesRequestSeq = 0;
  let drawer = null;

  const controller = new AbortController();
  const campaignId = campaign.id;

  const statusHost = el('span', { class: 'status-host' });
  const heroTitle = el('h2', { class: 'tracking-hero-title' }, 'Campanha em andamento');
  const heroText = el('p', { class: 'tracking-hero-text' }, '');
  const progressFill = el('span', { class: 'progress-fill' });
  const progressTrack = el(
    'div',
    {
      class: 'progress-track',
      role: 'progressbar',
      'aria-label': 'Progresso do disparo',
      'aria-valuemin': '0',
      'aria-valuemax': '100',
      'aria-valuenow': '0',
    },
    progressFill,
  );
  const heroPending = el('strong', { class: 'hero-mini-value' }, '0');
  const heroProcessing = el('strong', { class: 'hero-mini-value' }, '0');
  const heroProcessed = el('strong', { class: 'hero-mini-value' }, '0/0');
  const autoText = el('span', {}, 'Atualização automática a cada 2,5 s');
  const heroFooter = el(
    'div',
    { class: 'hero-footer hero-footer-light' },
    el('span', { class: 'auto-dot', 'aria-hidden': 'true' }),
    autoText,
  );

  const metricRefs = {};
  const metricsGrid = el(
    'div',
    { class: 'metrics-grid', 'aria-label': 'Métricas da campanha' },
    METRIC_CARDS.map((card) => {
      const value = el('strong', { class: 'metric-value' }, '0');
      metricRefs[card.key] = value;
      return el(
        'article',
        { class: `metric-card metric-${card.tone}` },
        el('span', { class: `metric-icon metric-icon-${card.tone}` }, icon(card.iconName, 20)),
        el(
          'div',
          { class: 'metric-body' },
          el('span', { class: 'metric-label' }, card.label),
          value,
          el('span', { class: 'metric-hint' }, card.hint),
        ),
      );
    }),
  );

  const tableHost = el('div', { class: 'messages-table-host' });
  const paginationHost = el('div', { class: 'messages-pagination-host' });

  const filterButtons = new Map();
  const filterRow = el(
    'div',
    { class: 'filter-pills filter-pills-scroll', role: 'group', 'aria-label': 'Filtrar mensagens por status' },
    FILTERS.map((filter) => {
      const button = el(
        'button',
        {
          type: 'button',
          class: `filter-pill ${filter.value === statusFilter ? 'is-active' : ''}`,
          'aria-pressed': filter.value === statusFilter ? 'true' : 'false',
          on: {
            click: () => {
              if (statusFilter === filter.value) return;
              statusFilter = filter.value;
              page = 1;
              syncFilterButtons();
              void loadMessages();
            },
          },
        },
        filter.label,
      );
      filterButtons.set(filter.value, button);
      return button;
    }),
  );

  const refreshButton = el(
    'button',
    { type: 'button', class: 'btn btn-ghost', on: { click: () => void manualRefresh() } },
    icon('refresh', 16),
    'Atualizar',
  );

  const pageEl = el(
    'div',
    { class: 'page tracking-page' },
    el('a', { class: 'back-link', href: '#/' }, icon('arrowLeft', 16), 'Voltar para campanhas'),
    el(
      'header',
      { class: 'campaign-head' },
      el(
        'div',
        { class: 'campaign-head-main' },
        el('p', { class: 'eyebrow eyebrow-dark' }, 'Acompanhamento'),
        el('h1', { class: 'page-title' }, currentCampaign.name),
        el(
          'div',
          { class: 'campaign-meta-row' },
          statusHost,
          el('span', { class: 'campaign-meta-item' }, `Criada em ${formatDate(currentCampaign.createdAt)}`),
        ),
      ),
      refreshButton,
    ),
    startResult
      ? createAlert(
          'success',
          el(
            'p',
            {},
            el('strong', {}, 'Campanha iniciada. '),
            `${pluralize(startResult.messagesCreated, 'mensagem criada', 'mensagens criadas')} e ${pluralize(startResult.jobsEnqueued, 'job enfileirado', 'jobs enfileirados')}.`,
            startResult.jobsEnqueued < startResult.messagesCreated
              ? ' Os jobs restantes serão enfileirados pelo reconciliador.'
              : '',
          ),
        )
      : null,
    el(
      'section',
      { class: 'tracking-hero', 'aria-label': 'Andamento do disparo' },
      el(
        'div',
        { class: 'tracking-hero-main' },
        el('p', { class: 'eyebrow eyebrow-light' }, 'Andamento do disparo'),
        heroTitle,
        heroText,
        progressTrack,
      ),
      el(
        'div',
        { class: 'tracking-hero-side' },
        el(
          'div',
          { class: 'hero-mini' },
          el('span', { class: 'hero-mini-label' }, 'Na fila'),
          heroPending,
        ),
        el(
          'div',
          { class: 'hero-mini' },
          el('span', { class: 'hero-mini-label' }, 'Processando'),
          heroProcessing,
        ),
        el(
          'div',
          { class: 'hero-mini' },
          el('span', { class: 'hero-mini-label' }, 'Já saíram'),
          heroProcessed,
        ),
      ),
      heroFooter,
    ),
    el(
      'section',
      { class: 'metrics-section', 'aria-label': 'Métricas' },
      metricsGrid,
    ),
    el(
      'section',
      { class: 'messages-card', 'aria-label': 'Mensagens da campanha' },
      el(
        'div',
        { class: 'messages-head' },
        el(
          'div',
          {},
          el('p', { class: 'eyebrow eyebrow-dark' }, 'Monitoramento'),
          el('h2', { class: 'section-title-lg' }, 'Mensagens'),
          el(
            'p',
            { class: 'importer-section-subtitle' },
            'Filtre por status, navegue pelas páginas e clique em uma mensagem para ver tentativas, motivo de falha e datas.',
          ),
        ),
      ),
      filterRow,
      tableHost,
      paginationHost,
    ),
  );

  function syncFilterButtons() {
    for (const [value, button] of filterButtons.entries()) {
      const active = value === statusFilter;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function applyCampaignAndMetrics(nextCampaign, nextMetrics) {
    currentCampaign = nextCampaign;
    currentMetrics = nextMetrics;

    mount(statusHost, createBadge(nextCampaign.status, 'campaign'));

    for (const card of METRIC_CARDS) {
      const value = card.source === 'root' ? nextMetrics[card.key] : nextMetrics.messages[card.key];
      metricRefs[card.key].textContent = String(value ?? 0);
    }

    const msg = nextMetrics.messages;
    const processed = msg.sent + msg.delivered + msg.read + msg.failed;
    const percent = msg.total > 0 ? Math.round((processed / msg.total) * 100) : 0;

    progressFill.style.width = `${percent}%`;
    progressTrack.setAttribute('aria-valuenow', String(percent));
    heroPending.textContent = String(msg.pending);
    heroProcessing.textContent = String(msg.processing);
    heroProcessed.textContent = `${processed}/${msg.total}`;

    if (nextCampaign.status === 'completed') {
      heroTitle.textContent = 'Disparo concluído';
      heroText.textContent =
        msg.total > 0
          ? `${processed} de ${msg.total} mensagens processadas. Avisos de entrega e leitura ainda podem chegar por webhook.`
          : 'Campanha concluída.';
      autoText.textContent = 'Campanha concluída — atualização automática pausada';
      heroFooter.classList.add('is-paused');
    } else {
      heroTitle.textContent = 'Campanha em andamento';
      heroText.textContent =
        msg.total > 0
          ? `${processed} de ${msg.total} mensagens já saíram. A tela atualiza sozinha enquanto os envios acontecem.`
          : 'Preparando as mensagens para envio…';
      autoText.textContent = 'Atualização automática a cada 2,5 s';
      heroFooter.classList.remove('is-paused');
    }
  }

  function openDrawer(messageId) {
    if (drawer) {
      drawer.close();
    }
    drawer = openMessageDrawer({
      campaignId,
      messageId,
      onClose: () => {
        drawer = null;
      },
    });
  }

  function createMessageRow(message) {
    return el(
      'tr',
      {
        class: 'message-row',
        tabindex: '0',
        'aria-label': `Ver detalhes da mensagem ${message.id}`,
        on: {
          click: () => openDrawer(message.id),
          keydown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              openDrawer(message.id);
            }
          },
        },
      },
      el(
        'td',
        {},
        el('code', { class: 'message-id', title: message.id }, `#${message.id.slice(0, 8)}`),
      ),
      el('td', {}, createBadge(message.status, 'message')),
      el('td', { class: 'cell-attempts' }, String(message.attempts)),
      el(
        'td',
        { class: 'cell-reason' },
        message.failureReason
          ? el(
              'span',
              { class: 'failure-reason', title: message.failureReason },
              formatFailureReason(message.failureReason),
            )
          : '—',
      ),
      el('td', { class: 'cell-date' }, formatDateTime(message.sentAt)),
      el('td', { class: 'cell-date' }, formatDateTime(message.updatedAt)),
      el('td', { class: 'cell-chevron', 'aria-hidden': 'true' }, icon('chevronRight', 17)),
    );
  }

  function renderMessagesTable(messages) {
    const table = el(
      'table',
      { class: 'data-table messages-table' },
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          el('th', { scope: 'col' }, 'Mensagem'),
          el('th', { scope: 'col' }, 'Status'),
          el('th', { scope: 'col' }, 'Tentativas'),
          el('th', { scope: 'col' }, 'Motivo da falha'),
          el('th', { scope: 'col' }, 'Enviada em'),
          el('th', { scope: 'col' }, 'Atualizada em'),
          el('th', { scope: 'col' }, el('span', { class: 'sr-only' }, 'Ver detalhes')),
        ),
      ),
      el(
        'tbody',
        {},
        messages.length === 0
          ? el(
              'tr',
              {},
              el(
                'td',
                { colspan: '7' },
                el(
                  'div',
                  { class: 'table-empty' },
                  icon('info', 18),
                  'Nenhuma mensagem encontrada para este filtro.',
                ),
              ),
            )
          : messages.map((message) => createMessageRow(message)),
      ),
    );

    mount(tableHost, el('div', { class: 'table-scroll' }, table));
  }

  function renderMessagesPagination(meta) {
    const totalPages = Math.max(1, meta.totalPages || 1);
    const info =
      meta.total === 0
        ? 'Nenhuma mensagem para paginar'
        : `Página ${meta.page} de ${totalPages} · ${pluralize(meta.total, 'mensagem', 'mensagens')}`;

    mount(
      paginationHost,
      el(
        'div',
        { class: 'pagination' },
        el('p', { class: 'pagination-info' }, info),
        meta.total === 0
          ? null
          : el(
              'div',
              { class: 'pagination-actions' },
              el(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-ghost btn-sm',
                  disabled: meta.page <= 1,
                  on: {
                    click: () => {
                      page = Math.max(1, page - 1);
                      void loadMessages();
                    },
                  },
                },
                icon('chevronLeft', 16),
                'Anterior',
              ),
              el(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-ghost btn-sm',
                  disabled: meta.page >= totalPages,
                  on: {
                    click: () => {
                      page += 1;
                      void loadMessages();
                    },
                  },
                },
                'Próxima',
                icon('chevronRight', 16),
              ),
            ),
      ),
    );
  }

  async function loadMessages({ silent = false } = {}) {
    const requestId = ++messagesRequestSeq;

    if (!silent) {
      mount(
        tableHost,
        el(
          'div',
          { class: 'messages-loading', role: 'status' },
          el('span', { class: 'spinner', 'aria-hidden': 'true' }),
          'Carregando mensagens…',
        ),
      );
      mount(paginationHost);
    }

    try {
      const result = await api.listMessages(
        campaignId,
        { status: statusFilter, page, limit: PAGE_SIZE },
        controller.signal,
      );
      if (closed || requestId !== messagesRequestSeq) return;
      renderMessagesTable(result.data);
      renderMessagesPagination(result.meta);
    } catch (error) {
      if (closed || requestId !== messagesRequestSeq || (error && error.name === 'AbortError')) {
        return;
      }
      if (silent) return;
      mount(
        tableHost,
        el(
          'div',
          { class: 'messages-error' },
          createAlert('danger', el('p', {}, getErrorMessage(error))),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary btn-sm',
              on: { click: () => void loadMessages() },
            },
            icon('refresh', 15),
            'Tentar novamente',
          ),
        ),
      );
      mount(paginationHost);
    }
  }

  function stopPolling() {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startPolling() {
    stopPolling();
    if (currentCampaign.status !== 'processing') return;
    pollTimer = window.setInterval(() => {
      void refreshData({ silent: true });
    }, POLL_INTERVAL_MS);
  }

  async function refreshData({ silent = true, reloadMessages = true } = {}) {
    if (closed || refreshInFlight) return false;
    refreshInFlight = true;

    try {
      const [freshCampaign, freshMetrics] = await Promise.all([
        api.getCampaign(campaignId, controller.signal),
        api.getMetrics(campaignId, controller.signal),
      ]);
      if (closed) return false;

      applyCampaignAndMetrics(freshCampaign, freshMetrics);
      if (reloadMessages) {
        void loadMessages({ silent: true });
      }
      if (freshCampaign.status !== 'processing') {
        stopPolling();
      }
      return true;
    } catch (error) {
      if (closed || (error && error.name === 'AbortError')) return false;
      if (!silent) {
        toast.error('Não foi possível atualizar a campanha', getErrorMessage(error));
      }
      return false;
    } finally {
      refreshInFlight = false;
    }
  }

  async function manualRefresh() {
    if (refreshButton.disabled) return;
    refreshButton.disabled = true;
    refreshButton.classList.add('is-loading');
    try {
      await refreshData({ silent: false, reloadMessages: false });
      if (!closed) {
        await loadMessages();
      }
    } finally {
      if (!closed) {
        refreshButton.disabled = false;
        refreshButton.classList.remove('is-loading');
      }
    }
  }

  mount(container, pageEl);
  applyCampaignAndMetrics(campaign, metrics);
  void loadMessages();
  startPolling();
  void refreshData({ silent: true, reloadMessages: false });

  return () => {
    closed = true;
    stopPolling();
    controller.abort();
    if (drawer) {
      drawer.close();
      drawer = null;
    }
  };
}
