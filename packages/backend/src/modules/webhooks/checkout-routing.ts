/**
 * Duas integrações podem ter o mesmo token (a Hotmart tem um hottok por conta
 * e manda webhooks filtrados por produto para a mesma URL). A integração cuja
 * lista contém o id do produto leva a venda. Lista vazia é o coringa: recebe
 * o que ninguém listou. Uma integração só continua valendo para tudo.
 */

export interface RoutableIntegration {
  id: string;
  user_id: string;
  workspace_id: string;
  use_commission_value?: boolean;
  webhook_secret?: string | null;
  product_ids?: string[] | null;
  created_at?: string | null;
}

export interface RouteDecision<T> {
  match: T | null;
  /** Mais de uma integração servia. Ficou a mais antiga, e vale avisar. */
  ambiguous: boolean;
}

export function productKeys(...values: Array<string | number | null | undefined>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (value == null) continue;
    const key = String(value).trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

function listedIds(integration: RoutableIntegration): string[] {
  return (integration.product_ids ?? []).map((id) => String(id).trim()).filter(Boolean);
}

function oldest<T extends RoutableIntegration>(rows: T[]): T {
  return [...rows].sort((a, b) => {
    const at = a.created_at ?? '';
    const bt = b.created_at ?? '';
    if (at !== bt) return at < bt ? -1 : 1;
    return a.id < b.id ? -1 : 1;
  })[0];
}

export function pickIntegrationByProduct<T extends RoutableIntegration>(
  integrations: T[],
  keys: string[],
): RouteDecision<T> {
  if (integrations.length === 0) return { match: null, ambiguous: false };
  if (integrations.length === 1) return { match: integrations[0], ambiguous: false };

  const wanted = new Set(keys);
  const specific = integrations.filter((row) => listedIds(row).some((id) => wanted.has(id)));
  if (specific.length === 1) return { match: specific[0], ambiguous: false };
  if (specific.length > 1) return { match: oldest(specific), ambiguous: true };

  const fallbacks = integrations.filter((row) => listedIds(row).length === 0);
  if (fallbacks.length === 1) return { match: fallbacks[0], ambiguous: false };
  if (fallbacks.length > 1) return { match: oldest(fallbacks), ambiguous: true };

  return { match: oldest(integrations), ambiguous: true };
}

const INTEGRATION_COLUMNS =
  'id, user_id, workspace_id, is_active, use_commission_value, webhook_secret, product_ids, created_at';

function missingProductIdsColumn(error: { message?: string; code?: string } | null): boolean {
  const msg = `${error?.code ?? ''} ${error?.message ?? ''}`;
  return /product_ids/i.test(msg);
}

/**
 * Todas as integrações ativas com esse token. Sem a coluna product_ids, trata
 * como lista vazia para o painel continuar igual ao de hoje.
 */
export async function loadActiveIntegrations(
  client: { from: (table: string) => any },
  platform: string,
  secret: string,
): Promise<{ rows: RoutableIntegration[]; error: { message?: string } | null }> {
  const run = (columns: string) =>
    client
      .from('checkout_integrations')
      .select(columns)
      .eq('platform', platform)
      .eq('is_active', true)
      .eq('webhook_secret', secret)
      .order('created_at', { ascending: true });

  const usable = (rows: any[] | null | undefined): RoutableIntegration[] =>
    (rows ?? []).filter((row) => row?.id && row.user_id && row.workspace_id);

  const first = await run(INTEGRATION_COLUMNS);
  if (first.error && missingProductIdsColumn(first.error)) {
    const retry = await run(INTEGRATION_COLUMNS.replace(', product_ids', ''));
    return {
      rows: usable(retry.data).map((row) => ({ ...row, product_ids: null })),
      error: retry.error ?? null,
    };
  }
  return { rows: usable(first.data), error: first.error ?? null };
}

/** Texto do formulário ("1, 2, 3") ou array vira lista, ou null se ficou vazio. */
export function parseProductIds(raw: unknown): string[] | null {
  if (raw == null) return null;
  const parts = Array.isArray(raw) ? raw : String(raw).split(/[,;\n]+/);
  const ids = productKeys(...parts);
  return ids.length ? ids : null;
}
