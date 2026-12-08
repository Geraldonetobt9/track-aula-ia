/**
 * Funil do anúncio (cliques no link, visualizações da página de destino e
 * Iniciar finalização) a partir do campo `actions` dos insights da Meta.
 *
 * Mesma extração de `insights.service`: `link_click`, `landing_page_view` e o
 * maior valor entre os tipos de Iniciar finalização (não a soma).
 *
 * O sync por anúncio (ad-spend-sync.service) gravava só gasto, impressões,
 * cliques e conversões. Cada reescrita do período trocava as linhas que
 * tinham o funil por linhas com link_clicks, landing_page_views e
 * initiate_checkouts no default 0.
 */

type Action = { action_type?: string; value?: string | number };

const INITIATE_CHECKOUT_TYPES = [
  'offsite_conversion.fb_pixel_initiate_checkout',
  'onsite_web_initiate_checkout',
  'onsite_web_app_initiate_checkout',
  'omni_initiated_checkout',
  'initiate_checkout',
];

function actionValue(actions: Action[] | undefined, type: string): number {
  if (!Array.isArray(actions)) return 0;
  const hit = actions.find((a) => a?.action_type === type);
  if (!hit) return 0;
  const parsed = parseInt(String(hit.value ?? '0'), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** A Meta repete o Iniciar finalização em vários tipos. Vale o maior, não a soma. */
export function extractInitiateCheckouts(actions: Action[] | undefined): number {
  if (!Array.isArray(actions)) return 0;
  let max = 0;
  for (const action of actions) {
    if (action?.action_type && INITIATE_CHECKOUT_TYPES.includes(action.action_type)) {
      const parsed = parseInt(String(action.value ?? '0'), 10);
      const v = Number.isFinite(parsed) ? parsed : 0;
      if (v > max) max = v;
    }
  }
  return max;
}

export function extractFunnel(actions: Action[] | undefined): {
  link_clicks: number;
  landing_page_views: number;
  initiate_checkouts: number;
} {
  return {
    link_clicks: actionValue(actions, 'link_click'),
    landing_page_views: actionValue(actions, 'landing_page_view'),
    initiate_checkouts: extractInitiateCheckouts(actions),
  };
}
