import { ContactValidationStatus } from './campaign.enums';

/**
 * Formato aceito: 10 a 15 dígitos (padrão próximo ao E.164), iniciando por
 * dígito diferente de zero, com "+" opcional. Separadores não são aceitos.
 */
export const PHONE_PATTERN = /^\+?[1-9]\d{9,14}$/;

const PHONE_AUDIT_MAX_LENGTH = 32;

export interface ContactInput {
  phone?: unknown;
  variables?: unknown;
}

export interface ContactValidationResult {
  phone: string | null;
  variables: Record<string, unknown>;
  validationStatus: ContactValidationStatus;
  validationError: string | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toAuditPhone(raw: unknown): string | null {
  let text: string;

  if (typeof raw === 'string') {
    text = raw.trim();
  } else {
    try {
      text = typeof raw === 'object' && raw !== null ? JSON.stringify(raw) : String(raw);
    } catch {
      text = String(raw);
    }
  }

  const normalized = (text ?? '').trim();
  return normalized.length > 0 ? normalized.slice(0, PHONE_AUDIT_MAX_LENGTH) : null;
}

/**
 * Valida um contato isoladamente. Não lança exceção: problemas são refletidos
 * em validationStatus/validationError para que o registro permaneça no banco
 * para auditoria e os demais contatos do lote continuem sendo processados.
 *
 * @param existingValidPhones telefones (normalizados, sem "+") já aceitos na campanha.
 *        O chamador deve adicionar o telefone retornado quando o contato for válido.
 */
export function validateContactInput(
  input: ContactInput,
  requiredVariables: readonly string[],
  existingValidPhones: ReadonlySet<string>,
): ContactValidationResult {
  const errors: string[] = [];

  let phone: string | null = null;
  let normalizedPhone: string | null = null;

  const rawPhone = input.phone;
  if (
    rawPhone === undefined ||
    rawPhone === null ||
    (typeof rawPhone === 'string' && rawPhone.trim() === '')
  ) {
    errors.push('missing_phone');
  } else if (typeof rawPhone !== 'string') {
    errors.push('invalid_phone_format');
    phone = toAuditPhone(rawPhone);
  } else {
    const trimmed = rawPhone.trim();
    if (PHONE_PATTERN.test(trimmed)) {
      normalizedPhone = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
      phone = normalizedPhone;
    } else {
      errors.push('invalid_phone_format');
      phone = toAuditPhone(trimmed);
    }
  }

  if (normalizedPhone !== null && existingValidPhones.has(normalizedPhone)) {
    errors.push('duplicate_phone');
  }

  let variables: Record<string, unknown> = {};
  let variablesIsObject = true;

  const rawVariables = input.variables;
  if (rawVariables === undefined || rawVariables === null) {
    variables = {};
  } else if (isPlainRecord(rawVariables)) {
    variables = rawVariables;
  } else {
    variablesIsObject = false;
    errors.push('invalid_variables');
  }

  if (variablesIsObject) {
    const missing: string[] = [];
    const invalid: string[] = [];

    for (const name of new Set(requiredVariables)) {
      if (!Object.prototype.hasOwnProperty.call(variables, name)) {
        missing.push(name);
        continue;
      }

      const value = variables[name];
      if (
        value === undefined ||
        value === null ||
        (typeof value === 'string' && value.trim() === '')
      ) {
        missing.push(name);
      } else if (typeof value === 'string') {
        // valor textual válido
      } else if (typeof value === 'number' && Number.isFinite(value)) {
        // valor numérico válido
      } else {
        invalid.push(name);
      }
    }

    if (missing.length > 0) {
      errors.push(`missing_variables: ${missing.join(', ')}`);
    }
    if (invalid.length > 0) {
      errors.push(`invalid_variable_values: ${invalid.join(', ')}`);
    }
  }

  const valid = errors.length === 0;

  return {
    phone,
    variables,
    validationStatus: valid ? ContactValidationStatus.VALID : ContactValidationStatus.INVALID,
    validationError: valid ? null : errors.join('; '),
  };
}
