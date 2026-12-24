import { formatValidationError } from './contacts.js';
import { sampleValueForVariable } from './template.js';

function escapeCsvCell(value) {
  const text = String(value ?? '');
  if (/[;"\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function joinCsvRow(cells) {
  return cells.map(escapeCsvCell).join(';');
}

/** CSV modelo: cabeçalho telefone + variáveis, com uma linha de exemplo. */
export function buildTemplateCsv(variables) {
  const header = ['telefone', ...variables];
  const example = ['5511999999999', ...variables.map(sampleValueForVariable)];
  return `\uFEFF${joinCsvRow(header)}\r\n${joinCsvRow(example)}\r\n`;
}

/** CSV dos erros encontrados na prévia local (antes de enviar). */
export function buildPreviewErrorsCsv(rows, variables) {
  const header = ['linha', 'telefone', 'erro', ...variables];
  const lines = rows
    .filter((row) => row.status === 'invalid')
    .map((row) =>
      joinCsvRow([
        String(row.rowNumber),
        row.phone,
        row.errors.join(' | '),
        ...variables.map((variable) => row.variables[variable] ?? ''),
      ]),
    );

  return `\uFEFF${[joinCsvRow(header), ...lines].join('\r\n')}\r\n`;
}

/** CSV com os erros retornados pelo backend após o envio do lote. */
export function buildBackendErrorsCsv(previewRows, contacts, variables) {
  const header = ['linha', 'telefone', 'erro', ...variables];
  const lines = contacts
    .map((contact, index) => {
      if (contact.validationStatus !== 'invalid') {
        return null;
      }
      const preview = previewRows[index];
      const phone = contact.phone ?? preview?.phone ?? '';
      const error = formatValidationError(contact.validationError) || 'Inválido';
      return joinCsvRow([
        String(preview?.rowNumber ?? index + 2),
        phone,
        error,
        ...variables.map((variable) => preview?.variables[variable] ?? ''),
      ]);
    })
    .filter((line) => line !== null);

  return `\uFEFF${[joinCsvRow(header), ...lines].join('\r\n')}\r\n`;
}

export function downloadCsv(fileName, content) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
