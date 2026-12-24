import { api } from '../api.js';
import { createSpreadsheetImporter } from '../components/spreadsheet-importer.js';
import { el, mount } from '../dom.js';
import { formatDate, pluralize } from '../format.js';
import { icon } from '../icons.js';
import { extractTemplateVariables } from '../template.js';
import { toast } from '../toast.js';
import {
  createAlert,
  createBadge,
  createMessageBubble,
  createStepIndicator,
  createVariableChips,
  openConfirmModal,
} from '../ui.js';

const STEPS = [
  { label: 'Mensagem', clickable: false },
  { label: 'Contatos' },
  { label: 'Revisão e início' },
];

export function mountDraftCampaign({ container, campaign, metrics, onStarted }) {
  const variables = extractTemplateVariables(campaign.messageTemplate);
  let currentCampaign = campaign;
  let currentMetrics = metrics;
  let currentStep = metrics.totalContacts > 0 ? 3 : 2;

  const metaContacts = el('span', { class: 'campaign-meta-item' });
  const flowHost = el('div', { class: 'draft-flow' });

  function updateHeaderMeta() {
    const validText = pluralize(currentMetrics.validContacts, 'válido', 'válidos');
    const invalidText = pluralize(currentMetrics.invalidContacts, 'inválido', 'inválidos');
    metaContacts.textContent = `${pluralize(currentMetrics.totalContacts, 'contato cadastrado', 'contatos cadastrados')} · ${validText} · ${invalidText}`;
  }

  function goToStep(step) {
    if (step < 2 || step > 3) return;
    currentStep = step;
    renderFlow();
    if (typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function createReviewStep() {
    const valid = currentMetrics.validContacts;
    const invalid = currentMetrics.invalidContacts;
    const total = currentMetrics.totalContacts;

    const startButton = el(
      'button',
      {
        type: 'button',
        class: 'btn btn-primary btn-lg',
        disabled: valid === 0,
        on: {
          click: () => {
            openConfirmModal({
              title: 'Iniciar campanha?',
              description: `Serão criadas ${pluralize(valid, 'mensagem', 'mensagens')} e o envio acontece em segundo plano. Depois de iniciar, não é possível cancelar.`,
              confirmLabel: 'Iniciar agora',
              cancelLabel: 'Ainda não',
              onConfirm: async () => {
                const response = await api.startCampaign(currentCampaign.id);
                toast.success(
                  'Campanha iniciada',
                  `${pluralize(response.messagesCreated, 'mensagem criada', 'mensagens criadas')} · ${pluralize(response.jobsEnqueued, 'job enfileirado', 'jobs enfileirados')}.`,
                );
                onStarted(response, currentCampaign, currentMetrics);
              },
            });
          },
        },
      },
      icon('send', 18),
      'Iniciar campanha',
    );

    const reviewCard = el(
      'section',
      { class: 'form-card review-card' },
      el(
        'div',
        { class: 'importer-section-head' },
        el(
          'div',
          {},
          el('p', { class: 'eyebrow eyebrow-dark' }, 'Etapa 03'),
          el('h2', { class: 'importer-section-title' }, 'Tudo pronto para disparar?'),
        ),
        el(
          'p',
          { class: 'importer-section-subtitle' },
          'Confira o resumo antes de iniciar. A API cria uma mensagem por contato válido e processa os envios em segundo plano.',
        ),
      ),
      el(
        'div',
        { class: 'summary-grid' },
        el(
          'div',
          { class: 'summary-tile summary-valid' },
          el('span', { class: 'summary-label' }, 'Contatos válidos'),
          el('strong', { class: 'summary-value' }, String(valid)),
          el('span', { class: 'summary-hint' }, 'vão receber mensagem'),
        ),
        el(
          'div',
          { class: 'summary-tile summary-invalid' },
          el('span', { class: 'summary-label' }, 'Contatos inválidos'),
          el('strong', { class: 'summary-value' }, String(invalid)),
          el('span', { class: 'summary-hint' }, 'ficam para auditoria'),
        ),
        el(
          'div',
          { class: 'summary-tile summary-total' },
          el('span', { class: 'summary-label' }, 'Total cadastrado'),
          el('strong', { class: 'summary-value' }, String(total)),
          el('span', { class: 'summary-hint' }, 'no arquivo de contatos'),
        ),
      ),
      invalid > 0
        ? createAlert(
            'warning',
            el(
              'p',
              {},
              el('strong', {}, `${pluralize(invalid, 'contato inválido', 'contatos inválidos')} não receberão mensagens. `),
              'Eles continuam registrados no banco para auditoria.',
            ),
          )
        : null,
      valid === 0
        ? createAlert(
            'warning',
            el(
              'p',
              {},
              'Ainda não há contatos válidos. Volte para a etapa de contatos e envie uma planilha com pelo menos um telefone e as variáveis preenchidas.',
            ),
          )
        : null,
      createAlert(
        'info',
        el(
          'p',
          {},
          'Ao iniciar, a campanha passa para ',
          el('strong', {}, 'processando'),
          ' e não pode ser cancelada. Você poderá acompanhar métricas e mensagens na próxima tela.',
        ),
      ),
      el(
        'div',
        { class: 'review-actions' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost btn-lg',
            on: { click: () => goToStep(2) },
          },
          icon('plus', 17),
          'Adicionar mais contatos',
        ),
        startButton,
      ),
    );

    const previewCard = el(
      'aside',
      { class: 'preview-card', 'aria-label': 'Prévia da mensagem da campanha' },
      el(
        'div',
        { class: 'preview-head' },
        el(
          'div',
          {},
          el('p', { class: 'eyebrow eyebrow-dark' }, 'Mensagem'),
          el('h2', { class: 'preview-title' }, 'Prévia do template'),
        ),
        el('span', { class: 'preview-icon' }, icon('eye', 20)),
      ),
      createMessageBubble(currentCampaign.messageTemplate),
      createVariableChips(variables, {
        emptyLabel: 'Este template não usa variáveis.',
      }),
      el(
        'p',
        { class: 'preview-footnote' },
        'As variáveis serão substituídas pelos dados de cada contato no momento do envio.',
      ),
    );

    return el('div', { class: 'review-grid' }, reviewCard, previewCard);
  }

  function renderFlow() {
    const stepIndicator = createStepIndicator({
      steps: STEPS,
      current: currentStep,
      onSelect: (step) => goToStep(step),
    });

    let body;
    if (currentStep === 2) {
      body = el(
        'div',
        { class: 'draft-step draft-step-contacts' },
        createSpreadsheetImporter({
          campaignId: currentCampaign.id,
          requiredVariables: variables,
          existingValidContacts: currentMetrics.validContacts,
          existingTotalContacts: currentMetrics.totalContacts,
          hasExistingContacts: currentMetrics.totalContacts > 0,
          onContactsAdded: async (response) => {
            try {
              const [freshCampaign, freshMetrics] = await Promise.all([
                api.getCampaign(currentCampaign.id),
                api.getMetrics(currentCampaign.id),
              ]);
              currentCampaign = freshCampaign;
              currentMetrics = freshMetrics;
            } catch {
              currentMetrics = {
                ...currentMetrics,
                totalContacts: currentMetrics.totalContacts + response.total,
                validContacts: currentMetrics.validContacts + response.valid,
                invalidContacts: currentMetrics.invalidContacts + response.invalid,
              };
              currentCampaign = {
                ...currentCampaign,
                totalContacts: currentMetrics.totalContacts,
              };
            }
            updateHeaderMeta();
          },
          onContinue: () => goToStep(3),
        }),
      );
    } else {
      body = el('div', { class: 'draft-step draft-step-review' }, createReviewStep());
    }

    mount(flowHost, stepIndicator, body);
  }

  updateHeaderMeta();

  const page = el(
    'div',
    { class: 'page draft-campaign-page' },
    el('a', { class: 'back-link', href: '#/' }, icon('arrowLeft', 16), 'Voltar para campanhas'),
    el(
      'header',
      { class: 'campaign-head' },
      el(
        'div',
        { class: 'campaign-head-main' },
        el('p', { class: 'eyebrow eyebrow-dark' }, 'Campanha em rascunho'),
        el('h1', { class: 'page-title' }, currentCampaign.name),
        el(
          'div',
          { class: 'campaign-meta-row' },
          createBadge(currentCampaign.status, 'campaign'),
          el('span', { class: 'campaign-meta-item' }, `Criada em ${formatDate(currentCampaign.createdAt)}`),
          metaContacts,
        ),
      ),
    ),
    el(
      'section',
      { class: 'draft-message-card', 'aria-label': 'Mensagem criada' },
      el(
        'div',
        { class: 'importer-section-head' },
        el(
          'div',
          {},
          el('p', { class: 'eyebrow eyebrow-dark' }, 'Mensagem da campanha'),
          el('h2', { class: 'importer-section-title' }, 'Template e variáveis'),
        ),
        el(
          'p',
          { class: 'importer-section-subtitle' },
          'A mensagem já foi salva na criação da campanha e não pode ser editada pela API.',
        ),
      ),
      el('div', { class: 'draft-message-body' }, createMessageBubble(currentCampaign.messageTemplate)),
      createVariableChips(variables, {
        emptyLabel: 'Este template não usa variáveis.',
      }),
    ),
    flowHost,
  );

  mount(container, page);
  renderFlow();

  return () => {};
}
