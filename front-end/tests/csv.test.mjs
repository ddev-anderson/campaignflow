import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildBackendErrorsCsv,
  buildPreviewErrorsCsv,
  buildTemplateCsv,
} from '../js/csv.js';

test('buildTemplateCsv gera cabeçalho com telefone e variáveis, com exemplo', () => {
  const csv = buildTemplateCsv(['nome', 'pedido']);
  assert.equal(
    csv,
    '\uFEFFtelefone;nome;pedido\r\n5511999999999;João;12345\r\n',
  );
});

test('buildTemplateCsv funciona sem variáveis', () => {
  const csv = buildTemplateCsv([]);
  assert.equal(csv, '\uFEFFtelefone\r\n5511999999999\r\n');
});

test('buildPreviewErrorsCsv exporta apenas linhas inválidas com os erros locais', () => {
  const variables = ['nome', 'pedido'];
  const rows = [
    {
      rowNumber: 2,
      phone: '5511999990101',
      status: 'valid',
      errors: [],
      variables: { nome: 'João', pedido: '1001' },
    },
    {
      rowNumber: 3,
      phone: '12345',
      status: 'invalid',
      errors: ['Formato inválido', 'Faltou: pedido'],
      variables: { nome: 'Ana', pedido: '' },
    },
  ];

  const csv = buildPreviewErrorsCsv(rows, variables);
  assert.equal(
    csv,
    '\uFEFFlinha;telefone;erro;nome;pedido\r\n' +
      '3;12345;Formato inválido | Faltou: pedido;Ana;\r\n',
  );
});

test('buildBackendErrorsCsv traduz o erro da API e escapa aspas e ponto e vírgula', () => {
  const variables = ['nome', 'pedido'];
  const previewRows = [
    {
      rowNumber: 2,
      phone: '5511999990101',
      status: 'valid',
      errors: [],
      variables: { nome: 'João', pedido: '1001' },
    },
    {
      rowNumber: 4,
      phone: '5511999990104',
      status: 'invalid',
      errors: ['Faltou: pedido'],
      variables: { nome: 'Pedro "P"; Souza', pedido: '' },
    },
  ];
  const contacts = [
    { phone: '5511999990101', validationStatus: 'valid', validationError: null },
    {
      phone: '5511999990104',
      validationStatus: 'invalid',
      validationError: 'missing_variables: pedido',
    },
  ];

  const csv = buildBackendErrorsCsv(previewRows, contacts, variables);
  assert.equal(
    csv,
    '\uFEFFlinha;telefone;erro;nome;pedido\r\n' +
      '4;5511999990104;Faltou: pedido;"Pedro ""P""; Souza";\r\n',
  );
});
