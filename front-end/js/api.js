import { API_BASE_URL } from './config.js';

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function extractMessage(payload) {
  if (!payload || typeof payload !== 'object') {
    return '';
  }

  const { message } = payload;
  if (Array.isArray(message)) {
    return message.filter((item) => typeof item === 'string').join(' · ');
  }

  return typeof message === 'string' ? message : '';
}

async function readErrorMessage(response) {
  try {
    const payload = await response.json();
    const message = extractMessage(payload);
    if (message) {
      return message;
    }
  } catch {
    // Resposta sem JSON: usa a mensagem padrão.
  }

  if (response.status === 400) return 'Os dados enviados não são válidos. Revise o formulário e tente novamente.';
  if (response.status === 404) return 'Recurso não encontrado.';
  if (response.status === 409) return 'Essa ação não está disponível no estado atual da campanha.';
  if (response.status >= 500) return 'A API encontrou um erro interno. Tente novamente em instantes.';
  return `A API respondeu com erro ${response.status}.`;
}

async function request(path, { method = 'GET', body, signal } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw error;
    }
    throw new ApiError(
      'Não foi possível conectar à API. Verifique se o backend está rodando em http://localhost:3000.',
      0,
    );
  }

  if (!response.ok) {
    throw new ApiError(await readErrorMessage(response), response.status);
  }

  try {
    return await response.json();
  } catch {
    throw new ApiError('A API retornou uma resposta inválida.', response.status);
  }
}

function buildQuery({ status, page, limit } = {}) {
  const params = new URLSearchParams();
  if (status && status !== 'all') {
    params.set('status', status);
  }
  if (page !== undefined) {
    params.set('page', String(page));
  }
  if (limit !== undefined) {
    params.set('limit', String(limit));
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

export const api = {
  listCampaigns(signal) {
    return request('/campaigns', { signal });
  },

  getCampaign(campaignId, signal) {
    return request(`/campaigns/${encodeURIComponent(campaignId)}`, { signal });
  },

  createCampaign(input, signal) {
    return request('/campaigns', { method: 'POST', body: input, signal });
  },

  addContacts(campaignId, contacts, signal) {
    return request(`/campaigns/${encodeURIComponent(campaignId)}/contacts`, {
      method: 'POST',
      body: { contacts },
      signal,
    });
  },

  startCampaign(campaignId, signal) {
    return request(`/campaigns/${encodeURIComponent(campaignId)}/start`, {
      method: 'POST',
      signal,
    });
  },

  getMetrics(campaignId, signal) {
    return request(`/campaigns/${encodeURIComponent(campaignId)}/metrics`, { signal });
  },

  listMessages(campaignId, query = {}, signal) {
    return request(
      `/campaigns/${encodeURIComponent(campaignId)}/messages${buildQuery(query)}`,
      { signal },
    );
  },

  getMessage(campaignId, messageId, signal) {
    return request(
      `/campaigns/${encodeURIComponent(campaignId)}/messages/${encodeURIComponent(messageId)}`,
      { signal },
    );
  },

  getHealth(signal) {
    return request('/health', { signal });
  },
};

export function getErrorMessage(error) {
  if (error && typeof error === 'object' && 'message' in error) {
    return String(error.message) || 'Ocorreu um erro inesperado. Tente novamente.';
  }
  return 'Ocorreu um erro inesperado. Tente novamente.';
}
