export class SpreadsheetError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SpreadsheetError';
  }
}

export function columnLetter(index) {
  let current = index;
  let letters = '';

  do {
    letters = String.fromCharCode(65 + (current % 26)) + letters;
    current = Math.floor(current / 26) - 1;
  } while (current >= 0);

  return letters;
}

function cellToString(value) {
  if (value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'string') {
    return value.replace(/\u00a0/g, ' ').trim();
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }

  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return String(value).trim();
}

/**
 * Normaliza uma matriz bruta (linhas x colunas) em cabeçalhos únicos e linhas
 * de dados com o mesmo número de colunas. A primeira linha não vazia é o cabeçalho.
 * @returns {{fileName:string, columns:string[], rows:string[][]}}
 */
export function normalizeSheetRows(rawRows, fileName = 'planilha') {
  const normalized = (Array.isArray(rawRows) ? rawRows : []).map((row) =>
    (Array.isArray(row) ? row : []).map((cell) => cellToString(cell)),
  );
  const nonEmptyRows = normalized.filter((row) => row.some((cell) => cell !== ''));

  if (nonEmptyRows.length === 0) {
    throw new SpreadsheetError(
      'A planilha está vazia. Envie um arquivo com cabeçalho e linhas de contatos.',
    );
  }

  const [headerRow, ...dataRows] = nonEmptyRows;
  if (dataRows.length === 0) {
    throw new SpreadsheetError(
      'A planilha precisa ter pelo menos uma linha de dados além do cabeçalho.',
    );
  }

  const columnCount = Math.max(headerRow.length, ...dataRows.map((row) => row.length));
  if (columnCount === 0) {
    throw new SpreadsheetError('Não foi possível identificar colunas na planilha.');
  }

  const usedNames = new Set();
  const columns = [];

  for (let index = 0; index < columnCount; index += 1) {
    const baseName = (headerRow[index] ?? '').trim() || `Coluna ${columnLetter(index)}`;
    let candidate = baseName;
    let suffix = 2;

    while (usedNames.has(candidate.toLowerCase())) {
      candidate = `${baseName} (${suffix})`;
      suffix += 1;
    }

    usedNames.add(candidate.toLowerCase());
    columns.push(candidate);
  }

  const rows = dataRows.map((row) =>
    Array.from({ length: columnCount }, (_, index) => row[index] ?? ''),
  );

  return { fileName, columns, rows };
}

function detectDelimiter(text) {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== '') ?? '';
  const candidates = [';', ',', '\t'];
  let best = ',';
  let bestCount = 0;

  for (const candidate of candidates) {
    let count = 0;
    let inQuotes = false;
    for (let index = 0; index < firstLine.length; index += 1) {
      const char = firstLine[index];
      if (char === '"') {
        if (inQuotes && firstLine[index + 1] === '"') {
          index += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (!inQuotes && char === candidate) {
        count += 1;
      }
    }

    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }

  return best;
}

/**
 * Parser de CSV próprio (sem dependências): aceita separador , ou ; (ou tab),
 * aspas duplas, quebras de linha dentro de aspas e BOM UTF-8.
 */
export function parseCsvText(text, fileName = 'planilha.csv') {
  const cleanText = String(text ?? '').replace(/^\uFEFF/, '');
  if (cleanText.trim() === '') {
    throw new SpreadsheetError('O arquivo CSV está vazio.');
  }

  const delimiter = detectDelimiter(cleanText);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let fieldStarted = false;

  for (let index = 0; index < cleanText.length; index += 1) {
    const char = cleanText[index];

    if (inQuotes) {
      if (char === '"') {
        if (cleanText[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
      fieldStarted = false;
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && cleanText[index + 1] === '\n') {
        index += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      fieldStarted = false;
    } else {
      field += char;
      fieldStarted = true;
    }
  }

  if (inQuotes) {
    throw new SpreadsheetError('O CSV possui aspas não fechadas.');
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return normalizeSheetRows(rows, fileName);
}

function readFileAsText(file) {
  if (typeof file.text === 'function') {
    return file.text();
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new SpreadsheetError('Não foi possível ler o arquivo.'));
    reader.readAsText(file, 'UTF-8');
  });
}

function readFileAsArrayBuffer(file) {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new SpreadsheetError('Não foi possível ler o arquivo.'));
      }
    };
    reader.onerror = () => reject(new SpreadsheetError('Não foi possível ler o arquivo.'));
    reader.readAsArrayBuffer(file);
  });
}

async function parseXlsxFile(file) {
  const XLSX = globalThis.XLSX;
  if (!XLSX) {
    throw new SpreadsheetError('Leitor de Excel não carregado. Recarregue a página.');
  }

  const buffer = await readFileAsArrayBuffer(file);
  let workbook;

  try {
    workbook = XLSX.read(new Uint8Array(buffer), { type: 'array', cellDates: false });
  } catch {
    throw new SpreadsheetError(
      'Não foi possível ler o arquivo Excel. Verifique se ele não está corrompido ou protegido por senha.',
    );
  }

  const firstSheetName = workbook.SheetNames?.[0];
  if (!firstSheetName) {
    throw new SpreadsheetError('O arquivo Excel não possui nenhuma planilha.');
  }

  const rawRows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheetName], {
    header: 1,
    raw: true,
    defval: '',
    blankrows: false,
  });

  return normalizeSheetRows(rawRows, file.name);
}

/** Lê a primeira aba de um arquivo .xlsx, .xls ou .csv. */
export async function parseSpreadsheetFile(file) {
  const name = String(file.name ?? '').toLowerCase();

  if (name.endsWith('.csv') || file.type === 'text/csv' || file.type === 'text/plain') {
    return parseCsvText(await readFileAsText(file), file.name);
  }

  if (
    name.endsWith('.xlsx') ||
    name.endsWith('.xls') ||
    file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    file.type === 'application/vnd.ms-excel'
  ) {
    return parseXlsxFile(file);
  }

  throw new SpreadsheetError('Formato não suportado. Envie um arquivo .xlsx, .xls ou .csv.');
}
