import { api } from './api.js';
import { el, mount } from './dom.js';
import { icon } from './icons.js';
import { closeActiveOverlay, createBrandMark, createEmptyState } from './ui.js';
import { renderCampaignDetail } from './views/campaign-detail.js';
import { renderDashboard } from './views/dashboard.js';
import { renderNewCampaign } from './views/new-campaign.js';

let currentCleanup = null;
let currentController = null;

function parseHash() {
  const raw = window.location.hash.replace(/^#/, '') || '/';
  const pathPart = raw.split('?')[0] || '/';
  const withSlash = pathPart.startsWith('/') ? pathPart : `/${pathPart}`;
  return withSlash.replace(/\/+$/, '') || '/';
}

function decorateShell() {
  const brandHost = document.getElementById('brand-mark-host');
  if (brandHost) {
    mount(brandHost, createBrandMark());
  }

  const newIconHost = document.getElementById('new-campaign-icon');
  if (newIconHost) {
    mount(newIconHost, icon('plus', 16));
  }
}

async function updateHealthPill() {
  const pill = document.getElementById('api-health');
  const label = document.getElementById('api-health-label');
  if (!pill || !label) return;

  pill.classList.remove('is-online', 'is-offline');
  pill.classList.add('is-checking');
  label.textContent = 'Verificando API…';

  try {
    const result = await api.getHealth();
    pill.classList.remove('is-checking');
    if (result.status === 'ok') {
      pill.classList.add('is-online');
      label.textContent = 'API online';
      pill.title = 'API, PostgreSQL e Redis operacionais';
    } else {
      pill.classList.add('is-offline');
      label.textContent = 'API instável';
      pill.title = 'Alguma dependência da API está indisponível';
    }
  } catch {
    pill.classList.remove('is-checking');
    pill.classList.add('is-offline');
    label.textContent = 'API offline';
    pill.title = 'Não foi possível conectar à API em http://localhost:3000';
  }
}

function updateNav(path) {
  const isCampaigns = path === '/' || path.startsWith('/campanhas');
  document.querySelectorAll('[data-nav]').forEach((link) => {
    link.classList.toggle('is-active', isCampaigns);
    if (isCampaigns) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  });
}

function renderNotFound(container) {
  mount(
    container,
    el(
      'div',
      { class: 'page' },
      createEmptyState({
        iconName: 'search',
        title: 'Página não encontrada',
        description: 'O endereço que você abriu não existe nesta interface. Volte para o painel de campanhas.',
        action: el(
          'a',
          { class: 'btn btn-primary btn-lg', href: '#/' },
          icon('arrowLeft', 17),
          'Voltar para campanhas',
        ),
      }),
    ),
  );
}

function handleRoute() {
  if (currentCleanup) {
    try {
      currentCleanup();
    } catch {
      // Ignora erros de limpeza de uma view já desmontada.
    }
    currentCleanup = null;
  }

  if (currentController) {
    currentController.abort();
  }

  closeActiveOverlay();

  const controller = new AbortController();
  currentController = controller;

  const app = document.getElementById('app');
  if (!app) return;

  const path = parseHash();
  updateNav(path);

  if (typeof window.scrollTo === 'function') {
    window.scrollTo({ top: 0 });
  }

  if (path === '/') {
    currentCleanup = renderDashboard(app, { signal: controller.signal }) ?? null;
    return;
  }

  if (path === '/campanhas/nova') {
    currentCleanup = renderNewCampaign(app, { signal: controller.signal }) ?? null;
    return;
  }

  const match = /^\/campanhas\/([^/]+)$/.exec(path);
  if (match) {
    let id = match[1];
    try {
      id = decodeURIComponent(match[1]);
    } catch {
      // Mantém o segmento original se não for possível decodificar.
    }
    currentCleanup =
      renderCampaignDetail(app, { params: { id }, signal: controller.signal }) ?? null;
    return;
  }

  renderNotFound(app);
  currentCleanup = null;
}

function boot() {
  decorateShell();

  if (!window.location.hash) {
    window.history.replaceState(null, '', '#/');
  }

  window.addEventListener('hashchange', handleRoute);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      void updateHealthPill();
    }
  });

  handleRoute();
  void updateHealthPill();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
