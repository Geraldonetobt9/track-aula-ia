import {
  adIdFromUtmContent,
  hasUtms,
  inheritAttribution,
  pickDonorSession,
  emptyAttribution,
} from '../session-attribution';

const donor = {
  utm_source: 'facebook',
  utm_medium: 'paid',
  utm_campaign: 'edv-video',
  utm_content: 'criativo|120245519580910309',
  utm_term: 'feed',
  fbclid: 'IwAR0abc',
  fbc: 'fb.1.1711800000000.IwAR0abc',
  ad_id: '120245519580910309',
  started_at: '2026-11-29T12:00:00.000Z',
};

describe('herança de UTM entre sessões do mesmo visitante', () => {
  it('sessão nova sem UTM herda utm, fbclid, fbc e o anúncio', () => {
    const next = inheritAttribution(emptyAttribution(), donor);
    expect(next).toMatchObject({
      utm_source: 'facebook',
      utm_campaign: 'edv-video',
      utm_content: 'criativo|120245519580910309',
      fbclid: 'IwAR0abc',
      fbc: donor.fbc,
      ad_id: '120245519580910309',
    });
  });

  it('sessão que já tem UTM não é sobrescrita', () => {
    const incoming = { ...emptyAttribution(), utm_source: 'email', utm_campaign: 'news' };
    const next = inheritAttribution(incoming, donor);
    expect(next.utm_source).toBe('email');
    expect(next.utm_campaign).toBe('news');
    expect(next.fbclid).toBeNull();
  });

  it('ad_id sai da parte numérica de utm_content (nome|id)', () => {
    expect(adIdFromUtmContent('criativo|120245519580910309')).toBe('120245519580910309');
    expect(adIdFromUtmContent('só o nome')).toBeNull();
    const next = inheritAttribution(
      { ...emptyAttribution(), utm_content: 'criativo|120245519580910309' },
      null,
    );
    expect(next.ad_id).toBe('120245519580910309');
    expect(hasUtms(next)).toBe(true);
  });

  it('a doadora é a sessão com UTM mais recente, dentro de 30 min antes do clique', () => {
    const anchor = new Date('2026-11-29T12:20:00.000Z').getTime();
    const older = { ...donor, utm_campaign: 'velha', started_at: '2026-11-29T12:00:00.000Z' };
    const newer = { ...donor, utm_campaign: 'nova', started_at: '2026-11-29T12:10:00.000Z' };
    const tooOld = { ...donor, utm_campaign: 'antiga', started_at: '2026-11-29T11:40:00.000Z' };
    const after = { ...donor, utm_campaign: 'depois', started_at: '2026-11-29T12:21:00.000Z' };
    expect(pickDonorSession([older, tooOld, newer, after], anchor)?.utm_campaign).toBe('nova');
  });
});
