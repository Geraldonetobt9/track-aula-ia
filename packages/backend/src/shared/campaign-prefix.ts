/**
 * Gasto da Meta por área, pelo prefixo do nome da campanha.
 *
 * A conta de anúncio é uma só. A visita, a venda e a CAPI já nascem na área
 * (tracker, webhook, pixel). O que faltava era o gasto: ele vinha da conta
 * inteira. O prefixo (edv-, csx-) separa esse gasto.
 *
 * Sem prefixo em nenhuma área, o filtro não existe: cada área continua vendo
 * o gasto das contas ligadas a ela, que é o que o painel mostra hoje.
 * Campanha que não cabe em prefixo nenhum fica em "Todas as áreas" (e na área
 * que ainda não tem prefixo, junto com o restante).
 */

export interface PrefixWorkspace {
  id: string;
  prefixes: string[];
}

export type SpendScope =
  | { kind: 'legacy' }
  | { kind: 'all' }
  | { kind: 'match'; prefixes: string[] }
  | { kind: 'unclaimed'; claimedByOthers: string[] };

export function parseCampaignPrefixes(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;\n]+/)) {
    const prefix = part.trim().toLowerCase();
    if (!prefix || seen.has(prefix)) continue;
    seen.add(prefix);
    out.push(prefix);
  }
  return out;
}

/**
 * Área da campanha pelo prefixo do nome (edv- → Espaço de Volta, csx- → Casa
 * Sem Xixi). Sem prefixo que case, fica na área da conexão.
 */
export function workspaceIdForCampaign(
  name: string | null | undefined,
  workspaces: PrefixWorkspace[],
  fallbackWorkspaceId: string,
): string {
  const match = workspaces.find((workspace) => campaignMatchesPrefix(name, workspace.prefixes));
  return match?.id ?? fallbackWorkspaceId;
}

export function campaignMatchesPrefix(name: string | null | undefined, prefixes: string[]): boolean {
  if (!prefixes.length) return false;
  const normalized = (name ?? '').trim().toLowerCase();
  if (!normalized) return false;
  return prefixes.some((prefix) => normalized.startsWith(prefix));
}

/** null = a coluna ainda não existe (migration não rodou). O chamador fica no modo legado. */
export async function loadWorkspacePrefixes(
  client: { from: (table: string) => any },
  userId: string,
): Promise<PrefixWorkspace[] | null> {
  const { data, error } = await client
    .from('workspaces')
    .select('id, campaign_prefixes')
    .eq('user_id', userId);

  if (error) {
    if (isMissingPrefixesColumn(error)) return null;
    throw new Error(error.message);
  }

  return (data ?? []).map((row: { id: string; campaign_prefixes?: string | null }) => ({
    id: row.id,
    prefixes: parseCampaignPrefixes(row.campaign_prefixes),
  }));
}

export function isMissingPrefixesColumn(error: {
  code?: string;
  message?: string;
  details?: string;
}): boolean {
  const msg = `${error.code ?? ''} ${error.message ?? ''} ${error.details ?? ''}`;
  return error.code === '42703' || /campaign_prefixes/i.test(msg);
}

export function spendScopeForWorkspace(
  workspaces: PrefixWorkspace[],
  activeId: string | null | undefined,
): SpendScope {
  if (!activeId || activeId === 'all') return { kind: 'all' };
  const anyPrefix = workspaces.some((workspace) => workspace.prefixes.length > 0);
  if (!anyPrefix) return { kind: 'legacy' };

  const active = workspaces.find((workspace) => workspace.id === activeId);
  if (active && active.prefixes.length > 0) {
    return { kind: 'match', prefixes: active.prefixes };
  }

  const claimedByOthers = workspaces
    .filter((workspace) => workspace.id !== activeId)
    .flatMap((workspace) => workspace.prefixes);
  return { kind: 'unclaimed', claimedByOthers };
}

export function campaignInScope(name: string | null | undefined, scope: SpendScope): boolean {
  if (scope.kind === 'legacy' || scope.kind === 'all') return true;
  if (scope.kind === 'match') return campaignMatchesPrefix(name, scope.prefixes);
  return !campaignMatchesPrefix(name, scope.claimedByOthers);
}

export function sliceCampaigns<T extends { name?: string | null }>(rows: T[], scope: SpendScope): T[] {
  if (scope.kind === 'legacy' || scope.kind === 'all') return rows;
  return rows.filter((row) => campaignInScope(row.name, scope));
}

/** Campanhas que nenhum prefixo reclama. Somam com as fatias até fechar "Todas as áreas". */
export function outrosCampaigns<T extends { name?: string | null }>(
  rows: T[],
  workspaces: PrefixWorkspace[],
): T[] {
  const claimed = workspaces.flatMap((workspace) => workspace.prefixes);
  if (!claimed.length) return [];
  return rows.filter((row) => !campaignMatchesPrefix(row.name, claimed));
}

export function dedupeConnections<T extends { ad_account_id: string }>(connections: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const connection of connections) {
    if (seen.has(connection.ad_account_id)) continue;
    seen.add(connection.ad_account_id);
    out.push(connection);
  }
  return out;
}
