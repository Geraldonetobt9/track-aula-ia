import { AdSpendSyncService } from '../ad-spend-sync.service';

/**
 * O sync por anúncio apaga e regrava o período. A linha nova tem de levar o
 * funil e continuar com campaign_id/ad_set_id/ad_id nulos: a tela de campanhas
 * soma gasto por campaign_id, e preencher esse id dobraria o gasto.
 */
describe('AdSpendSyncService.refreshForWorkspace', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('grava o funil na reescrita e não preenche os ids internos', async () => {
    const inserts: Record<string, unknown>[] = [];
    const deletes: Array<{ table: string; nots: string[] }> = [];

    const from = (table: string) => {
      const state = { op: 'select' as 'select' | 'delete', nots: [] as string[] };
      const builder: any = {
        select: () => builder,
        eq: () => builder,
        is: () => builder,
        gte: () => builder,
        lte: () => builder,
        order: () => builder,
        limit: () => builder,
        not: (col: string) => {
          state.nots.push(col);
          return builder;
        },
        delete: () => {
          state.op = 'delete';
          return builder;
        },
        insert: (rows: Record<string, unknown>[]) => {
          inserts.push(...rows);
          return Promise.resolve({ error: null });
        },
        then: (resolve: (value: unknown) => void) => {
          if (state.op === 'delete') {
            deletes.push({ table, nots: state.nots });
            resolve({ error: null });
            return;
          }
          if (table === 'facebook_connections') {
            resolve({
              data: [
                {
                  id: 'conn-1',
                  user_id: 'user-1',
                  workspace_id: 'ws-1',
                  access_token: 'tok',
                  ad_account_id: 'act_1',
                },
              ],
              error: null,
            });
            return;
          }
          resolve({ data: [], error: null });
        },
      };
      return builder;
    };

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('fields=currency')) {
        return { json: async () => ({ currency: 'BRL' }) } as Response;
      }
      if (url.includes('/insights?')) {
        return {
          json: async () => ({
            data: [
              {
                ad_id: 'ad-9',
                ad_name: 'Criativo',
                campaign_id: 'camp-fb',
                campaign_name: 'Campanha',
                adset_id: 'set-fb',
                date_start: '2026-11-25',
                spend: '10.5',
                impressions: '100',
                clicks: '20',
                cpc: '0.5',
                cpm: '5',
                ctr: '1.2',
                actions: [
                  { action_type: 'link_click', value: '12' },
                  { action_type: 'landing_page_view', value: '9' },
                  { action_type: 'offsite_conversion.fb_pixel_initiate_checkout', value: '2' },
                  { action_type: 'initiate_checkout', value: '4' },
                  { action_type: 'purchase', value: '1' },
                ],
                action_values: [{ action_type: 'purchase', value: '40' }],
              },
              { campaign_id: 'camp-fb', date_start: '2026-11-25', spend: '99' },
            ],
          }),
        } as Response;
      }
      throw new Error(`fetch inesperado: ${url}`);
    }) as typeof fetch;

    const service = new AdSpendSyncService(
      { getClient: () => ({ from }) } as any,
      { decryptIfNeeded: (value: string) => value } as any,
    );

    const names = await service.refreshForWorkspace('user-1', 'ws-1', '2026-11-25', '2026-11-25');

    expect(names).toEqual([
      { facebookAdId: 'ad-9', name: 'Criativo', campaignName: 'Campanha' },
    ]);
    expect(deletes.map((d) => d.table)).toEqual(['daily_ad_spend', 'daily_ad_spend']);
    expect(deletes.every((d) => d.nots.includes('facebook_ad_id'))).toBe(true);
    expect(inserts).toEqual([
      expect.objectContaining({
        user_id: 'user-1',
        workspace_id: 'ws-1',
        facebook_connection_id: 'conn-1',
        campaign_id: null,
        ad_set_id: null,
        ad_id: null,
        facebook_campaign_id: 'camp-fb',
        facebook_adset_id: 'set-fb',
        facebook_ad_id: 'ad-9',
        date: '2026-11-25',
        spend: 10.5,
        impressions: 100,
        clicks: 20,
        conversions: 1,
        purchase_value: 40,
        link_clicks: 12,
        landing_page_views: 9,
        initiate_checkouts: 4,
      }),
    ]);
  });
});
