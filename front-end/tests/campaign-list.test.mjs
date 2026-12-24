import test from 'node:test';
import assert from 'node:assert/strict';

import {
  countCampaignsByStatus,
  filterCampaigns,
  normalizeSearchText,
  paginateItems,
  queryCampaigns,
  sortCampaigns,
} from '../js/campaign-list.js';

const CAMPAIGNS = [
  { id: '1', name: 'Campanha Natal', status: 'completed', createdAt: '2026-12-23T18:57:39.000Z' },
  { id: '2', name: 'Entrega — pedidos da semana', status: 'processing', createdAt: '2026-12-22T10:00:00.000Z' },
  { id: '3', name: 'Campanha Sem Variáveis', status: 'draft', createdAt: '2026-12-21T09:00:00.000Z' },
  { id: '4', name: 'Aviso de entrega', status: 'completed', createdAt: '2026-12-20T08:00:00.000Z' },
  { id: '5', name: 'campanha natal', status: 'draft', createdAt: '2026-12-24T11:00:00.000Z' },
];

test('normalizeSearchText ignora acentos, caixa e espaços', () => {
  assert.equal(normalizeSearchText('  Campanha Sem Variáveis  '), 'campanha sem variaveis');
  assert.equal(normalizeSearchText('ENTREGA — PEDIDOS'), 'entrega — pedidos');
});

test('filterCampaigns busca por nome sem diferenciar acentos e caixa', () => {
  const result = filterCampaigns(CAMPAIGNS, { search: 'NATAL' });
  assert.deepEqual(
    result.map((item) => item.id),
    ['1', '5'],
  );

  const withAccent = filterCampaigns(CAMPAIGNS, { search: 'variaveis' });
  assert.deepEqual(
    withAccent.map((item) => item.id),
    ['3'],
  );
});

test('filterCampaigns filtra por status e combina com a busca', () => {
  assert.deepEqual(
    filterCampaigns(CAMPAIGNS, { status: 'draft' }).map((item) => item.id),
    ['3', '5'],
  );
  assert.deepEqual(
    filterCampaigns(CAMPAIGNS, { status: 'completed', search: 'natal' }).map((item) => item.id),
    ['1'],
  );
  assert.equal(filterCampaigns(CAMPAIGNS, { status: 'processing', search: 'natal' }).length, 0);
});

test('sortCampaigns ordena por data e por nome', () => {
  assert.deepEqual(
    sortCampaigns(CAMPAIGNS, 'newest').map((item) => item.id),
    ['5', '1', '2', '3', '4'],
  );
  assert.deepEqual(
    sortCampaigns(CAMPAIGNS, 'oldest').map((item) => item.id),
    ['4', '3', '2', '1', '5'],
  );
  const byName = sortCampaigns(CAMPAIGNS, 'name-asc').map((item) => item.name);
  assert.equal(byName[0], 'Aviso de entrega');
  assert.equal(byName.at(-1), 'Entrega — pedidos da semana');
});

test('queryCampaigns combina filtro e ordenação', () => {
  const result = queryCampaigns(CAMPAIGNS, { search: 'natal', sort: 'name-asc' });
  assert.deepEqual(
    result.map((item) => item.id),
    ['1', '5'],
  );
});

test('countCampaignsByStatus devolve totais por status', () => {
  assert.deepEqual(countCampaignsByStatus(CAMPAIGNS), {
    all: 5,
    draft: 2,
    processing: 1,
    completed: 2,
  });
  assert.deepEqual(countCampaignsByStatus([]), {
    all: 0,
    draft: 0,
    processing: 0,
    completed: 0,
  });
});

test('paginateItems pagina, limita a página ao intervalo e informa o range', () => {
  const items = Array.from({ length: 19 }, (_, index) => index + 1);

  const first = paginateItems(items, 1, 8);
  assert.equal(first.page, 1);
  assert.equal(first.totalPages, 3);
  assert.deepEqual(first.items, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(first.rangeStart, 1);
  assert.equal(first.rangeEnd, 8);

  const third = paginateItems(items, 3, 8);
  assert.deepEqual(third.items, [17, 18, 19]);
  assert.equal(third.rangeStart, 17);
  assert.equal(third.rangeEnd, 19);

  const clamped = paginateItems(items, 99, 8);
  assert.equal(clamped.page, 3);
  assert.deepEqual(clamped.items, [17, 18, 19]);

  const empty = paginateItems([], 4, 8);
  assert.equal(empty.page, 1);
  assert.equal(empty.totalPages, 1);
  assert.equal(empty.items.length, 0);
  assert.equal(empty.rangeStart, 0);
  assert.equal(empty.rangeEnd, 0);
});
