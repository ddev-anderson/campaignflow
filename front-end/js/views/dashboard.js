import { api, getErrorMessage } from '../api.js';
import {
  CAMPAIGN_SORT_OPTIONS,
  CAMPAIGN_STATUS_FILTERS,
  countCampaignsByStatus,
  paginateItems,
  queryCampaigns,
} from '../campaign-list.js';
import { el, mount } from '../dom.js';
import { formatDate, pluralize } from '../format.js';
import { icon } from '../icons.js';
import { createBadge, createEmptyState, createErrorState } from '../ui.js';

const PAGE_SIZE = 8;
const NEW_CAMPAIGN_NAME_KEY = 'campaignflow:new-campaign-name';

function createSkeletonRow() {
  return el(
    'div',
    { class: 'campaign-row campaign-row-skeleton', 'aria-hidden': 'true' },
    el(
      'span',
      { class: 'campaign-row-main' },
      el('span', { class: 'skeleton skeleton-name' }),
      el('span', { class: 'skeleton skeleton-template' }),
    ),
    el('span', { class: 'skeleton skeleton-badge' }),
    el('span', { class: 'skeleton skeleton-short' }),
    el('span', { class: 'skeleton skeleton-short' }),
    el('span', {}),
  );
}

function createListHead() {
  return el(
    'div',
    { class: 'campaign-list-head', role: 'row' },
    el('span', { role: 'columnheader' }, 'Campanha'),
    el('span', { role: 'columnheader' }, 'Status'),
    el('span', { role: 'columnheader' }, 'Contatos'),
    el('span', { role: 'columnheader' }, 'Criada em'),
    el('span', { class: 'sr-only' }, 'Abrir'),
  );
}

function createCampaignRow(campaign) {
  const contactLabel = pluralize(campaign.totalContacts ?? 0, 'contato', 'contatos');

  return el(
    'a',
    {
      class: 'campaign-row',
      href: `#/campanhas/${encodeURIComponent(campaign.id)}`,
      'aria-label': `Abrir campanha ${campaign.name}`,
    },
    el(
      'span',
      { class: 'campaign-row-main' },
      el('span', { class: 'campaign-row-name' }, campaign.name),
      el(
        'span',
        { class: 'campaign-row-template' },
        campaign.messageTemplate || 'Sem mensagem cadastrada',
      ),
    ),
    el('span', { class: 'campaign-row-status' }, createBadge(campaign.status, 'campaign')),
    el('span', { class: 'campaign-row-contacts' }, contactLabel),
    el('span', { class: 'campaign-row-date' }, formatDate(campaign.createdAt)),
    el(
      'span',
      { class: 'campaign-row-arrow', 'aria-hidden': 'true' },
      icon('arrowRight', 17),
    ),
  );
}

function storeNewCampaignName(name) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return;
  try {
    window.sessionStorage.setItem(NEW_CAMPAIGN_NAME_KEY, trimmed.slice(0, 255));
  } catch {
    // sessionStorage indisponível: a página de criação apenas abre vazia.
  }
}

