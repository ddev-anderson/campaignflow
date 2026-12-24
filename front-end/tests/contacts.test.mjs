import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PHONE_PATTERN,
  buildContactsPreview,
  detectPhoneColumn,
  formatValidationError,
  getMissingMappings,
  suggestColumnMapping,
} from '../js/contacts.js';

const sheet = (columns, rows) => ({ fileName: 'contatos.csv', columns, rows });

test('PHONE_PATTERN espelha a regra do backend', () => {
  assert.equal(PHONE_PATTERN.test('5511999999999'), true);
  assert.equal(PHONE_PATTERN.test('+5511999999999'), true);
  assert.equal(PHONE_PATTERN.test('12345'), false);
  assert.equal(PHONE_PATTERN.test('(11) 99999-9999'), false);
  assert.equal(PHONE_PATTERN.test('011999999999'), false);
  assert.equal(PHONE_PATTERN.test('5511999999999999'), false);
});

test('detectPhoneColumn encontra sinônimos e cabeçalhos com acento', () => {
  assert.equal(detectPhoneColumn(['Nome', 'Telefone', 'Pedido']), 1);
  assert.equal(detectPhoneColumn(['WhatsApp', 'Nome']), 0);
  assert.equal(detectPhoneColumn(['Número do celular', 'Nome']), 0);
  assert.equal(detectPhoneColumn(['Nome', 'Pedido']), null);
});

test('suggestColumnMapping faz correspondência automática por nome normalizado', () => {
  const mapping = suggestColumnMapping(
    ['Telefone', 'Nome do Cliente', 'Pedido', 'Cidade'],
    ['nome_do_cliente', 'pedido'],
  );
  assert.deepEqual(mapping, {
    phoneColumn: 0,
    variableColumns: { nome_do_cliente: 1, pedido: 2 },
  });
});

test('suggestColumnMapping ignora a coluna de telefone ao casar variável e deixa pendências como null', () => {
  const mapping = suggestColumnMapping(['telefone', 'nome'], ['telefone', 'pedido']);
  assert.deepEqual(mapping, {
    phoneColumn: 0,
    variableColumns: { telefone: null, pedido: null },
  });
  assert.deepEqual(getMissingMappings(mapping, ['telefone', 'pedido']), [
    'a coluna da variável “telefone”',
    'a coluna da variável “pedido”',
  ]);
});

test('buildContactsPreview classifica válidos, ausentes, inválidos, duplicados e variáveis faltando', () => {
  const data = sheet(
    ['telefone', 'nome', 'pedido'],
    [
      ['5511999999999', 'João', '123'],
      ['+5511999999999', 'João duplicado', '456'],
      ['123', 'Ana', '789'],
      ['', 'Sem fone', '1'],
      ['5511888888888', 'Maria', ''],
      ['5511777777777', 'Pedro', '321'],
    ],
  );
  const mapping = {
    phoneColumn: 0,
    variableColumns: { nome: 1, pedido: 2 },
  };
  const preview = buildContactsPreview(data, mapping, ['nome', 'pedido']);

  assert.equal(preview.total, 6);
  assert.equal(preview.valid, 2);
  assert.equal(preview.invalid, 4);
  assert.deepEqual(preview.rows.map((row) => row.errors), [
    [],
    ['Duplicado na planilha'],
    ['Formato inválido'],
    ['Telefone ausente'],
    ['Faltou: pedido'],
    [],
  ]);
  assert.deepEqual(preview.rows[0].contact, {
    phone: '5511999999999',
    variables: { nome: 'João', pedido: '123' },
  });
  assert.equal(preview.rows[0].rowNumber, 2);
  assert.equal(preview.rows[5].rowNumber, 7);
});

test('linha inválida não reserva o telefone para duplicidade', () => {
  const data = sheet(
    ['telefone', 'nome', 'pedido'],
    [
      ['5511999999999', 'João', ''],
      ['5511999999999', 'João', '123'],
      ['5511999999999', 'João', '456'],
    ],
  );
  const preview = buildContactsPreview(
    data,
    { phoneColumn: 0, variableColumns: { nome: 1, pedido: 2 } },
    ['nome', 'pedido'],
  );

  assert.equal(preview.rows[0].status, 'invalid');
  assert.deepEqual(preview.rows[0].errors, ['Faltou: pedido']);
  assert.equal(preview.rows[1].status, 'valid');
  assert.deepEqual(preview.rows[2].errors, ['Duplicado na planilha']);
});

test('formatValidationError traduz os códigos do backend', () => {
  assert.equal(formatValidationError('missing_phone'), 'Telefone ausente');
  assert.equal(formatValidationError('invalid_phone_format'), 'Formato inválido');
  assert.equal(formatValidationError('duplicate_phone'), 'Duplicado na campanha');
  assert.equal(formatValidationError('missing_variables: nome, pedido'), 'Faltou: nome, pedido');
  assert.equal(
    formatValidationError('invalid_phone_format; missing_variables: pedido'),
    'Formato inválido · Faltou: pedido',
  );
  assert.equal(formatValidationError(null), '');
});
