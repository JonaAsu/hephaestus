import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/** Datos de configuración que casi no cambian: se mantienen frescos un rato para no repetir pedidos. */
const SLOW = 60_000;

export const useAgents = () => useQuery({ queryKey: ['agents'], queryFn: api.agents, staleTime: SLOW });
export const useProjects = () => useQuery({ queryKey: ['projects'], queryFn: api.projects, staleTime: SLOW });
export const useRoles = () => useQuery({ queryKey: ['roles'], queryFn: api.roles, staleTime: SLOW });

/** Ajustes: sin staleTime, como hasta ahora (se releen al abrir cada vista que los usa). */
export const useSettings = ({ enabled = true }: { enabled?: boolean } = {}) => useQuery({ queryKey: ['settings'], queryFn: api.settings, enabled });
export const usePolicies = () => useQuery({ queryKey: ['policies'], queryFn: api.policies });

export const useSessions = (agentId: string) =>
  useQuery({ queryKey: ['sessions', agentId], queryFn: () => api.sessions(agentId), enabled: agentId !== '' });

export const useSessionMemory = (agentId: string, sessionRef: string) =>
  useQuery({ queryKey: ['session-memory', agentId, sessionRef], queryFn: () => api.sessionMemory(agentId, sessionRef) });

/** Solicitudes de permiso pendientes. Se consulta seguido: de esto depende que un agente no espere de más. */
export const useApprovals = () => useQuery({ queryKey: ['approvals'], queryFn: api.approvals, refetchInterval: 2000 });

export const useHealth = () => useQuery({ queryKey: ['health'], queryFn: api.health, refetchInterval: 5000 });