export function renderDashboard(container, { signal }) {
  const state = {
    campaigns: [],
    search: '',
    status: 'all',
    sort: 'newest',
    page: 1,
    loading: true,
    error: null,
  };

  const statTotal = el('strong', { class: 'hero-stat-value' }, '—');
  const statProcessing = el('strong', { class: 'hero-stat-value' }, '—');
  const statCompleted = el('strong', { class: 'hero-stat-value' }, '—');
  const countPill = el('span', { class: 'count-pill' }, 'Carregando…');
  const listHost = el('div', { class: 'campaign-list-host' });
  const paginationHost = el('div', { class: 'list-pagination-host' });

  const heroNameInput = el('input', {
    id: 'hero-campaign-name',
    class: 'hero-input',
    type: 'text',
    maxlength: '255',
    autocomplete: 'off',
    placeholder: 'Nome da nova campanha',
    'aria-label': 'Nome da nova campanha',
  });

  const heroForm = el(
    'form',
    {
      class: 'hero-searchbar',
      novalidate: true,
      on: {
        submit: (event) => {
          event.preventDefault();
          storeNewCampaignName(heroNameInput.value);
          window.location.hash = '#/campanhas/nova';
        },
      },
    },
    heroNameInput,
    el(
      'button',
      { type: 'submit', class: 'btn btn-primary hero-cta' },
      'Nova campanha',
      icon('arrowRight', 15),
    ),
  );

  const hero = el(
    'section',
    { class: 'dashboard-hero' },
    el(
      'div',
      { class: 'hero-main' },
      el('h1', { class: 'hero-title' }, 'Campanhas em massa,', el('br'), 'sem a complexidade.'),
      el(
        'p',
        { class: 'hero-text' },
        'Crie campanhas, importe contatos de planilhas e acompanhe cada envio em tempo real. A API cuida da fila, dos retries e dos webhooks.',
      ),
      el(
        'div',
        { class: 'hero-actions' },
        heroForm,
      ),
      el(
        'div',
        { class: 'hero-side', 'aria-label': 'Resumo das campanhas' },
        el(
          'div',
          { class: 'hero-stat' },
          el('span', { class: 'hero-stat-label' }, 'Campanhas'),
          statTotal,
        ),
        el(
          'div',
          { class: 'hero-stat' },
          el('span', { class: 'hero-stat-label' }, 'Em andamento'),
          statProcessing,
        ),
        el(
          'div',
          { class: 'hero-stat' },
          el('span', { class: 'hero-stat-label' }, 'Concluídas'),
          statCompleted,
        ),
      ),
    ),
  );

  const listSearchInput = el('input', {
    id: 'campaign-search',
    class: 'search-input',
    type: 'search',
    placeholder: 'Buscar por nome…',
    'aria-label': 'Buscar campanhas por nome',
    autocomplete: 'off',
    on: {
      input: (event) => {
        state.search = event.target.value;
        state.page = 1;
        renderList();
      },
    },
  });

  const filterButtons = new Map();
  const filterCounts = new Map();

  function syncFilterButtons() {
    for (const [value, button] of filterButtons.entries()) {
      const active = value === state.status;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  const filterRow = el(
    'div',
    {
      class: 'filter-pills list-status-filters',
      role: 'group',
      'aria-label': 'Filtrar campanhas por status',
    },
    CAMPAIGN_STATUS_FILTERS.map((filter) => {
      const count = el('span', { class: 'filter-count' }, '0');
      filterCounts.set(filter.value, count);
      const button = el(
        'button',
        {
          type: 'button',
          class: `filter-pill ${filter.value === state.status ? 'is-active' : ''}`,
          'aria-pressed': filter.value === state.status ? 'true' : 'false',
          dataset: { status: filter.value },
          on: {
            click: () => {
              if (state.status === filter.value) return;
              state.status = filter.value;
              state.page = 1;
              syncFilterButtons();
              renderList();
            },
          },
        },
        filter.label,
        count,
      );
      filterButtons.set(filter.value, button);
      return button;
    }),
  );

  const sortSelect = el(
    'select',
    {
      id: 'campaign-sort',
      class: 'select sort-select',
      'aria-label': 'Ordenar campanhas',
      on: {
        change: (event) => {
          state.sort = event.target.value;
          state.page = 1;
          renderList();
        },
      },
    },
    CAMPAIGN_SORT_OPTIONS.map((option) =>
      el('option', { value: option.value }, option.label),
    ),
  );
  sortSelect.value = state.sort;

  const toolbar = el(
    'div',
    { class: 'list-toolbar' },
    el('div', { class: 'search-box' }, icon('search', 16), listSearchInput),
    filterRow,
    el(
      'div',
      { class: 'list-toolbar-end' },
      el('span', { class: 'list-toolbar-label' }, 'Ordenar'),
      sortSelect,
    ),
  );

  const section = el(
    'section',
    { class: 'campaigns-section', 'aria-label': 'Lista de campanhas' },
    el(
      'div',
      { class: 'section-head' },
      el(
        'div',
        {},
        el('p', { class: 'eyebrow eyebrow-dark' }, 'Painel'),
        el('h2', { class: 'section-title-lg' }, 'Suas campanhas'),
      ),
      countPill,
    ),
    toolbar,
    listHost,
    paginationHost,
  );

  mount(
    container,
    el('div', { class: 'page dashboard-page' }, hero, section),
  );

  function updateStats() {
    const counts = countCampaignsByStatus(state.campaigns);
    statTotal.textContent = String(counts.all);
    statProcessing.textContent = String(counts.processing);
    statCompleted.textContent = String(counts.completed);
    for (const [key, countEl] of filterCounts.entries()) {
      countEl.textContent = String(counts[key] ?? 0);
    }
  }

  function clearFilters() {
    state.search = '';
    state.status = 'all';
    state.sort = 'newest';
    state.page = 1;
    listSearchInput.value = '';
    sortSelect.value = state.sort;
    syncFilterButtons();
    renderList();
  }

  function renderPagination(paginated) {
    if (paginated.total === 0) {
      mount(paginationHost);
      return;
    }

    mount(
      paginationHost,
      el(
        'div',
        { class: 'pagination list-pagination' },
        el(
          'p',
          { class: 'pagination-info' },
          `Mostrando ${paginated.rangeStart}–${paginated.rangeEnd} de ${pluralize(
            paginated.total,
            'campanha',
            'campanhas',
          )}`,
        ),
        paginated.totalPages > 1
          ? el(
              'div',
              { class: 'pagination-actions' },
              el(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-ghost btn-sm',
                  disabled: paginated.page <= 1,
                  on: {
                    click: () => {
                      state.page = paginated.page - 1;
                      renderList();
                    },
                  },
                },
                icon('chevronLeft', 15),
                'Anterior',
              ),
              el(
                'span',
                { class: 'pagination-page' },
                `Página ${paginated.page} de ${paginated.totalPages}`,
              ),
              el(
                'button',
                {
                  type: 'button',
                  class: 'btn btn-ghost btn-sm',
                  disabled: paginated.page >= paginated.totalPages,
                  on: {
                    click: () => {
                      state.page = paginated.page + 1;
                      renderList();
                    },
                  },
                },
                'Próxima',
                icon('chevronRight', 15),
              ),
            )
          : null,
      ),
    );
  }

  function renderLoading() {
    countPill.textContent = 'Carregando…';
    mount(
      listHost,
      el(
        'div',
        { class: 'campaign-list-card', role: 'status', 'aria-label': 'Carregando campanhas' },
        createListHead(),
        createSkeletonRow(),
        createSkeletonRow(),
        createSkeletonRow(),
        createSkeletonRow(),
      ),
    );
    mount(paginationHost);
  }

  function renderList() {
    if (state.loading || state.error) return;

    updateStats();
    const filtered = queryCampaigns(state.campaigns, {
      search: state.search,
      status: state.status,
      sort: state.sort,
    });
    const paginated = paginateItems(filtered, state.page, PAGE_SIZE);
    state.page = paginated.page;

    if (state.campaigns.length === 0) {
      countPill.textContent = '0 campanhas';
      mount(
        listHost,
        createEmptyState({
          iconName: 'megaphone',
          title: 'Nenhuma campanha por aqui ainda',
          description:
            'Crie sua primeira campanha, escreva a mensagem com variáveis e importe a planilha de contatos.',
          action: el(
            'a',
            { class: 'btn btn-primary btn-lg', href: '#/campanhas/nova' },
            icon('plus', 17),
            'Criar primeira campanha',
          ),
        }),
      );
      mount(paginationHost);
      return;
    }

    countPill.textContent =
      filtered.length === state.campaigns.length
        ? pluralize(filtered.length, 'campanha', 'campanhas')
        : `${filtered.length} de ${state.campaigns.length} campanhas`;

    if (filtered.length === 0) {
      mount(
        listHost,
        el(
          'div',
          { class: 'campaign-list-card' },
          createListHead(),
          el(
            'div',
            { class: 'list-empty' },
            icon('search', 20),
            el('p', { class: 'list-empty-title' }, 'Nenhuma campanha encontrada'),
            el(
              'p',
              { class: 'list-empty-text' },
              'Tente buscar por outro nome ou ajustar o filtro de status.',
            ),
            el(
              'button',
              {
                type: 'button',
                class: 'btn btn-ghost btn-sm',
                on: { click: clearFilters },
              },
              icon('refresh', 15),
              'Limpar filtros',
            ),
          ),
        ),
      );
      mount(paginationHost);
      return;
    }

    mount(
      listHost,
      el(
        'div',
        { class: 'campaign-list-card' },
        createListHead(),
        paginated.items.map((campaign) => createCampaignRow(campaign)),
      ),
    );
    renderPagination(paginated);
  }

  async function load() {
    state.loading = true;
    state.error = null;
    renderLoading();

    try {
      const campaigns = await api.listCampaigns(signal);
      if (signal.aborted) return;
      state.campaigns = Array.isArray(campaigns) ? campaigns : [];
      state.loading = false;
      updateStats();
      renderList();
    } catch (error) {
      if (signal.aborted || (error && error.name === 'AbortError')) return;
      state.loading = false;
      state.error = getErrorMessage(error);
      countPill.textContent = 'Erro ao carregar';
      mount(
        listHost,
        createErrorState({
          title: 'Não foi possível carregar as campanhas',
          message: state.error,
          onRetry: () => void load(),
        }),
      );
      mount(paginationHost);
    }
  }

  void load();

  return () => {};
}
