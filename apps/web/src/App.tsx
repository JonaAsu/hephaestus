import { AccessGate } from './app/AccessGate';
import { LangBoundary } from './i18n';
import { useLocation } from './app/router';
import { Shell } from './app/Shell';
import { ConnectionsPage } from './features/connections/ConnectionsPage';
import { AgentsPage } from './features/agents/AgentsPage';
import { ArchivePage } from './features/archive/ArchivePage';
import { ReportsPage } from './features/reports/ReportsPage';
import { BoardPage } from './features/board/BoardPage';
import { ProjectsPage } from './features/projects/ProjectsPage';
import { RunsPage } from './features/runs/RunsPage';
import { SessionsPage } from './features/sessions/SessionsPage';
import { PreferencesPage } from './features/preferences/PreferencesPage';
import { SettingsPage } from './features/settings/SettingsPage';

export function App() {
  const { route, params } = useLocation();

  return (
    <LangBoundary>
    <AccessGate>
    <Shell route={route}>
      {route === 'tablero' && <BoardPage key={`${params.get('proyecto') ?? ''}|${params.get('tarea') ?? ''}|${params.get('plan') ?? ''}`} proyecto={params.get('proyecto')} tarea={params.get('tarea')} plan={params.get('plan')} />}
      {route === 'sesiones' && <SessionsPage key={`${params.get('proyecto') ?? ''}`} seleccion={params.get('s')} proyecto={params.get('proyecto')} />}
      {route === 'ejecuciones' && <RunsPage runId={params.get('run')} />}
      {route === 'proyectos' && <ProjectsPage seleccion={params.get('p')} pestana={params.get('tab')} />}
      {route === 'agentes' && <AgentsPage />}
      {route === 'conexiones' && <ConnectionsPage seleccion={params.get('p')} />}
      {route === 'informes' && <ReportsPage />}
      {route === 'archivo' && <ArchivePage key={params.get('proyecto') ?? ''} proyecto={params.get('proyecto')} />}
      {route === 'preferencias' && <PreferencesPage />}
      {route === 'configuracion' && <SettingsPage seccion={params.get('seccion')} />}
    </Shell>
    </AccessGate>
    </LangBoundary>
  );
}
