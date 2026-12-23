import { ContactValidationStatus } from '../campaign.enums';
import { ContactInput, validateContactInput } from '../contact-validator';

const REQUIRED = ['nome', 'pedido'];

function validate(
  input: ContactInput,
  requiredVariables: readonly string[] = REQUIRED,
  existingValidPhones: Iterable<string> = [],
) {
  return validateContactInput(input, requiredVariables, new Set(existingValidPhones));
}

describe('validateContactInput', () => {
  it('accepts a valid contact and stores the normalized phone', () => {
    const result = validate({
      phone: '5511999999999',
      variables: { nome: 'João', pedido: '12345' },
    });

    expect(result).toEqual({
      phone: '5511999999999',
      variables: { nome: 'João', pedido: '12345' },
      validationStatus: ContactValidationStatus.VALID,
      validationError: null,
    });
  });

  it('removes a leading plus sign from valid phones', () => {
    const result = validate({
      phone: ' +5511999999999 ',
      variables: { nome: 'João', pedido: 12345 },
    });

    expect(result.validationStatus).toBe(ContactValidationStatus.VALID);
    expect(result.phone).toBe('5511999999999');
  });

  it('accepts numbers ending in 0000 (the provider classifies them as a permanent failure)', () => {
    const result = validate({
      phone: '551199990000',
      variables: { nome: 'João', pedido: '1' },
    });

    expect(result.validationStatus).toBe(ContactValidationStatus.VALID);
    expect(result.phone).toBe('551199990000');
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['empty string', ''],
    ['blank string', '   '],
  ])('marks %s phone as missing_phone', (_label, phone) => {
    const result = validate({ phone, variables: { nome: 'João', pedido: '1' } });

    expect(result.phone).toBeNull();
    expect(result.validationStatus).toBe(ContactValidationStatus.INVALID);
    expect(result.validationError).toBe('missing_phone');
  });

  it.each([
    '12345',
    '5511999999999999',
    '551199999999a',
    '011999999999',
    '+5511999999999999',
    '55 11 99999-9999',
  ])('rejects invalid phone format %p', (phone) => {
    const result = validate({ phone, variables: { nome: 'João', pedido: '1' } });

    expect(result.validationStatus).toBe(ContactValidationStatus.INVALID);
    expect(result.validationError).toBe('invalid_phone_format');
    expect(result.phone).toBe(phone.slice(0, 32));
  });

  it('rejects non-string phones and keeps a sanitized value for audit', () => {
    const result = validate({ phone: 5511999999999, variables: { nome: 'João', pedido: '1' } });

    expect(result.validationStatus).toBe(ContactValidationStatus.INVALID);
    expect(result.validationError).toBe('invalid_phone_format');
    expect(result.phone).toBe('5511999999999');
  });

  it('truncates very long invalid phones for audit storage', () => {
    const result = validate({
      phone: 'x'.repeat(100),
      variables: { nome: 'João', pedido: '1' },
    });

    expect(result.phone).toHaveLength(32);
  });

  it('marks a contact whose normalized phone already exists as duplicate_phone', () => {
    const result = validate(
      { phone: '+5511999999999', variables: { nome: 'João', pedido: '1' } },
      REQUIRED,
      ['5511999999999'],
    );

    expect(result.validationStatus).toBe(ContactValidationStatus.INVALID);
    expect(result.validationError).toBe('duplicate_phone');
    expect(result.phone).toBe('5511999999999');
  });

  it('lists all missing variables in template order', () => {
    const result = validate({ phone: '5511999999999', variables: {} });

    expect(result.validationStatus).toBe(ContactValidationStatus.INVALID);
    expect(result.validationError).toBe('missing_variables: nome, pedido');
  });

  it('treats blank strings and null as missing variables', () => {
    const result = validate({
      phone: '5511999999999',
      variables: { nome: '   ', pedido: null },
    });

    expect(result.validationError).toBe('missing_variables: nome, pedido');
  });

  it('distinguishes missing variables from invalid variable values', () => {
    const result = validate({
      phone: '5511999999999',
      variables: { nome: 'João', pedido: { id: 1 } },
    });

    expect(result.validationStatus).toBe(ContactValidationStatus.INVALID);
    expect(result.validationError).toBe('invalid_variable_values: pedido');
  });

  it('reports missing and invalid variables together', () => {
    const result = validate({
      phone: '5511999999999',
      variables: { pedido: true },
    });

    expect(result.validationError).toBe('missing_variables: nome; invalid_variable_values: pedido');
  });

  it.each([
    ['a string', 'nome=João'],
    ['an array', ['João']],
    ['a number', 10],
  ])('rejects variables supplied as %s', (_label, variables) => {
    const result = validate({ phone: '5511999999999', variables });

    expect(result.variables).toEqual({});
    expect(result.validationStatus).toBe(ContactValidationStatus.INVALID);
    expect(result.validationError).toBe('invalid_variables');
  });

  it('accepts contacts without variables when the template has no placeholders', () => {
    const result = validate({ phone: '5511999999999' }, []);

    expect(result.validationStatus).toBe(ContactValidationStatus.VALID);
    expect(result.variables).toEqual({});
    expect(result.validationError).toBeNull();
  });

  it('combines multiple validation problems in a single error string', () => {
    const result = validate({ phone: '123', variables: { nome: 'João' } }, REQUIRED, ['123']);

    expect(result.validationError).toBe('invalid_phone_format; missing_variables: pedido');
  });

  it('reports an invalid phone and missing variables together', () => {
    const result = validate({ phone: 'abc', variables: {} });

    expect(result.validationError).toBe('invalid_phone_format; missing_variables: nome, pedido');
  });
});
