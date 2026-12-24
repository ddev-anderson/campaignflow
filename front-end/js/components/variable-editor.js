import { el, mount } from '../dom.js';
import { icon } from '../icons.js';
import {
  extractTemplateVariables,
  findMalformedPlaceholders,
  hasUnclosedPlaceholder,
  insertVariableAt,
  normalizeVariableName,
  sampleValueForVariable,
} from '../template.js';
import { createMessageBubble } from '../ui.js';

/**
 * Editor de template com inserção visual de variáveis no cursor e pré-visualização.
 * Retorna `{ editor, preview, getTemplate, destroy }` para o formulário da página.
 */
export function createVariableEditor({ initialTemplate = '', onChange = () => {} } = {}) {
  const state = {
    template: initialTemplate,
    sampleValues: {},
    popoverOpen: false,
  };

  let selection = { start: initialTemplate.length, end: initialTemplate.length };
  let pendingCursor = null;
  let renderedVariablesKey = '';

  const charCount = el('span', { class: 'char-count', 'aria-hidden': 'true' });
  const textarea = el('textarea', {
    id: 'message-template',
    name: 'messageTemplate',
    class: 'textarea template-textarea',
    rows: '5',
    maxlength: '4096',
    placeholder: 'Ex.: Olá {{nome}}, seu pedido {{pedido}} saiu para entrega.',
    'aria-describedby': 'template-help',
  });
  textarea.value = initialTemplate;

  const trigger = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-primary btn-sm',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      'aria-controls': 'variable-popover',
    },
    icon('plus', 16),
    'Inserir variável',
  );

  const nameInput = el('input', {
    id: 'variable-name-input',
    class: 'input',
    type: 'text',
    autocomplete: 'off',
    placeholder: 'Ex.: nome, pedido, cidade',
    'aria-label': 'Nome da variável',
  });
  const normalizedPreview = el('code', { class: 'chip chip-variable' }, '{{…}}');
  const popoverError = el('p', { class: 'field-error', hidden: true, role: 'alert' });
  const cancelButton = el('button', { type: 'button', class: 'btn btn-ghost btn-sm' }, 'Cancelar');
  const submitButton = el(
    'button',
    {
      type: 'button',
      class: 'btn btn-primary btn-sm',
      on: { click: () => insertVariable(nameInput.value) },
    },
    icon('plus', 15),
    'Inserir no texto',
  );

  const popoverForm = el(
    'div',
    { class: 'variable-popover-form' },
    el('label', { class: 'field-label', for: 'variable-name-input' }, 'Nome da variável'),
    nameInput,
    el('p', { class: 'variable-popover-preview' }, 'O texto receberá: ', normalizedPreview),
    popoverError,
    el('div', { class: 'variable-popover-actions' }, cancelButton, submitButton),
  );

  const popover = el(
    'div',
    {
      id: 'variable-popover',
      class: 'variable-popover',
      role: 'dialog',
      'aria-label': 'Inserir variável no template',
      hidden: true,
    },
    popoverForm,
  );

  const toolbar = el(
    'div',
    { class: 'editor-toolbar' },
    el('div', { class: 'editor-toolbar-main' }, trigger, popover),
    el(
      'span',
      { class: 'editor-toolbar-hint' },
      icon('info', 14),
      'A variável entra na posição do cursor.',
    ),
  );

  const chipsHost = el('div', { class: 'editor-chips' });
  const warningsHost = el('div', { class: 'editor-warnings' });

  const editor = el(
    'div',
    { class: 'variable-editor' },
    el(
      'div',
      { class: 'field' },
      el('div', { class: 'field-head' }, el('label', { class: 'field-label', for: 'message-template' }, 'Mensagem *'), charCount),
      el(
        'p',
        { class: 'field-hint', id: 'template-help' },
        'Digite o texto e insira variáveis pelo botão ou digitando no formato ',
        el('code', {}, '{{nome}}'),
        '. O nome da variável é normalizado automaticamente.',
      ),
      textarea,
    ),
    toolbar,
    chipsHost,
    warningsHost,
  );

  const bubbleHost = el('div', { class: 'preview-bubble-host' });
  const sampleGrid = el('div', { class: 'sample-grid' });
  const sampleSection = el(
    'div',
    { class: 'sample-section' },
    el('p', { class: 'sample-title' }, 'Valores de exemplo'),
    el(
      'p',
      { class: 'sample-hint' },
      'Edite os valores abaixo para ver como a mensagem fica antes de subir a planilha.',
    ),
    sampleGrid,
  );

  const preview = el(
    'aside',
    { class: 'preview-card', 'aria-label': 'Pré-visualização da mensagem' },
    el(
      'div',
      { class: 'preview-head' },
      el(
        'div',
        {},
        el('p', { class: 'eyebrow eyebrow-dark' }, 'Pré-visualização'),
        el('h2', { class: 'preview-title' }, 'Como o cliente vai receber'),
      ),
      el('span', { class: 'preview-icon' }, icon('eye', 20)),
    ),
    bubbleHost,
    sampleSection,
    el(
      'p',
      { class: 'preview-footnote' },
      'Na hora do envio, as variáveis serão substituídas pelos dados de cada contato da planilha.',
    ),
  );

  function closePopover(returnFocus = true) {
    state.popoverOpen = false;
    popover.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    popoverError.hidden = true;
    if (returnFocus) {
      textarea.focus();
    }
  }

  function openPopover() {
    selection = {
      start: textarea.selectionStart ?? state.template.length,
      end: textarea.selectionEnd ?? state.template.length,
    };
    state.popoverOpen = true;
    popover.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    nameInput.value = '';
    popoverError.hidden = true;
    updateNormalizedPreview();
    window.requestAnimationFrame(() => nameInput.focus());
  }

  function updateNormalizedPreview() {
    const normalized = normalizeVariableName(nameInput.value);
    normalizedPreview.textContent = normalized ? `{{${normalized}}}` : '{{…}}';
    if (normalized) {
      popoverError.hidden = true;
    }
  }

  function insertVariable(rawName) {
    const normalized = normalizeVariableName(rawName);
    if (!normalized) {
      popoverError.textContent = 'Informe um nome com letras ou números. Ex.: nome, pedido.';
      popoverError.hidden = false;
      nameInput.focus();
      return false;
    }

    if (state.sampleValues[normalized] === undefined) {
      state.sampleValues[normalized] = sampleValueForVariable(normalized);
    }

    const result = insertVariableAt(
      state.template,
      selection.start,
      selection.end,
      normalized,
    );
    state.template = result.value;
    textarea.value = result.value;
    selection = { start: result.cursor, end: result.cursor };
    pendingCursor = result.cursor;
    onChange(state.template);
    closePopover(false);
    update();

    window.requestAnimationFrame(() => {
      if (pendingCursor === null) return;
      textarea.focus();
      textarea.setSelectionRange(pendingCursor, pendingCursor);
      selection = { start: pendingCursor, end: pendingCursor };
      pendingCursor = null;
    });

    return true;
  }

  function updatePreviewOnly() {
    mount(bubbleHost, createMessageBubble(state.template, state.sampleValues));
  }

  function renderChips(variables) {
    if (variables.length === 0) {
      mount(
        chipsHost,
        el(
          'p',
          { class: 'variables-empty' },
          'Nenhuma variável no template ainda. Use o botão “Inserir variável” para adicionar.',
        ),
      );
      return;
    }

    mount(
      chipsHost,
      el(
        'div',
        { class: 'chips-row' },
        el('span', { class: 'chips-label' }, 'Variáveis obrigatórias na planilha:'),
        el(
          'div',
          { class: 'chip-list' },
          variables.map((variable) =>
            el(
              'button',
              {
                type: 'button',
                class: 'chip chip-variable chip-button',
                title: `Inserir {{${variable}}} na posição do cursor`,
                on: {
                  mousedown: (event) => event.preventDefault(),
                  click: () => insertVariable(variable),
                },
              },
              `{{${variable}}}`,
            ),
          ),
        ),
      ),
    );
  }

  function renderWarnings() {
    const malformed = findMalformedPlaceholders(state.template);
    const unclosed = hasUnclosedPlaceholder(state.template);

    if (malformed.length === 0 && !unclosed) {
      mount(warningsHost);
      return;
    }

    const content = [];
    if (malformed.length > 0) {
      content.push(
        el(
          'p',
          {},
          'Placeholder(s) inválido(s) — o backend ignora e deixa o texto literal: ',
          malformed.map((token, index) => [
            index > 0 ? ' ' : '',
            el('code', { class: 'inline-code inline-code-warning' }, token),
          ]),
        ),
      );
    }
    if (unclosed) {
      content.push(el('p', {}, 'Há um “{{” sem fechamento “}}”. Complete ou remova o trecho.'));
    }

    mount(
      warningsHost,
      el(
        'div',
        { class: 'editor-warning', role: 'status' },
        icon('alertTriangle', 17),
        el('div', { class: 'editor-warning-body' }, content),
      ),
    );
  }

  function renderSampleInputs(variables) {
    if (variables.length === 0) {
      sampleGrid.replaceChildren();
      return;
    }

    mount(
      sampleGrid,
      variables.map((variable) =>
        el(
          'label',
          { class: 'sample-field' },
          el('span', { class: 'sample-field-label' }, `{{${variable}}}`),
          el('input', {
            type: 'text',
            class: 'input input-sm',
            value: state.sampleValues[variable] ?? '',
            'aria-label': `Valor de exemplo para ${variable}`,
            on: {
              input: (event) => {
                state.sampleValues[variable] = event.target.value;
                updatePreviewOnly();
              },
            },
          }),
        ),
      ),
    );
  }

  function update() {
    const variables = extractTemplateVariables(state.template);
    for (const variable of variables) {
      if (state.sampleValues[variable] === undefined) {
        state.sampleValues[variable] = sampleValueForVariable(variable);
      }
    }

    charCount.textContent = `${state.template.length}/4096`;
    renderChips(variables);
    renderWarnings();

    const key = variables.join('|');
    if (key !== renderedVariablesKey) {
      renderedVariablesKey = key;
      renderSampleInputs(variables);
    }
    sampleSection.hidden = variables.length === 0;
    updatePreviewOnly();
  }

  function captureSelection() {
    selection = {
      start: textarea.selectionStart ?? state.template.length,
      end: textarea.selectionEnd ?? state.template.length,
    };
  }

  textarea.addEventListener('input', () => {
    state.template = textarea.value;
    captureSelection();
    onChange(state.template);
    update();
  });
  textarea.addEventListener('select', captureSelection);
  textarea.addEventListener('keyup', captureSelection);
  textarea.addEventListener('click', captureSelection);

  trigger.addEventListener('click', () => {
    if (state.popoverOpen) {
      closePopover();
    } else {
      openPopover();
    }
  });

  nameInput.addEventListener('input', updateNormalizedPreview);

  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      insertVariable(nameInput.value);
    }
  });

  cancelButton.addEventListener('click', () => closePopover());

  popover.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      closePopover();
    }
  });

  function handleOutsideClick(event) {
    if (
      state.popoverOpen &&
      !popover.contains(event.target) &&
      event.target !== trigger &&
      !trigger.contains(event.target)
    ) {
      closePopover(false);
    }
  }

  document.addEventListener('mousedown', handleOutsideClick);

  update();

  return {
    editor,
    preview,
    getTemplate: () => state.template,
    setTemplate(value) {
      state.template = String(value ?? '');
      textarea.value = state.template;
      selection = { start: state.template.length, end: state.template.length };
      onChange(state.template);
      update();
    },
    destroy() {
      document.removeEventListener('mousedown', handleOutsideClick);
    },
  };
}
