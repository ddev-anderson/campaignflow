export const CAMPAIGN_STATUS_FILTERS = [
  { value: 'all', label: 'Todas' },
  { value: 'draft', label: 'Rascunho' },
  { value: 'processing', label: 'Processando' },
  { value: 'completed', label: 'Concluída' },
];

export const CAMPAIGN_SORT_OPTIONS = [
  { value: 'newest', label: 'Mais recentes' },
  { value: 'oldest', label: 'Mais antigas' },
  { value: 'name-asc', label: 'Nome (A–Z)' },
  { value: 'name-desc', label: 'Nome (Z–A)' },
];

/** Normaliza texto para busca: remove acentos, caixa e espaços extras. */
export function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function countCampaignsByStatus(campaigns) {
  const counts = { all: campaigns.length, draft: 0, processing: 0, completed: 0 };
  for (const campaign of campaigns) {
    if (Object.prototype.hasOwnProperty.call(counts, campaign.status)) {
      counts[campaign.status] += 1;
    }
  }
  return counts;
}

export function filterCampaigns(campaigns, { search = '', status = 'all' } = {}) {
  const term = normalizeSearchText(search);

  return campaigns.filter((campaign) => {
    if (status !== 'all' && campaign.status !== status) {
      return false;
    }
    if (!term) {
      return true;
    }
    return normalizeSearchText(campaign.name).includes(term);
  });
}

function timeValue(iso) {
  const value = Date.parse(iso ?? '');
  return Number.isNaN(value) ? 0 : value;
}

export function sortCampaigns(campaigns, sort = 'newest') {
  const sorted = [...campaigns];

  sorted.sort((left, right) => {
    if (sort === 'oldest') {
      return timeValue(left.createdAt) - timeValue(right.createdAt);
    }
    if (sort === 'name-asc') {
      return String(left.name ?? '').localeCompare(String(right.name ?? ''), 'pt-BR', {
        sensitivity: 'base',
      });
    }
    if (sort === 'name-desc') {
      return String(right.name ?? '').localeCompare(String(left.name ?? ''), 'pt-BR', {
        sensitivity: 'base',
      });
    }
    return timeValue(right.createdAt) - timeValue(left.createdAt);
  });

  return sorted;
}

export function queryCampaigns(campaigns, { search = '', status = 'all', sort = 'newest' } = {}) {
  return sortCampaigns(filterCampaigns(campaigns, { search, status }), sort);
}

export function paginateItems(items, page = 1, pageSize = 8) {
  const size = Math.max(1, Number(pageSize) || 8);
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
  const startIndex = (safePage - 1) * size;
  const endIndex = Math.min(startIndex + size, total);
  const pageItems = items.slice(startIndex, endIndex);

  return {
    page: safePage,
    totalPages,
    total,
    items: pageItems,
    rangeStart: total === 0 ? 0 : startIndex + 1,
    rangeEnd: endIndex,
  };
}
