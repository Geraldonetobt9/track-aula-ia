/**
 * Uma visita que perdeu o cookie de sessão nasce sem UTM. A visita anterior
 * do mesmo navegador, aberta nos últimos 30 minutos, empresta utm_*, fbclid,
 * fbc e o anúncio. O id do anúncio também sai de utm_content no formato
 * "nome|id" quando o evento não trouxe ad_id.
 */

export const ATTRIBUTION_WINDOW_MS = 30 * 60 * 1000;

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;

export interface SessionAttribution {
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  fbclid: string | null;
  fbc: string | null;
  ad_id: string | null;
}

export function emptyAttribution(): SessionAttribution {
  return {
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    fbclid: null,
    fbc: null,
    ad_id: null,
  };
}

export function hasUtms(row: Partial<SessionAttribution> | null | undefined): boolean {
  if (!row) return false;
  return UTM_KEYS.some((key) => {
    const value = row[key];
    return typeof value === 'string' && value.trim() !== '';
  });
}

/** Parte depois do último "|" quando é um id numérico do Meta (nome|id). */
export function adIdFromUtmContent(utmContent: string | null | undefined): string | null {
  if (!utmContent) return null;
  const part = utmContent.split('|').pop()?.trim() ?? '';
  return /^\d{6,}$/.test(part) ? part : null;
}

function filled(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * Sessão nova sem UTM recebe a atribuição da visita doadora. Campo que a
 * sessão nova já trouxe não é sobrescrito. ad_id vazio sai de utm_content.
 */
export function inheritAttribution(
  incoming: SessionAttribution,
  donor: Partial<SessionAttribution> | null | undefined,
): SessionAttribution {
  const next: SessionAttribution = { ...incoming };
  if (!hasUtms(next) && donor && hasUtms(donor)) {
    for (const key of [...UTM_KEYS, 'fbclid', 'fbc', 'ad_id'] as const) {
      if (!filled(next[key])) next[key] = filled(donor[key]);
    }
  }
  if (!filled(next.ad_id)) next.ad_id = adIdFromUtmContent(next.utm_content);
  return next;
}

/** A doadora é a sessão com UTM mais recente, começada na janela de 30 min. */
export function pickDonorSession<T extends Partial<SessionAttribution> & { started_at?: string | null }>(
  rows: T[],
  anchorMs: number,
): T | null {
  const since = anchorMs - ATTRIBUTION_WINDOW_MS;
  const eligible = rows.filter((row) => {
    if (!hasUtms(row) || !row.started_at) return false;
    const started = new Date(row.started_at).getTime();
    return Number.isFinite(started) && started >= since && started <= anchorMs;
  });
  eligible.sort((a, b) => (a.started_at! < b.started_at! ? 1 : -1));
  return eligible[0] ?? null;
}
