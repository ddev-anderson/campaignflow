import { api, getErrorMessage } from '../api.js';
import { createVariableEditor } from '../components/variable-editor.js';
import { el, mount } from '../dom.js';
import { icon } from '../icons.js';
import { toast } from '../toast.js';
import { createAlert, createStepIndicator } from '../ui.js';

const STEPS = [
  { label: 'Mensagem' },
  { label: 'Contatos' },
  { label: 'Revisão e início' },
];

const NEW_CAMPAIGN_NAME_KEY = 'campaignflow:new-campaign-name';

function takePrefilledName() {
  try {
    const value = window.sessionStorage.getItem(NEW_CAMPAIGN_NAME_KEY) ?? '';
    window.sessionStorage.removeItem(NEW_CAMPAIGN_NAME_KEY);
    return value.trim().slice(0, 255);
  } catch {
    return '';
  }
}

export function renderNewCampaign(container, { signal }) {
  const editor = createVariableEditor();

  const nameInput = el('input', {
    id: 'campaign-name',
    name: 'name',
    class: 'input input-lg',
    type: 'text',
    maxlength: '255',
    autocomplete: 'off',
    placeholder: 'Ex.: Campanha de entrega',
    'aria-describedby': 'campaign-name-hint campaign-name-error',
  });
  nameInput.value = takePrefilledName();
  const nameError = el('p', {
    id: 'campaign-name-error',
    class: 'field-error',
    role: 'alert',
    hidden: true,
  });
  const formErrorHost = el('div', { class: 'form-error-host' });

  const submitButton = el(
    'button',
    { type: 'submit', class: 'btn btn-primary btn-lg' },
    'Criar campanha e continuar',
    icon('arrowRight', 18),
  );

  function clearErrors() {
    nameError.hidden = true;
    nameInput.removeAttribute('aria-invalid');
    mount(formErrorHost);
  }

  function setSubmitting(submitting) {
    submitButton.disabled = submitting;
    mount(
      submitButton,
      submitting ? 'Criando campanha…' : ['Criar campanha e continuar', icon('arrowRight', 18)],
    );
  }

  nameInput.addEventListener('input', () => {
    if (!nameError.hidden) {
      nameError.hidden = true;
      nameInput.removeAttribute('aria-invalid');
    }
  });

  const form = el(
    'form',
    { id: 'new-campaign-form', class: 'form-card new-campaign-form', novalidate: true },
    el(
      'div',
      { class: 'importer-section-head' },
      el(
        'div',
        {},
        el('p', { class: 'eyebrow eyebrow-dark' }, 'Etapa 01'),
        el('h2', { class: 'importer-section-title' }, 'Dados da campanha'),
      ),
      el(
        'p',
        { class: 'importer-section-subtitle' },
        'Dê um nome e escreva a mensagem que cada contato vai receber.',
      ),
    ),
    el(
      'div',
      { class: 'field' },
      el('label', { class: 'field-label', for: 'campaign-name' }, 'Nome da campanha *'),
      nameInput,
      el(
        'p',
        { class: 'field-hint', id: 'campaign-name-hint' },
        'Use um nome fácil de reconhecer no painel. Ex.: “Entrega — pedidos da semana”.',
      ),
      nameError,
    ),
    editor.editor,
    formErrorHost,
    el(
      'div',
      { class: 'form-actions' },
      el('a', { class: 'btn btn-ghost btn-lg', href: '#/' }, icon('arrowLeft', 17), 'Cancelar'),
      submitButton,
    ),
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors();

    const name = nameInput.value.trim();
    const template = editor.getTemplate().trim();
    let hasError = false;

    if (!name) {
      nameError.textContent = 'Dê um nome para a campanha.';
      nameError.hidden = false;
      nameInput.setAttribute('aria-invalid', 'true');
      hasError = true;
    }

    if (!template) {
      mount(
        formErrorHost,
        createAlert(
          'danger',
          el('p', {}, 'Escreva a mensagem da campanha antes de continuar.'),
        ),
      );
      hasError = true;
    }

    if (hasError) {
      if (!name) {
        nameInput.focus();
      } else {
        document.getElementById('message-template')?.focus();
      }
      return;
    }

    setSubmitting(true);
    try {
      const campaign = await api.createCampaign(
        { name, messageTemplate: template },
        signal,
      );
      if (signal.aborted) return;
      toast.success(
        'Campanha criada',
        'Agora importe a planilha de contatos para continuar.',
      );
      window.location.hash = `#/campanhas/${encodeURIComponent(campaign.id)}`;
    } catch (error) {
      if (signal.aborted || (error && error.name === 'AbortError')) return;
      const message = getErrorMessage(error);
      mount(formErrorHost, createAlert('danger', el('p', {}, message)));
      toast.error('Não foi possível criar a campanha', message);
      setSubmitting(false);
    }
  });

  const page = el(
    'div',
    { class: 'page new-campaign-page' },
    el('a', { class: 'back-link', href: '#/' }, icon('arrowLeft', 16), 'Voltar para campanhas'),
    el(
      'header',
      { class: 'page-head' },
      el(
        'div',
        {},
        el('p', { class: 'eyebrow eyebrow-dark' }, 'Nova campanha'),
        el('h1', { class: 'page-title' }, 'Monte uma mensagem que cada cliente recebe pelo nome.'),
        el(
          'p',
          { class: 'page-subtitle' },
          'Escreva o template, insira variáveis como {{nome}} e {{pedido}} e veja a pré-visualização antes de seguir para a planilha.',
        ),
      ),
      createStepIndicator({ steps: STEPS, current: 1 }),
    ),
    el('div', { class: 'new-campaign-grid' }, form, editor.preview),
  );

  mount(container, page);

  return () => {
    editor.destroy();
  };
}
