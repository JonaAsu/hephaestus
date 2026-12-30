import { useEffect, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, type PromptPreviewInput } from '../../api/client';
import { t } from '../../i18n';

/** Espera tras la última tecla antes de volver a armar el prompt (lo arma el servidor, igual que al ejecutar). */
const DEBOUNCE_MS = 300;

/**
 * Parte `text` resaltando cada aparición de `marcas` (lo que la persona escribió o eligió: título, descripción,
 * componentes), para que se vea dónde cae cada cosa. Siempre TEXTO: nunca se interpreta como HTML.
 */
export function highlight(text: string, marcas: readonly string[]): ReactNode[] {
  const needles = [...new Set(marcas.map((m) => m.trim()).filter((m) => m.length >= 2))].sort((a, b) => b.length - a.length);
  const out: ReactNode[] = [];
  let rest = text;
  let key = 0;
  while (rest !== '') {
    let at = -1;
    let found = '';
    for (const needle of needles) {
      const i = rest.indexOf(needle);
      if (i >= 0 && (at < 0 || i < at)) {
        at = i;
        found = needle;
      }
    }
    if (at < 0) {
      out.push(rest);
      break;
    }
    if (at > 0) out.push(rest.slice(0, at));
    out.push(
      <mark key={key++} className="rounded bg-amber/15 px-0.5 text-amber-soft">
        {found}
      </mark>,
    );
    rest = rest.slice(at + found.length);
  }
  return out;
}

/**
 * Lo que recibe el agente en el paso 1, armado por el servidor con lo que hay ahora en el formulario y actualizado
 * mientras se escribe. Reemplaza mostrar la plantilla con variables: acá se ve el resultado, con lo propio resaltado.
 */
export function PromptPreview({ input, marcas, notas }: { input: PromptPreviewInput; marcas: readonly string[]; notas: readonly string[] }) {
  const key = JSON.stringify(input);
  const [pedido, setPedido] = useState(key);
  useEffect(() => {
    const timer = setTimeout(() => setPedido(key), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [key]);
  const preview = useQuery({
    queryKey: ['vista-previa', pedido],
    queryFn: () => api.vistaPreviaPrompt(JSON.parse(pedido) as PromptPreviewInput),
    placeholderData: keepPreviousData,
  });
  const vieja = pedido !== key || preview.isFetching;

  return (
    <section aria-label={t('Lo que recibe el agente en el paso 1')} className="mt-2 rounded-lg border border-line bg-card p-3">
      <p className="mb-2 flex flex-wrap items-baseline gap-x-2 text-xs">
        <span className="font-semibold text-ink-soft">{t('Lo que recibe el agente en el paso 1')}</span>
        <span className="text-ink-mute">{t('se actualiza mientras escribís; lo resaltado es lo tuyo')}</span>
      </p>
      {preview.isError && <p role="alert" className="text-xs text-bad">{preview.error.message}</p>}
      {preview.data !== undefined && (
        <pre className={`max-h-72 overflow-auto whitespace-pre-wrap font-mono text-[0.71875rem] leading-relaxed text-ink-soft transition-opacity ${vieja ? 'opacity-60' : ''}`}>
          {highlight(preview.data.prompt, marcas)}
        </pre>
      )}
      {notas.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-ink-mute">
          {notas.map((nota) => (
            <li key={nota}>{nota}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
