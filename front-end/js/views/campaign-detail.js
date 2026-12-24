import { api, getErrorMessage } from '../api.js';
import { el, mount } from '../dom.js';
import { icon } from '../icons.js';
import { closeActiveOverlay, createErrorState, createLoadingBlock } from '../ui.js';
import { mountDraftCampaign } from './draft-campaign.js';
import { mountTrackingView } from './tracking.js';

export function renderCampaignDetail(container, { params, signal }) {
  const campaignId = params.id;
  const root = el('div', { class: 'detail-root' });
  mount(container, root);

  let unmounted = false;
  let trackingCleanup = null;
  let draftCleanup = null;

  function cleanupSubViews() {
    if (trackingCleanup) {
      trackingCleanup();
      trackingCleanup = null;
    }
    if (draftCleanup) {
      draftCleanup();
      draftCleanup = null;
    }
    closeActiveOverlay();
  }

  function handleStarted(startResponse, campaign, metrics) {
    closeActiveOverlay();
    if (trackingCleanup) {
      trackingCleanup();
      trackingCleanup = null;
    }
    if (draftCleanup) {
      draftCleanup();
      draftCleanup = null;
    }

    const optimisticCampaign = {
      ...campaign,
      status: startResponse.status,
      totalContacts: startResponse.totalContacts,
    };
    const optimisticMetrics = {
      ...metrics,
      campaignStatus: startResponse.status,
      totalContacts: startResponse.totalContacts,
      validContacts: startResponse.validContacts,
      invalidContacts: startResponse.totalContacts - startResponse.validContacts,
      messages: {
        total: startResponse.messagesCreated,
        pending: startResponse.messagesCreated,
        processing: 0,
        sent: 0,
        delivered: 0,
        read: 0,
        failed: 0,
      },
    };

    trackingCleanup = mountTrackingView({
      container: root,
      campaign: optimisticCampaign,
      metrics: optimisticMetrics,
      startResult: startResponse,
    });

    if (typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  async function load() {
    cleanupSubViews();
    mount(
      root,
      el('div', { class: 'page' }, createLoadingBlock('Carregando campanha…')),
    );

    try {
      const [campaign, metrics] = await Promise.all([
        api.getCampaign(campaignId, signal),
        api.getMetrics(campaignId, signal),
      ]);

      if (signal.aborted || unmounted) return;

      if (campaign.status === 'draft') {
        draftCleanup = mountDraftCampaign({
          container: root,
          campaign,
          metrics,
          onStarted: handleStarted,
        });
      } else {
        trackingCleanup = mountTrackingView({
          container: root,
          campaign,
          metrics,
        });
      }
    } catch (error) {
      if (signal.aborted || unmounted || (error && error.name === 'AbortError')) return;

      const notFound =
        error &&
        (error.status === 404 ||
          (error.status === 400 && /uuid/i.test(String(error.message ?? ''))));
      mount(
        root,
        el(
          'div',
          { class: 'page' },
          el('a', { class: 'back-link', href: '#/' }, icon('arrowLeft', 16), 'Voltar para campanhas'),
          createErrorState({
            title: notFound ? 'Campanha não encontrada' : 'Não foi possível carregar a campanha',
            message: notFound
              ? 'A campanha pode não existir mais ou o endereço está incorreto.'
              : getErrorMessage(error),
            onRetry: notFound ? null : () => void load(),
          }),
        ),
      );
    }
  }

  void load();

  return () => {
    unmounted = true;
    cleanupSubViews();
  };
}
