import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { buildHash } from '../../app/router';
import { Modal } from '../../components/Modal';
import { formatRelative } from '../../lib/format';
import { t } from '../../i18n';
import { estadoLabel } from '../board/board-model';

const MIN_CHARS = 2;

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-mute">{title}</h3>
      <ul className="divide-y divide-line rounded-lg border border-line bg-card">{children}</ul>
    </section>
  );
}

function Hit({ href, title, meta, extracto, onGo }: { href: string; title: string; meta: string; extracto?: string | null; onGo: () => void }) {
  return (
    <li>
      <a href={href} onClick={onGo} className="block px-3 py-2 text-sm hover:bg-panel focus:bg-panel focus:outline-none">
        <span className="block break-words font-semibold text-ink">{title}</span>
        <span className="block text-xs text-ink-mute">{meta}</span>
        {extracto != null && <span className="mt-0.5 block break-words text-xs text-ink-soft">{extracto}</span>}
      </a>
    </li>
  );
}

/** Búsqueda global: escribe, y salta a la tarea, el proyecto o la ejecución que encontró. */
export function SearchDialog({ onClose }: { onClose: () => void }) {
  const [texto, setTexto] = useState('');
  const [q, setQ] = useState('');
  // Se busca cuando la persona deja de escribir un instante, no en cada tecla.
  useEffect(() => {
    const timer = setTimeout(() => setQ(texto.trim()), 250);
    return () => clearTimeout(timer);
  }, [texto]);
  const results = useQuery({ queryKey: ['buscar', q], queryFn: () => api.search(q), enabled: q.length >= MIN_CHARS });
  const data = q.length >= MIN_CHARS ? results.data : undefined;
  const vacio = data !== undefined && data.tareas.length + data.archivadas.length + data.proyectos.length + data.ejecuciones.length === 0;

  return (
    <Modal title={t('Buscar')} onClose={onClose} widthClass="max-w-2xl">
      <input
        data-autofocus
        type="search"
        aria-label={t('Buscar en tareas, proyectos y ejecuciones')}
        placeholder={t('Buscar en tareas, proyectos y ejecuciones')}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        className="w-full rounded-lg border border-line-strong bg-panel px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-amber"
      />
      <div className="mt-4 space-y-4" aria-live="polite">
        {q.length < MIN_CHARS && <p className="text-sm text-ink-mute">{t('Escribí al menos 2 caracteres. Busca en títulos y descripciones de tareas (también archivadas), proyectos y componentes, y en el prompt, la respuesta y el error de las ejecuciones.')}</p>}
        {results.isFetching && data === undefined && <p className="text-sm text-ink-mute">{t('Buscando…')}</p>}
        {results.isError && <p role="alert" className="text-sm text-bad">{results.error.message}</p>}
        {vacio && <p className="text-sm text-ink-mute">{t('Sin resultados para «{q}».', { q })}</p>}
        {data !== undefined && data.tareas.length > 0 && (
          <Group title={t('Tareas')}>
            {data.tareas.map((task) => (
              <Hit key={task.id} href={buildHash('tablero', { tarea: task.id })} title={task.titulo} meta={`${task.proyecto} · ${estadoLabel(task.estado)}`} extracto={task.extracto} onGo={onClose} />
            ))}
          </Group>
        )}
        {data !== undefined && data.proyectos.length > 0 && (
          <Group title={t('Proyectos')}>
            {data.proyectos.map((project) => (
              <Hit
                key={project.id}
                href={buildHash('proyectos', project.componente === null ? { p: project.id } : { p: project.id, tab: 'componentes' })}
                title={project.nombre}
                meta={[project.dominio, project.componente === null ? null : t('componente {nombre}', { nombre: project.componente })].filter((x) => x !== null).join(' · ')}
                onGo={onClose}
              />
            ))}
          </Group>
        )}
        {data !== undefined && data.ejecuciones.length > 0 && (
          <Group title={t('Ejecuciones')}>
            {data.ejecuciones.map((run) => (
              <Hit key={run.id} href={buildHash('ejecuciones', { run: run.id })} title={run.tarea ?? t('(tarea archivada o eliminada)')} meta={`${run.proyecto} · ${run.agentId} · ${estadoLabel(run.estado)} · ${formatRelative(run.startedAt)}`} extracto={run.extracto} onGo={onClose} />
            ))}
          </Group>
        )}
        {data !== undefined && data.archivadas.length > 0 && (
          <Group title={t('Archivadas')}>
            {data.archivadas.map((task) => (
              <Hit key={task.id} href={buildHash('archivo')} title={task.titulo} meta={task.proyecto} extracto={task.extracto} onGo={onClose} />
            ))}
          </Group>
        )}
      </div>
    </Modal>
  );
}
