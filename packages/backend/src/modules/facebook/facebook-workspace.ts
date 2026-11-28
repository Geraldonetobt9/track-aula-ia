/**
 * Onde gravar uma conta de anúncio quando o usuário tem mais de uma área.
 * A área pedida, se for dele, ganha. Senão, a área que já tem essa conta.
 * Senão, a única área. Senão, ele precisa escolher.
 */
export function chooseFacebookWorkspace(input: {
  requestedId?: string | null;
  requestedOwned: boolean;
  connectionWorkspaceId?: string | null;
  workspaceIds: string[];
}): { workspaceId: string } | { error: string } {
  if (input.requestedId) {
    if (input.requestedOwned) return { workspaceId: input.requestedId };
    return { error: 'Área não encontrada para conectar o Facebook.' };
  }
  if (input.connectionWorkspaceId) return { workspaceId: input.connectionWorkspaceId };
  if (input.workspaceIds.length === 1) return { workspaceId: input.workspaceIds[0] };
  if (input.workspaceIds.length === 0) {
    return { error: 'Crie uma área antes de conectar o Facebook.' };
  }
  return { error: 'Escolha a área antes de conectar o Facebook.' };
}
