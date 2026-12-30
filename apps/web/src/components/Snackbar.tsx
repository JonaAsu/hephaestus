import { useEffect, useSyncExternalStore } from 'react';

type Tone = 'ok' | 'aviso';
interface Message {
  id: number;
  text: string;
  tone: Tone;
}

/** Fuera de React: quien confirma puede ser un guardado que terminó después de cambiar de pantalla. */
let current: Message | null = null;
let count = 0;
const listeners = new Set<() => void>();
const set = (message: Message | null): void => {
  current = message;
  for (const listener of listeners) listener();
};

/** Aviso breve que no interrumpe. Uno nuevo reemplaza al anterior. */
export const notify = (text: string, tone: Tone = 'ok'): void => set({ id: ++count, text, tone });
export const clearNotice = (): void => set(null);

export function Snackbar() {
  const message = useSyncExternalStore((fn) => (listeners.add(fn), () => listeners.delete(fn)), () => current, () => current);
  useEffect(() => {
    if (message === null) return;
    const timer = setTimeout(clearNotice, message.tone === 'ok' ? 4_000 : 8_000);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-[60] flex justify-center">
      {message !== null && (
        <p key={message.id} className={`max-w-md rounded-lg border bg-raised px-4 py-2.5 text-sm text-ink shadow-2xl ${message.tone === 'ok' ? 'border-ok/50' : 'border-warn/60'}`}>
          <span aria-hidden="true" className={`mr-2 font-bold ${message.tone === 'ok' ? 'text-ok' : 'text-warn'}`}>{message.tone === 'ok' ? '✓' : '!'}</span>
          {message.text}
        </p>
      )}
    </div>
  );
}
