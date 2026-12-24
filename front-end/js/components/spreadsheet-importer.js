import { api, getErrorMessage } from '../api.js';
import {
  buildContactsPreview,
  formatValidationError,
  getMissingMappings,
  suggestColumnMapping,
} from '../contacts.js';
import {
  buildBackendErrorsCsv,
  buildPreviewErrorsCsv,
  buildTemplateCsv,
  downloadCsv,
} from '../csv.js';
import { el, mount } from '../dom.js';
import { pluralize } from '../format.js';
import { icon } from '../icons.js';
import { columnLetter, parseSpreadsheetFile } from '../spreadsheet.js';
import { toast } from '../toast.js';
import { createAlert, createLoadingBlock } from '../ui.js';

function naturalList(items) {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`;
}

function contactStatusBadge(status) {
  const valid = status === 'valid';
  return el(
    'span',
    { class: `badge ${valid ? 'badge-valid' : 'badge-invalid'}` },
    el('span', { class: 'badge-dot', 'aria-hidden': 'true' }),
    valid ? 'Válido' : 'Inválido',
  );
}

/**
 * Componente completo de importação de contatos: upload/drag-and-drop, leitura
 * da planilha, mapeamento de colunas, prévia local, envio para a API e resultado.
 */
export function createSpreadsheetImporter({
  campaignId,
  requiredVariables,
  existingValidContacts = 0,
  existingTotalContacts = 0,
  hasExistingContacts = false,
  onContactsAdded = () => {},
  onContinue = () => {},
}) {
  const variables = [...requiredVariables];
  const pageSize = 25;
  let priorValidContacts = Number(existingValidContacts) || 0;
  let priorTotalContacts = Number(existingTotalContacts) || 0;

  const state = {
    sheet: null,
    mapping: null,
    preview: null,
    parsing: false,
    loadingName: '',
    parseError: '',
    filter: 'all',
    search: '',
    page: 1,
    sending: false,
    sendError: '',
    response: null,
  };

  let tableHost = null;
  let paginationHost = null;

  const root = el('section', {
    class: 'importer',
    'aria-label': 'Importar contatos de planilha',
  });
  const uploadHost = el('div', { class: 'importer-upload-host' });
  const mappingHost = el('div', { class: 'importer-mapping-host' });
  const previewHost = el('div', { class: 'importer-preview-host' });
  const resultHost = el('div', { class: 'importer-result-host' });

  const fileInput = el('input', {
    type: 'file',
    class: 'sr-only',
    accept:
      '.xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel',
    tabindex: '-1',
    'aria-hidden': 'true',
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (file) {
      void handleFile(file);
    }
  });

  root.append(fileInput, uploadHost, mappingHost, previewHost, resultHost);

  function pickFile() {
    fileInput.click();
  }

  function recomputePreview() {
    if (!state.sheet || !state.mapping) {
      state.preview = null;
      return;
    }

    const missing = getMissingMappings(state.mapping, variables);
    if (missing.length > 0) {
      state.preview = null;
      return;
    }

    state.preview = buildContactsPreview(state.sheet, state.mapping, variables);
  }

  async function handleFile(file) {
    state.parsing = true;
    state.loadingName = file.name;
    state.parseError = '';
    state.sheet = null;
    state.mapping = null;
    state.preview = null;
    state.response = null;
    state.sendError = '';
    state.filter = 'all';
    state.search = '';
    state.page = 1;
    renderAll();

    try {
      const sheet = await parseSpreadsheetFile(file);
      state.sheet = sheet;
      state.mapping = suggestColumnMapping(sheet.columns, variables);
      state.parsing = false;
      recomputePreview();
      renderAll();
    } catch (error) {
      state.parsing = false;
      state.parseError = getErrorMessage(error);
      renderAll();
    }
  }

  function renderAll() {
    renderUpload();
    renderMapping();
    renderPreview();
    renderResult();
  }

  function renderUpload() {
    if (state.parsing) {
      mount(
        uploadHost,
        el(
          'div',
          { class: 'importer-loading' },
          createLoadingBlock(`Lendo “${state.loadingName}”…`),
        ),
      );
      return;
    }

    if (state.sheet) {
      const sheet = state.sheet;
      mount(
        uploadHost,
        el(
          'div',
          { class: 'file-bar' },
          el('span', { class: 'file-icon' }, icon('fileSpreadsheet', 24)),
          el(
            'div',
            { class: 'file-info' },
            el('p', { class: 'file-name' }, sheet.fileName),
            el(
              'p',
              { class: 'file-meta' },
              `${pluralize(sheet.rows.length, 'linha', 'linhas')} de dados · ${pluralize(sheet.columns.length, 'coluna', 'colunas')} detectada(s)`,
            ),
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              on: { click: pickFile },
            },
            icon('refresh', 15),
            'Trocar planilha',
          ),
        ),
      );
      return;
    }

    const dropzone = el(
      'div',
      {
        class: 'dropzone',
        role: 'button',
        tabindex: '0',
        'aria-label': 'Enviar planilha de contatos em Excel ou CSV',
        on: {
          click: pickFile,
          keydown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              pickFile();
            }
          },
          dragenter: (event) => {
            event.preventDefault();
            dropzone.classList.add('is-dragging');
          },
          dragover: (event) => {
            event.preventDefault();
            dropzone.classList.add('is-dragging');
          },
          dragleave: (event) => {
            if (!dropzone.contains(event.relatedTarget)) {
              dropzone.classList.remove('is-dragging');
            }
          },
          drop: (event) => {
            event.preventDefault();
            dropzone.classList.remove('is-dragging');
            const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
            if (file) {
              void handleFile(file);
            }
          },
        },
      },
      el('span', { class: 'dropzone-icon' }, icon('upload', 28)),
      el('h3', { class: 'dropzone-title' }, 'Arraste a planilha de contatos aqui'),
      el(
        'p',
        { class: 'dropzone-text' },
        'ou clique para escolher um arquivo ',
        el('strong', {}, '.xlsx'),
        ', ',
        el('strong', {}, '.xls'),
        ' ou ',
        el('strong', {}, '.csv'),
      ),
      el(
        'p',
        { class: 'dropzone-hint' },
        'A primeira linha deve ser o cabeçalho. Telefones, nomes e demais colunas viram variáveis da mensagem.',
      ),
    );

    const extras = el(
      'div',
      { class: 'upload-extras' },
      el(
        'button',
        {
          type: 'button',
          class: 'btn btn-ghost btn-sm',
          on: {
            click: () =>
              downloadCsv('modelo-contatos.csv', buildTemplateCsv(variables)),
          },
        },
        icon('download', 15),
        'Baixar modelo CSV',
      ),
      el(
        'span',
        { class: 'upload-examples' },
        'Exemplos: ',
        el(
          'a',
          { href: './exemplos/contatos-valido.csv', download: 'contatos-valido.csv' },
          'planilha válida',
        ),
        ' · ',
        el(
          'a',
          {
            href: './exemplos/contatos-com-problemas.csv',
            download: 'contatos-com-problemas.csv',
          },
          'planilha com problemas',
        ),
        ' · ',
        el(
          'a',
          {
            href: './exemplos/contatos-exemplo.xlsx',
            download: 'contatos-exemplo.xlsx',
          },
          'planilha Excel (12 contatos)',
        ),
      ),
    );

    mount(
      uploadHost,
      state.parseError
        ? createAlert(
            'danger',
            el(
              'p',
              {},
              el('strong', {}, 'Não foi possível ler a planilha. '),
              state.parseError,
            ),
          )
        : null,
      dropzone,
      extras,
    );
  }

  function createColumnSelect(currentValue, ariaLabel, onChange) {
    const select = el(
      'select',
      {
        class: 'select',
        'aria-label': ariaLabel,
        on: {
          change: (event) => {
            const value = event.target.value;
            onChange(value === '' ? null : Number(value));
          },
        },
      },
      el('option', { value: '' }, 'Selecione uma coluna…'),
      state.sheet.columns.map((column, index) =>
        el(
          'option',
          { value: String(index) },
          `${column} (coluna ${columnLetter(index)})`,
        ),
      ),
    );
    select.value = currentValue === null || currentValue === undefined ? '' : String(currentValue);
    return select;
  }

  function renderMapping() {
    if (!state.sheet || !state.mapping || state.response) {
      mount(mappingHost);
      return;
    }

    const mapping = state.mapping;
    const missing = getMissingMappings(mapping, variables);

    const phoneField = el(
      'label',
      { class: 'mapping-field' },
      el('span', { class: 'field-label' }, 'Coluna de telefone *'),
      createColumnSelect(mapping.phoneColumn, 'Coluna de telefone', (value) => {
        mapping.phoneColumn = value;
        recomputePreview();
        renderMapping();
        renderPreview();
      }),
    );

    const variableFields = variables.map((variable) =>
      el(
        'label',
        { class: 'mapping-field' },
        el('span', { class: 'field-label' }, 'Variável ', el('code', { class: 'chip chip-variable chip-static' }, `{{${variable}}}`)),
        createColumnSelect(
          mapping.variableColumns[variable],
          `Coluna para a variável ${variable}`,
          (value) => {
            mapping.variableColumns[variable] = value;
            recomputePreview();
            renderMapping();
            renderPreview();
          },
        ),
      ),
    );

    mount(
      mappingHost,
      el(
        'section',
        { class: 'importer-card mapping-card' },
        el(
          'div',
          { class: 'importer-section-head' },
          el(
            'div',
            {},
            el('p', { class: 'eyebrow eyebrow-dark' }, 'Mapeamento'),
            el('h3', { class: 'importer-section-title' }, 'Ligue as colunas à mensagem'),
          ),
          el(
            'p',
            { class: 'importer-section-subtitle' },
            'Associamos automaticamente colunas com nomes parecidos. Ajuste se precisar.',
          ),
        ),
        hasExistingContacts || priorTotalContacts > 0
          ? createAlert(
              'info',
              el(
                'p',
                {},
                'Esta campanha já possui contatos. Um novo envio adiciona mais contatos ao lote; telefones já válidos serão tratados como duplicados.',
              ),
            )
          : null,
        el(
          'div',
          { class: 'mapping-grid' },
          phoneField,
          variableFields,
          variables.length === 0
            ? el(
                'p',
                { class: 'mapping-no-vars' },
                'Este template não tem variáveis; basta mapear a coluna de telefone.',
              )
            : null,
        ),
        missing.length > 0
          ? createAlert(
              'warning',
              el(
                'p',
                { class: 'mapping-warning' },
                el('strong', {}, 'Falta mapear: '),
                `${naturalList(missing)}.`,
              ),
            )
          : el(
              'p',
              { class: 'mapping-ok' },
              icon('checkCircle', 16),
              'Mapeamento completo. A prévia foi gerada abaixo.',
            ),
      ),
    );
  }

  function getFilteredRows() {
    if (!state.preview) return [];
    const search = state.search.trim().toLowerCase();
    const numericSearch = search.replace(/\D/g, '');

    return state.preview.rows.filter((row) => {
      if (state.filter !== 'all' && row.status !== state.filter) {
        return false;
      }
      if (!search) {
        return true;
      }
      const phone = row.phone.toLowerCase();
      const digits = phone.replace(/\D/g, '');
      return phone.includes(search) || (numericSearch !== '' && digits.includes(numericSearch));
    });
  }

  function updateTable() {
    if (!tableHost || !paginationHost || !state.preview) return;

    const filtered = getFilteredRows();
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    state.page = Math.min(Math.max(state.page, 1), totalPages);

    const startIndex = (state.page - 1) * pageSize;
    const pageRows = filtered.slice(startIndex, startIndex + pageSize);
    const columnCount = 3 + variables.length;

    const tbody = el(
      'tbody',
      {},
      pageRows.length === 0
        ? el(
            'tr',
            {},
            el(
              'td',
              { colspan: String(columnCount) },
              el(
                'div',
                { class: 'table-empty' },
                icon('search', 18),
                'Nenhuma linha encontrada com os filtros atuais.',
              ),
            ),
          )
        : pageRows.map((row) =>
            el(
              'tr',
              { class: row.status === 'invalid' ? 'row-invalid' : 'row-valid' },
              el('td', { class: 'cell-muted' }, String(row.rowNumber)),
              el('td', { class: 'cell-phone' }, row.phone || '—'),
              variables.map((variable) =>
                el('td', {}, row.variables[variable] || '—'),
              ),
              el(
                'td',
                { class: 'cell-status' },
                contactStatusBadge(row.status),
                row.status === 'invalid'
                  ? el(
                      'ul',
                      { class: 'row-errors' },
                      row.errors.map((error) => el('li', {}, error)),
                    )
                  : null,
              ),
            ),
          ),
    );

    const table = el(
      'table',
      { class: 'data-table preview-table' },
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          el('th', { scope: 'col' }, 'Linha'),
          el('th', { scope: 'col' }, 'Telefone'),
          variables.map((variable) =>
            el(
              'th',
              { scope: 'col' },
              el('code', { class: 'th-variable' }, `{{${variable}}}`),
            ),
          ),
          el('th', { scope: 'col' }, 'Status'),
        ),
      ),
      tbody,
    );

    mount(tableHost, el('div', { class: 'table-scroll' }, table));

    const rangeStart = filtered.length === 0 ? 0 : startIndex + 1;
    const rangeEnd = Math.min(startIndex + pageRows.length, filtered.length);

    mount(
      paginationHost,
      el(
        'div',
        { class: 'pagination' },
        el(
          'p',
          { class: 'pagination-info' },
          filtered.length === 0
            ? 'Nenhuma linha para exibir'
            : `Mostrando ${rangeStart}–${rangeEnd} de ${filtered.length} ${filtered.length === 1 ? 'linha' : 'linhas'}`,
        ),
        el(
          'div',
          { class: 'pagination-actions' },
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              disabled: state.page <= 1,
              on: {
                click: () => {
                  state.page -= 1;
                  updateTable();
                },
              },
            },
            icon('chevronLeft', 16),
            'Anterior',
          ),
          el('span', { class: 'pagination-page' }, `Página ${state.page} de ${totalPages}`),
          el(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              disabled: state.page >= totalPages,
              on: {
                click: () => {
                  state.page += 1;
                  updateTable();
                },
              },
            },
            'Próxima',
            icon('chevronRight', 16),
          ),
        ),
      ),
    );
  }

  async function handleSend() {
    if (state.sending || !state.preview) return;

    const previewRows = state.preview.rows;
    state.sending = true;
    state.sendError = '';
    renderPreview();

    try {
      const response = await api.addContacts(
        campaignId,
        previewRows.map((row) => row.contact),
      );
      state.sending = false;
      priorValidContacts += response.valid;
      priorTotalContacts += response.total;
      try {
        await onContactsAdded(response);
      } catch {
        // O envio já foi concluído; uma falha ao atualizar metadados não o invalida.
      }
      state.response = { response, previewRows };
      renderAll();
      if (typeof resultHost.scrollIntoView === 'function') {
        resultHost.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    } catch (error) {
      state.sending = false;
      state.sendError = getErrorMessage(error);
      renderPreview();
      toast.error('Não foi possível enviar os contatos', state.sendError);
    }
  }

  function renderPreview() {
    tableHost = null;
    paginationHost = null;

    if (!state.sheet || !state.mapping || state.response) {
      mount(previewHost);
      return;
    }

    if (!state.preview) {
      mount(
        previewHost,
        el(
          'div',
          { class: 'importer-wait' },
          icon('info', 18),
          el('p', {}, 'Complete o mapeamento de colunas acima para gerar a prévia e liberar o envio.'),
        ),
      );
      return;
    }

    const preview = state.preview;
    const filterDefs = [
      { key: 'all', label: 'Todos', count: preview.total },
      { key: 'valid', label: 'Válidos', count: preview.valid },
      { key: 'invalid', label: 'Inválidos', count: preview.invalid },
    ];

    const summary = el(
      'div',
      { class: 'summary-grid' },
      el(
        'div',
        { class: 'summary-tile summary-total' },
        el('span', { class: 'summary-label' }, 'Total de linhas'),
        el('strong', { class: 'summary-value' }, String(preview.total)),
        el('span', { class: 'summary-hint' }, 'na planilha'),
      ),
      el(
        'div',
        { class: 'summary-tile summary-valid' },
        el('span', { class: 'summary-label' }, 'Válidos'),
        el('strong', { class: 'summary-value' }, String(preview.valid)),
        el('span', { class: 'summary-hint' }, 'vão receber mensagem'),
      ),
      el(
        'div',
        { class: 'summary-tile summary-invalid' },
        el('span', { class: 'summary-label' }, 'Inválidos'),
        el('strong', { class: 'summary-value' }, String(preview.invalid)),
        el('span', { class: 'summary-hint' }, 'ficam para auditoria'),
      ),
    );

    const toolbar = el(
      'div',
      { class: 'preview-toolbar' },
      el(
        'div',
        { class: 'preview-toolbar-actions' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost btn-sm',
            on: {
              click: () =>
                downloadCsv('modelo-contatos.csv', buildTemplateCsv(variables)),
            },
          },
          icon('download', 15),
          'Baixar modelo',
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost btn-sm',
            disabled: preview.invalid === 0,
            on: {
              click: () =>
                downloadCsv(
                  'linhas-com-erro-previa.csv',
                  buildPreviewErrorsCsv(preview.rows, variables),
                ),
            },
          },
          icon('download', 15),
          'Baixar linhas com erro',
        ),
      ),
      el(
        'p',
        { class: 'preview-toolbar-note' },
        'A prévia é uma checagem local; a API é a validação final.',
      ),
    );

    const filterRow = el(
      'div',
      { class: 'filters-row' },
      el(
        'div',
        { class: 'filter-pills', role: 'group', 'aria-label': 'Filtrar linhas da prévia' },
        filterDefs.map((filter) =>
          el(
            'button',
            {
              type: 'button',
              class: `filter-pill ${state.filter === filter.key ? 'is-active' : ''}`,
              'aria-pressed': state.filter === filter.key ? 'true' : 'false',
              on: {
                click: () => {
                  state.filter = filter.key;
                  state.page = 1;
                  renderPreview();
                },
              },
            },
            filter.label,
            el('span', { class: 'filter-count' }, String(filter.count)),
          ),
        ),
      ),
      el(
        'div',
        { class: 'search-box' },
        icon('search', 16),
        el('input', {
          type: 'search',
          class: 'search-input',
          placeholder: 'Buscar por telefone',
          'aria-label': 'Buscar por telefone na prévia',
          value: state.search,
          on: {
            input: (event) => {
              state.search = event.target.value;
              state.page = 1;
              updateTable();
            },
          },
        }),
      ),
    );

    tableHost = el('div', { class: 'preview-table-host' });
    paginationHost = el('div', { class: 'preview-pagination-host' });

    const sendPanel = el(
      'div',
      { class: 'send-panel' },
      createAlert(
        'info',
        el(
          'p',
          {},
          el('strong', {}, 'Todas as linhas serão enviadas para a API. '),
          'Contatos inválidos também são enviados, ficam registrados para auditoria e não recebem mensagens.',
        ),
      ),
      state.sendError
        ? createAlert('danger', el('p', {}, state.sendError))
        : null,
      el(
        'div',
        { class: 'send-actions' },
        el(
          'p',
          { class: 'send-summary' },
          `${pluralize(preview.valid, 'contato válido', 'contatos válidos')} e ${pluralize(preview.invalid, 'inválido', 'inválidos')} serão registrados.`,
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary btn-lg',
            disabled: state.sending,
            on: { click: () => void handleSend() },
          },
          state.sending
            ? 'Enviando contatos…'
            : [icon('send', 18), `Enviar ${pluralize(preview.total, 'contato', 'contatos')} para a API`],
        ),
      ),
    );

    mount(
      previewHost,
      el(
        'section',
        { class: 'importer-card preview-card' },
        el(
          'div',
          { class: 'importer-section-head' },
          el(
            'div',
            {},
            el('p', { class: 'eyebrow eyebrow-dark' }, 'Prévia'),
            el('h3', { class: 'importer-section-title' }, 'Revise antes de enviar'),
          ),
          el(
            'p',
            { class: 'importer-section-subtitle' },
            'Telefone inválido, duplicado ou variável faltando aparecem marcados abaixo.',
          ),
        ),
        summary,
        toolbar,
        filterRow,
        tableHost,
        paginationHost,
        sendPanel,
      ),
    );

    updateTable();
  }

  function createResultStat(label, value) {
    return el(
      'div',
      { class: 'result-stat' },
      el('span', { class: 'result-stat-label' }, label),
      el('strong', { class: 'result-stat-value' }, String(value)),
    );
  }

  function renderResult() {
    if (!state.response) {
      mount(resultHost);
      return;
    }

    const { response, previewRows } = state.response;
    const invalidItems = response.contacts
      .map((contact, index) => ({
        contact,
        previewRow: previewRows[index],
        index,
      }))
      .filter((item) => item.contact.validationStatus === 'invalid');

    const canContinue = response.valid > 0 || priorValidContacts > 0;
    const hasInvalid = response.invalid > 0;

    const invalidList = invalidItems.length
      ? el(
          'div',
          { class: 'result-invalid' },
          el(
            'p',
            { class: 'result-invalid-title' },
            `${pluralize(invalidItems.length, 'contato inválido registrado', 'contatos inválidos registrados')} para auditoria`,
          ),
          el(
            'ul',
            { class: 'invalid-contact-list' },
            invalidItems.map(({ contact, previewRow, index }) => {
              const phone = contact.phone || previewRow?.phone || 'Sem telefone';
              const friendly = formatValidationError(contact.validationError) || 'Inválido';
              return el(
                'li',
                { class: 'invalid-contact-item' },
                el(
                  'div',
                  { class: 'invalid-contact-main' },
                  el('span', { class: 'invalid-phone' }, phone),
                  el('span', { class: 'invalid-line' }, `Linha ${previewRow?.rowNumber ?? index + 2}`),
                ),
                el(
                  'div',
                  { class: 'invalid-contact-reason' },
                  el('span', {}, friendly),
                  contact.validationError
                    ? el('code', { class: 'raw-code' }, contact.validationError)
                    : null,
                ),
              );
            }),
          ),
        )
      : null;

    const actions = el(
      'div',
      { class: 'result-actions' },
      response.invalid > 0
        ? el(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost',
              on: {
                click: () =>
                  downloadCsv(
                    'erros-do-envio.csv',
                    buildBackendErrorsCsv(previewRows, response.contacts, variables),
                  ),
              },
            },
            icon('download', 16),
            'Baixar erros do envio',
          )
        : null,
      canContinue
        ? el(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary btn-lg',
              on: { click: () => onContinue() },
            },
            'Ir para revisão e início',
            icon('arrowRight', 18),
          )
        : null,
      el(
        'button',
        {
          type: 'button',
          class: 'btn btn-ghost',
          on: { click: pickFile },
        },
        icon('refresh', 16),
        canContinue ? 'Enviar outra planilha' : 'Escolher outra planilha',
      ),
    );

    mount(
      resultHost,
      el(
        'section',
        {
          class: `importer-card result-card ${hasInvalid ? 'result-card-warning' : 'result-card-success'}`,
        },
        el(
          'div',
          { class: 'result-head' },
          el(
            'span',
            { class: `result-icon ${hasInvalid ? 'is-warning' : ''}` },
            icon(hasInvalid ? 'alertTriangle' : 'checkCircle', 26),
          ),
          el(
            'div',
            {},
            el('p', { class: 'eyebrow eyebrow-dark' }, 'Contatos enviados'),
            el(
              'h3',
              { class: 'result-title' },
              hasInvalid
                ? `${pluralize(response.valid, 'válido', 'válidos')} e ${pluralize(response.invalid, 'inválido', 'inválidos')}`
                : `${pluralize(response.valid, 'contato válido adicionado', 'contatos válidos adicionados')}`,
            ),
            el(
              'p',
              { class: 'result-subtitle' },
              'Resposta da API — fonte oficial da validação.',
            ),
          ),
        ),
        el(
          'div',
          { class: 'result-stats' },
          createResultStat('Total enviado', response.total),
          createResultStat('Válidos', response.valid),
          createResultStat('Inválidos', response.invalid),
        ),
        invalidItems.length > 0
          ? createAlert(
              'warning',
              el(
                'p',
                {},
                el('strong', {}, 'Contatos inválidos não recebem mensagens. '),
                'Eles ficam salvos no banco para auditoria.',
              ),
            )
          : null,
        response.valid === 0
          ? createAlert(
              'info',
              el(
                'p',
                {},
                priorValidContacts > 0
                  ? 'Nenhum contato válido neste envio. A campanha já tem contatos válidos de envios anteriores; você pode seguir para a revisão.'
                  : 'Nenhum contato válido neste envio. Corrija a planilha e envie novamente para liberar o início da campanha.',
              ),
            )
          : null,
        invalidList,
        actions,
      ),
    );
  }

  renderAll();

  return root;
}
