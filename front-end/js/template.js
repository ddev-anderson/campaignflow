export const TEMPLATE_VARIABLE_PATTERN = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;

const VALID_PLACEHOLDER = /^\{\{\s*([a-zA-Z0-9_]+)\s*\}\}$/;
const ANY_BRACED_TOKEN = /\{\{[^{}]*\}\}/g;

const SAMPLE_VALUES = {
  nome: 'João',
  pedido: '12345',
  cliente: 'Maria',
  produto: 'Plano Essencial',
  cidade: 'São Paulo',
};

/**
 * Converte um rótulo digitado pelo usuário em um nome de variável aceito pelo
 * backend: minúsculas, sem acentos, apenas [a-z0-9_] e sem underscores nas pontas.
 */
export function normalizeVariableName(input) {
  return String(input ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Extrai os nomes únicos das variáveis válidas do template, na ordem em que aparecem. */
export function extractTemplateVariables(template) {
  const regex = new RegExp(TEMPLATE_VARIABLE_PATTERN.source, 'g');
  const names = [];
  const seen = new Set();

  for (const match of String(template ?? '').matchAll(regex)) {
    const name = match[1];
    if (!seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }

  return names;
}

/**
 * Lista placeholders `{{...}}` que o backend ignoraria (nome com espaço, hífen,
 * vazio etc.). `{{ nome }}` com espaços ao redor de um nome válido NÃO é malformado.
 */
export function findMalformedPlaceholders(template) {
  const tokens = String(template ?? '').match(new RegExp(ANY_BRACED_TOKEN.source, 'g')) ?? [];
  const malformed = tokens.filter((token) => !VALID_PLACEHOLDER.test(token));
  return Array.from(new Set(malformed));
}

export function hasUnclosedPlaceholder(template) {
  const withoutCompleteTokens = String(template ?? '').replace(
    new RegExp(ANY_BRACED_TOKEN.source, 'g'),
    '',
  );
  return withoutCompleteTokens.includes('{{');
}

/**
 * Divide o template em segmentos: texto, variáveis válidas e placeholders malformados.
 * @returns {Array<{type:'text', text:string} | {type:'variable', raw:string, name:string} | {type:'malformed', text:string}>}
 */
export function getTemplateSegments(template) {
  const segments = [];
  const source = String(template ?? '');
  const tokenRegex = new RegExp(ANY_BRACED_TOKEN.source, 'g');
  let lastIndex = 0;

  for (const match of source.matchAll(tokenRegex)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      segments.push({ type: 'text', text: source.slice(lastIndex, index) });
    }

    const token = match[0];
    const valid = VALID_PLACEHOLDER.exec(token);
    if (valid) {
      segments.push({ type: 'variable', raw: token, name: valid[1] });
    } else {
      segments.push({ type: 'malformed', text: token });
    }
    lastIndex = index + token.length;
  }

  if (lastIndex < source.length) {
    segments.push({ type: 'text', text: source.slice(lastIndex) });
  }

  return segments;
}

/** Renderiza o template substituindo apenas placeholders válidos por seus valores. */
export function renderTemplateText(template, values) {
  const regex = new RegExp(TEMPLATE_VARIABLE_PATTERN.source, 'g');
  return String(template ?? '').replace(regex, (_match, name) => {
    const value = values ? values[name] : '';
    return value === undefined || value === null ? '' : String(value);
  });
}

/** Insere `{{nome}}` entre as posições de seleção informadas e devolve o novo cursor. */
export function insertVariableAt(template, selectionStart, selectionEnd, variableName) {
  const source = String(template ?? '');
  const token = `{{${variableName}}}`;
  const start = Math.min(Math.max(Number(selectionStart) || 0, 0), source.length);
  const end = Math.min(Math.max(Number(selectionEnd) || start, start), source.length);
  const value = `${source.slice(0, start)}${token}${source.slice(end)}`;

  return { value, cursor: start + token.length };
}

export function sampleValueForVariable(variableName) {
  return SAMPLE_VALUES[variableName] ?? 'Exemplo';
}
