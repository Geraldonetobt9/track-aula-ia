import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { Workspace } from '@/hooks/useWorkspaces';
import { resolveActiveWorkspaceId } from '@/lib/active-workspace';

interface WorkspaceContextType {
  activeWorkspaceId: string | null;
  activeWorkspace: Workspace | null;
  workspaces: Workspace[];
  /** False até a lista de áreas terminar de carregar. Lista vazia antes disso não é "sem área". */
  workspacesReady: boolean;
  workspacesError: boolean;
  /** Dashboard e Campanhas somam todas as áreas. As outras telas continuam na área ativa. */
  aggregateAll: boolean;
  setActiveWorkspace: (id: string) => void;
  setAggregateAll: (value: boolean) => void;
  setWorkspaces: (workspaces: Workspace[]) => void;
  setWorkspacesReady: (ready: boolean) => void;
  setWorkspacesError: (error: boolean) => void;
}

const AGGREGATE_KEY = 'sentinel_all_areas';

function readAggregateAll(): boolean {
  try {
    const url = new URLSearchParams(window.location.search);
    if (url.get('areas') === 'all') return true;
    return localStorage.getItem(AGGREGATE_KEY) === '1';
  } catch {
    return false;
  }
}

const WorkspaceContext = createContext<WorkspaceContextType>({
  activeWorkspaceId: null,
  activeWorkspace: null,
  workspaces: [],
  workspacesReady: false,
  workspacesError: false,
  aggregateAll: false,
  setActiveWorkspace: () => {},
  setAggregateAll: () => {},
  setWorkspaces: () => {},
  setWorkspacesReady: () => {},
  setWorkspacesError: () => {},
});

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [workspaces, setWorkspacesState] = useState<Workspace[]>([]);
  const [workspacesReady, setWorkspacesReadyState] = useState(false);
  const [workspacesError, setWorkspacesErrorState] = useState(false);
  const [aggregateAll, setAggregateAllState] = useState(readAggregateAll);

  useEffect(() => {
    const saved = localStorage.getItem('sentinel_active_workspace');
    const next = resolveActiveWorkspaceId(workspacesReady, workspaces, activeWorkspaceId, saved);
    if (next !== activeWorkspaceId) setActiveWorkspaceId(next);
  }, [workspaces, workspacesReady, activeWorkspaceId]);

  const setActiveWorkspace = useCallback((id: string) => {
    setActiveWorkspaceId(id);
    setAggregateAllState(false);
    localStorage.setItem('sentinel_active_workspace', id);
    localStorage.setItem(AGGREGATE_KEY, '0');
  }, []);

  const setAggregateAll = useCallback((value: boolean) => {
    setAggregateAllState(value);
    localStorage.setItem(AGGREGATE_KEY, value ? '1' : '0');
  }, []);

  const setWorkspaces = useCallback((ws: Workspace[]) => {
    setWorkspacesState(ws);
  }, []);

  const setWorkspacesReady = useCallback((ready: boolean) => {
    setWorkspacesReadyState(ready);
  }, []);

  const setWorkspacesError = useCallback((error: boolean) => {
    setWorkspacesErrorState(error);
  }, []);

  const activeWorkspace = workspaces.find(w => w.id === activeWorkspaceId) || null;

  return (
    <WorkspaceContext.Provider
      value={{
        activeWorkspaceId,
        activeWorkspace,
        workspaces,
        workspacesReady,
        workspacesError,
        aggregateAll,
        setActiveWorkspace,
        setAggregateAll,
        setWorkspaces,
        setWorkspacesReady,
        setWorkspacesError,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspaceContext() {
  return useContext(WorkspaceContext);
}
