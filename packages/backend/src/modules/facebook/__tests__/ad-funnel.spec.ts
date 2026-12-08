import { extractFunnel, extractInitiateCheckouts } from '../ad-funnel';

describe('extractFunnel', () => {
  it('lê cliques no link, visualizações da página e IC das actions', () => {
    const actions = [
      { action_type: 'link_click', value: '12' },
      { action_type: 'landing_page_view', value: '9' },
      { action_type: 'offsite_conversion.fb_pixel_initiate_checkout', value: '3' },
      { action_type: 'omni_initiated_checkout', value: '3' },
      { action_type: 'post_engagement', value: '40' },
    ];
    expect(extractFunnel(actions)).toEqual({
      link_clicks: 12,
      landing_page_views: 9,
      initiate_checkouts: 3,
    });
  });

  it('não soma os tipos repetidos de IC, vale o maior', () => {
    expect(
      extractInitiateCheckouts([
        { action_type: 'offsite_conversion.fb_pixel_initiate_checkout', value: '2' },
        { action_type: 'initiate_checkout', value: '5' },
        { action_type: 'onsite_web_initiate_checkout', value: '4' },
        { action_type: 'onsite_web_app_initiate_checkout', value: '1' },
        { action_type: 'omni_initiated_checkout', value: '4' },
      ]),
    ).toBe(5);
  });

  it('zera quando a Meta não manda actions', () => {
    expect(extractFunnel(undefined)).toEqual({
      link_clicks: 0,
      landing_page_views: 0,
      initiate_checkouts: 0,
    });
    expect(extractFunnel([])).toEqual({
      link_clicks: 0,
      landing_page_views: 0,
      initiate_checkouts: 0,
    });
  });

  it('ignora valor inválido', () => {
    expect(extractFunnel([{ action_type: 'link_click', value: 'abc' }]).link_clicks).toBe(0);
    expect(
      extractInitiateCheckouts([
        { action_type: 'initiate_checkout', value: 'abc' },
        { action_type: 'omni_initiated_checkout', value: '2' },
      ]),
    ).toBe(2);
  });
});
