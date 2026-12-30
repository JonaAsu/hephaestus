import { useMemo } from 'react';
import { parseUnifiedDiff, type DiffFile, type DiffLineKind } from '../lib/diff';
import { msg, t } from '../i18n';

const LINE_STYLE: Record<DiffLineKind, string> = {
  add: 'bg-ok/10 text-ok',
  del: 'bg-bad/10 text-bad',
  hunk: 'text-run',
  meta: 'italic text-ink-mute',
  ctx: 'text-ink-soft',
};

const STATUS_LETTER: Record<DiffFile['status'], string> = { nuevo: 'A', borrado: 'D', renombrado: 'R', modificado: 'M' };
const STATUS_LABEL: Record<DiffFile['status'], string> = { nuevo: msg('nuevo'), borrado: msg('borrado'), renombrado: msg('renombrado'), modificado: msg('modificado') };

/** Con pocos archivos se abren todos; con muchos, ninguno (se elige cuál mirar). */
const OPEN_UP_TO = 3;

/**
 * Un diff por archivo, con colores y conteo +/−. El texto se dibuja como TEXTO: un diff lo escribe un agente y nunca
 * se interpreta como HTML. Si el texto no se puede separar por archivo (otro formato), se muestra tal cual.
 */
export function DiffView({ diff }: { diff: string }) {
  const files = useMemo(() => parseUnifiedDiff(diff), [diff]);
  if (files.length === 0) {
    return <pre className="max-h-96 overflow-auto rounded-lg border border-line bg-panel p-3 font-mono text-[0.71875rem] leading-snug">{diff}</pre>;
  }
  const repos = new Set(files.map((f) => f.repo));
  return (
    <ul className="space-y-2">
      {files.map((file, index) => (
        <li key={`${file.repo ?? ''}:${file.path}:${index}`} className="min-w-0">
          <details open={files.length <= OPEN_UP_TO} className="rounded-lg border border-line bg-panel">
            <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 py-2 font-mono text-xs select-none">
              <span className="text-run" title={t(STATUS_LABEL[file.status])}>{STATUS_LETTER[file.status]}</span>
              <span className="min-w-0 break-all text-ink">
                {file.oldPath !== null && <span className="text-ink-mute">{file.oldPath} → </span>}
                {file.path}
              </span>
              {repos.size > 1 && file.repo !== null && <span className="break-all text-ink-mute">({file.repo})</span>}
              <span className="ml-auto whitespace-nowrap">
                <span className="text-ok">+{file.added}</span> <span className="text-bad">−{file.removed}</span>
              </span>
            </summary>
            {file.binary ? (
              <p className="border-t border-line px-3 py-2 text-xs text-ink-mute">{t('Archivo binario: no se muestra el contenido.')}</p>
            ) : file.lines.length === 0 ? (
              <p className="border-t border-line px-3 py-2 text-xs text-ink-mute">{t('Sin cambios de contenido.')}</p>
            ) : (
              <pre className="max-h-[28rem] overflow-auto border-t border-line py-1 font-mono text-[0.71875rem] leading-snug">
                {file.lines.map((line, i) => (
                  <span key={i} className={`block min-w-max px-3 ${LINE_STYLE[line.kind]}`}>
                    {line.text === '' ? ' ' : line.text}
                  </span>
                ))}
              </pre>
            )}
          </details>
        </li>
      ))}
    </ul>
  );
}

