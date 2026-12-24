import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractTemplateVariables,
  findMalformedPlaceholders,
  getTemplateSegments,
  hasUnclosedPlaceholder,
  insertVariableAt,
  normalizeVariableName,
  renderTemplateText,
} from '../js/template.js';

test('normalizeVariableName remove acentos, espaços e símbolos', () => {
  assert.equal(normalizeVariableName('Nome do Cliente'), 'nome_do_cliente');
  assert.equal(normalizeVariableName('  Nº do Pedido! '), 'n_do_pedido');
  assert.equal(normalizeVariableName('Ação—cidade'), 'acao_cidade');
  assert.equal(normalizeVariableName('já_existe'), 'ja_existe');
  assert.equal(normalizeVariableName('!!!'), '');
});

test('extractTemplateVariables devolve variáveis únicas na ordem de aparição', () => {
  const template = 'Olá {{nome}}, pedido {{ pedido }} saiu. Até, {{nome}}! {{ nome_valido }}';
  assert.deepEqual(extractTemplateVariables(template), ['nome', 'pedido', 'nome_valido']);
  assert.deepEqual(extractTemplateVariables('Sem variáveis.'), []);
});

test('findMalformedPlaceholders ignora placeholders válidos e aponta os inválidos', () => {
  const template = '{{ nome }} {{nome_invalido}} {{ nome inválido }} {{}} {{nome-com-hifen}}';
  assert.deepEqual(findMalformedPlaceholders(template), [
    '{{ nome inválido }}',
    '{{}}',
    '{{nome-com-hifen}}',
  ]);
  assert.deepEqual(findMalformedPlaceholders('Olá {{ nome }}!'), []);
});

test('hasUnclosedPlaceholder detecta chaves abertas sem fechamento', () => {
  assert.equal(hasUnclosedPlaceholder('Olá {{nome}}'), false);
  assert.equal(hasUnclosedPlaceholder('Olá {{nome'), true);
  assert.equal(hasUnclosedPlaceholder('Olá {{ nome inválido }}'), false);
});

test('getTemplateSegments divide texto, variáveis e malformados', () => {
  const segments = getTemplateSegments('Oi {{nome}}, {{ nome inválido }}!');
  assert.deepEqual(segments, [
    { type: 'text', text: 'Oi ' },
    { type: 'variable', raw: '{{nome}}', name: 'nome' },
    { type: 'text', text: ', ' },
    { type: 'malformed', text: '{{ nome inválido }}' },
    { type: 'text', text: '!' },
  ]);
});

test('renderTemplateText substitui apenas variáveis válidas', () => {
  const template = 'Oi {{nome}}, pedido {{ pedido }} {{ nome inválido }}';
  assert.equal(renderTemplateText(template, { nome: 'João', pedido: '123' }), 'Oi João, pedido 123 {{ nome inválido }}');
});

test('insertVariableAt insere no cursor e devolve a nova posição', () => {
  const result = insertVariableAt('Olá , tudo bem?', 4, 4, 'nome');
  assert.equal(result.value, 'Olá {{nome}}, tudo bem?');
  assert.equal(result.cursor, 4 + '{{nome}}'.length);

  const replaced = insertVariableAt('Olá NOME, tudo bem?', 4, 8, 'cliente');
  assert.equal(replaced.value, 'Olá {{cliente}}, tudo bem?');
});
