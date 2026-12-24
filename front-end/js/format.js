export const CAMPAIGN_STATUS_LABEL = {
  draft: 'Rascunho',
  processing: 'Processando',
  completed: 'Concluída',
};

export const MESSAGE_STATUS_LABEL = {
  pending: 'Pendente',
  processing: 'Processando',
  sent: 'Enviada',
  delivered: 'Entregue',
  read: 'Lida',
  failed: 'Falha',
};

export const MESSAGE_STATUS_OPTIONS = [
  'pending',
  'processing',
  'sent',
  'delivered',
  'read',
  'failed',
];

const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const dateFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

export function formatDateTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return dateTimeFormatter.format(date);
}

export function formatDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return dateFormatter.format(date);
}

const FAILURE_REASON_LABEL = {
  invalid_number: 'Número inválido (provedor)',
  invalid_payload: 'Payload inválido (provedor)',
  provider_unavailable: 'Provedor indisponível',
  provider_reported_failed: 'Falha informada pelo provedor',
  invalid_provider_response: 'Resposta inválida do provedor',
  circuit_open: 'Circuito de proteção aberto',
};

export function formatFailureReason(reason) {
  if (!reason) return '—';
  return FAILURE_REASON_LABEL[reason] ?? reason;
}

export function pluralize(count, singular, plural) {
  return `${count} ${count === 1 ? singular : plural}`;
}
