import { useEffect, useRef } from 'react';
import { useWorkspaces } from '@/hooks/useWorkspaces';
import { useWorkspaceContext } from '@/contexts/WorkspaceContext';

/**
 * Leva a lista de áreas para o contexto só depois que a busca termina.
 * Empurrar o [] inicial apagava a área ativa e a tela pedia para criar a primeira.
 */
export function WorkspaceSync() {
  const { workspaces, isSuccess, isError, isFetching } = useWorkspaces();
  const { setWorkspaces, setWorkspacesReady, setWorkspacesError } = useWorkspaceContext();
  const prevJsonRef = useRef('');

  useEffect(() => {
    if (isSuccess) {
      const json = JSON.stringify(workspaces);
      if (json !== prevJsonRef.current) {
        prevJsonRef.current = json;
        setWorkspaces(workspaces);
      }
      setWorkspacesError(false);
      setWorkspacesReady(true);
      return;
    }
    if (isError) {
      setWorkspacesError(true);
      setWorkspacesReady(true);
      return;
    }
    if (isFetching) setWorkspacesReady(false);
  }, [workspaces, isSuccess, isError, isFetching, setWorkspaces, setWorkspacesReady, setWorkspacesError]);

  return null;
}
