import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SpreadsheetError,
  columnLetter,
  normalizeSheetRows,
  parseCsvText,
} from '../js/spreadsheet.js';

test('columnLetter converte índices em letras', () => {
  assert.equal(columnLetter(0), 'A');
  assert.equal(columnLetter(25), 'Z');
  assert.equal(columnLetter(26), 'AA');
});

test('parseCsvText aceita ponto e vírgula, BOM, acentos e aspas', () => {
  const csv =
    '\uFEFFtelefone;nome;pedido\r\n5511999999999;"João; Silva";12345\r\n5511888888888;Maria;67890\r\n';
  const result = parseCsvText(csv, 'clientes.csv');

  assert.equal(result.fileName, 'clientes.csv');
  assert.deepEqual(result.columns, ['telefone', 'nome', 'pedido']);
  assert.deepEqual(result.rows, [
    ['5511999999999', 'João; Silva', '12345'],
    ['5511888888888', 'Maria', '67890'],
  ]);
});

test('parseCsvText aceita vírgula como separador e campos com quebra de linha', () => {
  const csv = 'telefone,nome,pedido\n5511999999999,"João\nSilva",123\n';
  const result = parseCsvText(csv);

  assert.deepEqual(result.columns, ['telefone', 'nome', 'pedido']);
  assert.deepEqual(result.rows, [['5511999999999', 'João\nSilva', '123']]);
});

test('normalizeSheetRows ignora linhas vazias, completa cabeçalhos vazios e desduplica nomes', () => {
  const result = normalizeSheetRows(
    [
      ['telefone', '', 'Nome', 'Nome'],
      ['', '', '', ''],
      ['5511999999999', '5511888888888', 'João', 'Maria'],
      ['5511777777777', '5511666666666', 'Ana'],
    ],
    'planilha.xlsx',
  );

  assert.deepEqual(result.columns, ['telefone', 'Coluna B', 'Nome', 'Nome (2)']);
  assert.deepEqual(result.rows, [
    ['5511999999999', '5511888888888', 'João', 'Maria'],
    ['5511777777777', '5511666666666', 'Ana', ''],
  ]);
});

test('normalizeSheetRows converte números em texto sem notação científica para telefones', () => {
  const result = normalizeSheetRows(
    [
      ['telefone', 'nome', 'pedido'],
      [5511999999999, 'João', 12345],
      [5511888888888, 'Maria', 0],
    ],
    'excel.xlsx',
  );

  assert.deepEqual(result.rows[0], ['5511999999999', 'João', '12345']);
  assert.deepEqual(result.rows[1], ['5511888888888', 'Maria', '0']);
});

test('planilha vazia ou sem dados lança SpreadsheetError com mensagem clara', () => {
  assert.throws(() => parseCsvText('', 'vazia.csv'), SpreadsheetError);
  assert.throws(() => parseCsvText('telefone;nome\r\n', 'so-cabecalho.csv'), SpreadsheetError);
  assert.throws(
    () => normalizeSheetRows([['', ''], ['', '']], 'vazia.xlsx'),
    /A planilha está vazia/,
  );
});

test('CSV com aspas não fechadas informa erro', () => {
  assert.throws(() => parseCsvText('telefone;nome\n5511999999999;"João', 'quebrado.csv'), SpreadsheetError);
});
