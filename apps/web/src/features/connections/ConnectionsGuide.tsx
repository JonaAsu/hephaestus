import { useState } from 'react';
import { msg, t } from '../../i18n';

const PASOS = [
  { titulo: msg('Clasificá los hosts'), texto: msg('Indicá el entorno y el contenedor MCP de cada host. Sin eso, ningún proyecto recibe MCP por ese host. Los que no vayas a usar pueden quedar sin clasificar.') },
  { titulo: msg('Sincronizá el proyecto'), texto: msg('«Sincronizar» lee del .env de cada componente solo host, base y APP_ENV, y escribe su .mcp.json. Una sesión nueva lo hace sola. Si cambiás el .env para una prueba, no pasa nada hasta sincronizar: la pantalla solo avisa la diferencia.') },
  { titulo: msg('Fijá una conexión a mano, si hace falta'), texto: msg('«Editar» en un componente deja su host y base aunque el .env diga otra cosa. «Usar el .env» lo devuelve.') },
  { titulo: msg('Sumá bases de consulta'), texto: msg('«+ Base» agrega otra base al proyecto, indicando en qué host está. El agente la puede leer, no modificar. No hace falta tocar el contenedor.') },
  { titulo: msg('Para requerimientos que cruzan bases, usá un servidor completo'), texto: msg('Creá un proyecto aparte (por ejemplo, «Consultas») con una carpeta propia como componente y agregale «+ Servidor». Ve todas las bases del host en solo lectura.') },
  { titulo: msg('Elegí qué puede hacer el agente'), texto: msg('Los chips de cada host activan funciones, escritura, procedimientos y linked servers. Lectura siempre está. Se aplican en la próxima ejecución, sin tocar el contenedor.') },
];

/** El instructivo del módulo. Arranca abierto solo mientras no hay nada configurado. */
export function ConnectionsGuide({ abierta }: { abierta: boolean }) {
  const [inicial] = useState(abierta);
  return (
    <details open={inicial} className="rounded-xl border border-line bg-panel">
      <summary className="cursor-pointer px-4 py-2.5 text-sm font-bold select-none">{t('Cómo se usa')}</summary>
      <div className="space-y-3 border-t border-line p-4 text-xs text-ink-soft">
        <p>{t('Acá se define qué bases puede usar el agente de cada proyecto por MCP. Migraciones, seeders, tests y scripts largos siguen por el framework del proyecto.')}</p>
        <ol className="list-decimal space-y-2 pl-4">
          {PASOS.map((paso) => (
            <li key={paso.titulo}>
              <span className="font-semibold text-ink">{t(paso.titulo)}.</span> {t(paso.texto)}
            </li>
          ))}
        </ol>
        <p className="font-semibold text-ink">{t('Tené en cuenta')}</p>
        <ul className="list-disc space-y-1 pl-4">
          <li>{t('La tabla de hosts es la que decide: APP_ENV solo sugiere el entorno y avisa si contradice algo que toca producción.')}</li>
          <li>{t('La misma base puede existir en varios hosts. Por eso todo se define por host y base, y si un proyecto tiene más de un host, el agente debe indicar cuál usa.')}</li>
          <li>{t('Las tareas de Claude reciben el MCP directamente. Los demás agentes solo tienen el .mcp.json de la carpeta.')}</li>
          <li>{t('En producción no hay escritura directa ni linked servers: se lee y se ejecutan funciones y procedimientos. El login de la base también tiene que permitirlo.')}</li>
          <li>{t('El MCP de escritura de producción se abre a mano, por un rato, fuera de Hephaestus. Hephaestus nunca lo abre ni lo asigna: si una sesión lo tiene, cada llamada pide tu aprobación, y en modo automático queda bloqueado.')}</li>
          <li>{t('Un procedimiento puede escribir o usar linked servers por dentro. Eso solo lo frena el login de la base, no estos chips.')}</li>
          <li>{t('Una tarea en modo automático ejecuta lo que el chip permita sin preguntar.')}</li>
          <li>{t('El .mcp.json aparece en el git de cada repo hasta que lo ignores.')}</li>
        </ul>
      </div>
    </details>
  );
}
