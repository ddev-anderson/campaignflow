import { normalizeVariableName } from './template.js';

/** Mesma regra aplicada pelo backend: 10 a 15 dígitos, + opcional, sem separadores. */
export const PHONE_PATTERN = /^\+?[1-9]\d{9,14}$/;

const PHONE_SYNONYMS = [
  'phone',
  'telefone',
  'celular',
  'whatsapp',
  'numero',
  'fone',
  'tel',
  'mobile',
];

const PHONE_FRAGMENTS = ['telefone', 'celular', 'whatsapp', 'fone'];

function normalizeHeader(header) {
  return normalizeVariableName(header);
}

/** Detecta a coluna de telefone por sinônimos normalizados (telefone, celular, whatsapp...). */
export function detectPhoneColumn(columns) {
  const keys = columns.map(normalizeHeader);
  const exact = keys.findIndex((key) => PHONE_SYNONYMS.includes(key));
  if (exact >= 0) {
    return exact;
  }

  const partial = keys.findIndex((key) => PHONE_FRAGMENTS.some((fragment) => key.includes(fragment)));
  return partial >= 0 ? partial : null;
}

/** Sugere o mapeamento automático de colunas para telefone e variáveis do template. */
export function suggestColumnMapping(columns, variables) {
  const phoneColumn = detectPhoneColumn(columns);
  const variableColumns = {};

  for (const variable of variables) {
    const match = columns.findIndex(
      (column, index) => index !== phoneColumn && normalizeHeader(column) === variable,
    );
    variableColumns[variable] = match >= 0 ? match : null;
  }

  return { phoneColumn, variableColumns };
}

export function getMissingMappings(mapping, variables) {
  const missing = [];

  if (mapping.phoneColumn === null || mapping.phoneColumn === undefined) {
    missing.push('a coluna de telefone');
  }

  for (const variable of variables) {
    const column = mapping.variableColumns[variable];
    if (column === null || column === undefined) {
      missing.push(`a coluna da variável “${variable}”`);
    }
  }

  return missing;
}

/**
 * Gera a prévia de contatos replicando as regras do backend.
 * - Erros de telefone e variáveis são acumulados por linha.
 * - Duplicidade só é considerada contra telefones de linhas VÁLIDAS anteriores.
 * @param {{columns:string[], rows:string[][]}} sheet
 * @param {{phoneColumn:number|null, variableColumns:Record<string, number|null>}} mapping
 * @param {string[]} requiredVariables
 */
export function buildContactsPreview(sheet, mapping, requiredVariables) {
  const seenValidPhones = new Set();
  const rows = sheet.rows.map((cells, index) => {
    const rowNumber = index + 2;
    const errors = [];

    let phone = '';
    if (mapping.phoneColumn === null || mapping.phoneColumn === undefined) {
      errors.push('Coluna de telefone não mapeada');
    } else {
      phone = String(cells[mapping.phoneColumn] ?? '').trim();
      if (phone === '') {
        errors.push('Telefone ausente');
      } else if (!PHONE_PATTERN.test(phone)) {
        errors.push('Formato inválido');
      }
    }

    const phoneIsValid = phone !== '' && PHONE_PATTERN.test(phone);
    const normalizedPhone = phoneIsValid ? phone.replace(/^\+/, '') : '';

    if (phoneIsValid && seenValidPhones.has(normalizedPhone)) {
      errors.push('Duplicado na planilha');
    }

    const variables = {};
    const missingVariables = [];

    for (const variable of requiredVariables) {
      const column = mapping.variableColumns[variable];
      if (column === null || column === undefined) {
        missingVariables.push(variable);
        variables[variable] = '';
        continue;
      }

      const value = String(cells[column] ?? '').trim();
      variables[variable] = value;
      if (value === '') {
        missingVariables.push(variable);
      }
    }

    if (missingVariables.length > 0) {
      errors.push(`Faltou: ${missingVariables.join(', ')}`);
    }

    const valid = errors.length === 0;
    if (valid) {
      seenValidPhones.add(normalizedPhone);
    }

    return {
      rowNumber,
      phone,
      variables,
      status: valid ? 'valid' : 'invalid',
      errors,
      contact: { phone, variables },
    };
  });

  const valid = rows.filter((row) => row.status === 'valid').length;

  return {
    rows,
    total: rows.length,
    valid,
    invalid: rows.length - valid,
  };
}

/** Traduz os códigos de validationError do backend para texto amigável em pt-BR. */
export function formatValidationError(rawError) {
  if (!rawError) {
    return '';
  }

  return String(rawError)
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      if (part === 'missing_phone') return 'Telefone ausente';
      if (part === 'invalid_phone_format') return 'Formato inválido';
      if (part === 'duplicate_phone') return 'Duplicado na campanha';
      if (part === 'invalid_variables') return 'Variáveis inválidas';
      if (part.startsWith('missing_variables:')) {
        return `Faltou: ${part
          .slice('missing_variables:'.length)
          .split(',')
          .map((name) => name.trim())
          .join(', ')}`;
      }
      if (part.startsWith('invalid_variable_values:')) {
        return `Valor inválido: ${part
          .slice('invalid_variable_values:'.length)
          .split(',')
          .map((name) => name.trim())
          .join(', ')}`;
      }
      return part;
    })
    .join(' · ');
}
