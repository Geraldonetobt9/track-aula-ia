export interface WorkspaceRef {
  id: string;
}

/**
 * Escolhe a área ativa sem apagar a seleção enquanto a lista ainda não chegou.
 * O bug: a lista começa vazia, o contexto entendia isso como "não existe área"
 * e zerava o id — a tela pedia para criar a primeira área mesmo com dados.
 */
export function resolveActiveWorkspaceId(
  ready: boolean,
  workspaces: WorkspaceRef[],
  currentId: string | null,
  savedId: string | null,
): string | null {
  if (!ready) return currentId;
  if (workspaces.length === 0) return null;
  if (currentId && workspaces.some((workspace) => workspace.id === currentId)) return currentId;
  if (savedId && workspaces.some((workspace) => workspace.id === savedId)) return savedId;
  return workspaces[0].id;
}

/** Dashboard e Campanhas, em "Todas as áreas", não mandam workspace_id. */
export function metricsWorkspaceParam(
  activeId: string | null,
  aggregateAll: boolean,
): { enabled: boolean; workspaceId?: string } {
  if (aggregateAll) return { enabled: true };
  if (!activeId) return { enabled: false };
  return { enabled: true, workspaceId: activeId };
}
